import { createHash } from "node:crypto";
import { createServer, type IncomingMessage, type Server } from "node:http";

const INDEX = "application/vnd.oci.image.index.v1+json";
const MANIFEST = "application/vnd.oci.image.manifest.v1+json";

const sha256 = (body: string): string =>
  `sha256:${createHash("sha256").update(body).digest("hex")}`;

/**
 * A local registry that speaks the parts of the distribution protocol pullsafe uses: the
 * bearer token challenge, image indexes with an attestation entry, manifests and blobs.
 */
export class FakeRegistry {
  readonly host: string;
  readonly requests: string[] = [];
  /** Answers every manifest request with this status when set. */
  failWith: number | null = null;
  tamperWithBlobs = false;
  hang = false;
  giveToken = true;
  readonly #port: number;
  readonly #documents = new Map<string, { type: string; body: string }>();
  readonly #server: Server;

  constructor(port: number) {
    this.#port = port;
    this.host = `127.0.0.1:${port}`;
    this.#server = createServer((request, response) => {
      const url = new URL(request.url ?? "/", `http://${this.host}`);
      this.requests.push(url.pathname);
      if (this.hang) return;
      const answer = this.#answer(request, url);
      response.writeHead(answer.status, answer.headers).end(answer.body);
    });
  }

  #answer(
    request: IncomingMessage,
    url: URL,
  ): { status: number; headers: Record<string, string>; body: string } {
    const plain = (status: number) => ({ status, headers: {}, body: "{}" });
    if (url.pathname === "/token") {
      if (!this.giveToken) return plain(403);
      const token = `token for ${url.searchParams.get("scope")}`;
      return { status: 200, headers: {}, body: JSON.stringify({ token }) };
    }
    const repository = /^\/v2\/(.+)\/(?:manifests|blobs)\//.exec(
      url.pathname,
    )?.[1];
    if (
      request.headers.authorization !==
      `Bearer token for repository:${repository}:pull`
    ) {
      const challenge = `Bearer realm="http://${this.host}/token",service="fake"`;
      return {
        status: 401,
        headers: { "www-authenticate": challenge },
        body: "{}",
      };
    }
    if (this.failWith !== null) return plain(this.failWith);
    const document = this.#documents.get(url.pathname);
    if (!document) return plain(404);
    const tamper = this.tamperWithBlobs && url.pathname.includes("/blobs/");
    return {
      status: 200,
      headers: { "content-type": document.type },
      body: tamper ? `${document.body} ` : document.body,
    };
  }

  #store(repository: string, name: string, type: string, value: unknown) {
    const body = JSON.stringify(value);
    const digest = sha256(body);
    const kind = type === MANIFEST || type === INDEX ? "manifests" : "blobs";
    for (const reference of [digest, name].filter(Boolean)) {
      this.#documents.set(`/v2/${repository}/${kind}/${reference}`, {
        type,
        body,
      });
    }
    return digest;
  }

  /** Adds an image and returns the digest of its index. */
  addImage(
    repository: string,
    tag: string,
    config: { Env?: string[]; Labels?: Record<string, string> },
  ): string {
    const configDigest = this.#store(repository, "", "application/json", {
      architecture: "amd64",
      os: "linux",
      config,
    });
    const manifest = this.#store(repository, "", MANIFEST, {
      schemaVersion: 2,
      config: { digest: configDigest },
      layers: [],
    });
    const attestation = this.#store(repository, "", MANIFEST, {
      schemaVersion: 2,
      layers: [],
    });
    return this.#store(repository, tag, INDEX, {
      schemaVersion: 2,
      manifests: [
        {
          digest: attestation,
          platform: { os: "unknown", architecture: "unknown" },
        },
        { digest: manifest, platform: { os: "linux", architecture: "amd64" } },
      ],
    });
  }

  start(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.#server.once("error", reject);
      this.#server.listen(this.#port, "127.0.0.1", resolve);
    });
  }

  stop(): Promise<void> {
    this.#server.closeAllConnections();
    return new Promise((resolve) => this.#server.close(() => resolve()));
  }
}
