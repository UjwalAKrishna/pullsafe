export type Engine =
  "postgres" | "mysql" | "mariadb" | "mongodb" | "redis" | "elasticsearch";

export const ENGINES: readonly Engine[] = [
  "postgres",
  "mysql",
  "mariadb",
  "mongodb",
  "redis",
  "elasticsearch",
];

export const ENGINE_NAMES: Record<Engine, string> = {
  postgres: "PostgreSQL",
  mysql: "MySQL",
  mariadb: "MariaDB",
  mongodb: "MongoDB",
  redis: "Redis",
  elasticsearch: "Elasticsearch",
};

/** A version as far as it is known: "17" is [17], "8.4.13" is [8, 4, 13]. */
export type Version = readonly number[];

/** Reads a leading dotted number. "18.7-1.pgdg13+5" gives [18, 7]. */
export function parseVersion(text: string): Version | null {
  const match = /^v?(\d{1,6}(?:\.\d{1,6}){0,3})(?![\d.])/.exec(text.trim());
  return match?.[1] ? match[1].split(".").map(Number) : null;
}

export function formatVersion(version: Version): string {
  return version.join(".");
}

/** Compares the parts both versions have, so "17" and "17.6" are equal. */
export function compareVersions(a: Version, b: Version): number {
  const length = Math.min(a.length, b.length);
  for (let i = 0; i < length; i++) {
    const difference = (a[i] ?? 0) - (b[i] ?? 0);
    if (difference !== 0) return Math.sign(difference);
  }
  return 0;
}

/** How many numbers name a release series, the unit whose data formats differ. */
export function seriesLength(engine: Engine, version: Version): number {
  switch (engine) {
    case "postgres":
      // Before PostgreSQL 10 the major version was the first two numbers, as in 9.6.
      return (version[0] ?? 0) < 10 ? 2 : 1;
    case "redis":
      return 1;
    default:
      // Elasticsearch jumps are between majors, but the allowed path depends on the minor.
      return 2;
  }
}

export function pinsSeries(engine: Engine, version: Version): boolean {
  return version.length >= seriesLength(engine, version);
}

/** The release series, for example 18, 9.6, 8.4 or, for Elasticsearch, 9. */
export function series(engine: Engine, version: Version): Version {
  const length = engine === "elasticsearch" ? 1 : seriesLength(engine, version);
  return version.slice(0, length);
}
