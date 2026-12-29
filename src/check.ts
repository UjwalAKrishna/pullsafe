import type { ComposeFile, ComposeService } from "./compose.ts";
import { normalisePath } from "./compose.ts";
import {
  detectEngine,
  type ImageReference,
  isFloating,
  parseImage,
  pinnedVersion,
} from "./images.ts";
import type { ServiceRecord } from "./record.ts";
import type { ResolvedImage } from "./registry.ts";
import {
  assessChange,
  checkPostgresDataPath,
  defaultPostgresDataDirectory,
  type RuleId,
} from "./rules.ts";
import {
  ENGINE_NAMES,
  type Engine,
  formatVersion,
  pinsSeries,
  series,
  type Version,
} from "./version.ts";

export type FindingKind =
  | "version-jump"
  | "downgrade"
  | "data-path"
  | "unresolved"
  | "floating-tag"
  | "no-baseline"
  | "data-not-mounted";

export type Severity = "error" | "incomplete" | "warning";

const SEVERITIES: Record<FindingKind, Severity> = {
  "version-jump": "error",
  downgrade: "error",
  "data-path": "error",
  unresolved: "incomplete",
  "floating-tag": "warning",
  "no-baseline": "warning",
  "data-not-mounted": "warning",
};

export interface Finding {
  service: string;
  kind: FindingKind;
  severity: Severity;
  message: string;
  inPlace?: boolean | null;
  via: readonly string[];
  steps: readonly string[];
  rules: readonly RuleId[];
}

export interface Baseline {
  engine: Engine | null;
  version: Version;
}

export interface CheckedService {
  name: string;
  engine: Engine;
  image: string;
  from: Version | null;
  to: Version | null;
}

export interface Report {
  services: CheckedService[];
  findings: Finding[];
  notes: readonly string[];
}

/** Looks an image up in its registry. Throws an Error whose message says why it could not. */
export type Resolver = (
  image: ImageReference,
  engine: Engine,
) => Promise<ResolvedImage>;

export interface DatabaseService {
  service: ComposeService;
  image: ImageReference;
  engine: Engine;
}

export function findDatabases(compose: ComposeFile): {
  databases: DatabaseService[];
  unreadable: ComposeService[];
} {
  const databases: DatabaseService[] = [];
  const unreadable: ComposeService[] = [];
  for (const service of compose.services) {
    if (service.image === null) continue;
    const unset = service.unset.length > 0;
    // "app:${TAG}" with TAG unset still shows that this is not a database.
    const image = parseImage(
      unset ? service.image.replace(/:$/, "") : service.image,
    );
    if (!image || (unset && detectEngine(image))) {
      unreadable.push(service);
      continue;
    }
    const engine = detectEngine(image);
    if (engine) databases.push({ service, image, engine });
  }
  return { databases, unreadable };
}

/** The version of an image: from the tag if it pins a series, otherwise from the registry. */
export async function resolveVersion(
  database: DatabaseService,
  resolver: Resolver | null,
): Promise<ResolvedImage> {
  const pinned = pinnedVersion(database.image);
  if (pinned) return { version: pinned, dataDirectory: null };
  if (!resolver) {
    throw new Error(
      "the tag does not name a release series, and --offline is set",
    );
  }
  return resolver(database.image, database.engine);
}

/** Pinned versions in an older compose file. A floating tag says nothing about the past. */
export function baselineFromCompose(
  compose: ComposeFile,
): Map<string, Baseline> {
  const baselines = new Map<string, Baseline>();
  for (const { service, image, engine } of findDatabases(compose).databases) {
    const version = pinnedVersion(image);
    if (version) baselines.set(service.name, { engine, version });
  }
  return baselines;
}

export function baselineFromRecord(
  record: ServiceRecord,
): Map<string, Baseline> {
  return new Map(record);
}

/** The same image with a tag that names the series it is in today. */
function pinStep(
  engine: Engine,
  version: Version,
  image: ImageReference,
  reference: string,
): string {
  if (!image.repository.endsWith("/postgres") && engine === "postgres") {
    return "Use a tag that names the PostgreSQL major version";
  }
  const name = reference.replace(/:[^/:]*$/, "");
  return `Pin the release series, for example ${name}:${formatVersion(series(engine, version))}`;
}

