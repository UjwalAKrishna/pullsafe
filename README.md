<img src="assets/logo.svg" alt="" width="240">

# pullsafe

Run it before `docker compose pull`. It warns when a database image would jump to a new major version, or keep its data somewhere your volume is not mounted, and links the vendor's documented upgrade path.

[![CI](https://img.shields.io/github/actions/workflow/status/UjwalAKrishna/pullsafe/ci.yml?branch=main&label=CI)](https://github.com/UjwalAKrishna/pullsafe/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/pullsafe)](https://www.npmjs.com/package/pullsafe)
[![licence: MIT](https://img.shields.io/badge/licence-MIT-green)](LICENSE)

```sh
npx pullsafe
```

[![pullsafe reporting a PostgreSQL jump from 17 to 18 and an unused volume mount](assets/demo.gif)](assets/demo.mp4)

Website: <https://pullsafe-cli.pages.dev>

## Quick start

Needs Node.js 22 or later. No Docker daemon is needed for a check.

1. While your stack runs as it is now, record what it runs:

   ```sh
   docker inspect $(docker compose ps -q) | npx pullsafe record --inspect -
   ```

   This writes `.pullsafe.json` with service names, image names and versions, and nothing else from the containers. Commit it with the compose file.

2. Before every pull:

   ```sh
   npx pullsafe && docker compose pull
   ```

3. After you have upgraded a database on purpose, repeat step 1.

Without a record, pullsafe still checks the PostgreSQL data path and points out tags that can move. You can also name the running version directly: `npx pullsafe --from db=16.4`.

To try it on a sample in this repository:

```sh
git clone https://github.com/UjwalAKrishna/pullsafe.git
cd pullsafe
npm ci
node dist/cli.js examples/jump/compose.yaml
```

```text
SERVICE   IMAGE               ENGINE      NOW     PULL
db        postgres:18-alpine  PostgreSQL  17.6    18
orders    mongo:8.0           MongoDB     6.0.20  8.0
sessions  redis:7-alpine      Redis       7.4.5   7

✗ db  version-jump
  PostgreSQL jumps from 17.6 to 18. PostgreSQL refuses a data directory written by another major
  version.
  - Keep the tag on 17 until the data is moved
  - Dump with pg_dumpall, start 18 on an empty volume and restore, or run pg_upgrade
  https://www.postgresql.org/docs/current/upgrading.html

✗ db  data-path
  the volume is mounted at /var/lib/postgresql/data, but this image keeps its data in
  /var/lib/postgresql/18/docker
  - Mount the volume at /var/lib/postgresql once the data has been moved to the new layout
  https://github.com/docker-library/docs/blob/master/postgres/content.md#pgdata
  https://github.com/docker-library/postgres/blob/master/docker-entrypoint.sh

✗ orders  version-jump
  MongoDB jumps from 6.0.20 to 8.0. MongoDB cannot skip a release series.
  path: 6.0.20 -> 7.0 -> 8.0
  - Back up the data before the pull
  - Upgrade to each listed version in turn
  - Before each step, check that featureCompatibilityVersion matches the running version
  https://www.mongodb.com/docs/manual/release-notes/8.0-upgrade-standalone/

3 errors, 0 warnings in 3 database services
```

## What it finds

| Finding | Severity | Meaning |
| :-- | :-- | :-- |
| `version-jump` | error | The image is in a later release series than the running version |
| `downgrade` | error | The image is older than the running version in a way the engine does not support in place |
| `data-path` | error | The volume is mounted where this PostgreSQL image does not keep its data |
| `unresolved` | not checked | The version could not be determined, or the service changed to another engine |
| `floating-tag` | warning | The tag can move to another release series, for example `postgres:latest` or `mysql:8` |
| `no-baseline` | warning | No earlier version is known, so a jump cannot be detected |
| `data-not-mounted` | warning | No mount covers the PostgreSQL data directory |

A jump is an error even when the vendor supports it in place, because there is no simple way back. The text says which of the two it is, and `--json` has it as `inPlace`: `true`, `false`, or `null` when pullsafe has no confirmed rule for that step.

A release series is the major version for PostgreSQL, Redis and Elasticsearch, and the first two numbers for MySQL, MariaDB and MongoDB. Changes inside a series are not reported, except that Elasticsearch does not allow going back at all.

## Images it knows

- Docker official images `postgres`, `mysql`, `mariadb`, `mongo`, `redis` and `elasticsearch`, also under a `library/` path on a mirror such as `public.ecr.aws/docker/library/postgres`
- `docker.elastic.co/elasticsearch/elasticsearch`
- `postgis/postgis`, `pgvector/pgvector` and `timescale/timescaledb`, by their PostgreSQL version

Other images, including your own builds, are skipped.

## Where the versions come from

**What a pull would bring.** If the tag names the release series (`postgres:17`, `mysql:8.4-oracle`), the tag is enough and nothing is contacted. Otherwise pullsafe asks the image's registry for the manifest and the image configuration, without logging in, and reads the version the image states there. No image is downloaded. Docker Hub counts a manifest request as a pull towards the anonymous limit.

**What runs now**, in this order:

1. `--from service=version`
2. `--base old-compose.yaml`: tags in an older compose file, where they name a series
3. The record file

`pullsafe record` without `--inspect` records what the tags stand for at that moment. Use it only right after a pull and restart; a floating tag may have moved since your containers were created.

## Usage

```text
pullsafe [file|-] [flags]
pullsafe record [file|-] [--inspect <file|->]
pullsafe rules [--json]
```

`file` defaults to the first of `compose.yaml`, `compose.yml`, `docker-compose.yaml` and `docker-compose.yml`.

| Flag | Meaning |
| :-- | :-- |
| `--from <service=version>` | Version running now; repeatable |
| `--base <file>` | Older compose file to compare with |
| `--record <file>` | Record file (default `.pullsafe.json` next to the compose file) |
| `--inspect <file\|->` | With `record`: `docker inspect` output of the containers |
| `--env-file <file>` | Values for `${...}` (default `.env` next to the compose file). The shell environment wins. |
| `--offline` | Never contact a registry |
| `--strict` | Exit 1 on warnings too |
| `--json` | Print JSON and nothing else |
| `--no-color` | Disable colour. `NO_COLOR` does the same and wins over `FORCE_COLOR=1`. |
| `-h`, `--help`, `-v`, `--version` | Help and version |

If your setup uses several files, profiles, `include` or `extends`, let compose merge them first:

```sh
docker compose config | npx pullsafe -
```

### Exit codes

| Code | Meaning |
| :-- | :-- |
| `0` | Nothing blocks the pull. Warnings may be present unless `--strict` is set. |
| `1` | At least one error |
| `2` | Usage error, or a database version could not be determined, so the check is incomplete |

### In a pull request

To check a dependency update that changes the tags, compare with the compose file on the target branch:

```yaml
      - uses: actions/checkout@v7
        with:
          fetch-depth: 0
      - uses: actions/setup-node@v7
        with:
          node-version: 24
      - run: git show "origin/$GITHUB_BASE_REF:compose.yaml" > "$RUNNER_TEMP/base.yaml"
      - run: npx pullsafe --base "$RUNNER_TEMP/base.yaml"
```

### JSON output

```json
{
  "version": 1,
  "file": "compose.yaml",
  "summary": { "services": 3, "errors": 3, "warnings": 0, "unresolved": 0 },
  "services": [
    { "name": "db", "engine": "postgres", "image": "postgres:18-alpine", "from": "17.6", "to": "18" }
  ],
  "findings": [
    {
      "service": "orders",
      "kind": "version-jump",
      "severity": "error",
      "message": "MongoDB jumps from 6.0.20 to 8.0. MongoDB cannot skip a release series.",
      "via": ["7.0"],
      "steps": ["Back up the data before the pull", "..."],
      "rules": ["mongodb-8"],
      "inPlace": false,
      "sources": ["https://www.mongodb.com/docs/manual/release-notes/8.0-upgrade-standalone/"]
    }
  ],
  "notes": []
}
```

(Shortened. A finding that is not checked has the severity `incomplete`.)

## Rules and sources

Each rule restates one official page, read on 2026-12-28. `pullsafe rules` prints the same table.

| Rule | Engine | Applies to | What the source says |
| :-- | :-- | :-- | :-- |
| [`postgres-major`](https://www.postgresql.org/docs/current/upgrading.html) | PostgreSQL | any change of major version | The storage format can change between major versions, and a server refuses a data directory of an incompatible version. Move the data with pg_upgrade or with pg_dumpall and a restore. |
| [`postgres-18-path`](https://github.com/docker-library/docs/blob/master/postgres/content.md#pgdata) | PostgreSQL | image 18 and later | The image keeps data in /var/lib/postgresql/&lt;major>/docker and declares its volume at /var/lib/postgresql. Mounts should target the new location. |
| [`postgres-18-refuses-old-mount`](https://github.com/docker-library/postgres/blob/master/docker-entrypoint.sh) | PostgreSQL | image 18 and later | With no database in the new location, but old data or a mount at /var/lib/postgresql/data, the entrypoint prints an error and stops. |
| [`postgres-17-path`](https://github.com/docker-library/docs/blob/master/postgres/content.md#pgdata) | PostgreSQL | image 17 and earlier | Data must be mounted at /var/lib/postgresql/data. A mount at /var/lib/postgresql does not persist the database when the container is re-created. |
| [`mysql-path`](https://dev.mysql.com/doc/refman/9.7/en/upgrade-paths.html) | MySQL | 5.7 and later | An LTS or bugfix series can be upgraded in place to the next LTS series, or to an Innovation release before it. A series cannot be skipped. |
| [`mysql-57-80`](https://dev.mysql.com/doc/refman/8.0/en/upgrade-paths.html) | MySQL | 5.7 to 8.0 | Upgrade from 5.7 to 8.0 is supported. Skipping versions, for example 5.6 to 8.0, is not. |
| [`mysql-calver`](https://dev.mysql.com/doc/refman/26.10/en/upgrade-paths.html) | MySQL | 26.7 and later | Calendar-versioned releases can be entered only from 9.7 LTS. Other series must be upgraded to 9.7 first. |
| [`mysql-downgrade`](https://dev.mysql.com/doc/refman/8.4/en/downgrading.html) | MySQL | to an earlier series | An in-place downgrade is supported only within an LTS series. To an earlier series it needs a logical dump and load or replication, and only for rollback. |
| [`mariadb-upgrade`](https://mariadb.com/docs/server/clients-and-utilities/deployment-tools/mariadb-upgrade) | MariaDB | any later series | Run mariadb-upgrade after moving to another major release. The server never does it itself. |
| [`mariadb-image`](https://github.com/docker-library/docs/blob/master/mariadb/content.md#mariadb_auto_upgrade) | MariaDB | official image | The image runs mariadb-upgrade at start only when MARIADB_AUTO_UPGRADE is set. |
| [`mariadb-downgrade`](https://mariadb.com/docs/server/server-management/install-and-upgrade-mariadb/downgrading-between-major-versions-of-mariadb) | MariaDB | to an earlier series | Downgrading is not officially supported. Restore a backup taken before the upgrade. |
| [`mongodb-7`](https://www.mongodb.com/docs/manual/release-notes/7.0-upgrade-standalone/) | MongoDB | to 7.0 | The deployment must be running 6.0 with featureCompatibilityVersion 6.0. Earlier versions must go through each major version. |
| [`mongodb-8`](https://www.mongodb.com/docs/manual/release-notes/8.0-upgrade-standalone/) | MongoDB | to 8.0 | The deployment must be running 7.0 with featureCompatibilityVersion 7.0. Earlier versions must go through each major version. |
| [`mongodb-8.3`](https://www.mongodb.com/docs/manual/release-notes/8.3-upgrade-standalone/) | MongoDB | to 8.3 | The deployment must be running 8.0. From another minor version, go through each minor version in turn. |
| [`mongodb-9`](https://www.mongodb.com/docs/manual/release-notes/9.0-upgrade-standalone/) | MongoDB | to 9.0 | The deployment must be running 8.0 or 8.3. Earlier versions must go through each major version. |
| [`mongodb-minor`](https://www.mongodb.com/docs/mongodb-versions/#std-label-versions-and-upgrade-paths) | MongoDB | minor versions before 9.0 | Minor releases cannot be skipped. Each step needs a new binary and then a raised featureCompatibilityVersion. |
| [`mongodb-downgrade`](https://www.mongodb.com/docs/mongodb-versions/#std-label-versions-and-upgrade-paths) | MongoDB | to an earlier version | Downgrades are supported only between adjacent versions, and only if featureCompatibilityVersion was not raised. |
| [`redis-8`](https://redis.io/docs/latest/operate/oss_and_stack/install/upgrade/standalone/) | Redis | to 8 | The supported paths to Redis 8 start from Redis 7.x or Redis Stack 7.2 or 7.4. Save a snapshot and copy the data directory first. |
| [`redis-downgrade`](https://github.com/redis/redis/blob/7.2/src/rdb.c) | Redis | to an earlier major version | A server refuses an RDB file whose format version is newer than its own. |
| [`elasticsearch-8`](https://www.elastic.co/guide/en/elasticsearch/reference/8.19/setup-upgrade.html) | Elasticsearch | 7.x to 8.x | From 7.16 or earlier, upgrade to 7.17 first. |
| [`elasticsearch-9`](https://www.elastic.co/docs/deploy-manage/upgrade) | Elasticsearch | 8.x to 9.x | 9.0 can be reached only from 8.18, and 9.1 or later only from 8.19. From 7.17 upgrade to 8.19 first. |
| [`elasticsearch-downgrade`](https://www.elastic.co/docs/deploy-manage/upgrade/prepare-to-upgrade) | Elasticsearch | to any earlier version | Nodes cannot be downgraded after an upgrade has started. Restore a snapshot taken before it. |

Steps that no page above describes, such as Redis 6 to 7, are still reported as a jump, with the note that there is no confirmed rule.

## Limits

- It compares versions and mount paths. It does not look into your data, and does not check settings, extensions, client libraries or `featureCompatibilityVersion`.
- The data path check covers PostgreSQL only. `PGDATA` is read from `environment`, not from an `env_file`; `docker compose config` resolves those too.
- Private registries that need a login are not supported. Use a tag that names the series, or `--from` and a pinned tag.
- Images built from a Dockerfile are not followed to their base image.
- It never pulls, starts, stops or migrates anything.
- Rules can go out of date when a vendor changes a policy. Follow the link before you act, and have a backup you have restored once.

What is tested: the rules, the compose reader and the command run in CI on Linux, macOS and Windows against a local fake registry. CI also reads the real images from Docker Hub and docker.elastic.co, and starts real PostgreSQL 17 and 18 containers to confirm the recorded version, the refused mount, the refused data directory and the anonymous volume. The upgrade paths of the other engines are taken from their documentation and were not run against real servers.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) and the [code of conduct](CODE_OF_CONDUCT.md). A wrong or missing rule with a link to the official page is the most useful report. Security reports: [SECURITY.md](SECURITY.md).

## Licence

[MIT](LICENSE)
