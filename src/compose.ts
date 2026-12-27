import { parse } from "yaml";

export interface ComposeService {
  name: string;
  image: string | null;
  /** The image after interpolation could not be worked out; the names of the unset variables. */
  unset: readonly string[];
  /** Container paths of volumes, bind mounts and tmpfs mounts. */
  mounts: readonly string[];
  /** False when mounts come from somewhere this file does not show (volumes_from, extends). */
  mountsKnown: boolean;
  environment: ReadonlyMap<string, string>;
}

export interface ComposeFile {
  services: readonly ComposeService[];
  /** Things in the file that this tool does not follow. */
  notes: readonly string[];
}

export type Variables = Readonly<Record<string, string | undefined>>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

interface Interpolation {
  text: string;
  unset: string[];
}

/**
 * Compose variable substitution: $NAME, ${NAME}, ${NAME:-default}, ${NAME-default},
 * ${NAME:?error}, ${NAME?error}, ${NAME:+other}, ${NAME+other} and $$ for a dollar sign.
 */
export function interpolate(text: string, variables: Variables): Interpolation {
  const unset: string[] = [];
  let output = "";
  let i = 0;
  while (i < text.length) {
    const dollar = text.indexOf("$", i);
    if (dollar < 0) return { text: output + text.slice(i), unset };
    output += text.slice(i, dollar);
    const rest = text.slice(dollar);
    if (rest.startsWith("$$")) {
      output += "$";
      i = dollar + 2;
      continue;
    }
    const plain = /^\$([A-Za-z_]\w*)/.exec(rest);
    if (plain?.[1]) {
      const value = variables[plain[1]];
      if (value === undefined) unset.push(plain[1]);
      output += value ?? "";
      i = dollar + plain[0].length;
      continue;
    }
    const end = rest.startsWith("${") ? closingBrace(rest) : -1;
    const body = /^([A-Za-z_]\w*)(?:(:?[-?+])([\s\S]*))?$/.exec(
      end < 0 ? "" : rest.slice(2, end),
    );
    if (!body?.[1]) {
      throw new Error(`Invalid variable substitution in "${text}"`);
    }
    const [, name, operator = "", argument = ""] = body;
    const value = variables[name];
    const present =
      value !== undefined && !(operator.startsWith(":") && value === "");
    if (operator.endsWith("+")) {
      if (present) output += nested(argument, variables, unset);
    } else if (present) {
      output += value;
    } else if (operator.endsWith("-")) {
      output += nested(argument, variables, unset);
    } else {
      unset.push(name);
    }
    i = dollar + end + 1;
  }
  return { text: output, unset };
}

function nested(text: string, variables: Variables, unset: string[]): string {
  const inner = interpolate(text, variables);
  unset.push(...inner.unset);
  return inner.text;
}

function closingBrace(text: string): number {
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    if (text.startsWith("${", i)) depth++;
    else if (text[i] === "}" && --depth === 0) return i;
  }
  return -1;
}

/** Container side of a short volume: "data:/path:ro", "./dir:/path", "C:\\dir:/path" or "/path". */
function shortVolumeTarget(volume: string): string | null {
  const withoutDrive = volume.replace(/^[A-Za-z]:(?=[\\/])/, "");
  const parts = withoutDrive.split(":");
  const target = parts.length === 1 ? parts[0] : parts[1];
  return target?.startsWith("/") ? target : null;
}

export function normalisePath(path: string): string {
  const parts: string[] = [];
  for (const part of path.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") parts.pop();
    else parts.push(part);
  }
  return `/${parts.join("/")}`;
}

function readMounts(
  service: Record<string, unknown>,
  resolve: (text: string) => string,
): string[] {
  const targets: string[] = [];
  const add = (target: string | null) => {
    if (target) targets.push(normalisePath(target));
  };
  if (Array.isArray(service.volumes)) {
    for (const volume of service.volumes) {
      if (typeof volume === "string") add(shortVolumeTarget(resolve(volume)));
      else if (isRecord(volume)) {
        const target = volume.target ?? volume.destination ?? volume.dst;
        if (typeof target === "string") add(resolve(target));
      }
    }
  }
  const tmpfs = Array.isArray(service.tmpfs) ? service.tmpfs : [service.tmpfs];
  for (const entry of tmpfs) {
    if (typeof entry === "string") add(resolve(entry).split(":")[0] ?? null);
  }
  return targets;
}

function readEnvironment(
  service: Record<string, unknown>,
  resolve: (text: string) => string,
  variables: Variables,
): Map<string, string> {
  const environment = new Map<string, string>();
  const set = (name: string, value: unknown) => {
    // A name without a value is passed through from the shell or the .env file.
    if (value === undefined || value === null) {
      const inherited = variables[name];
      if (inherited !== undefined) environment.set(name, inherited);
    } else if (typeof value !== "object") {
      environment.set(name, resolve(String(value)));
    }
  };
  if (Array.isArray(service.environment)) {
    for (const entry of service.environment) {
      if (typeof entry !== "string") continue;
      const equals = entry.indexOf("=");
      if (equals < 0) set(entry, undefined);
      else set(entry.slice(0, equals), entry.slice(equals + 1));
    }
  } else if (isRecord(service.environment)) {
    for (const [name, value] of Object.entries(service.environment)) {
      set(name, value);
    }
  }
  return environment;
}

export function parseCompose(
  source: string,
  variables: Variables,
): ComposeFile {
  let document: unknown;
  try {
    // "merge" turns on the << key; compose files rely on it.
    document = parse(source, { merge: true, logLevel: "error" });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Not valid YAML: ${message.split("\n")[0]}`);
  }
  if (!isRecord(document)) {
    throw new Error("Not a compose file: expected a mapping with services");
  }
  const notes: string[] = [];
  if (document.include !== undefined) {
    notes.push(
      "The file uses include, which is not followed. Pipe the full configuration instead: docker compose config | pullsafe -",
    );
  }
  if (!isRecord(document.services)) {
    if (notes.length > 0) return { services: [], notes };
    throw new Error("Not a compose file: no services section");
  }

  const services: ComposeService[] = [];
  for (const [name, value] of Object.entries(document.services)) {
    if (!isRecord(value)) continue;
    const resolve = (text: string) => interpolate(text, variables).text;
    if (value.extends !== undefined) {
      notes.push(
        `Service ${name} uses extends, which is not followed. Pipe the full configuration instead: docker compose config | pullsafe -`,
      );
    }
    const image =
      typeof value.image === "string"
        ? interpolate(value.image, variables)
        : null;
    services.push({
      name,
      image: image?.text ?? null,
      unset: image?.unset ?? [],
      mounts: readMounts(value, resolve),
      mountsKnown:
        value.volumes_from === undefined && value.extends === undefined,
      environment: readEnvironment(value, resolve, variables),
    });
  }
  return { services, notes };
}
