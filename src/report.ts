import type { Finding, Report, Severity } from "./check.ts";
import { RULES } from "./rules.ts";
import { ENGINE_NAMES, formatVersion, type Version } from "./version.ts";

export interface Summary {
  services: number;
  errors: number;
  warnings: number;
  unresolved: number;
}

export function summarise(report: Report): Summary {
  const count = (severity: Severity) =>
    report.findings.filter((finding) => finding.severity === severity).length;
  return {
    // A service whose image could not be read is not in the list, but it was looked at.
    services: new Set([
      ...report.services.map((service) => service.name),
      ...report.findings.map((finding) => finding.service),
    ]).size,
    errors: count("error"),
    warnings: count("warning"),
    unresolved: count("incomplete"),
  };
}

const sources = (finding: Finding): string[] => [
  ...new Set(finding.rules.map((rule) => RULES[rule].source)),
];

const versionOrNull = (version: Version | null): string | null =>
  version && formatVersion(version);

export function renderJson(report: Report, file: string): string {
  const output = {
    version: 1,
    file,
    summary: summarise(report),
    services: report.services.map((service) => ({
      ...service,
      from: versionOrNull(service.from),
      to: versionOrNull(service.to),
    })),
    findings: report.findings.map((finding) => ({
      ...finding,
      sources: sources(finding),
    })),
    notes: report.notes,
  };
  return `${JSON.stringify(output, null, 2)}\n`;
}

type Style = "red" | "yellow" | "green" | "bold" | "dim";
const CODES: Record<Style, number> = {
  red: 31,
  yellow: 33,
  green: 32,
  bold: 1,
  dim: 2,
};

type Paint = (style: Style, text: string) => string;

function painter(color: boolean): Paint {
  return (style, text) =>
    color ? `\u001b[${CODES[style]}m${text}\u001b[0m` : text;
}

/** Names and images come from the file, so control characters are taken out before printing. */
function printable(text: string): string {
  return text.replace(/\p{Cc}/gu, "?");
}

/** Breaks a line at spaces so that it fits next to its indent. */
function wrap(text: string, indent: string, width: number): string {
  const lines: string[] = [];
  let line = "";
  for (const word of printable(text).split(" ")) {
    if (line && indent.length + line.length + 1 + word.length > width) {
      lines.push(line);
      line = word;
    } else {
      line = line ? `${line} ${word}` : word;
    }
  }
  lines.push(line);
  return lines.join(`\n${indent}`);
}

const plural = (count: number, noun: string): string =>
  `${count} ${noun}${count === 1 ? "" : "s"}`;

function renderServices(report: Report, paint: Paint): string {
  const rows = report.services.map((service) =>
    [
      service.name,
      service.image,
      ENGINE_NAMES[service.engine],
      versionOrNull(service.from) ?? "?",
      versionOrNull(service.to) ?? "?",
    ].map(printable),
  );
  const header = ["SERVICE", "IMAGE", "ENGINE", "NOW", "PULL"];
  const widths = header.map((title, i) =>
    Math.max(title.length, ...rows.map((row) => row[i]?.length ?? 0)),
  );
  const line = (cells: readonly string[]) =>
    cells
      .map((cell, i) => cell.padEnd(widths[i] ?? 0))
      .join("  ")
      .trimEnd();
  return [paint("dim", line(header)), ...rows.map(line)].join("\n");
}

const MARKS: Record<Severity, [Style, string]> = {
  error: ["red", "✗"],
  incomplete: ["yellow", "?"],
  warning: ["yellow", "!"],
};

export interface TextOptions {
  color: boolean;
  width: number;
}

export function renderText(report: Report, options: TextOptions): string {
  const paint = painter(options.color);
  const blocks: string[] = [];
  if (report.services.length > 0) blocks.push(renderServices(report, paint));

  for (const finding of report.findings) {
    const [style, mark] = MARKS[finding.severity];
    const head = `${finding.service}  ${finding.kind}`;
    const lines = [
      `${paint(style, mark)} ${paint("bold", printable(head))}`,
      `  ${wrap(finding.message, "  ", options.width)}`,
    ];
    if (finding.via.length > 0) {
      const target = report.services.find(
        (service) => service.name === finding.service,
      );
      const stops = [
        versionOrNull(target?.from ?? null),
        ...finding.via,
        versionOrNull(target?.to ?? null),
      ];
      lines.push(`  path: ${stops.join(" -> ")}`);
    }
    for (const step of finding.steps) {
      lines.push(`  - ${wrap(step, "    ", options.width)}`);
    }
    for (const source of sources(finding)) {
      lines.push(`  ${paint("dim", source)}`);
    }
    blocks.push(lines.join("\n"));
  }
  for (const note of report.notes) {
    blocks.push(`note: ${wrap(note, "  ", options.width)}`);
  }

  const { services, errors, warnings, unresolved } = summarise(report);
  if (services === 0 && errors + unresolved === 0) {
    blocks.push("No database services found.");
  } else {
    const parts = [
      errors > 0 ? paint("red", plural(errors, "error")) : "0 errors",
      warnings > 0
        ? paint("yellow", plural(warnings, "warning"))
        : "0 warnings",
      ...(unresolved > 0 ? [paint("yellow", `${unresolved} not checked`)] : []),
    ];
    blocks.push(
      `${parts.join(", ")} in ${plural(services, "database service")}`,
    );
  }
  return `${blocks.join("\n\n")}\n`;
}

export function renderRules(json: boolean): string {
  if (json) return `${JSON.stringify(RULES, null, 2)}\n`;
  return Object.entries(RULES)
    .map(
      ([id, rule]) =>
        `${id}  (${ENGINE_NAMES[rule.engine]}, ${rule.applies})\n  ${wrap(rule.summary, "  ", 96)}\n  ${rule.source}\n`,
    )
    .join("\n");
}
