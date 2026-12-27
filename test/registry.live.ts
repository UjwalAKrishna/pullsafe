/**
 * Reads real images from Docker Hub and docker.elastic.co. Run with "npm run test:live"; it is
 * not part of "npm test" because it needs the network and uses the anonymous pull allowance.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { detectEngine, parseImage } from "../src/images.ts";
import { RegistryClient } from "../src/registry.ts";
import { defaultPostgresDataDirectory } from "../src/rules.ts";

const client = new RegistryClient();

async function resolve(reference: string) {
  const image = parseImage(reference);
  const engine = image && detectEngine(image);
  assert.ok(image && engine, reference);
  return client.resolve(image, engine);
}

test("floating tags of the official images resolve to a version", async () => {
  // The lower bounds are what these tags stood for on 2026-12-28.
  const images: [string, number][] = [
    ["postgres:latest", 19],
    ["mysql:latest", 26],
    ["mariadb:latest", 13],
    ["mongo:latest", 9],
    ["redis:latest", 8],
  ];
  for (const [reference, major] of images) {
    const { version } = await resolve(reference);
    assert.ok(
      (version[0] ?? 0) >= major,
      `${reference} is ${version.join(".")}`,
    );
  }
});

test("both Elasticsearch repositories say their version", async () => {
  for (const repository of [
    "elasticsearch",
    "docker.elastic.co/elasticsearch/elasticsearch",
  ]) {
    const { version } = await resolve(`${repository}:9.5.9`);
    assert.deepEqual(version, [9, 5, 9], repository);
  }
});

test("the assumed PostgreSQL data directory matches the images", async () => {
  for (const reference of [
    "postgres:17",
    "postgres:18",
    "postgis/postgis:17-3.5",
    "pgvector/pgvector:pg17",
    "timescale/timescaledb:latest-pg16",
  ]) {
    const { version, dataDirectory } = await resolve(reference);
    assert.equal(
      dataDirectory,
      defaultPostgresDataDirectory(version),
      reference,
    );
  }
});
