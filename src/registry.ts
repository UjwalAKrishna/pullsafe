import { createHash } from "node:crypto";
import type { ImageReference } from "./images.ts";
import { type Engine, parseVersion, type Version } from "./version.ts";

/** What the registry says an image reference stands for right now. */
export interface ResolvedImage {
  version: Version;
  /** PGDATA from the image, for PostgreSQL images. */
  dataDirectory: string | null;
}

export class RegistryError extends Error {}

const MANIFEST_TYPES = [
  "application/vnd.oci.image.index.v1+json",
  "application/vnd.docker.distribution.manifest.list.v2+json",
  "application/vnd.oci.image.manifest.v1+json",
  "application/vnd.docker.distribution.manifest.v2+json",
].join(", ");

const TIMEOUT_MS = 15_000;
/** Manifests and image configurations are a few kilobytes; anything larger is not one. */
const MAX_BYTES = 4 * 1024 * 1024;

type Json = Record<string, unknown>;

function isRecord(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isLoopback(host: string): boolean {
  const name = host.replace(/:\d+$/, "");
  return name === "localhost" || /^127(?:\.\d{1,3}){3}$/.test(name);
}

/** Like Docker, plain HTTP is used only for a registry on this machine. */
function baseUrl(registry: string): string {
  if (registry === "docker.io") return "https://registry-1.docker.io";
  return `${isLoopback(registry) ? "http" : "https"}://${registry}`;
}

export interface RegistryOptions {
  timeoutMs?: number;
}

/** Reads image configurations anonymously. No credentials are read or sent. */
export class RegistryClient {
  readonly #timeoutMs: number;
  readonly #tokens = new Map<string, string>();
  readonly #images = new Map<string, Promise<Json>>();

  constructor(options: RegistryOptions = {}) {
    this.#timeoutMs = options.timeoutMs ?? TIMEOUT_MS;
  }

  async resolve(image: ImageReference, engine: Engine): Promise<ResolvedImage> {
    const reference = image.digest ?? image.tag;
    const key = `${image.registry}/${image.repository}@${reference}`;
    // Several services often share an image; each manifest request counts as a pull.
    const config = this.#images.get(key) ?? this.#fetchConfig(image);
    this.#images.set(key, config);
    return readConfig(await config, engine);
  }

  async #fetchConfig(image: ImageReference): Promise<Json> {
    const manifests = `${baseUrl(image.registry)}/v2/${image.repository}/manifests/`;
    const reference = image.digest ?? image.tag ?? "latest";
    let manifest = await this.#getJson(
      image,
      manifests + reference,
      image.digest,
    );
    if (Array.isArray(manifest.manifests)) {
      const digest = pickPlatform(manifest.manifests);
      manifest = await this.#getJson(image, manifests + digest, digest);
    }
    const digest = isRecord(manifest.config) ? manifest.config.digest : null;
    if (!isDigest(digest)) {
      throw new RegistryError("the manifest has no image configuration");
    }
    const blob = await this.#getJson(
      image,
      `${baseUrl(image.registry)}/v2/${image.repository}/blobs/${digest}`,
      digest,
    );
    if (!isRecord(blob.config)) {
      throw new RegistryError("the image configuration is empty");
    }
    return blob.config;
  }

  async #getJson(
    image: ImageReference,
    url: string,
    digest: string | null,
  ): Promise<Json> {
    const scope = `${image.registry}/${image.repository}`;
    let response = await this.#request(url, this.#tokens.get(scope));
    if (response.status === 401) {
      const challenge = response.headers.get("www-authenticate") ?? "";
      await response.body?.cancel();
      const token = await this.#fetchToken(challenge, image);
      this.#tokens.set(scope, token);
      response = await this.#request(url, token);
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new RegistryError(describeStatus(response.status));
    }
    const body = await this.#read(response);
    if (digest !== null) {
      const actual = `sha256:${createHash("sha256").update(body).digest("hex")}`;
      if (actual !== digest) {
        throw new RegistryError("the content does not match its digest");
      }
    }
    return parseJson(body);
  }

  async #fetchToken(challenge: string, image: ImageReference): Promise<string> {
    const parameters = new Map<string, string>();
    if (/^bearer\s/i.test(challenge)) {
      for (const match of challenge.matchAll(/(\w+)="([^"]*)"/g)) {
        if (match[1] && match[2] !== undefined) {
          parameters.set(match[1].toLowerCase(), match[2]);
        }
      }
    }
    const realm = parameters.get("realm");
    if (!realm || !URL.canParse(realm)) {
      throw new RegistryError("the registry needs a login");
    }
    const url = new URL(realm);
    if (url.protocol !== "https:" && !isLoopback(url.host)) {
      throw new RegistryError(
        "the registry's token service does not use HTTPS",
      );
    }
    const service = parameters.get("service");
    if (service) url.searchParams.set("service", service);
    url.searchParams.set("scope", `repository:${image.repository}:pull`);
    const response = await this.#request(url.href, undefined);
    if (!response.ok) {
      await response.body?.cancel();
      throw new RegistryError(
        response.status === 429
          ? describeStatus(429)
          : "the registry did not give an anonymous token",
      );
    }
    const body = parseJson(await this.#read(response));
    const token = body.token ?? body.access_token;
    if (typeof token !== "string" || token === "") {
      throw new RegistryError("the registry did not give an anonymous token");
    }
    return token;
  }

  async #request(url: string, token: string | undefined): Promise<Response> {
    const headers: Record<string, string> = {
      accept: MANIFEST_TYPES,
      "user-agent": "pullsafe",
    };
    if (token) headers.authorization = `Bearer ${token}`;
    try {
      // fetch drops the authorization header when a blob redirects to another host.
      return await fetch(url, {
        headers,
        signal: AbortSignal.timeout(this.#timeoutMs),
      });
    } catch (error) {
      throw this.#networkError(error);
    }
  }

  async #read(response: Response): Promise<Buffer> {
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      for await (const chunk of response.body ?? []) {
        size += chunk.length;
        if (size > MAX_BYTES)
          throw new RegistryError("the answer is too large");
        chunks.push(chunk);
      }
    } catch (error) {
      throw this.#networkError(error);
    }
    return Buffer.concat(chunks);
  }

  #networkError(error: unknown): RegistryError {
    if (error instanceof RegistryError) return error;
    if (error instanceof Error && error.name === "TimeoutError") {
      return new RegistryError(
        `the registry did not answer within ${this.#timeoutMs / 1000} s`,
      );
    }
    const cause = error instanceof Error ? error.cause : undefined;
    const code =
      isRecord(cause) || cause instanceof Error
        ? (cause as { code?: unknown }).code
        : undefined;
    return new RegistryError(
      `the registry could not be reached${typeof code === "string" ? ` (${code})` : ""}`,
    );
  }
}

