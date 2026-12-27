import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { FakeRegistry } from "./fake-registry.ts";
import { project, runCli } from "./helpers.ts";

const registry = new FakeRegistry(18961);
const REPOSITORY = `${registry.host}/library`;
const example = (name: string) =>
  fileURLToPath(new URL(`../examples/${name}/compose.yaml`, import.meta.url));

before(async () => {
  registry.addImage("library/postgres", "latest", {
    Env: ["PG_VERSION=18.7-1", "PGDATA=/var/lib/postgresql/18/docker"],
  });
  registry.addImage("library/mysql", "8", {
    Env: ["MYSQL_VERSION=8.4.13.1-1.el9"],
  });
  await registry.start();
});
after(() => registry.stop());

interface JsonFinding {
  service: string;
  kind: string;
  via: string[];
  inPlace?: boolean | null;
  sources: string[];
}
function kinds(stdout: string): string[] {
  const { findings } = JSON.parse(stdout) as { findings: JsonFinding[] };
  return findings.map(({ service, kind }) => `${service} ${kind}`);
}

test("the jump example reports the PostgreSQL and MongoDB problems", async () => {
  const { code, stdout, stderr } = await runCli([example("jump")]);
  assert.equal(stderr, "");
  assert.equal(code, 1);
  assert.match(stdout, /PostgreSQL jumps from 17\.6 to 18\./);
  assert.match(stdout, /mounted at \/var\/lib\/postgresql\/data/);
  assert.match(stdout, /path: 6\.0\.20 -> 7\.0 -> 8\.0/);
  assert.match(stdout, /https:\/\/www\.postgresql\.org\/docs/);
  assert.match(stdout, /3 errors, 0 warnings in 3 database services/);
  assert.ok(!stdout.includes("\u001b"));
});

test("the clean example passes, also with --strict", async () => {
  const { code, stdout } = await runCli([example("clean"), "--strict"]);
  assert.equal(code, 0);
  assert.match(stdout, /0 errors, 0 warnings in 2 database services/);
});

test("a floating tag is resolved and compared with --from", async (t) => {
  const cwd = await project(t, {
    "compose.yml": `services:
  db:
    image: ${REPOSITORY}/postgres
    volumes: [data:/var/lib/postgresql/data]
  shop:
    image: ${REPOSITORY}/mysql:8
`,
  });
  const args = ["--from", "db=17.6", "--from", "shop=8.0.40", "--json"];
  const { code, stdout } = await runCli(args, { cwd });
  assert.equal(code, 1);
  assert.deepEqual(kinds(stdout), [
    "db version-jump",
    "db data-path",
    "shop version-jump",
    "db floating-tag",
    "shop floating-tag",
  ]);
  const report = JSON.parse(stdout);
  assert.equal(report.file, "compose.yml");
  assert.deepEqual(report.services[0], {
    name: "db",
    engine: "postgres",
    image: `${REPOSITORY}/postgres`,
    from: "17.6",
    to: "18.7",
  });
  assert.deepEqual(report.findings[2].inPlace, true);
});

test("warnings fail only with --strict", async (t) => {
  const cwd = await project(t, {
    "compose.yaml":
      "services: { db: { image: 'postgres:17', volumes: ['d:/var/lib/postgresql/data'] } }",
  });
  const normal = await runCli(["--json"], { cwd });
  assert.deepEqual(
    [normal.code, kinds(normal.stdout)],
    [0, ["db no-baseline"]],
  );
  assert.equal((await runCli(["--strict"], { cwd })).code, 1);
});

test("a version that cannot be found is never a pass", async (t) => {
  const cwd = await project(t, {
    "compose.yaml": `services:
  gone: { image: '${REPOSITORY}/mysql:lts' }
  unset: { image: 'postgres:\${PG_TAG_THAT_IS_NOT_SET}' }
  app: { image: 'example/app:\${APP_TAG_THAT_IS_NOT_SET}' }
`,
  });
  const online = await runCli([], { cwd });
  assert.equal(online.code, 2);
  assert.match(online.stdout, /the registry has no such\s+tag/);
  assert.match(
    online.stdout,
    /depends on PG_TAG_THAT_IS_NOT_SET, which is not set/,
  );
  assert.match(online.stdout, /2 not checked in 2 database services/);
  assert.ok(!online.stdout.includes("APP_TAG"));

  const before = registry.requests.length;
  const offline = await runCli(["--offline"], { cwd });
  assert.equal(offline.code, 2);
  assert.match(offline.stdout, /--offline is set/);
  assert.equal(registry.requests.length, before);
});

