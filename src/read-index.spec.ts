import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { indexedRelease } from "./fixtures.ts";
import { IndexReadError, parseIndex, readIndexFile } from "./read-index.ts";
import { serializeIndex } from "./serialize.ts";

describe("readIndexFile", () => {
  it("fails when the file is missing", async () => {
    const dir = await mkdtemp(join(tmpdir(), "registry-"));
    await assert.rejects(readIndexFile(join(dir, "index.json")), IndexReadError);
  });

  it("reads a valid file", async () => {
    const dir = await mkdtemp(join(tmpdir(), "registry-"));
    const path = join(dir, "index.json");
    await writeFile(path, '{ "formatVersion": 1, "plugins": {} }\n');
    const index = await readIndexFile(path);
    assert.equal(index.plugins.size, 0);
  });
});

describe("parseIndex", () => {
  it("rejects invalid JSON", () => {
    assert.throws(() => parseIndex("{ not json"), IndexReadError);
  });

  it("rejects an unknown formatVersion", () => {
    assert.throws(() => parseIndex('{ "formatVersion": 2, "plugins": {} }'), /formatVersion 2/);
  });

  it("rejects a missing formatVersion", () => {
    assert.throws(() => parseIndex('{ "plugins": {} }'), IndexReadError);
  });

  it("rejects a non-object root", () => {
    assert.throws(() => parseIndex("[]"), IndexReadError);
  });

  it("names the path of a broken release", () => {
    const text = JSON.stringify({
      formatVersion: 1,
      plugins: { hello: { repository: "abinest/hello", releases: [{ version: 1 }] } },
    });
    assert.throws(() => parseIndex(text), /plugins\["hello"\]\.releases\[0\]/);
  });

  it("reads plugins and releases", () => {
    const release = indexedRelease({ manifest: { id: "hello-plugin", version: "0.1.0", extra: [1] } });
    const text = JSON.stringify({
      formatVersion: 1,
      plugins: { "hello-plugin": { repository: "abinest/hello-plugin", releases: [release] } },
    });
    const index = parseIndex(text);
    assert.deepEqual(index.plugins.get("hello-plugin"), {
      repository: "abinest/hello-plugin",
      releases: [release],
    });
  });

  const withListing = (listing: unknown) =>
    JSON.stringify({
      formatVersion: 1,
      plugins: { hello: { repository: "abinest/hello", releases: [], listing } },
    });

  it("reads a full, a partial and an absent listing", () => {
    const full = {
      version: "0.2.0",
      icon: "listing/hello/icon.png",
      screenshots: ["listing/hello/screenshots/01.png"],
      changelog: "listing/hello/CHANGELOG.md",
    };
    assert.deepEqual(parseIndex(withListing(full)).plugins.get("hello")?.listing, full);
    const partial = { version: "0.2.0", changelog: "listing/hello/CHANGELOG.md" };
    assert.deepEqual(parseIndex(withListing(partial)).plugins.get("hello")?.listing, partial);
    assert.equal("listing" in parseIndex(withListing(undefined)).plugins.get("hello")!, false);
  });

  it("rejects a malformed listing and names the path", () => {
    for (const listing of ["x", null, {}, { version: 1 }, { version: "1", icon: 2 },
      { version: "1", screenshots: "a" }, { version: "1", screenshots: [1] }, { version: "1", changelog: [] }]) {
      assert.throws(() => parseIndex(withListing(listing)), IndexReadError, JSON.stringify(listing));
    }
    assert.throws(() => parseIndex(withListing({ version: 1 })), /plugins\["hello"\]\.listing\.version/);
  });

  it("keeps an id named __proto__ as a plugin", () => {
    const text = `{ "formatVersion": 1, "plugins": { "__proto__": ${JSON.stringify({
      repository: "abinest/odd",
      releases: [],
    })} } }`;
    const index = parseIndex(text);
    assert.equal(index.plugins.get("__proto__")?.repository, "abinest/odd");
    assert.match(serializeIndex(index), /"__proto__": \{/);
  });
});
