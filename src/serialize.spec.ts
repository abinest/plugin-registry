import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, it } from "node:test";
import { indexedRelease } from "./fixtures.ts";
import { parseIndex } from "./read-index.ts";
import { serializeIndex } from "./serialize.ts";
import { emptyIndex, type IndexedPlugin, type PluginIndex } from "./types.ts";

function indexOf(entries: [string, IndexedPlugin][]): PluginIndex {
  return { plugins: new Map(entries) };
}

describe("serializeIndex", () => {
  it("writes an empty index", () => {
    assert.equal(serializeIndex(emptyIndex()), '{\n  "formatVersion": 1,\n  "plugins": {}\n}\n');
  });

  it("reproduces the committed index.json byte for byte", async () => {
    const committed = await readFile(new URL("../index.json", import.meta.url), "utf8");
    assert.equal(serializeIndex(parseIndex(committed)), committed);
  });

  it("writes two-space JSON with a trailing newline that parses back", () => {
    const index = indexOf([
      ["hello-plugin", { repository: "abinest/hello-plugin", releases: [indexedRelease()] }],
    ]);
    const text = serializeIndex(index);
    assert.ok(text.endsWith("}\n"));
    assert.equal(text, `${JSON.stringify(JSON.parse(text), null, 2)}\n`);
  });

  it("is byte-identical after a read and write round trip", () => {
    const index = indexOf([
      ["b", { repository: "abinest/b", releases: [indexedRelease({ id: "b" })] }],
      ["a", { repository: "abinest/a", releases: [indexedRelease({ id: "a" })] }],
    ]);
    const once = serializeIndex(index);
    assert.equal(serializeIndex(parseIndex(once)), once);
  });

  it("sorts plugins by id, including integer-like ids", () => {
    const plugin = (repository: string): IndexedPlugin => ({ repository, releases: [] });
    const text = serializeIndex(
      indexOf([
        ["zeta", plugin("abinest/z")],
        ["10", plugin("abinest/ten")],
        ["alpha", plugin("abinest/a")],
        ["2", plugin("abinest/two")],
      ]),
    );
    const order = [...text.matchAll(/^ {4}"([^"]+)": \{/gm)].map((m) => m[1]);
    assert.deepEqual(order, ["10", "2", "alpha", "zeta"]);
  });

  it("orders releases by publishedAt descending, then version", () => {
    const releases = [
      indexedRelease({ version: "0.1.0", publishedAt: "2026-01-01T00:00:00Z" }),
      indexedRelease({ version: "0.3.0", publishedAt: "2026-03-01T00:00:00Z" }),
      indexedRelease({ version: "0.2.1", publishedAt: "2026-02-01T00:00:00Z" }),
      indexedRelease({ version: "0.2.0", publishedAt: "2026-02-01T00:00:00Z" }),
    ];
    const text = serializeIndex(
      indexOf([["hello-plugin", { repository: "abinest/hello-plugin", releases }]]),
    );
    const parsed = JSON.parse(text);
    assert.deepEqual(
      parsed.plugins["hello-plugin"].releases.map((r: { version: string }) => r.version),
      ["0.3.0", "0.2.1", "0.2.0", "0.1.0"],
    );
  });

  it("produces the same bytes for shuffled input", () => {
    const releases = ["0.1.0", "0.2.0", "0.3.0"].map((version, i) =>
      indexedRelease({ version, publishedAt: `2026-0${i + 1}-01T00:00:00Z` }),
    );
    const forward = indexOf([
      ["a", { repository: "abinest/a", releases }],
      ["b", { repository: "abinest/b", releases: [] }],
    ]);
    const backward = indexOf([
      ["b", { repository: "abinest/b", releases: [] }],
      ["a", { repository: "abinest/a", releases: [...releases].reverse() }],
    ]);
    assert.equal(serializeIndex(forward), serializeIndex(backward));
  });

  it("writes listing after releases in a fixed key order and reads it back byte-identically", () => {
    const listing = {
      changelog: "listing/hello-plugin/CHANGELOG.md",
      screenshots: ["listing/hello-plugin/screenshots/01.png"],
      icon: "listing/hello-plugin/icon.png",
      version: "0.1.0",
    };
    const text = serializeIndex(
      indexOf([
        ["hello-plugin", { listing, releases: [indexedRelease()], repository: "abinest/hello-plugin" }],
        ["partial", { repository: "abinest/partial", releases: [], listing: { version: "1.0.0" } }],
        ["plain", { repository: "abinest/plain", releases: [] }],
      ]),
    );
    const { plugins } = JSON.parse(text);
    assert.deepEqual(Object.keys(plugins["hello-plugin"]), ["repository", "releases", "listing"]);
    assert.deepEqual(Object.keys(plugins["hello-plugin"].listing), [
      "version",
      "icon",
      "screenshots",
      "changelog",
    ]);
    assert.deepEqual(plugins.partial.listing, { version: "1.0.0" });
    assert.deepEqual(Object.keys(plugins.plain), ["repository", "releases"]);
    assert.equal(serializeIndex(parseIndex(text)), text);
  });

  it("uses a fixed key order outside the manifest and keeps the manifest verbatim", () => {
    const release = indexedRelease({ manifest: { version: "0.1.0", id: "hello-plugin", z: { b: 1, a: 2 } } });
    const shuffled = {
      assets: release.assets,
      manifest: release.manifest,
      publishedAt: release.publishedAt,
      prerelease: release.prerelease,
      version: release.version,
    };
    const text = serializeIndex(
      indexOf([["hello-plugin", { releases: [shuffled], repository: "abinest/hello-plugin" }]]),
    );
    const plugin = JSON.parse(text).plugins["hello-plugin"];
    assert.deepEqual(Object.keys(plugin), ["repository", "releases"]);
    assert.deepEqual(Object.keys(plugin.releases[0]), [
      "version",
      "prerelease",
      "publishedAt",
      "manifest",
      "assets",
    ]);
    assert.deepEqual(Object.keys(plugin.releases[0].manifest), ["version", "id", "z"]);
    assert.deepEqual(Object.keys(plugin.releases[0].manifest.z), ["b", "a"]);
  });
});
