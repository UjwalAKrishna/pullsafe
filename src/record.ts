import { detectEngine, parseImage } from "./images.ts";
import { readConfig } from "./registry.ts";
import {
  compareVersions,
  ENGINES,
  type Engine,
  formatVersion,
  parseVersion,
  type Version,
} from "./version.ts";

export interface RecordedService {
  engine: Engine;
  version: Version;
  image: string;
}

export type ServiceRecord = ReadonlyMap<string, RecordedService>;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseJson(text: string, what: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${what} is not valid JSON`);
  }
}

export function parseRecord(text: string, file: string): ServiceRecord {
  const value = parseJson(text, `Record file ${file}`);
  if (!isObject(value) || value.version !== 1 || !isObject(value.services)) {
    throw new Error(`Record file ${file} is not a pullsafe record`);
  }
  const record = new Map<string, RecordedService>();
  for (const [name, entry] of Object.entries(value.services)) {
    const engine = isObject(entry)
      ? ENGINES.find((candidate) => candidate === entry.engine)
      : undefined;
    const version =
      isObject(entry) && typeof entry.version === "string"
        ? parseVersion(entry.version)
        : null;
    if (!isObject(entry) || !engine || !version) {
      throw new Error(`Record file ${file} has an invalid entry for ${name}`);
    }
    const image = typeof entry.image === "string" ? entry.image : "";
    record.set(name, { engine, version, image });
  }
  return record;
}

export function renderRecord(record: ServiceRecord): string {
  const names = [...record.keys()].sort();
  const services = Object.fromEntries(
    names.map((name) => {
      const entry = record.get(name) as RecordedService;
      return [name, { ...entry, version: formatVersion(entry.version) }];
    }),
  );
  return `${JSON.stringify({ version: 1, services }, null, 2)}\n`;
}

/**
 * Reads `docker inspect` output of compose containers. Only the version variables, the image
 * name and the compose service label are used, so passwords in the environment are ignored.
 */
export function parseInspect(text: string): ServiceRecord {
  const value = parseJson(text, "The docker inspect input");
  if (!Array.isArray(value)) {
    throw new Error("The docker inspect input is not a list of containers");
  }
  const record = new Map<string, RecordedService>();
  for (const container of value) {
    const config = isObject(container) ? container.Config : null;
    if (!isObject(config) || typeof config.Image !== "string") {
      throw new Error(
        "The docker inspect input has an entry that is not a container",
      );
    }
    const labels = isObject(config.Labels) ? config.Labels : {};
    const service = labels["com.docker.compose.service"];
    if (typeof service !== "string") continue;
    const image = parseImage(config.Image);
    const engine = image && detectEngine(image);
    if (!engine) continue;
    let version: Version;
    try {
      version = readConfig(config, engine).version;
    } catch {
      throw new Error(
        `The container of service ${service} does not say which version it runs`,
      );
    }
    const known = record.get(service);
    if (known && compareVersions(known.version, version) !== 0) {
      throw new Error(
        `Two containers of service ${service} run different versions; inspect one project at a time`,
      );
    }
    record.set(service, { engine, version, image: config.Image });
  }
  return record;
}
