import {
  type Engine,
  parseVersion,
  pinsSeries,
  type Version,
} from "./version.ts";

export interface ImageReference {
  registry: string;
  repository: string;
  tag: string | null;
  digest: string | null;
}

const DOCKER_HUB = "docker.io";

/** Parses an image reference the way Docker does. Returns null when it is not valid. */
export function parseImage(text: string): ImageReference | null {
  const match =
    /^(?<name>[^@\s]+?)(?::(?<tag>\w[\w.-]{0,127}))?(?:@(?<digest>sha256:[0-9a-f]{64}))?$/.exec(
      text,
    );
  const name = match?.groups?.name;
  if (!name) return null;

  const slash = name.indexOf("/");
  const first = slash < 0 ? "" : name.slice(0, slash);
  const hasRegistry = /[.:]/.test(first) || first === "localhost";
  let registry = hasRegistry ? first.toLowerCase() : DOCKER_HUB;
  if (registry === "index.docker.io") registry = DOCKER_HUB;
  let repository = hasRegistry ? name.slice(slash + 1) : name;
  if (registry === DOCKER_HUB && !repository.includes("/")) {
    repository = `library/${repository}`;
  }
  if (!/^[a-z0-9]+(?:[._/-]+[a-z0-9]+)*$/.test(repository)) return null;
  if (hasRegistry && !/^[a-z0-9.-]+(?::\d{1,5})?$/.test(registry)) return null;

  const digest = match?.groups?.digest ?? null;
  const tag = match?.groups?.tag ?? (digest ? null : "latest");
  return { registry, repository, tag, digest };
}

interface KnownImage {
  engine: Engine;
  repository: RegExp;
  /** Reads the database version from a tag, or returns null when the tag does not carry one. */
  tagVersion: (tag: string) => Version | null;
}

const leadingVersion = (tag: string): Version | null => {
  const version = /^(\d+(?:\.\d+)*)(?:-|$)/.exec(tag)?.[1];
  return version ? parseVersion(version) : null;
};
const pgSuffix = (tag: string): Version | null => {
  const version = /(?:^|-)pg(\d+)(?:\.\d+)*(?:-|$)/.exec(tag)?.[1];
  return version ? parseVersion(version) : null;
};

/** The official images, also when mirrored under a "library/" path on another registry. */
const official = (name: string): RegExp =>
  new RegExp(`(?:^|/)library/${name}$`);

const KNOWN: readonly KnownImage[] = [
  {
    engine: "postgres",
    repository: official("postgres"),
    tagVersion: leadingVersion,
  },
  {
    // The tag is <PostgreSQL major>-<PostGIS version>.
    engine: "postgres",
    repository: /^postgis\/postgis$/,
    tagVersion: leadingVersion,
  },
  {
    engine: "postgres",
    repository: /^(?:pgvector\/pgvector|timescale\/timescaledb)$/,
    tagVersion: pgSuffix,
  },
  {
    engine: "mysql",
    repository: official("mysql"),
    tagVersion: leadingVersion,
  },
  {
    engine: "mariadb",
    repository: official("mariadb"),
    tagVersion: leadingVersion,
  },
  {
    engine: "mongodb",
    repository: official("mongo"),
    tagVersion: leadingVersion,
  },
  {
    engine: "redis",
    repository: official("redis"),
    tagVersion: leadingVersion,
  },
  {
    engine: "elasticsearch",
    repository:
      /^(?:(?:.+\/)?library\/elasticsearch|elasticsearch\/elasticsearch)$/,
    tagVersion: leadingVersion,
  },
];

export function detectEngine(image: ImageReference): Engine | null {
  return known(image)?.engine ?? null;
}

function known(image: ImageReference): KnownImage | undefined {
  return KNOWN.find((entry) => entry.repository.test(image.repository));
}

/**
 * The version a tag promises, or null when the tag can move to another release series
 * (latest, alpine, mysql:8) or when a digest decides what is pulled.
 */
export function pinnedVersion(image: ImageReference): Version | null {
  const entry = known(image);
  if (!entry || image.tag === null || image.digest !== null) return null;
  const version = entry.tagVersion(image.tag);
  return version && pinsSeries(entry.engine, version) ? version : null;
}

/** True when a later pull of the same reference can land in another release series. */
export function isFloating(image: ImageReference): boolean {
  return image.digest === null && pinnedVersion(image) === null;
}
