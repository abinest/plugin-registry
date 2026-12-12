const API_VERSION = "2022-11-28";
const REQUEST_TIMEOUT_MS = 30_000;

export class GitHubRequestError extends Error {
  override name = "GitHubRequestError";
  readonly status: number | undefined;

  constructor(message: string, status?: number) {
    super(message);
    this.status = status;
  }
}

export interface GitHubClient {
  getJson<T>(path: string): Promise<T>;
  /** Follows `Link: rel="next"` until the last page; `pick` extracts each page's items. */
  paginate<T>(path: string, pick: (body: unknown) => T[]): Promise<T[]>;
  /** Downloads a release asset from its API URL. */
  downloadAsset(url: string): Promise<string>;
  /** The response body as it was sent, for files that are not text. */
  getBytes(path: string, accept: string): Promise<Uint8Array>;
}

export interface GitHubClientOptions {
  token: string;
  fetch?: typeof globalThis.fetch;
  baseUrl?: string;
}

export function createGitHubClient(options: GitHubClientOptions): GitHubClient {
  const fetchImpl = options.fetch ?? globalThis.fetch;
  const baseUrl = options.baseUrl ?? "https://api.github.com";
  const resolve = (pathOrUrl: string) =>
    pathOrUrl.startsWith("https://") ? pathOrUrl : `${baseUrl}${pathOrUrl}`;

  async function request(url: string, accept: string): Promise<Response> {
    let response: Response;
    try {
      // Redirects are followed; fetch drops Authorization on the cross-origin
      // hop to asset storage, which rejects requests that carry it.
      response = await fetchImpl(url, {
        headers: {
          Accept: accept,
          Authorization: `Bearer ${options.token}`,
          "User-Agent": "abinest-plugin-registry",
          "X-GitHub-Api-Version": API_VERSION,
        },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (error) {
      throw new GitHubRequestError(`GET ${url} failed: ${(error as Error).message}`);
    }
    if (!response.ok) {
      const body = (await response.text().catch(() => "")).slice(0, 300);
      const rateLimited =
        response.status === 429 ||
        (response.status === 403 && response.headers.get("x-ratelimit-remaining") === "0");
      const what = rateLimited ? "rate limited" : `HTTP ${response.status}`;
      throw new GitHubRequestError(`GET ${url} failed: ${what} ${body}`.trim(), response.status);
    }
    return response;
  }

  async function readJson(response: Response, url: string): Promise<unknown> {
    try {
      return await response.json();
    } catch (error) {
      throw new GitHubRequestError(`GET ${url} returned invalid JSON: ${(error as Error).message}`);
    }
  }

  async function download<T>(url: string, accept: string, read: (r: Response) => Promise<T>) {
    try {
      return await read(await request(url, accept));
    } catch (error) {
      if (error instanceof GitHubRequestError) throw error;
      throw new GitHubRequestError(`GET ${url} failed: ${(error as Error).message}`);
    }
  }

  return {
    async getJson<T>(path: string): Promise<T> {
      const url = resolve(path);
      return (await readJson(await request(url, "application/vnd.github+json"), url)) as T;
    },

    async paginate<T>(path: string, pick: (body: unknown) => T[]): Promise<T[]> {
      const items: T[] = [];
      let url: string | undefined = resolve(path);
      while (url !== undefined) {
        const response = await request(url, "application/vnd.github+json");
        items.push(...pick(await readJson(response, url)));
        url = nextLink(response.headers.get("link"));
      }
      return items;
    },

    downloadAsset(url: string): Promise<string> {
      return download(url, "application/octet-stream", (response) => response.text());
    },

    getBytes(path: string, accept: string): Promise<Uint8Array> {
      return download(resolve(path), accept, async (r) => new Uint8Array(await r.arrayBuffer()));
    },
  };
}

export function nextLink(header: string | null): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(",")) {
    const match = /<([^>]+)>\s*;\s*rel="([^"]+)"/.exec(part);
    if (match && match[2]!.split(/\s+/).includes("next")) return match[1];
  }
  return undefined;
}
