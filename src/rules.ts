import {
  compareVersions,
  type Engine,
  formatVersion,
  series,
  type Version,
} from "./version.ts";

export interface Rule {
  engine: Engine;
  applies: string;
  summary: string;
  source: string;
}

const DOCKER_POSTGRES =
  "https://github.com/docker-library/docs/blob/master/postgres/content.md#pgdata";
const MONGO_VERSIONS =
  "https://www.mongodb.com/docs/mongodb-versions/#std-label-versions-and-upgrade-paths";
const mongoUpgrade = (version: string): string =>
  `https://www.mongodb.com/docs/manual/release-notes/${version}-upgrade-standalone/`;

/**
 * Every rule restates one thing the linked official page says. The pages were read on
 * 2026-12-28. Do not add a rule without a source that has been opened and says so.
 */
export const RULES = {
  "postgres-major": {
    engine: "postgres",
    applies: "any change of major version",
    summary:
      "The storage format can change between major versions, and a server refuses a data directory of an incompatible version. Move the data with pg_upgrade or with pg_dumpall and a restore.",
    source: "https://www.postgresql.org/docs/current/upgrading.html",
  },
  "postgres-18-path": {
    engine: "postgres",
    applies: "image 18 and later",
    summary:
      "The image keeps data in /var/lib/postgresql/<major>/docker and declares its volume at /var/lib/postgresql. Mounts should target the new location.",
    source: DOCKER_POSTGRES,
  },
  "postgres-18-refuses-old-mount": {
    engine: "postgres",
    applies: "image 18 and later",
    summary:
      "With no database in the new location, but old data or a mount at /var/lib/postgresql/data, the entrypoint prints an error and stops.",
    source:
      "https://github.com/docker-library/postgres/blob/master/docker-entrypoint.sh",
  },
  "postgres-17-path": {
    engine: "postgres",
    applies: "image 17 and earlier",
    summary:
      "Data must be mounted at /var/lib/postgresql/data. A mount at /var/lib/postgresql does not persist the database when the container is re-created.",
    source: DOCKER_POSTGRES,
  },
  "mysql-path": {
    engine: "mysql",
    applies: "5.7 and later",
    summary:
      "An LTS or bugfix series can be upgraded in place to the next LTS series, or to an Innovation release before it. A series cannot be skipped.",
    source: "https://dev.mysql.com/doc/refman/9.7/en/upgrade-paths.html",
  },
  "mysql-57-80": {
    engine: "mysql",
    applies: "5.7 to 8.0",
    summary:
      "Upgrade from 5.7 to 8.0 is supported. Skipping versions, for example 5.6 to 8.0, is not.",
    source: "https://dev.mysql.com/doc/refman/8.0/en/upgrade-paths.html",
  },
  "mysql-calver": {
    engine: "mysql",
    applies: "26.7 and later",
    summary:
      "Calendar-versioned releases can be entered only from 9.7 LTS. Other series must be upgraded to 9.7 first.",
    source: "https://dev.mysql.com/doc/refman/26.10/en/upgrade-paths.html",
  },
  "mysql-downgrade": {
    engine: "mysql",
    applies: "to an earlier series",
    summary:
      "An in-place downgrade is supported only within an LTS series. To an earlier series it needs a logical dump and load or replication, and only for rollback.",
    source: "https://dev.mysql.com/doc/refman/8.4/en/downgrading.html",
  },
  "mariadb-upgrade": {
    engine: "mariadb",
    applies: "any later series",
    summary:
      "Run mariadb-upgrade after moving to another major release. The server never does it itself.",
    source:
      "https://mariadb.com/docs/server/clients-and-utilities/deployment-tools/mariadb-upgrade",
  },
  "mariadb-image": {
    engine: "mariadb",
    applies: "official image",
    summary:
      "The image runs mariadb-upgrade at start only when MARIADB_AUTO_UPGRADE is set.",
    source:
      "https://github.com/docker-library/docs/blob/master/mariadb/content.md#mariadb_auto_upgrade",
  },
  "mariadb-downgrade": {
    engine: "mariadb",
    applies: "to an earlier series",
    summary:
      "Downgrading is not officially supported. Restore a backup taken before the upgrade.",
    source:
      "https://mariadb.com/docs/server/server-management/install-and-upgrade-mariadb/downgrading-between-major-versions-of-mariadb",
  },
  "mongodb-7": {
    engine: "mongodb",
    applies: "to 7.0",
    summary:
      "The deployment must be running 6.0 with featureCompatibilityVersion 6.0. Earlier versions must go through each major version.",
    source: mongoUpgrade("7.0"),
  },
  "mongodb-8": {
    engine: "mongodb",
    applies: "to 8.0",
    summary:
      "The deployment must be running 7.0 with featureCompatibilityVersion 7.0. Earlier versions must go through each major version.",
    source: mongoUpgrade("8.0"),
  },
  "mongodb-8.3": {
    engine: "mongodb",
    applies: "to 8.3",
    summary:
      "The deployment must be running 8.0. From another minor version, go through each minor version in turn.",
    source: mongoUpgrade("8.3"),
  },
  "mongodb-9": {
    engine: "mongodb",
    applies: "to 9.0",
    summary:
      "The deployment must be running 8.0 or 8.3. Earlier versions must go through each major version.",
    source: mongoUpgrade("9.0"),
  },
  "mongodb-minor": {
    engine: "mongodb",
    applies: "minor versions before 9.0",
    summary:
      "Minor releases cannot be skipped. Each step needs a new binary and then a raised featureCompatibilityVersion.",
    source: MONGO_VERSIONS,
  },
  "mongodb-downgrade": {
    engine: "mongodb",
    applies: "to an earlier version",
    summary:
      "Downgrades are supported only between adjacent versions, and only if featureCompatibilityVersion was not raised.",
    source: MONGO_VERSIONS,
  },
  "redis-8": {
    engine: "redis",
    applies: "to 8",
    summary:
      "The supported paths to Redis 8 start from Redis 7.x or Redis Stack 7.2 or 7.4. Save a snapshot and copy the data directory first.",
    source:
      "https://redis.io/docs/latest/operate/oss_and_stack/install/upgrade/standalone/",
  },
  "redis-downgrade": {
    engine: "redis",
    applies: "to an earlier major version",
    summary:
      "A server refuses an RDB file whose format version is newer than its own.",
    source: "https://github.com/redis/redis/blob/7.2/src/rdb.c",
  },
  "elasticsearch-8": {
    engine: "elasticsearch",
    applies: "7.x to 8.x",
    summary: "From 7.16 or earlier, upgrade to 7.17 first.",
    source:
      "https://www.elastic.co/guide/en/elasticsearch/reference/8.19/setup-upgrade.html",
  },
  "elasticsearch-9": {
    engine: "elasticsearch",
    applies: "8.x to 9.x",
    summary:
      "9.0 can be reached only from 8.18, and 9.1 or later only from 8.19. From 7.17 upgrade to 8.19 first.",
    source: "https://www.elastic.co/docs/deploy-manage/upgrade",
  },
  "elasticsearch-downgrade": {
    engine: "elasticsearch",
    applies: "to any earlier version",
    summary:
      "Nodes cannot be downgraded after an upgrade has started. Restore a snapshot taken before it.",
    source:
      "https://www.elastic.co/docs/deploy-manage/upgrade/prepare-to-upgrade",
  },
} as const satisfies Record<string, Rule>;

