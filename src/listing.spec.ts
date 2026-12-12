import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { fakeTrees, indexedRelease, PNG, WEBP, type TreeFile } from "./fixtures.ts";
import { GitHubRequestError, type GitHubClient } from "./github.ts";
import { listingTargets, newestStable, readListing } from "./listing.ts";
import type { IndexedRelease, PluginIndex } from "./types.ts";

const release = (version: string, publishedAt = "2026-01-01T00:00:00Z", prerelease = false) =>
  indexedRelease({ version, publishedAt, prerelease });

function index(releases: IndexedRelease[]): PluginIndex {
  return {
    plugins: new Map([["hello-plugin", { repository: "abinest/hello-plugin", releases }]]),
  };
}

const added = (version: string) => [
  { id: "hello-plugin", version, repository: "abinest/hello-plugin" },
];

const target = (version: string) => [
  { id: "hello-plugin", repository: "abinest/hello-plugin", version },
];

describe("newestStable", () => {
  it("goes by version, not publish time", () => {
    const releases = [release("0.2.0", "2026-01-01T00:00:00Z"), release("0.1.1", "2026-02-01T00:00:00Z")];
    assert.equal(newestStable(releases)?.version, "0.2.0");
  });

  it("compares numbers, not text", () => {
    assert.equal(newestStable([release("0.9.0"), release("0.10.0")])?.version, "0.10.0");
  });

  it("ignores pre-releases", () => {
    const releases = [release("0.2.0"), release("0.3.0", "2026-02-01T00:00:00Z", true)];
    assert.equal(newestStable(releases)?.version, "0.2.0");
    assert.equal(newestStable([release("0.3.0", undefined, true)]), undefined);
  });

  it("ranks other version forms lowest, the latest published first", () => {
    const odd = [release("v9", "2026-01-01T00:00:00Z"), release("v1", "2026-03-01T00:00:00Z")];
    assert.equal(newestStable(odd)?.version, "v1");
    assert.equal(newestStable([...odd, release("0.0.1")])?.version, "0.0.1");
  });
});

describe("listingTargets", () => {
  it("takes every plugin with a stable release in a full rebuild", () => {
    assert.deepEqual(listingTargets(index([release("0.1.0")]), "all"), target("0.1.0"));
    assert.deepEqual(listingTargets(index([release("0.1.0", undefined, true)]), "all"), []);
  });

  it("takes a plugin whose newest stable release was added", () => {
    const releases = [release("0.1.0"), release("0.2.0", "2026-02-01T00:00:00Z")];
    assert.deepEqual(listingTargets(index(releases), added("0.2.0")), target("0.2.0"));
  });

  it("skips a plugin when an older or a pre-release was added", () => {
    const releases = [
      release("0.2.0"),
      release("0.1.1", "2026-02-01T00:00:00Z"),
      release("0.3.0", "2026-03-01T00:00:00Z", true),
    ];
    assert.deepEqual(listingTargets(index(releases), added("0.1.1")), []);
    assert.deepEqual(listingTargets(index(releases), added("0.3.0")), []);
    assert.deepEqual(listingTargets(index(releases), []), []);
  });
});

async function read(files: Record<string, TreeFile>, id = "hello-plugin") {
  const fake = fakeTrees({ "0.2.0": files });
  const result = await readListing(fake.client as GitHubClient, {
    id,
    repository: "abinest/hello-plugin",
    version: "0.2.0",
  });
  return { ...result, blobs: fake.blobs, reasons: result.warnings.map((w) => w.reason) };
}

const complete = {
  "icon.png": PNG,
  "screenshots/home.png": PNG,
  "screenshots/call.webp": WEBP,
  "CHANGELOG.md": "# Changes\n",
};

