import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { GitHubRequestError, type GitHubClient } from "./github.ts";
import { IndexReadError } from "./read-index.ts";
import { run } from "./main.ts";

interface Release {
  tag: string;
  publishedAt?: string;
}

const REPO = "abinest/hello-plugin";
const assetUrl = (tag: string, name: string) =>
  `https://api.github.com/repos/${REPO}/releases/assets/${tag}/${name}`;

/** A client serving `releases` of one plugin repository, or failing every request. */
function client(releases: Release[], options: { fail?: boolean } = {}) {
  const downloads: string[] = [];
  const fake: GitHubClient = {
    async getJson() {
      throw new GitHubRequestError("unexpected", 404);
    },
    async paginate<T>(path: string, pick: (body: unknown) => T[]): Promise<T[]> {
      if (options.fail) throw new GitHubRequestError("HTTP 502", 502);
      if (path.startsWith("/installation/repositories")) {
        return pick({ repositories: [{ full_name: REPO, archived: false, topics: ["abinest-plugin"] }] });
      }
      return pick(
        releases.map(({ tag, publishedAt }) => ({
          tag_name: tag,
          draft: false,
          prerelease: false,
          published_at: publishedAt ?? "2026-01-01T00:00:00Z",
          created_at: "2026-01-01T00:00:00Z",
          assets: ["hello-plugin-" + tag + ".tgz", "hello-plugin-" + tag + ".tgz.sha256", "plugin.json"].map(
            (name) => ({ name, url: assetUrl(tag, name) }),
          ),
        })),
      );
    },
    async downloadAsset(url: string) {
      downloads.push(url);
      const tag = url.split("/").at(-2)!;
      return JSON.stringify({ id: "hello-plugin", version: tag });
    },
  };
  return { client: fake, downloads };
}

async function workspace(indexText?: string) {
  const dir = await mkdtemp(join(tmpdir(), "registry-main-"));
  const indexPath = join(dir, "index.json");
  if (indexText !== undefined) await writeFile(indexPath, indexText);
  return { dir, indexPath, commitMessagePath: join(dir, "commit-message.txt") };
}

const EMPTY = '{\n  "formatVersion": 1,\n  "plugins": {}\n}\n';
const silent = () => {};

async function versions(indexPath: string): Promise<string[]> {
  const index = JSON.parse(await readFile(indexPath, "utf8"));
  return (index.plugins["hello-plugin"]?.releases ?? []).map((r: { version: string }) => r.version);
}

describe("run in delta mode", () => {
  it("adds new releases and writes the commit message", async () => {
    const ws = await workspace(EMPTY);
    await run({ ...ws, fullRebuild: false, client: client([{ tag: "0.1.0" }]).client, log: silent });
    assert.deepEqual(await versions(ws.indexPath), ["0.1.0"]);
    assert.equal(
      await readFile(ws.commitMessagePath, "utf8"),
      "Update plugin index\n\n+hello-plugin@0.1.0\n",
    );
  });

  it("does not download known releases and leaves the file byte-identical", async () => {
    const ws = await workspace(EMPTY);
    await run({ ...ws, fullRebuild: false, client: client([{ tag: "0.1.0" }]).client, log: silent });
    const first = await readFile(ws.indexPath, "utf8");
    const second = client([{ tag: "0.1.0" }]);
    await run({ ...ws, fullRebuild: false, client: second.client, log: silent });
    assert.deepEqual(second.downloads, []);
    assert.equal(await readFile(ws.indexPath, "utf8"), first);
  });

  it("keeps entries whose release was deleted", async () => {
    const ws = await workspace(EMPTY);
    await run({ ...ws, fullRebuild: false, client: client([{ tag: "0.1.0" }]).client, log: silent });
    await run({ ...ws, fullRebuild: false, client: client([]).client, log: silent });
    assert.deepEqual(await versions(ws.indexPath), ["0.1.0"]);
  });

  it("adds back a hand-removed entry whose release still exists", async () => {
    const ws = await workspace(EMPTY);
    await run({ ...ws, fullRebuild: false, client: client([{ tag: "0.1.0" }]).client, log: silent });
    await writeFile(ws.indexPath, EMPTY);
    await run({ ...ws, fullRebuild: false, client: client([{ tag: "0.1.0" }]).client, log: silent });
    assert.deepEqual(await versions(ws.indexPath), ["0.1.0"]);
  });

  it("fails on an invalid committed index without touching it", async () => {
    const ws = await workspace("{ broken");
    await assert.rejects(
      run({ ...ws, fullRebuild: false, client: client([{ tag: "0.1.0" }]).client, log: silent }),
      IndexReadError,
    );
    assert.equal(await readFile(ws.indexPath, "utf8"), "{ broken");
  });

  it("fails on a missing committed index", async () => {
    const ws = await workspace();
    await assert.rejects(
      run({ ...ws, fullRebuild: false, client: client([]).client, log: silent }),
      IndexReadError,
    );
  });

  it("leaves the file unchanged when GitHub fails", async () => {
    const ws = await workspace(EMPTY);
    await assert.rejects(
      run({ ...ws, fullRebuild: false, client: client([], { fail: true }).client, log: silent }),
      GitHubRequestError,
    );
    assert.equal(await readFile(ws.indexPath, "utf8"), EMPTY);
  });

  it("appends the job summary", async () => {
    const ws = await workspace(EMPTY);
    const summaryPath = join(ws.dir, "summary.md");
    await writeFile(summaryPath, "earlier step\n");
    await run({ ...ws, summaryPath, fullRebuild: false, client: client([{ tag: "0.1.0" }]).client, log: silent });
    const summary = await readFile(summaryPath, "utf8");
    assert.ok(summary.startsWith("earlier step\n## Plugin index (delta)"));
  });
});

describe("run in full-rebuild mode", () => {
  it("drops releases that no longer exist and lists them", async () => {
    const ws = await workspace(EMPTY);
    await run({
      ...ws,
      fullRebuild: false,
      client: client([{ tag: "0.1.0" }, { tag: "0.2.0", publishedAt: "2026-02-01T00:00:00Z" }]).client,
      log: silent,
    });
    const rebuild = client([{ tag: "0.2.0", publishedAt: "2026-02-01T00:00:00Z" }]);
    await run({ ...ws, fullRebuild: true, client: rebuild.client, log: silent });
    assert.deepEqual(await versions(ws.indexPath), ["0.2.0"]);
    assert.equal(rebuild.downloads.length, 1);
    assert.equal(await readFile(ws.commitMessagePath, "utf8"), "Rebuild plugin index\n\n-hello-plugin@0.1.0\n");
  });

  it("recovers from an invalid committed index", async () => {
    const ws = await workspace("{ broken");
    const report = await run({ ...ws, fullRebuild: true, client: client([{ tag: "0.1.0" }]).client, log: silent });
    assert.deepEqual(await versions(ws.indexPath), ["0.1.0"]);
    assert.match(report.committedUnreadable ?? "", /not valid JSON/);
  });

  it("leaves the file unchanged when GitHub fails", async () => {
    const ws = await workspace("{ broken");
    await assert.rejects(
      run({ ...ws, fullRebuild: true, client: client([], { fail: true }).client, log: silent }),
      GitHubRequestError,
    );
    assert.equal(await readFile(ws.indexPath, "utf8"), "{ broken");
  });
});