export type RuleId = keyof typeof RULES;

export interface Assessment {
  kind: "version-jump" | "downgrade";
  /** true: documented in place; false: not possible or not supported; null: no confirmed rule. */
  inPlace: boolean | null;
  reason: string;
  /** Series to stop at between the running version and the target, for example ["8.0"]. */
  via: readonly string[];
  steps: readonly string[];
  rules: readonly RuleId[];
}

type Verdict = Omit<Assessment, "kind">;

const text = formatVersion;

function noRule(steps: string): Verdict {
  return {
    inPlace: null,
    reason:
      "This changes the release series, and pullsafe has no confirmed rule for this step",
    via: [],
    steps: [
      steps,
      "Read the vendor's release notes for each series in between",
    ],
    rules: [],
  };
}

const BACK_UP = "Back up the data before the pull";

/** Compares what is running with what a pull would bring. Null means nothing to report. */
export function assessChange(
  engine: Engine,
  from: Version,
  to: Version,
): Assessment | null {
  if (engine === "elasticsearch") {
    // Elasticsearch does not allow going back even one patch release.
    if (compareVersions(to, from) < 0) {
      return { kind: "downgrade", ...downgrade(engine) };
    }
  }
  const order = compareVersions(series(engine, to), series(engine, from));
  if (order === 0) return null;
  if (order < 0) return { kind: "downgrade", ...downgrade(engine) };
  return { kind: "version-jump", ...upgrade(engine, from, to) };
}

