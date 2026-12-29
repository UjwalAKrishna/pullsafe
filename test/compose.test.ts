import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type ComposeService,
  interpolate,
  parseCompose,
} from "../src/compose.ts";

function service(yaml: string, variables = {}): ComposeService {
  const first = parseCompose(yaml, variables).services[0];
  assert.ok(first);
  return first;
}

test("variables are substituted like compose does", () => {
  const variables = { SET: "17", EMPTY: "" };
  const cases: [string, string, string[]][] = [
    ["pg:$SET", "pg:17", []],
    ["pg:${SET}-alpine", "pg:17-alpine", []],
    ["${NONE}", "", ["NONE"]],
    ["$NONE", "", ["NONE"]],
    ["${NONE:-16}", "16", []],
    ["${EMPTY:-16}", "16", []],
    ["${EMPTY-16}", "", []],
    ["${NONE-16}", "16", []],
    ["${NONE:-${SET}}", "17", []],
    ["${NONE:-${OTHER:-15}}", "15", []],
    ["${SET:?needed}", "17", []],
    ["${NONE:?needed}", "", ["NONE"]],
    ["${SET:+yes}", "yes", []],
    ["${EMPTY:+yes}", "", []],
    ["${EMPTY+yes}", "yes", []],
    ["a$$b", "a$b", []],
    ["plain", "plain", []],
  ];
  for (const [text, expected, unset] of cases) {
    assert.deepEqual(
      interpolate(text, variables),
      { text: expected, unset },
      text,
    );
  }
});

test("a broken substitution is an error", () => {
  for (const text of ["${", "${SET", "${1A}", "$", "$-"]) {
    assert.throws(
      () => interpolate(text, {}),
      /Invalid variable substitution/,
      text,
    );
  }
});

test("mounts are read from short, long and tmpfs syntax", () => {
  const { mounts } = service(`
services:
  db:
    image: postgres
    volumes:
      - data:/one
      - ./dir:/two/:ro
      - C:\\data:/three
      - \${DIR:-./x}:/four
      - /five
      - { type: volume, source: data, target: /six/./a }
    tmpfs: /seven:size=1m
`);
  assert.deepEqual(mounts, [
    "/one",
    "/two",
    "/three",
    "/four",
    "/five",
    "/six/a",
    "/seven",
  ]);
});

test("environment is read from maps and lists", () => {
  const map = service(
    "services: { db: { image: x, environment: { A: 1, B: '${V}', C: , D: } } }",
    { V: "v", C: "shell" },
  );
  assert.deepEqual(
    [...map.environment],
    [
      ["A", "1"],
      ["B", "v"],
      ["C", "shell"],
    ],
  );
  const list = service(
    "services: { db: { image: x, environment: [A=b=c, C] } }",
    { C: "shell" },
  );
  assert.deepEqual(
    [...list.environment],
    [
      ["A", "b=c"],
      ["C", "shell"],
    ],
  );
});

test("anchors and merge keys are followed", () => {
  const compose = parseCompose(
    `
x-db: &db
  image: postgres:17
  volumes: [data:/var/lib/postgresql/data]
services:
  one: { <<: *db }
  two: { <<: *db, image: postgres:18 }
`,
    {},
  );
  assert.deepEqual(
    compose.services.map(({ image, mounts }) => [image, mounts.length]),
    [
      ["postgres:17", 1],
      ["postgres:18", 1],
    ],
  );
});

test("include and extends are named in notes", () => {
  const compose = parseCompose(
    "include: [other.yaml]\nservices: { db: { extends: { service: base }, image: postgres } }",
    {},
  );
  assert.equal(compose.notes.length, 2);
  assert.equal(compose.services[0]?.mountsKnown, false);
});

test("files that are not compose files are refused", () => {
  assert.throws(() => parseCompose("a: [", {}), /Not valid YAML/);
  assert.throws(() => parseCompose("just text", {}), /expected a mapping/);
  assert.throws(() => parseCompose("name: x", {}), /no services section/);
});