describe("readListing", () => {
  it("stores every file under generated names, byte for byte", async () => {
    const result = await read(complete);
    assert.deepEqual(result.listing, {
      version: "0.2.0",
      icon: "listing/hello-plugin/icon.png",
      screenshots: [
        "listing/hello-plugin/screenshots/01.webp",
        "listing/hello-plugin/screenshots/02.png",
      ],
      changelog: "listing/hello-plugin/CHANGELOG.md",
    });
    assert.equal(result.folder, "listing/hello-plugin");
    assert.deepEqual(result.files.get("listing/hello-plugin/screenshots/01.webp"), WEBP);
    assert.deepEqual(
      result.files.get("listing/hello-plugin/CHANGELOG.md"),
      new TextEncoder().encode("# Changes\n"),
    );
    assert.equal(result.files.size, 4);
    assert.deepEqual(result.warnings, []);
  });

  it("warns about each missing file and has no listing", async () => {
    const result = await read({ "plugin.json": "{}" });
    assert.equal(result.listing, undefined);
    assert.deepEqual(result.reasons, [
      "icon.png is missing",
      "screenshots/ is missing",
      "CHANGELOG.md is missing",
    ]);
    assert.deepEqual(result.warnings[0], {
      repository: "abinest/hello-plugin",
      tag: "0.2.0",
      reason: "icon.png is missing",
    });
  });

  it("keeps only the keys of the files it stored", async () => {
    const result = await read({ "CHANGELOG.md": "x" });
    assert.deepEqual(result.listing, {
      version: "0.2.0",
      changelog: "listing/hello-plugin/CHANGELOG.md",
    });
  });

  it("rejects an SVG named as a PNG", async () => {
    const result = await read({ ...complete, "icon.png": "<svg/>", "screenshots/home.png": WEBP });
    assert.equal(result.listing?.icon, undefined);
    assert.deepEqual(result.listing?.screenshots, ["listing/hello-plugin/screenshots/01.webp"]);
    assert.deepEqual(result.reasons, ["icon.png is not a PNG file", "screenshots/home.png is not a PNG file"]);
  });

  it("does not download oversized files or links", async () => {
    const big = (bytes: number) => new Uint8Array(bytes + 1);
    const result = await read({
      "icon.png": big(256 * 1024),
      "screenshots/a.png": big(2 * 1024 * 1024),
      "screenshots/b.png": { link: "../icon.png" },
      "CHANGELOG.md": { link: "README.md" },
    });
    assert.deepEqual(result.blobs, []);
    assert.equal(result.listing, undefined);
    assert.deepEqual(result.reasons, [
      "icon.png is larger than 256 KiB",
      "screenshots/a.png is larger than 2048 KiB",
      "screenshots/b.png is not a regular file",
      "CHANGELOG.md is not a regular file",
    ]);
  });

  it("accepts files of exactly the limit", async () => {
    const icon = new Uint8Array(256 * 1024);
    icon.set(PNG);
    const result = await read({ "icon.png": icon, "CHANGELOG.md": new Uint8Array(256 * 1024) });
    assert.equal(result.files.size, 2);
  });

  it("stores the first eight screenshots by name and names the others", async () => {
    const names = ["j", "a", "c", "b", "e", "d", "g", "f", "i", "h"];
    const result = await read(Object.fromEntries(names.map((n) => [`screenshots/${n}.png`, PNG])));
    assert.equal(result.listing?.screenshots?.length, 8);
    assert.equal(result.listing?.screenshots?.at(-1), "listing/hello-plugin/screenshots/08.png");
    assert.deepEqual(
      result.blobs,
      ["a", "b", "c", "d", "e", "f", "g", "h"].map((n) => `screenshots/${n}.png`),
    );
    assert.deepEqual(
      result.reasons.filter((r) => r.startsWith("screenshots/")),
      ["i", "j"].map((n) => `screenshots/${n}.png was left out: at most 8 screenshots are stored`),
    );
  });

  it("skips unsupported files and ignores dotfiles", async () => {
    const result = await read({
      "screenshots/.DS_Store": "x",
      "screenshots/a.gif": "x",
      "screenshots/b.png": PNG,
      "screenshots/old/c.png": PNG,
    });
    assert.deepEqual(result.blobs, ["screenshots/b.png"]);
    assert.deepEqual(result.reasons, [
      "icon.png is missing",
      "screenshots/a.gif is not a .png or .webp file",
      "screenshots/old is not a .png or .webp file",
      "CHANGELOG.md is missing",
    ]);
  });

  it("warns when screenshots/ is a file or holds only dotfiles", async () => {
    assert.ok((await read({ screenshots: "x" })).reasons.includes("screenshots is not a directory"));
    assert.ok(
      (await read({ "screenshots/.gitkeep": "" })).reasons.includes("screenshots/ holds no screenshot"),
    );
  });

  it("reads and stores nothing for an id that cannot name a folder", async () => {
    for (const id of ["..", "../.github", "a/b", "A", "1a", "a--b", "__proto__", "a".repeat(65)]) {
      const result = await read(complete, id);
      assert.equal(result.folder, undefined, id);
      assert.equal(result.files.size, 0, id);
      assert.equal(result.listing, undefined, id);
      assert.deepEqual(result.blobs, [], id);
      assert.match(result.reasons.join(), /not a valid plugin id/, id);
    }
    assert.equal((await read(complete, "a".repeat(64))).files.size, 4);
  });

  it("asks for the tree of the tag, not of a branch with the same name", async () => {
    const paths: string[] = [];
    const client = {
      async getJson(path: string) {
        paths.push(path);
        return { tree: [] };
      },
    } as unknown as GitHubClient;
    await readListing(client, { id: "a", repository: "abinest/a", version: "0.2.0" });
    assert.deepEqual(paths, ["/repos/abinest/a/git/trees/refs%2Ftags%2F0.2.0"]);
  });

  it("fails on a response without a tree", async () => {
    const client = { getJson: async () => ({}) } as unknown as GitHubClient;
    await assert.rejects(
      readListing(client, { id: "a", repository: "abinest/a", version: "0.2.0" }),
      GitHubRequestError,
    );
  });
});
