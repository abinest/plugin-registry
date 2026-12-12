import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { collect } from "./collect.ts";
import { GitHubRequestError, type GitHubClient } from "./github.ts";

interface FakeRelease {
  tag_name: string;
  draft?: boolean;
  prerelease?: boolean;
  published_at?: string | null;
  assets?: { name: string; url: string }[];
}

interface FakeRepo {
  full_name: string;
  archived?: boolean;
  topics?: string[];
  releases?: FakeRelease[];
  topicsEndpoint?: string[];
}

function fakeClient(repos: FakeRepo[], assets: Record<string, string> = {}) {
  const downloads: string[] = [];
  const client: GitHubClient = {
    async getJson<T>(path: string): Promise<T> {
      const repo = repos.find((r) => path === `/repos/${r.full_name}/topics`);
      if (!repo) throw new GitHubRequestError(`unexpected ${path}`, 404);
      return { names: repo.topicsEndpoint ?? [] } as T;
    },
    async paginate<T>(path: string, pick: (body: unknown) => T[]): Promise<T[]> {
      if (path.startsWith("/installation/repositories")) {
        return pick({
          repositories: repos.map(({ full_name, archived, topics }) => ({
            full_name,
            archived: archived ?? false,
            ...(topics ? { topics } : {}),
          })),
        });
      }
      const repo = repos.find((r) => path.startsWith(`/repos/${r.full_name}/releases`));
      if (!repo) throw new GitHubRequestError(`unexpected ${path}`, 404);
      return pick(
        (repo.releases ?? []).map((r) => ({
          tag_name: r.tag_name,
          draft: r.draft ?? false,
          prerelease: r.prerelease ?? false,
          published_at: r.published_at === undefined ? "2026-01-01T00:00:00Z" : r.published_at,
          created_at: "2025-12-31T00:00:00Z",
          assets: r.assets ?? [],
        })),
      );
    },
    async getBytes(path: string): Promise<Uint8Array> {
      throw new GitHubRequestError(`unexpected ${path}`, 404);
    },
    async downloadAsset(url: string): Promise<string> {
      downloads.push(url);
      const text = assets[url];
      if (text === undefined) throw new GitHubRequestError(`no asset ${url}`, 404);
      return text;
    },
  };
  return { client, downloads };
}

const asset = (name: string, id: number) => ({
  name,
  url: `https://api.github.com/repos/abinest/hello-plugin/releases/assets/${id}`,
});

const fullRelease = (tag: string, base: number): FakeRelease => ({
  tag_name: tag,
  assets: [
    asset(`hello-plugin-${tag}.tgz`, base),
    asset(`hello-plugin-${tag}.tgz.sha256`, base + 1),
    asset("plugin.json", base + 2),
  ],
});

const never = () => false;

describe("collect", () => {
  it("reads only non-archived repositories with the plugin topic", async () => {
    const { client } = fakeClient([
      { full_name: "abinest/hello-plugin", topics: ["abinest-plugin"] },
      { full_name: "abinest/api", topics: ["backend"] },
      { full_name: "abinest/old-plugin", topics: ["abinest-plugin"], archived: true },
    ]);
    const result = await collect(client, never);
    assert.deepEqual(result.repositories, ["abinest/hello-plugin"]);
  });

  it("falls back to the topics endpoint when the list omits topics", async () => {
    const { client } = fakeClient([
      { full_name: "abinest/hello-plugin", topicsEndpoint: ["abinest-plugin"] },
      { full_name: "abinest/api", topicsEndpoint: [] },
    ]);
    assert.deepEqual((await collect(client, never)).repositories, ["abinest/hello-plugin"]);
  });

  it("drops drafts and downloads only plugin.json", async () => {
    const release = fullRelease("0.1.0", 10);
    const { client, downloads } = fakeClient(
      [
        {
          full_name: "abinest/hello-plugin",
          topics: ["abinest-plugin"],
          releases: [release, { ...fullRelease("0.3.0", 20), draft: true }],
        },
      ],
      { [asset("plugin.json", 12).url]: '{"id":"hello-plugin","version":"0.1.0"}' },
    );
    const result = await collect(client, never);
    assert.deepEqual(downloads, [asset("plugin.json", 12).url]);
    assert.equal(result.releases.length, 1);
    assert.equal(result.releases[0]!.tag, "0.1.0");
    assert.equal(result.releases[0]!.manifestText, '{"id":"hello-plugin","version":"0.1.0"}');
    assert.equal(result.releases[0]!.assets.length, 3);
  });

  it("passes a release without plugin.json on with a null manifest", async () => {
    const { client, downloads } = fakeClient([
      {
        full_name: "abinest/hello-plugin",
        topics: ["abinest-plugin"],
        releases: [{ tag_name: "0.1.0", assets: [asset("hello-plugin-0.1.0.tgz", 1)] }],
      },
    ]);
    const result = await collect(client, never);
    assert.equal(result.releases[0]!.manifestText, null);
    assert.deepEqual(downloads, []);
  });

  it("skips known releases without downloading them", async () => {
    const { client, downloads } = fakeClient(
      [
        {
          full_name: "abinest/hello-plugin",
          topics: ["abinest-plugin"],
          releases: [fullRelease("0.1.0", 10), fullRelease("0.2.0", 20)],
        },
      ],
      { [asset("plugin.json", 22).url]: "{}" },
    );
    const result = await collect(
      client,
      (repository, tag) => repository === "abinest/hello-plugin" && tag === "0.1.0",
    );
    assert.deepEqual(
      result.releases.map((r) => r.tag),
      ["0.2.0"],
    );
    assert.deepEqual(downloads, [asset("plugin.json", 22).url]);
  });

  it("carries the pre-release flag and publish time", async () => {
    const { client } = fakeClient(
      [
        {
          full_name: "abinest/hello-plugin",
          topics: ["abinest-plugin"],
          releases: [
            { ...fullRelease("1.0.0-rc.1", 30), prerelease: true, published_at: "2026-05-05T05:05:05Z" },
          ],
        },
      ],
      { [asset("plugin.json", 32).url]: "{}" },
    );
    const [release] = (await collect(client, never)).releases;
    assert.equal(release!.prerelease, true);
    assert.equal(release!.publishedAt, "2026-05-05T05:05:05Z");
  });

  it("propagates a failed download", async () => {
    const { client } = fakeClient([
      {
        full_name: "abinest/hello-plugin",
        topics: ["abinest-plugin"],
        releases: [fullRelease("0.1.0", 10)],
      },
    ]);
    await assert.rejects(collect(client, never), GitHubRequestError);
  });
});