function downgrade(engine: Engine): Verdict {
  const verdict = (reason: string, step: string, rule: RuleId): Verdict => ({
    inPlace: false,
    reason,
    via: [],
    steps: [step],
    rules: [rule],
  });
  const keep = "Keep the tag on the running version";
  switch (engine) {
    case "postgres":
      return verdict(
        "PostgreSQL refuses a data directory written by another major version",
        `${keep}, or dump from the running server and restore into the older one`,
        "postgres-major",
      );
    case "mysql":
      return verdict(
        "MySQL supports an in-place downgrade only within an LTS series",
        `${keep}, or use a logical dump and load`,
        "mysql-downgrade",
      );
    case "mariadb":
      return verdict(
        "MariaDB does not support downgrading",
        `${keep}, or restore a backup taken before the upgrade`,
        "mariadb-downgrade",
      );
    case "mongodb":
      return verdict(
        "MongoDB allows a downgrade only to the adjacent version, and only if featureCompatibilityVersion was not raised",
        `${keep}, or follow the downgrade procedure for the version you run`,
        "mongodb-downgrade",
      );
    case "redis":
      return verdict(
        "An older Redis refuses an RDB file written in a newer format",
        `${keep}, or restore an RDB file saved by the older version`,
        "redis-downgrade",
      );
    case "elasticsearch":
      return verdict(
        "Elasticsearch nodes cannot be downgraded",
        `${keep}, or restore a snapshot taken before the upgrade`,
        "elasticsearch-downgrade",
      );
  }
}

function upgrade(engine: Engine, from: Version, to: Version): Verdict {
  switch (engine) {
    case "postgres":
      return {
        inPlace: false,
        reason:
          "PostgreSQL refuses a data directory written by another major version",
        via: [],
        steps: [
          `Keep the tag on ${text(series(engine, from))} until the data is moved`,
          `Dump with pg_dumpall, start ${text(series(engine, to))} on an empty volume and restore, or run pg_upgrade`,
        ],
        rules: ["postgres-major"],
      };
    case "mysql":
      return upgradeMysql(from, to);
    case "mariadb":
      return {
        inPlace: true,
        reason:
          "The data directory is upgraded in place, and going back is not supported",
        via: [],
        steps: [
          BACK_UP,
          "Run mariadb-upgrade after the new server starts, or set MARIADB_AUTO_UPGRADE=1 on the service",
        ],
        rules: ["mariadb-upgrade", "mariadb-image", "mariadb-downgrade"],
      };
    case "mongodb":
      return upgradeMongo(from, to);
    case "redis":
      return upgradeRedis(from, to);
    case "elasticsearch":
      return upgradeElasticsearch(from, to);
  }
}

/** LTS and bugfix series in order. An Innovation release belongs to the one before it. */
const MYSQL_LTS: readonly Version[] = [
  [5, 7],
  [8, 0],
  [8, 4],
  [9, 7],
];

function upgradeMysql(from: Version, to: Version): Verdict {
  const anchor = (version: Version) =>
    MYSQL_LTS.findLastIndex((lts) => compareVersions(lts, version) <= 0);
  const isLts = (version: Version) =>
    MYSQL_LTS.some((lts) => compareVersions(lts, version) === 0);
  const start = anchor(from);
  const end = anchor(to);
  const last = MYSQL_LTS.length - 1;
  // The next LTS after 9.7 is not released, so nothing is known beyond the first
  // calendar-versioned lineage. The manual's own example ends it at 28.4.
  if (start < 0 || compareVersions(to, [28, 4]) > 0) {
    if (start < 0 && end > 0) {
      return {
        inPlace: false,
        reason: "MySQL does not support upgrades that skip a release series",
        via: MYSQL_LTS.slice(0, isLts(to) ? end : end + 1).map(text),
        steps: ["Back up, then upgrade to each listed series in turn"],
        rules: ["mysql-57-80"],
      };
    }
    return noRule(BACK_UP);
  }
  const rules: RuleId[] = ["mysql-path"];
  if (start === 0) rules.push("mysql-57-80");
  if (end === last && !isLts(to)) rules.push("mysql-calver");
  // Allowed: a later release behind the same LTS, or the next LTS itself.
  if (end === start || (end === start + 1 && isLts(to))) {
    return {
      inPlace: true,
      reason:
        "MySQL upgrades the data directory in place, and an in-place way back is not supported",
      via: [],
      steps: [
        "Back up, and run the MySQL Shell upgrade checker against the running server",
        `Then pull ${text(series("mysql", to))}`,
      ],
      rules: [...rules, "mysql-downgrade"],
    };
  }
  const via = MYSQL_LTS.slice(start + 1, isLts(to) ? end : end + 1).map(text);
  return {
    inPlace: false,
    reason: "MySQL does not support upgrades that skip a release series",
    via,
    steps: ["Back up, then upgrade to each listed series in turn"],
    rules,
  };
}

