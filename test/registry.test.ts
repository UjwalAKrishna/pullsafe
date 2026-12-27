import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { type ImageReference, parseImage } from "../src/images.ts";
import { RegistryClient, readConfig } from "../src/registry.ts";
import { FakeRegistry } from "./fake-registry.ts";

const registry = new FakeRegistry(18960);
let digest = "";

const image = (path: string): ImageReference => {
  const parsed = parseImage(`${registry.host}/${path}`);
  assert.ok(parsed);
  return parsed;
};
const latest = image("library/postgres:latest");

before(async () => {
  digest = registry.addImage("library/postgres", "latest", {
    Env: [
      "PG_MAJOR=18",
      "PG_VERSION=18.7-1.pgdg13+5",
      "PGDATA=/var/lib/postgresql/18/docker",
    ],
  });
  registry.addImage("library/redis", "empty", {});
  await registry.start();
});
after(() => registry.stop());
beforeEach(() => {
  registry.requests.length = 0;
  registry.failWith = null;
  registry.tamperWithBlobs = false;
  registry.hang = false;
  registry.giveToken = true;
});

test("a tag is resolved through token, index, manifest and configuration", async () => {
  const resolved = await new RegistryClient().resolve(latest, "postgres");
  assert.deepEqual(resolved, {
    version: [18, 7],
    dataDirectory: "/var/lib/postgresql/18/docker",
  });
  assert.equal(registry.requests.filter((path) => path === "/token").length, 1);
  assert.ok(registry.requests.at(-1)?.includes("/blobs/sha256:"));
});

test("a digest is resolved without a tag", async () => {
  const pinned = image(`library/postgres@${digest}`);
  const resolved = await new RegistryClient().resolve(pinned, "postgres");
  assert.deepEqual(resolved.version, [18, 7]);
});

test("the same image is asked for once", async () => {
  const client = new RegistryClient();
  await Promise.all([
    client.resolve(latest, "postgres"),
    client.resolve(latest, "postgres"),
  ]);
  const manifests = registry.requests.filter((path) =>
    path.endsWith("/latest"),
  );
  assert.equal(manifests.length, 2); // the challenge and the answer
});

test("registry failures have a readable reason", async () => {
  const reject = async (reason: RegExp, target = latest, timeoutMs = 5000) => {
    const client = new RegistryClient({ timeoutMs });
    await assert.rejects(client.resolve(target, "postgres"), reason);
  };
  await reject(/no such tag/, image("library/postgres:nope"));
  registry.failWith = 429;
  await reject(/pull limit/);
  registry.failWith = 403;
  await reject(/private or does not exist/);
  registry.failWith = 502;
  await reject(/HTTP 502/);
  registry.failWith = null;
  registry.giveToken = false;
  await reject(/anonymous token/);
  registry.giveToken = true;
  registry.tamperWithBlobs = true;
  await reject(/does not match its digest/);
  registry.tamperWithBlobs = false;
  registry.hang = true;
  await reject(/did not answer within 0.2 s/, latest, 200);
});

test("a registry that is not there is reported as such", async () => {
  // Nothing listens on this port; it is inside the range reserved for this project.
  const target = parseImage("127.0.0.1:18979/library/postgres:latest");
  assert.ok(target);
  await assert.rejects(
    new RegistryClient().resolve(target, "postgres"),
    /could not be reached \(ECONNREFUSED\)/,
  );
});

test("an image without a version is an error", async () => {
  await assert.rejects(
    new RegistryClient().resolve(image("library/redis:empty"), "redis"),
    /does not say which version/,
  );
});

test("versions are read from what the official images set", () => {
  const read = (engine: Parameters<typeof readConfig>[1], config: object) =>
    readConfig(config as Record<string, unknown>, engine).version;
  // Copied from the configurations served by Docker Hub on 2026-12-28.
  assert.deepEqual(
    read("mysql", {
      Env: [
        "MYSQL_MAJOR=innovation",
        "MYSQL_VERSION=26.10.0.1-1.el9",
        "MYSQL_SHELL_VERSION=26.10.0.1-1.el9",
      ],
    }),
    [26, 10, 0, 1],
  );
  assert.deepEqual(
    read("mariadb", { Env: ["MARIADB_VERSION=1:13.1.2+maria~ubu2604"] }),
    [13, 1, 2],
  );
  assert.deepEqual(
    read("mongodb", {
      Env: ["MONGO_MAJOR=9.0", "MONGO_VERSION=9.0.9"],
      Labels: { "org.opencontainers.image.version": "26.04" },
    }),
    [9, 0, 9],
  );
  assert.deepEqual(
    read("redis", { Env: ["REDIS_VERSION=8.12.2"] }),
    [8, 12, 2],
  );
  assert.deepEqual(
    read("elasticsearch", {
      Labels: { "org.opencontainers.image.version": "9.6.0" },
    }),
    [9, 6, 0],
  );
  assert.throws(() => read("elasticsearch", {}), /does not say/);
});
