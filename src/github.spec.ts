import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createGitHubClient, GitHubRequestError, nextLink } from "./github.ts";

type Route = (url: string, init: RequestInit) => Response | Promise<Response>;

function stubFetch(route: Route) {
  const calls: { url: string; headers: Record<string, string> }[] = [];
  const fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = String(input);
    calls.push({ url, headers: init.headers as Record<string, string> });
    return route(url, init);
  }) as typeof globalThis.fetch;
  return { fetch, calls };
}

const json = (body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status: 200, headers });

describe("nextLink", () => {
  it("finds the next page", () => {
    const header =
      '<https://api.github.com/x?page=2>; rel="next", <https://api.github.com/x?page=5>; rel="last"';
    assert.equal(nextLink(header), "https://api.github.com/x?page=2");
  });

  it("returns undefined on the last page", () => {
    assert.equal(nextLink('<https://api.github.com/x?page=1>; rel="first"'), undefined);
    assert.equal(nextLink(null), undefined);
  });
});

describe("createGitHubClient", () => {
  it("sends the token and API version", async () => {
    const { fetch, calls } = stubFetch(() => json({ ok: true }));
    await createGitHubClient({ token: "t0k", fetch }).getJson("/rate_limit");
    assert.equal(calls[0]!.url, "https://api.github.com/rate_limit");
    assert.equal(calls[0]!.headers.Authorization, "Bearer t0k");
    assert.equal(calls[0]!.headers["X-GitHub-Api-Version"], "2022-11-28");
  });

  it("follows every page", async () => {
    const { fetch, calls } = stubFetch((url) => {
      const page = Number(new URL(url).searchParams.get("page") ?? "1");
      const link = page < 3 ? `<https://api.github.com/items?page=${page + 1}>; rel="next"` : "";
      return json([page], link ? { link } : {});
    });
    const items = await createGitHubClient({ token: "t", fetch }).paginate<number>(
      "/items",
      (body) => body as number[],
    );
    assert.deepEqual(items, [1, 2, 3]);
    assert.equal(calls.length, 3);
  });

  it("downloads an asset as octet-stream", async () => {
    const { fetch, calls } = stubFetch(() => new Response('{"id":"hello"}\n'));
    const text = await createGitHubClient({ token: "t", fetch }).downloadAsset(
      "https://api.github.com/repos/abinest/hello/releases/assets/1",
    );
    assert.equal(text, '{"id":"hello"}\n');
    assert.equal(calls[0]!.headers.Accept, "application/octet-stream");
  });

  it("returns bytes unchanged", async () => {
    const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff, 0xfe]);
    const { fetch, calls } = stubFetch(() => new Response(bytes));
    const result = await createGitHubClient({ token: "t", fetch }).getBytes(
      "/repos/abinest/hello/git/blobs/abc",
      "application/vnd.github.raw+json",
    );
    assert.deepEqual(result, bytes);
    assert.equal(calls[0]!.url, "https://api.github.com/repos/abinest/hello/git/blobs/abc");
    assert.equal(calls[0]!.headers.Accept, "application/vnd.github.raw+json");
  });

  it("throws when bytes cannot be fetched", async () => {
    const { fetch } = stubFetch(() => new Response("bad gateway", { status: 502 }));
    await assert.rejects(
      createGitHubClient({ token: "t", fetch }).getBytes("/x", "*/*"),
      (error: unknown) => error instanceof GitHubRequestError && error.status === 502,
    );
  });

  it("throws on a server error", async () => {
    const { fetch } = stubFetch(() => new Response("bad gateway", { status: 502 }));
    await assert.rejects(
      createGitHubClient({ token: "t", fetch }).getJson("/x"),
      (error: unknown) =>
        error instanceof GitHubRequestError && error.status === 502 && /HTTP 502/.test(error.message),
    );
  });

  it("throws on an exhausted rate limit", async () => {
    const { fetch } = stubFetch(
      () => new Response("limit", { status: 403, headers: { "x-ratelimit-remaining": "0" } }),
    );
    await assert.rejects(
      createGitHubClient({ token: "t", fetch }).getJson("/x"),
      (error: unknown) => error instanceof GitHubRequestError && /rate limited/.test(error.message),
    );
  });

  it("throws on 429", async () => {
    const { fetch } = stubFetch(() => new Response("slow down", { status: 429 }));
    await assert.rejects(
      createGitHubClient({ token: "t", fetch }).paginate("/x", () => []),
      (error: unknown) => error instanceof GitHubRequestError && error.status === 429,
    );
  });

  it("throws on a failed asset download", async () => {
    const { fetch } = stubFetch(() => new Response("gone", { status: 404 }));
    await assert.rejects(
      createGitHubClient({ token: "t", fetch }).downloadAsset("https://api.github.com/a/1"),
      GitHubRequestError,
    );
  });

  it("wraps network errors", async () => {
    const { fetch } = stubFetch(() => {
      throw new TypeError("fetch failed");
    });
    await assert.rejects(
      createGitHubClient({ token: "t", fetch }).getJson("/x"),
      (error: unknown) => error instanceof GitHubRequestError && /fetch failed/.test(error.message),
    );
  });
});
