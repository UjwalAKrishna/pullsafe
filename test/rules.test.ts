import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import {
  assessChange,
  checkPostgresDataPath,
  defaultPostgresDataDirectory,
  RULES,
} from "../src/rules.ts";
import { type Engine, parseVersion, type Version } from "../src/version.ts";

const v = (text: string): Version => {
  const version = parseVersion(text);
  assert.ok(version);
  return version;
};

/** in place, not in place (with the stops), no confirmed rule, a downgrade, or nothing. */
type Expected = "ok" | "none" | "unknown" | "back" | string[];

const CASES: Record<Engine, [string, string, Expected][]> = {
  postgres: [
    ["17.6", "17.12", "none"],
    ["17", "17.12", "none"],
    ["17.6", "18", []],
    ["13", "19.0", []],
    ["9.5", "9.6", []],
    ["9.6", "10", []],
    ["18", "17", "back"],
  ],
  mysql: [
    ["8.0.37", "8.0.46", "none"],
    ["8.4.13", "8.4.10", "none"],
    ["5.7", "8.0", "ok"],
    ["8.0.37", "8.4.13", "ok"],
    ["8.0", "8.3", "ok"],
    ["8.1", "8.3", "ok"],
    ["8.3", "8.4", "ok"],
    ["8.4", "9.2", "ok"],
    ["8.4", "9.7", "ok"],
    ["9.7", "26.7", "ok"],
    ["26.7", "26.10", "ok"],
    ["26.7", "28.4", "ok"],
    ["5.6", "8.0", ["5.7"]],
    ["5.7", "8.4", ["8.0"]],
    ["5.7", "8.1", ["8.0"]],
    ["8.0", "9.7", ["8.4"]],
    ["8.3", "9.2", ["8.4"]],
    ["9.6", "26.7", ["9.7"]],
    ["8.0", "26.10", ["8.4", "9.7"]],
    ["5.6", "5.7", "unknown"],
    ["28.4", "30.7", "unknown"],
    ["8.4", "8.0", "back"],
  ],
  mariadb: [
    ["11.4.3", "11.4.14", "none"],
    ["10.11", "11.4", "ok"],
    ["10.6", "12.3", "ok"],
    ["11.8", "11.4", "back"],
  ],
  mongodb: [
    ["8.0.4", "8.0.40", "none"],
    ["6.0", "7.0", "ok"],
    ["7.0", "8.0", "ok"],
    ["8.0", "8.3", "ok"],
    ["8.2", "8.3", "ok"],
    ["8.0", "9.0", "ok"],
    ["8.3", "9.0", "ok"],
    ["6.0", "8.0", ["7.0"]],
    ["5.0", "9.0", ["6.0", "7.0", "8.0"]],
    ["7.0", "8.3", ["8.0"]],
    ["8.1", "8.3", ["8.2"]],
    ["8.1", "9.0", ["8.2", "8.3"]],
    ["8.0", "8.2", "unknown"],
    ["4.4", "5.0", "unknown"],
    ["9.0", "10.0", "unknown"],
    ["7.1", "8.0", "unknown"],
    ["9.0", "8.0", "back"],
    ["8.3", "8.0", "back"],
  ],
  redis: [
    ["7.2", "7.4", "none"],
    ["7.4", "8.12.2", "ok"],
    ["6.2", "8", ["7"]],
    ["6", "7", "unknown"],
    ["8", "7", "back"],
  ],
  elasticsearch: [
    ["8.18.0", "8.19.27", "none"],
    ["9.5.9", "9.6.0", "none"],
    ["7.17.0", "8.19.27", "ok"],
    ["8.19.27", "9.6.0", "ok"],
    ["8.18.3", "9.0.4", "ok"],
    ["7.10.2", "8.19.27", ["7.17"]],
    ["8.5.0", "9.6.0", ["8.19"]],
    ["8.5.0", "9.0.0", ["8.18"]],
    ["7.17.0", "9.6.0", ["8.19"]],
    ["7.10.0", "9.6.0", ["7.17", "8.19"]],
    ["8.19.0", "9.0.4", []],
    ["6.8.0", "7.17.0", "unknown"],
    ["9.6.0", "9.5.9", "back"],
    ["8.19.27", "8.19.3", "back"],
  ],
};