test("an older compose file is a baseline, and --from wins over it", async (t) => {
  const cwd = await project(t, {
    "compose.yaml": "services: { db: { image: 'mysql:8.4' } }",
    "old.yaml": "services: { db: { image: 'mysql:5.7' } }",
  });
  const jump = await runCli(["--base", "old.yaml", "--json"], { cwd });
  assert.equal(jump.code, 1);
  assert.deepEqual(JSON.parse(jump.stdout).findings[0].via, ["8.0"]);
  const same = await runCli(["--base", "old.yaml", "--from", "db=8.4.2"], {
    cwd,
  });
  assert.equal(same.code, 0);
});

test("a changed engine and a vague --from are not checked", async (t) => {
  const cwd = await project(t, {
    "compose.yaml": "services: { db: { image: 'mariadb:11.8' } }",
    "old.yaml": "services: { db: { image: 'mysql:8.0' } }",
  });
  const engine = await runCli(["--base", "old.yaml"], { cwd });
  assert.equal(engine.code, 2);
  assert.match(engine.stdout, /ran MySQL before and the image is MariaDB/);
  const vague = await runCli(["--from", "db=11"], { cwd });
  assert.equal(vague.code, 2);
  assert.match(vague.stdout, /does not name a MariaDB release series/);
});

test("variables come from .env, and the shell wins", async (t) => {
  const cwd = await project(t, {
    "compose.yaml":
      "services: { db: { image: 'postgres:${PULLSAFE_TEST_PG}', volumes: ['d:/var/lib/postgresql/data'] } }",
    ".env": "PULLSAFE_TEST_PG=17\n",
    "other.env": "PULLSAFE_TEST_PG=16\n",
  });
  const target = async (args: string[], env = {}) =>
    JSON.parse((await runCli([...args, "--json"], { cwd, env })).stdout)
      .services[0].to;
  assert.equal(await target([]), "17");
  assert.equal(await target(["--env-file", "other.env"]), "16");
  assert.equal(await target([], { PULLSAFE_TEST_PG: "15" }), "15");
});

test("the compose file can come from stdin", async (t) => {
  const cwd = await project(t, {});
  const stdin = "services: { cache: { image: 'redis:8' } }";
  const { code, stdout } = await runCli(["-", "--from", "cache=6.2"], {
    cwd,
    stdin,
  });
  assert.equal(code, 1);
  assert.match(stdout, /path: 6\.2 -> 7 -> 8/);
});

test("record writes versions that the next check compares with", async (t) => {
  const cwd = await project(t, {
    "compose.yaml": `services:
  db: { image: '${REPOSITORY}/postgres', volumes: ['d:/var/lib/postgresql'] }
  cache: { image: 'redis:7' }
`,
  });
  const recorded = await runCli(["record"], { cwd });
  assert.deepEqual([recorded.code, recorded.stderr], [0, ""]);
  const record = JSON.parse(
    await readFile(join(cwd, ".pullsafe.json"), "utf8"),
  );
  assert.deepEqual(record.services.db, {
    engine: "postgres",
    version: "18.7",
    image: `${REPOSITORY}/postgres`,
  });
  assert.equal((await runCli([], { cwd })).code, 0);
});