function describeStatus(status: number): string {
  switch (status) {
    case 401:
    case 403:
      return "the image is private or does not exist";
    case 404:
      return "the registry has no such tag";
    case 429:
      return "the registry's anonymous pull limit is used up; try again later or use --offline with --from";
    default:
      return `the registry answered with HTTP ${status}`;
  }
}

function parseJson(body: Buffer): Json {
  let value: unknown;
  try {
    value = JSON.parse(body.toString("utf8"));
  } catch {
    value = null;
  }
  if (!isRecord(value)) {
    throw new RegistryError("the registry's answer is not JSON");
  }
  return value;
}

function isDigest(value: unknown): value is string {
  return typeof value === "string" && /^sha256:[0-9a-f]{64}$/.test(value);
}

/** The database version is the same on every platform, so linux/amd64 is only a preference. */
function pickPlatform(manifests: readonly unknown[]): string {
  const candidates = manifests.filter(isRecord).flatMap((entry) => {
    const platform = isRecord(entry.platform) ? entry.platform : {};
    // Attestations are listed next to the images, with the platform "unknown".
    if (platform.os === "unknown" || !isDigest(entry.digest)) return [];
    const preferred =
      platform.os === "linux" && platform.architecture === "amd64";
    return [{ digest: entry.digest, rank: preferred ? 0 : 1 }];
  });
  candidates.sort((a, b) => a.rank - b.rank);
  const chosen = candidates[0];
  if (!chosen) throw new RegistryError("the image index lists no image");
  return chosen.digest;
}

const VERSION_VARIABLES: Record<Engine, readonly string[]> = {
  postgres: ["PG_VERSION", "PG_MAJOR"],
  mysql: ["MYSQL_VERSION"],
  mariadb: ["MARIADB_VERSION"],
  mongodb: ["MONGO_VERSION"],
  redis: ["REDIS_VERSION"],
  elasticsearch: [],
};

/**
 * Reads the version from an image or container configuration: the environment variables the
 * official images set, or for Elasticsearch the version label. Other values are not looked at.
 */
export function readConfig(config: Json, engine: Engine): ResolvedImage {
  const environment = new Map<string, string>();
  if (Array.isArray(config.Env)) {
    for (const entry of config.Env) {
      if (typeof entry !== "string") continue;
      const equals = entry.indexOf("=");
      if (equals > 0) {
        environment.set(entry.slice(0, equals), entry.slice(equals + 1));
      }
    }
  }
  const candidates = VERSION_VARIABLES[engine].map((name) =>
    environment.get(name),
  );
  if (engine === "elasticsearch" && isRecord(config.Labels)) {
    const label = config.Labels["org.opencontainers.image.version"];
    if (typeof label === "string") candidates.push(label);
  }
  for (const candidate of candidates) {
    // MariaDB writes a Debian epoch in front: "1:13.1.2+maria~ubu2604".
    const version = candidate && parseVersion(candidate.replace(/^\d+:/, ""));
    if (version) {
      return {
        version,
        dataDirectory:
          engine === "postgres" ? (environment.get("PGDATA") ?? null) : null,
      };
    }
  }
  throw new RegistryError("the image does not say which version it holds");
}
