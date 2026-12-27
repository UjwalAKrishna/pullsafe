import assert from "node:assert/strict";
import { test } from "node:test";
import {
  detectEngine,
  type ImageReference,
  isFloating,
  parseImage,
  pinnedVersion,
} from "../src/images.ts";
import { parseVersion } from "../src/version.ts";

const image = (text: string): ImageReference => {
  const parsed = parseImage(text);
  assert.ok(parsed, text);
  return parsed;
};
const DIGEST = `sha256:${"a".repeat(64)}`;

test("image references are split like Docker does", () => {
  const cases: [string, string, string, string | null, string | null][] = [
    ["postgres", "docker.io", "library/postgres", "latest", null],
    ["docker.io/postgres:17", "docker.io", "library/postgres", "17", null],
    [
      "index.docker.io/library/mysql:8",
      "docker.io",
      "library/mysql",
      "8",
      null,
    ],
    [
      "localhost:5000/library/redis",
      "localhost:5000",
      "library/redis",
      "latest",
      null,
    ],
    ["ghcr.io/a/b/c:v1", "ghcr.io", "a/b/c", "v1", null],
    [`mongo:8.0@${DIGEST}`, "docker.io", "library/mongo", "8.0", DIGEST],
    [`mongo@${DIGEST}`, "docker.io", "library/mongo", null, DIGEST],
  ];
  for (const [text, registry, repository, tag, digest] of cases) {
    assert.deepEqual(image(text), { registry, repository, tag, digest }, text);
  }
});

test("invalid references are refused", () => {
  for (const text of [
    "",
    "postgres:",
    "/postgres",
    "Post gres",
    "a@sha256:12",
    "UPPER/x",
  ]) {
    assert.equal(parseImage(text), null, text);
  }
});

test("only known database images are detected", () => {
  const cases: [string, string | null][] = [
    ["postgres:17", "postgres"],
    ["public.ecr.aws/docker/library/postgres:17", "postgres"],
    ["postgis/postgis:17-3.5", "postgres"],
    ["pgvector/pgvector:pg17", "postgres"],
    ["timescale/timescaledb:latest-pg16", "postgres"],
    ["mysql", "mysql"],
    ["mariadb", "mariadb"],
    ["mongo", "mongodb"],
    ["redis", "redis"],
    ["elasticsearch:9.6.0", "elasticsearch"],
    ["docker.elastic.co/elasticsearch/elasticsearch:9.6.0", "elasticsearch"],
    ["example/postgres:17", null],
    ["postgres-exporter", null],
    ["mongo-express", null],
  ];
  for (const [text, engine] of cases) {
    assert.equal(detectEngine(image(text)), engine, text);
  }
});

test("a tag pins a version only when it names the release series", () => {
  const cases: [string, number[] | null][] = [
    ["postgres:17", [17]],
    ["postgres:17.6-alpine3.23", [17, 6]],
    ["postgres:9.6", [9, 6]],
    ["postgres:9", null],
    ["postgres:latest", null],
    ["postgres:alpine3.23", null],
    ["postgres:19beta1", null],
    ["postgis/postgis:17-3.5", [17]],
    ["pgvector/pgvector:0.8.1-pg17-trixie", [17]],
    ["pgvector/pgvector:latest", null],
    ["timescale/timescaledb:latest-pg16", [16]],
    ["timescale/timescaledb:2.17.2-pg16.4", [16]],
    ["mysql:8", null],
    ["mysql:8.4-oracle", [8, 4]],
    ["mysql:lts", null],
    ["mariadb:11", null],
    ["mariadb:11.8", [11, 8]],
    ["mongo:8", null],
    ["mongo:8.0-noble", [8, 0]],
    ["redis:7", [7]],
    ["redis:alpine", null],
    ["elasticsearch:9.6.0", [9, 6, 0]],
    [`postgres:17@${DIGEST}`, null],
  ];
  for (const [text, version] of cases) {
    assert.deepEqual(pinnedVersion(image(text)), version, text);
  }
});

test("a digest never floats", () => {
  assert.equal(isFloating(image("postgres:latest")), true);
  assert.equal(isFloating(image(`postgres:latest@${DIGEST}`)), false);
  assert.equal(isFloating(image("postgres:17")), false);
});

test("versions are read from the front of package versions", () => {
  assert.deepEqual(parseVersion("18.7-1.pgdg13+5"), [18, 7]);
  assert.deepEqual(parseVersion("13.1.2+maria~ubu2604"), [13, 1, 2]);
  assert.deepEqual(parseVersion("26.10.0.1-1.el9"), [26, 10, 0, 1]);
  assert.equal(parseVersion("innovation"), null);
  assert.equal(parseVersion(""), null);
});
