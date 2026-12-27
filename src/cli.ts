#!/usr/bin/env node
import { readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { parseArgs, parseEnv } from "node:util";
import {
  type Baseline,
  baselineFromCompose,
  baselineFromRecord,
  check,
  findDatabases,
  type Resolver,
  resolveVersion,
} from "./check.ts";
import { type ComposeFile, parseCompose, type Variables } from "./compose.ts";
import {
  parseInspect,
  parseRecord,
  type RecordedService,
  renderRecord,
  type ServiceRecord,
} from "./record.ts";
import { RegistryClient } from "./registry.ts";
import { renderJson, renderRules, renderText, summarise } from "./report.ts";
import { ENGINE_NAMES, formatVersion, parseVersion } from "./version.ts";

const HELP = `Usage: pullsafe [file|-] [flags]
       pullsafe record [file|-] [--inspect <file|->]
       pullsafe rules [--json]

Warns before a compose pull moves a database to a new release series or away
from its data directory. Reads the compose file; never pulls or starts anything.

  file                     Compose file, or - for stdin. Default: compose.yaml,
                           compose.yml, docker-compose.yaml or docker-compose.yml

Flags:
  --from <service=version> Version running now; repeatable
  --base <file>            Older compose file to compare with
  --record <file>          Record file (default: .pullsafe.json next to the file)
  --inspect <file|->       With record: docker inspect output of the containers
  --env-file <file>        Values for \${...} (default: .env next to the file)
  --offline                Never contact a registry
  --strict                 Exit 1 on warnings too
  --json                   Print JSON
  --no-color               Disable colour (also: NO_COLOR); FORCE_COLOR=1 forces it
  -h, --help               Show this help
  -v, --version            Show the version

Exit codes: 0 nothing blocks the pull, 1 a jump or data path problem was found,
2 usage error or a database version that could not be determined
`;

const DEFAULT_FILES = [
  "compose.yaml",
  "compose.yml",
  "docker-compose.yaml",
  "docker-compose.yml",
];
const DEFAULT_RECORD = ".pullsafe.json";

function parseArguments(args: string[]) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      from: { type: "string", multiple: true, default: [] },
      base: { type: "string" },
      record: { type: "string" },
      inspect: { type: "string" },
      "env-file": { type: "string" },
      offline: { type: "boolean", default: false },
      strict: { type: "boolean", default: false },
      json: { type: "boolean", default: false },
      "no-color": { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
      version: { type: "boolean", short: "v", default: false },
    },
  });
  const first = positionals[0];
  const command =
    first === "record" || first === "rules" || first === "check"
      ? first
      : "check";
  const files = command === first ? positionals.slice(1) : positionals;
  if (files.length > 1) {
    throw new Error(`Expected one compose file, got ${files.join(" ")}`);
  }
  if (values.inspect !== undefined && command !== "record") {
    throw new Error("--inspect works only with pullsafe record");
  }
  if (command === "rules" && files.length > 0) {
    throw new Error("pullsafe rules does not take a file");
  }
  return { ...values, command, file: files[0] };
}

type Options = ReturnType<typeof parseArguments>;

function isNotFound(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

async function readOptional(path: string): Promise<string | null> {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if (isNotFound(error)) return null;
    throw error;
  }
}

async function readRequired(path: string): Promise<string> {
  const text = await readOptional(path);
  if (text === null) throw new Error(`File not found: ${path}`);
  return text;
}

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
}

async function readCompose(
  file: string | undefined,
): Promise<{ file: string; directory: string; source: string }> {
  if (file === "-") {
    return { file: "-", directory: ".", source: await readStdin() };
  }
  if (file !== undefined) {
    return { file, directory: dirname(file), source: await readRequired(file) };
  }
  for (const name of DEFAULT_FILES) {
    const source = await readOptional(name);
    if (source !== null) return { file: name, directory: ".", source };
  }
  throw new Error(
    `No compose file here. Looked for ${DEFAULT_FILES.join(", ")}`,
  );
}

/** Like compose, the shell environment wins over the .env file. */
async function readVariables(
  directory: string,
  envFile: string | undefined,
): Promise<Variables> {
  const text =
    envFile === undefined
      ? await readOptional(join(directory, ".env"))
      : await readRequired(envFile);
  return { ...(text === null ? {} : parseEnv(text)), ...process.env };
}

function parseFrom(entries: readonly string[]): Map<string, Baseline> {
  const baselines = new Map<string, Baseline>();
  for (const entry of entries) {
    const equals = entry.lastIndexOf("=");
    const version = parseVersion(entry.slice(equals + 1));
    if (equals < 1 || !version) {
      throw new Error(
        `--from expects service=version, for example db=16.4; got "${entry}"`,
      );
    }
    baselines.set(entry.slice(0, equals), { engine: null, version });
  }
  return baselines;
}

function createResolver(offline: boolean): Resolver | null {
  if (offline) return null;
  const client = new RegistryClient();
  return (image, engine) => client.resolve(image, engine);
}

