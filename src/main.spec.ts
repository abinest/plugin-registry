import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { GitHubRequestError, type GitHubClient } from "./github.ts";
import { IndexReadError } from "./read-index.ts";
import { fakeTrees, PNG, WEBP, type TaggedFiles } from "./fixtures.ts";
import { run } from "./main.ts";

interface Release {
  tag: string;
  publishedAt?: string;
  prerelease?: boolean;
}

const REPO = "abinest/hello-plugin";
const assetUrl = (tag: string, name: string) =>
  `https://api.github.com/repos/${REPO}/releases/assets/${tag}/${name}`;

/** A client serving `releases` of one plugin repository, or failing every request. */
function client(
  releases: Release[],
  options: { fail?: boolean; failBlob?: string; files?: TaggedFiles; id?: string } = {},
) {
  const downloads: string[] = [];
  const trees = fakeTrees(
    Object.fromEntries(releases.map(({ tag }) => [tag, options.files?.[tag] ?? {}])),
  );
  const fake: GitHubClient = {
    getJson: trees.client.getJson,
    async paginate<T>(path: string, pick: (body: unknown) => T[]): Promise<T[]> {
      if (options.fail) throw new GitHubRequestError("HTTP 502", 502);
      if (path.startsWith("/installation/repositories")) {
        return pick({ repositories: [{ full_name: REPO, archived: false, topics: ["abinest-plugin"] }] });
      }
      return pick(
        releases.map(({ tag, publishedAt, prerelease }) => ({
          tag_name: tag,
          draft: false,
          prerelease: prerelease ?? false,
          published_at: publishedAt ?? "2026-01-01T00:00:00Z",
          created_at: "2026-01-01T00:00:00Z",
          assets: [`${options.id ?? "hello-plugin"}-${tag}.tgz`, `${options.id ?? "hello-plugin"}-${tag}.tgz.sha256`, "plugin.json"].map(
            (name) => ({ name, url: assetUrl(tag, name) }),
          ),
        })),
      );
    },
    async getBytes(path: string, accept: string): Promise<Uint8Array> {
      if (options.failBlob && path.endsWith(options.failBlob)) {
        throw new GitHubRequestError("HTTP 502", 502);
      }
      return trees.client.getBytes(path, accept);
    },
    async downloadAsset(url: string) {
      downloads.push(url);
      const tag = url.split("/").at(-2)!;
      return JSON.stringify({ id: options.id ?? "hello-plugin", version: tag });
    },
  };
  return { client: fake, downloads, blobs: trees.blobs };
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

describe("run with listing files", () => {
  const first = { tag: "0.1.0" };
  const second = { tag: "0.2.0", publishedAt: "2026-02-01T00:00:00Z" };
  const files: TaggedFiles = {
    "0.1.0": { "icon.png": PNG, "screenshots/a.png": PNG, "CHANGELOG.md": "one\n" },
    "0.2.0": { "icon.png": new Uint8Array(256 * 1024 + 1), "CHANGELOG.md": "two\n" },
  };

  async function sync(
    ws: Awaited<ReturnType<typeof workspace>>,
    releases: Release[],
    options: Parameters<typeof client>[1] & { fullRebuild?: boolean } = {},
  ) {
    const fake = client(releases, { files, ...options });
    const report = await run({
      ...ws,
      fullRebuild: options.fullRebuild ?? false,
      client: fake.client,
      log: silent,
    });
    return { ...fake, report };
  }

  /** Every file under `listing/`, with its content. */
  async function stored(dir: string): Promise<Record<string, string>> {
    const entries = await readdir(join(dir, "listing"), { recursive: true, withFileTypes: true }).catch(
      () => [],
    );
    const result: Record<string, string> = {};
    for (const entry of entries.filter((e) => e.isFile())) {
      const path = join(entry.parentPath, entry.name);
      result[path.slice(dir.length + 1)] = (await readFile(path)).toString("latin1");
    }
    return result;
  }

  const listingOf = async (indexPath: string, id = "hello-plugin") =>
    JSON.parse(await readFile(indexPath, "utf8")).plugins[id]?.listing;

  it("prints a warning annotation for a listing file", async () => {
    const ws = await workspace(EMPTY);
    let output = "";
    await run({
      ...ws,
      fullRebuild: false,
      client: client([second], { files }).client,
      log: (text) => (output += text),
    });
    assert.match(output, /^::warning::abinest\/hello-plugin 0\.2\.0: icon\.png is larger than 256 KiB$/m);
    assert.match(output, /0 skipped, 2 listing warnings, 1 plugins indexed/);
  });

  it("stores the files of a new release and records them", async () => {
    const ws = await workspace(EMPTY);
    await sync(ws, [first]);
    assert.deepEqual(Object.keys(await stored(ws.dir)).sort(), [
      "listing/hello-plugin/CHANGELOG.md",
      "listing/hello-plugin/icon.png",
      "listing/hello-plugin/screenshots/01.png",
    ]);
    assert.equal((await listingOf(ws.indexPath)).version, "0.1.0");
  });

  it("replaces them with the new release alone", async () => {
    const ws = await workspace(EMPTY);
    await sync(ws, [first]);
    const { report } = await sync(ws, [first, second]);
    assert.deepEqual(await stored(ws.dir), { "listing/hello-plugin/CHANGELOG.md": "two\n" });
    assert.deepEqual(await listingOf(ws.indexPath), {
      version: "0.2.0",
      changelog: "listing/hello-plugin/CHANGELOG.md",
    });
    assert.deepEqual(
      report.listingWarnings.map((w) => [w.tag, w.reason]),
      [
        ["0.2.0", "icon.png is larger than 256 KiB"],
        ["0.2.0", "screenshots/ is missing"],
      ],
    );
    assert.deepEqual(report.problems, []);
  });

  it("drops the listing when the new release has no files", async () => {
    const ws = await workspace(EMPTY);
    await sync(ws, [first]);
    await sync(ws, [first, { tag: "0.3.0", publishedAt: "2026-03-01T00:00:00Z" }]);
    assert.deepEqual(await stored(ws.dir), {});
    assert.equal(await listingOf(ws.indexPath), undefined);
  });

  it("reads nothing when a tag moves, until a full rebuild", async () => {
    const ws = await workspace(EMPTY);
    await sync(ws, [first]);
    const moved = { "0.1.0": { "icon.png": Uint8Array.from([...PNG, 2]) } };
    const delta = await sync(ws, [first], { files: moved });
    assert.deepEqual(delta.blobs, []);
    assert.equal((await stored(ws.dir))["listing/hello-plugin/CHANGELOG.md"], "one\n");

    await sync(ws, [first], { files: moved, fullRebuild: true });
    assert.deepEqual(Object.keys(await stored(ws.dir)), ["listing/hello-plugin/icon.png"]);
  });

  it("leaves the listing alone when an older or a pre-release is added", async () => {
    const ws = await workspace(EMPTY);
    await sync(ws, [second], { files: { "0.2.0": { "icon.png": WEBP, "CHANGELOG.md": "two\n" } } });
    const before = await stored(ws.dir);
    const added = await sync(ws, [
      second,
      { tag: "0.1.1", publishedAt: "2026-03-01T00:00:00Z" },
      { tag: "0.3.0", publishedAt: "2026-04-01T00:00:00Z", prerelease: true },
    ]);
    assert.deepEqual(added.blobs, []);
    assert.deepEqual(await stored(ws.dir), before);
    assert.equal((await listingOf(ws.indexPath)).version, "0.2.0");
  });

  it("adds a listing to an already indexed release only in a full rebuild", async () => {
    const ws = await workspace(EMPTY);
    await sync(ws, [first], { files: {} });
    await sync(ws, [first]);
    assert.equal(await listingOf(ws.indexPath), undefined);
    await sync(ws, [first], { fullRebuild: true });
    assert.equal((await listingOf(ws.indexPath)).version, "0.1.0");
  });

  it("removes the folder of a plugin a full rebuild drops", async () => {
    const ws = await workspace(EMPTY);
    await sync(ws, [first]);
    await sync(ws, [], { fullRebuild: true });
    assert.deepEqual(await stored(ws.dir), {});
    await assert.rejects(readdir(join(ws.dir, "listing")), /ENOENT/);
  });

  it("writes byte-identical results for repeated full rebuilds", async () => {
    const ws = await workspace(EMPTY);
    await sync(ws, [first], { fullRebuild: true });
    const index = await readFile(ws.indexPath, "utf8");
    const before = await stored(ws.dir);
    await sync(ws, [first], { fullRebuild: true });
    assert.equal(await readFile(ws.indexPath, "utf8"), index);
    assert.deepEqual(await stored(ws.dir), before);
  });

  it("indexes a plugin whose id cannot name a folder without touching other files", async () => {
    const ws = await workspace(EMPTY);
    const bystander = join(ws.dir, "keep.txt");
    await writeFile(bystander, "keep");
    for (const fullRebuild of [false, true]) {
      const { report } = await sync(ws, [first], { id: "..", fullRebuild });
      assert.equal(await readFile(bystander, "utf8"), "keep");
      assert.deepEqual(await stored(ws.dir), {});
      assert.equal(await listingOf(ws.indexPath, ".."), undefined);
      if (!fullRebuild) assert.match(report.listingWarnings[0]!.reason, /not a valid plugin id/);
    }
  });

  for (const fullRebuild of [false, true]) {
    it(`changes nothing when a listing file cannot be read (full rebuild: ${fullRebuild})`, async () => {
      const ws = await workspace(EMPTY);
      await sync(ws, [first]);
      const index = await readFile(ws.indexPath, "utf8");
      const before = await stored(ws.dir);
      const next = { "0.2.0": { "icon.png": WEBP, "screenshots/a.png": PNG, "CHANGELOG.md": "two" } };
      await assert.rejects(
        sync(ws, [first, second], { files: next, failBlob: "screenshots/a.png", fullRebuild }),
        GitHubRequestError,
      );
      assert.equal(await readFile(ws.indexPath, "utf8"), index);
      assert.deepEqual(await stored(ws.dir), before);
    });
  }
});