function upgradeMongo(from: Version, to: Version): Verdict {
  const [fromMajor = 0, fromMinor = 0] = from;
  const [toMajor = 0, toMinor = 0] = to;
  // 5.0 is the oldest version the opened pages name; 9.0 is the newest.
  if (
    fromMajor < 5 ||
    toMajor < 7 ||
    toMajor > 9 ||
    (toMajor === 9 && toMinor > 0) ||
    (toMajor === 7 && toMinor > 0) ||
    (toMajor === 8 && toMinor > 3) ||
    // The pages do not say whether 8.0 may go straight to 8.1 or 8.2.
    (fromMajor === 8 && fromMinor === 0 && (toMinor === 1 || toMinor === 2))
  ) {
    return noRule(BACK_UP);
  }
  const rules: RuleId[] = [];
  if (toMajor === 7) rules.push("mongodb-7");
  if (toMajor === 8 && fromMajor < 8) rules.push("mongodb-8");
  if (toMajor === 8 && toMinor === 3) rules.push("mongodb-8.3");
  if (toMajor === 9) rules.push("mongodb-9");

  const via: string[] = [];
  if (fromMajor < toMajor) {
    if (fromMinor > 0 && !(fromMajor === 8 && fromMinor === 3)) {
      // From a minor release: go through the remaining minors, or back to X.0.
      if (fromMajor !== 8) return noRule(BACK_UP);
      for (let minor = fromMinor + 1; minor <= 3; minor++)
        via.push(`8.${minor}`);
      rules.push("mongodb-minor");
    }
    for (let major = fromMajor + 1; major < toMajor; major++)
      via.push(`${major}.0`);
    if (toMinor > 0) via.push(`${toMajor}.0`);
  } else if (fromMinor > 0) {
    for (let minor = fromMinor + 1; minor < toMinor; minor++) {
      via.push(`${toMajor}.${minor}`);
    }
    rules.push("mongodb-minor");
  }
  const fcv =
    "Before each step, check that featureCompatibilityVersion matches the running version";
  if (via.length > 0) {
    return {
      inPlace: false,
      reason: "MongoDB cannot skip a release series",
      via,
      steps: [BACK_UP, "Upgrade to each listed version in turn", fcv],
      rules,
    };
  }
  return {
    inPlace: true,
    reason:
      "MongoDB requires featureCompatibilityVersion to match the running version before this upgrade",
    via,
    steps: [
      BACK_UP,
      fcv,
      `After the upgrade works, raise it to "${text(to.slice(0, 2))}"; downgrading is restricted after that`,
    ],
    rules: [...rules, "mongodb-downgrade"],
  };
}

function upgradeRedis(from: Version, to: Version): Verdict {
  const snapshot =
    "Run redis-cli SAVE and copy the data directory before the pull";
  if (to[0] !== 8) return noRule(snapshot);
  if (from[0] === 7) {
    return {
      inPlace: true,
      reason:
        "Redis 8 loads data from Redis 7, but an older server refuses files in the newer format",
      via: [],
      steps: [snapshot],
      rules: ["redis-8", "redis-downgrade"],
    };
  }
  return {
    inPlace: false,
    reason: "The documented upgrade paths to Redis 8 start from Redis 7.x",
    via: ["7"],
    steps: [snapshot, "Upgrade to Redis 7 first, then to 8"],
    rules: ["redis-8"],
  };
}