async function runCheck(
  options: Options,
  input: { file: string; directory: string },
  compose: ComposeFile,
  variables: Variables,
): Promise<number> {
  const recordFile = options.record ?? join(input.directory, DEFAULT_RECORD);
  const recordText =
    options.record === undefined
      ? await readOptional(recordFile)
      : await readRequired(recordFile);
  const from = parseFrom(options.from);
  const names = new Set(compose.services.map((service) => service.name));
  for (const name of from.keys()) {
    if (!names.has(name)) {
      throw new Error(
        `--from names the service ${name}, which is not in ${input.file}`,
      );
    }
  }
  const baselines = new Map([
    ...(recordText === null
      ? []
      : baselineFromRecord(parseRecord(recordText, recordFile))),
    ...(options.base === undefined
      ? []
      : baselineFromCompose(
          parseCompose(await readRequired(options.base), variables),
        )),
    ...from,
  ]);
  const report = await check(
    compose,
    baselines,
    createResolver(options.offline),
  );

  if (options.json) {
    process.stdout.write(renderJson(report, input.file));
  } else {
    const { NO_COLOR, FORCE_COLOR } = process.env;
    const supported = FORCE_COLOR
      ? FORCE_COLOR !== "0"
      : process.stdout.isTTY === true;
    const color = supported && !NO_COLOR && !options["no-color"];
    const width = Math.min(process.stdout.columns ?? 96, 96);
    process.stdout.write(renderText(report, { color, width }));
  }

  const { errors, warnings, unresolved } = summarise(report);
  if (errors > 0 || (options.strict && warnings > 0)) return 1;
  // An unknown version must not look like a pass.
  return unresolved > 0 ? 2 : 0;
}

async function runRecord(
  options: Options,
  input: { file: string; directory: string },
  compose: ComposeFile,
): Promise<number> {
  const recordFile = options.record ?? join(input.directory, DEFAULT_RECORD);
  const { databases, unreadable } = findDatabases(compose);
  if (unreadable.length > 0) {
    const names = unreadable.map((service) => service.name).join(", ");
    throw new Error(
      `Cannot read the image of ${names}; set the variables it uses`,
    );
  }
  const existing = await readOptional(recordFile);
  const previous: ServiceRecord = existing
    ? parseRecord(existing, recordFile)
    : new Map();
  const record = new Map<string, RecordedService>();

  if (options.inspect !== undefined) {
    if (options.inspect === "-" && input.file === "-") {
      throw new Error(
        "Only one of the compose file and --inspect can be stdin",
      );
    }
    const running = parseInspect(
      options.inspect === "-"
        ? await readStdin()
        : await readRequired(options.inspect),
    );
    for (const { service } of databases) {
      const entry = running.get(service.name) ?? previous.get(service.name);
      if (entry) record.set(service.name, entry);
    }
    if (!databases.some(({ service }) => running.has(service.name))) {
      throw new Error(
        "The docker inspect input has no database container of this compose file",
      );
    }
  } else {
    const resolver = createResolver(options.offline);
    for (const database of databases) {
      const { service, engine } = database;
      const image = service.image ?? "";
      try {
        const { version } = await resolveVersion(database, resolver);
        record.set(service.name, { engine, version, image });
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        throw new Error(`Cannot tell which version ${image} is: ${reason}`);
      }
    }
  }

  if (record.size === 0) {
    throw new Error(`${input.file} has no database service to record`);
  }
  const text = renderRecord(record);
  await writeFile(recordFile, text);
  if (options.json) {
    process.stdout.write(text);
  } else {
    for (const [name, { engine, version }] of record) {
      process.stdout.write(
        `${name}  ${ENGINE_NAMES[engine]} ${formatVersion(version)}\n`,
      );
    }
    process.stdout.write(`Written to ${recordFile}\n`);
  }
  return 0;
}

async function readPackageVersion(): Promise<string> {
  const manifest = JSON.parse(
    await readFile(new URL("../package.json", import.meta.url), "utf8"),
  ) as { version: string };
  return manifest.version;
}

async function run(args: string[]): Promise<number> {
  const options = parseArguments(args);
  if (options.help) {
    process.stdout.write(HELP);
    return 0;
  }
  if (options.version) {
    process.stdout.write(`${await readPackageVersion()}\n`);
    return 0;
  }
  if (options.command === "rules") {
    process.stdout.write(renderRules(options.json));
    return 0;
  }
  const input = await readCompose(options.file);
  const variables = await readVariables(input.directory, options["env-file"]);
  const compose = parseCompose(input.source, variables);
  return options.command === "record"
    ? runRecord(options, input, compose)
    : runCheck(options, input, compose, variables);
}

// Setting exitCode instead of calling process.exit lets piped output finish.
try {
  process.exitCode = await run(process.argv.slice(2));
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(
    `pullsafe: ${message}\nRun "pullsafe --help" for usage.\n`,
  );
  process.exitCode = 2;
}