export async function check(
  compose: ComposeFile,
  baselines: ReadonlyMap<string, Baseline>,
  resolver: Resolver | null,
): Promise<Report> {
  const { databases, unreadable } = findDatabases(compose);
  const findings: Finding[] = [];
  const add = (
    service: string,
    kind: FindingKind,
    message: string,
    extra: Partial<Pick<Finding, "inPlace" | "via" | "steps" | "rules">> = {},
  ) => {
    findings.push({
      service,
      kind,
      severity: SEVERITIES[kind],
      message,
      via: [],
      steps: [],
      rules: [],
      ...extra,
    });
  };

  for (const { name, image, unset } of unreadable) {
    add(
      name,
      "unresolved",
      unset.length > 0
        ? `the image depends on ${[...new Set(unset)].join(", ")}, which is not set`
        : `"${image}" is not a valid image reference`,
    );
  }

  const resolved = await Promise.all(
    databases.map(async (database) => {
      try {
        return await resolveVersion(database, resolver);
      } catch (error) {
        return error instanceof Error ? error : new Error(String(error));
      }
    }),
  );

  const services: CheckedService[] = [];
  databases.forEach(({ service, image, engine }, i) => {
    const { name } = service;
    const target = resolved[i] as ResolvedImage | Error;
    const baseline = baselines.get(name) ?? null;
    const label = ENGINE_NAMES[engine];
    const to = target instanceof Error ? null : target.version;
    services.push({
      name,
      engine,
      image: service.image ?? "",
      from: baseline?.version ?? null,
      to,
    });

    if (target instanceof Error) {
      add(
        name,
        "unresolved",
        `cannot tell which ${label} version ${service.image} is: ${target.message}`,
      );
      return;
    }
    const { version } = target;
    if (!pinsSeries(engine, version)) {
      add(
        name,
        "unresolved",
        `the image only says ${label} ${formatVersion(version)}, which does not name a release series`,
      );
      return;
    }

    if (baseline?.engine && baseline.engine !== engine) {
      add(
        name,
        "unresolved",
        `it ran ${ENGINE_NAMES[baseline.engine]} before and the image is ${label}; pullsafe has no rule for moving data between engines`,
      );
    } else if (baseline && !pinsSeries(engine, baseline.version)) {
      add(
        name,
        "unresolved",
        `the previous version ${formatVersion(baseline.version)} does not name a ${label} release series`,
      );
    } else if (baseline) {
      const change = assessChange(engine, baseline.version, version);
      if (change) {
        const { kind, reason, ...extra } = change;
        const verb = kind === "downgrade" ? "goes back" : "jumps";
        add(
          name,
          kind,
          `${label} ${verb} from ${formatVersion(baseline.version)} to ${formatVersion(version)}. ${reason}.`,
          extra,
        );
      }
    } else {
      add(
        name,
        "no-baseline",
        "no earlier version is known, so a jump cannot be detected",
        {
          steps: [
            "Run pullsafe record while the current version is running, or pass --from",
          ],
        },
      );
    }

    if (engine === "postgres" && service.mountsKnown) {
      const directory = normalisePath(
        service.environment.get("PGDATA") ||
          target.dataDirectory ||
          defaultPostgresDataDirectory(version),
      );
      const problem = checkPostgresDataPath(version, directory, service.mounts);
      if (problem) {
        const { kind, message, steps, rules } = problem;
        add(name, kind, message, { steps, rules });
      }
    }

    if (isFloating(image)) {
      add(
        name,
        "floating-tag",
        `${service.image} is ${label} ${formatVersion(version)} today and can move to another release series`,
        { steps: [pinStep(engine, version, image, service.image ?? "")] },
      );
    }
  });

  const order: Record<Severity, number> = {
    error: 0,
    incomplete: 1,
    warning: 2,
  };
  findings.sort((a, b) => order[a.severity] - order[b.severity]);
  return {
    services,
    findings,
    notes: compose.notes,
  };
}
