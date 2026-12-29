# pullsafe: product specification

## 1. Problem
`image: postgres:latest` (or `mysql:8`) in a compose file means the next `docker compose pull` can move a database to a new
major version. The new server then refuses the old data directory, or upgrades it so that there is no way back. Since
PostgreSQL 18 the official image also keeps its data in a different directory, so a volume mounted at the old path is
unused.

One sharp problem: **before a pull, say which database services would jump a release series or lose their data path, and
what the vendor documents as the way to do it.**

## 2. Scope of the first version
- Read one compose file (path, auto-discovery or stdin). Work out the image, mounts and environment of each database service.
- Engines: PostgreSQL, MySQL, MariaDB, MongoDB, Redis, Elasticsearch official images, plus the PostgreSQL-based
  `postgis/postgis`, `pgvector/pgvector` and `timescale/timescaledb`.
- Work out the version each image reference stands for: from the tag when the tag pins the release series, otherwise from
  the image configuration in the registry (anonymous, read only).
- Compare with the previous version: `--from`, an older compose file (`--base`) or a record file written by
  `pullsafe record`.
- Check the PostgreSQL data path against the mounts.
- A rules table in which every rule names an official source.

Left out: pulling, starting or changing anything; talking to a Docker daemon; private registries with credentials; running
or generating a migration; `include` and `extends` (pipe `docker compose config` instead); images built from a Dockerfile;
Kubernetes; other databases; config or client compatibility between versions.

## 3. Stack
TypeScript compiled with `tsc` to ESM, Node 22 or later. One runtime dependency, `yaml` (ISC, no dependencies of its own):
compose files use anchors, merge keys and several quoting styles, and a hand-written parser would misread some of them.
HTTP is Node's `fetch`. Dev dependencies: `typescript`, `@types/node`, `@biomejs/biome`. Tests: `node:test`.

## 4. CLI
```
pullsafe [file|-]                      check a compose file
pullsafe record [file|-]               write the versions now in use to the record file
pullsafe rules                         print the rules table with sources
```
Without a file the first of `compose.yaml`, `compose.yml`, `docker-compose.yaml`, `docker-compose.yml` is used.

| Flag | Meaning |
| :-- | :-- |
| `--from <service=version>` | Version that is running now. Repeatable. Wins over `--base` and the record. |
| `--base <file>` | Older compose file to compare with |
| `--record <file>` | Record file, default `.pullsafe.json` next to the compose file |
| `--inspect <file or ->` | `record` only: read `docker inspect` JSON of the running containers |
| `--env-file <file>` | Variables for `${...}`, default `.env` next to the compose file |
| `--offline` | Never contact a registry |
| `--strict` | Exit 1 on warnings too |
| `--json` | Print JSON and nothing else |
| `--no-color`, `-h`, `-v` | Usual meaning. `NO_COLOR` and `FORCE_COLOR` are honoured. |

Exit codes: `0` nothing blocks the pull; `1` at least one error (or a warning with `--strict`); `2` usage or runtime error,
or a database service whose version could not be determined, so the check is incomplete. `1` wins over `2` for findings.

### Findings
| kind | severity | Meaning |
| :-- | :-- | :-- |
| `version-jump` | error | The image is in a later release series than the running version |
| `downgrade` | error | The image is older than the running version in a way the engine does not support in place |
| `data-path` | error | The volume is mounted where this PostgreSQL image does not keep its data |
| `unresolved` | incomplete | The version could not be determined, or the engine changed |
| `floating-tag` | warning | The tag does not pin the release series |
| `no-baseline` | warning | No previous version is known, so a jump cannot be detected |
| `data-not-mounted` | warning | No mount covers the PostgreSQL data directory |

A `version-jump` says whether the vendor documents an in-place upgrade (`inPlace: true`), forbids or does not support it
(`false`), or whether no rule was confirmed (`null`).

Release series: PostgreSQL and Redis by major version; MySQL, MariaDB and MongoDB by the first two numbers; Elasticsearch by
major version, with the minor needed for the upgrade path.

### JSON
`{ version, file, summary: { services, errors, warnings, unresolved }, services: [...], findings: [...] }`.

## 5. Files
```
src/cli.ts        arguments, exit codes, wiring
src/compose.ts    YAML, interpolation, mounts, environment
src/images.ts     image references, engine detection, version from a tag
src/registry.ts   anonymous registry client
src/version.ts    version parsing and comparison
src/rules.ts      rules table and upgrade logic, with sources
src/record.ts     record file and docker inspect input
src/check.ts      findings
src/report.ts     text and JSON output
```

## 6. Tests
Unit tests for each module; the registry client against a local fake that implements the token challenge, image indexes,
manifests and blobs, including 401, 404, 429, bad digests and timeouts; the CLI as a child process. In CI, additionally:
the real Docker Hub registry read-only, and a real PostgreSQL container on the Linux runner to check `record --inspect` and
the PostgreSQL 18 mount rule against the image itself.

## 7. Release and site
npm through `release.yml` on a `v*` tag; static site in `website/` for Cloudflare Pages project `pullsafe-cli` (`pullsafe.pages.dev` belongs to an unrelated project).