for (const [engine, cases] of Object.entries(CASES)) {
  test(`${engine} changes`, () => {
    for (const [from, to, expected] of cases) {
      const result = assessChange(engine as Engine, v(from), v(to));
      const label = `${engine} ${from} to ${to}`;
      if (expected === "none") {
        assert.equal(result, null, label);
        continue;
      }
      assert.ok(result, label);
      assert.equal(
        result.kind,
        expected === "back" ? "downgrade" : "version-jump",
        label,
      );
      if (Array.isArray(expected)) {
        assert.equal(result.inPlace, false, label);
        assert.deepEqual(result.via, expected, label);
      } else {
        const inPlace = { ok: true, unknown: null, back: false }[expected];
        assert.equal(result.inPlace, inPlace, label);
        assert.deepEqual(result.via, [], label);
      }
      assert.ok(result.steps.length > 0, label);
      // Whatever claims to know the answer has to name a source for it.
      assert.equal(result.rules.length > 0, result.inPlace !== null, label);
    }
  });
}

test("each finding uses rules of its own engine", () => {
  for (const [engine, cases] of Object.entries(CASES)) {
    for (const [from, to] of cases) {
      const result = assessChange(engine as Engine, v(from), v(to));
      for (const rule of result?.rules ?? []) {
        assert.equal(
          RULES[rule].engine,
          engine,
          `${rule} for ${from} to ${to}`,
        );
      }
    }
  }
});

test("every rule links to an https page of its vendor or image", () => {
  const hosts = new Set([
    "dev.mysql.com",
    "github.com",
    "mariadb.com",
    "redis.io",
    "www.elastic.co",
    "www.mongodb.com",
    "www.postgresql.org",
  ]);
  for (const [id, rule] of Object.entries(RULES)) {
    const url = new URL(rule.source);
    assert.equal(url.protocol, "https:", id);
    assert.ok(hosts.has(url.host), `${id}: ${url.host}`);
  }
});

test("the PostgreSQL data path is compared with the mounts", () => {
  const OLD = "/var/lib/postgresql/data";
  const NEW = "/var/lib/postgresql";
  const cases: [string, string | null, string[], string | null][] = [
    ["17", null, [OLD], null],
    ["17", null, [NEW], "data-path"],
    ["17", null, ["/var/lib"], "data-path"],
    ["17", null, [NEW, OLD], null],
    ["17", null, [], "data-not-mounted"],
    ["17", null, ["/backups"], "data-not-mounted"],
    ["17", `${OLD}/pgdata`, [OLD], null],
    ["17", `${OLD}/pgdata`, [NEW], "data-path"],
    ["17", "/var/lib/postgresql/17/docker", [NEW], null],
    ["18", null, [NEW], null],
    ["18", null, [OLD], "data-path"],
    ["18", null, ["/var/lib"], "data-path"],
    ["18", null, ["/var/lib/postgresql/18/docker"], null],
    ["18", OLD, [OLD], null],
    ["18", "/pg", ["/pg"], null],
    ["18", "/pg", [OLD], "data-path"],
    ["18", null, [], "data-not-mounted"],
  ];
  for (const [version, pgdata, mounts, expected] of cases) {
    const directory = pgdata ?? defaultPostgresDataDirectory(v(version));
    const problem = checkPostgresDataPath(v(version), directory, mounts);
    const label = `${version} ${directory} ${mounts.join(",")}`;
    assert.equal(problem?.kind ?? null, expected, label);
  }
});

test("the README lists every rule with its source", async () => {
  const readme = await readFile(
    new URL("../README.md", import.meta.url),
    "utf8",
  );
  for (const [id, rule] of Object.entries(RULES)) {
    assert.ok(readme.includes(`[\`${id}\`](${rule.source})`), id);
  }
});