function upgradeElasticsearch(from: Version, to: Version): Verdict {
  const [fromMajor = 0, fromMinor] = from;
  const [toMajor = 0, toMinor] = to;
  if (fromMajor < 7 || toMajor > 9 || toMajor < 8) {
    return noRule("Take a snapshot before the pull");
  }
  if (toMajor === 9 && toMinor === 0 && fromMajor === 8 && fromMinor === 19) {
    return {
      inPlace: false,
      reason: "Elasticsearch 9.0 can be reached only from 8.18",
      via: [],
      steps: ["Move from 8.19 to 9.1 or later instead"],
      rules: ["elasticsearch-9"],
    };
  }
  const via: string[] = [];
  if (fromMajor === 7 && fromMinor !== 17) via.push("7.17");
  if (toMajor === 9) {
    const needed = toMinor === 0 ? 18 : 19;
    if (fromMajor === 7 || fromMinor !== needed) via.push(`8.${needed}`);
  }
  const rules: RuleId[] = [];
  if (fromMajor === 7) rules.push("elasticsearch-8");
  if (toMajor === 9) rules.push("elasticsearch-9");
  if (via.length > 0) {
    return {
      inPlace: false,
      reason:
        "Elasticsearch supports this upgrade only from a specific earlier version",
      via,
      steps: [
        "Take a snapshot, then upgrade to each listed version in turn",
        "Resolve what the Upgrade Assistant reports before each major step",
      ],
      rules,
    };
  }
  return {
    inPlace: true,
    reason:
      "The upgrade is supported, and nodes cannot be downgraded afterwards",
    via,
    steps: [
      "Take a snapshot",
      "Resolve what the Upgrade Assistant reports before the pull",
    ],
    rules: [...rules, "elasticsearch-downgrade"],
  };
}

export interface DataPathProblem {
  kind: "data-path" | "data-not-mounted";
  message: string;
  steps: readonly string[];
  rules: readonly RuleId[];
}

const OLD_MOUNT = "/var/lib/postgresql/data";
const NEW_MOUNT = "/var/lib/postgresql";

export function defaultPostgresDataDirectory(version: Version): string {
  const major = version[0] ?? 0;
  return major >= 18 ? `${NEW_MOUNT}/${major}/docker` : OLD_MOUNT;
}

function contains(directory: string, path: string): boolean {
  return (
    directory === "/" || path === directory || path.startsWith(`${directory}/`)
  );
}

/** Checks that a mount covers the directory in which this PostgreSQL image keeps its data. */
export function checkPostgresDataPath(
  version: Version,
  dataDirectory: string,
  mounts: readonly string[],
): DataPathProblem | null {
  const modern = (version[0] ?? 0) >= 18;
  const declaredVolume = modern ? NEW_MOUNT : OLD_MOUNT;
  const pathRule: RuleId = modern ? "postgres-18-path" : "postgres-17-path";
  const closest = mounts
    .filter((mount) => contains(mount, dataDirectory))
    .sort((a, b) => b.length - a.length)[0];

  if (closest !== undefined) {
    // A mount above the volume the image declares does not hold the data: Docker puts an
    // anonymous volume at the declared path, on top of it.
    const shadowed =
      contains(declaredVolume, dataDirectory) &&
      closest !== declaredVolume &&
      contains(closest, declaredVolume);
    if (!shadowed) return null;
    return {
      kind: "data-path",
      message: `the volume is mounted at ${closest}, but this image keeps its data in an anonymous volume at ${declaredVolume}, which is not reused when the container is re-created`,
      steps: [
        `Back up the running database before anything re-creates the container, then mount the volume at ${declaredVolume}`,
      ],
      rules: [pathRule],
    };
  }
  if (modern && mounts.includes(OLD_MOUNT)) {
    return {
      kind: "data-path",
      message: `the volume is mounted at ${OLD_MOUNT}, but this image keeps its data in ${dataDirectory}`,
      steps: [
        `Mount the volume at ${NEW_MOUNT} once the data has been moved to the new layout`,
      ],
      rules: ["postgres-18-path", "postgres-18-refuses-old-mount"],
    };
  }
  return {
    kind: "data-not-mounted",
    message: `no volume covers ${dataDirectory}, so the data is lost when the container is re-created without its anonymous volume`,
    steps: [`Mount a named volume at ${declaredVolume}`],
    rules: [pathRule],
  };
}