test("record --inspect reads running versions and no secrets", async (t) => {
  const cwd = await project(t, {
    "compose.yaml":
      "services: { db: { image: 'postgres:18' }, cache: { image: 'redis:8' } }",
  });
  const container = (service: string, image: string, env: string[]) => ({
    Id: service,
    Config: {
      Image: image,
      Env: ["POSTGRES_PASSWORD=hunter2-secret", ...env],
      Labels: { "com.docker.compose.service": service },
    },
  });
  const stdin = JSON.stringify([
    container("db", "postgres:17", ["PG_VERSION=17.6-1.pgdg13+1"]),
    container("cache", "redis:8", ["REDIS_VERSION=8.2.1"]),
    container("app", "example/app", []),
  ]);
  const { code, stdout } = await runCli(["record", "--inspect", "-"], {
    cwd,
    stdin,
  });
  assert.equal(code, 0);
  assert.match(stdout, /db {2}PostgreSQL 17\.6/);
  const text = await readFile(join(cwd, ".pullsafe.json"), "utf8");
  assert.ok(!(text + stdout).includes("hunter2"));
  assert.deepEqual(Object.keys(JSON.parse(text).services), ["cache", "db"]);

  const next = await runCli(["--json"], { cwd });
  assert.equal(next.code, 1);
  assert.deepEqual(kinds(next.stdout), [
    "db version-jump",
    "db data-not-mounted",
  ]);
});

test("record --inspect refuses input it cannot use", async (t) => {
  const cwd = await project(t, {
    "compose.yaml": "services: { db: { image: 'postgres:18' } }",
  });
  const cases: [string, RegExp][] = [
    ["not json", /not valid JSON/],
    ["{}", /not a list of containers/],
    ["[{}]", /not a container/],
    ["[]", /no database container/],
  ];
  for (const [stdin, message] of cases) {
    const result = await runCli(["record", "--inspect", "-"], { cwd, stdin });
    assert.equal(result.code, 2, stdin);
    assert.match(result.stderr, message, stdin);
  }
});

test("usage and input errors exit 2 with a message", async (t) => {
  const cwd = await project(t, {
    "compose.yaml": "services: { db: { image: 'postgres:17' } }",
    "bad.yaml": "services: [",
    "bad.json":
      '{"version":1,"services":{"db":{"engine":"oracle","version":"1"}}}',
  });
  const empty = await project(t, {});
  const cases: [string[], string, RegExp][] = [
    [["--nope"], cwd, /Unknown option/],
    [["a", "b"], cwd, /Expected one compose file/],
    [["missing.yaml"], cwd, /File not found: missing\.yaml/],
    [["bad.yaml"], cwd, /Not valid YAML/],
    [["--from", "db"], cwd, /service=version/],
    [["--from", "typo=17"], cwd, /service typo, which is not in/],
    [["--record", "none.json"], cwd, /File not found: none\.json/],
    [["--record", "bad.json"], cwd, /invalid entry for db/],
    [["--inspect", "x"], cwd, /only with pullsafe record/],
    [[], empty, /No compose file here/],
  ];
  for (const [args, directory, message] of cases) {
    const result = await runCli(args, { cwd: directory });
    assert.equal(result.code, 2, args.join(" "));
    assert.equal(result.stdout, "", args.join(" "));
    assert.match(result.stderr, message);
  }
});

test("control characters from the file do not reach the terminal", async (t) => {
  const cwd = await project(t, {
    "compose.yaml": 'services: { "db\\e[31m": { image: "postgres:17" } }',
  });
  const { stdout } = await runCli([], { cwd });
  assert.ok(stdout.includes("db?[31m"));
  assert.ok(!stdout.includes("\u001b"));
});

test("a file without databases passes and says so", async (t) => {
  const cwd = await project(t, {
    "compose.yaml": "services: { app: { build: . }, web: { image: nginx } }",
  });
  const { code, stdout } = await runCli([], { cwd });
  assert.deepEqual([code, stdout], [0, "No database services found.\n"]);
});

test("help, version and rules", async () => {
  const manifest = JSON.parse(
    await readFile(new URL("../package.json", import.meta.url), "utf8"),
  );
  assert.equal((await runCli(["-v"])).stdout, `${manifest.version}\n`);
  assert.match((await runCli(["--help"])).stdout, /^Usage: pullsafe/);
  assert.match((await runCli(["rules"])).stdout, /postgres-18-path/);
  const rules = JSON.parse((await runCli(["rules", "--json"])).stdout);
  assert.match(rules["mysql-path"].source, /^https:\/\/dev\.mysql\.com/);
});
