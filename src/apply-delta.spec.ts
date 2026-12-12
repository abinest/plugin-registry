import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { applyDelta } from "./apply-delta.ts";
import { indexedRelease, releaseInput } from "./fixtures.ts";
import { serializeIndex } from "./serialize.ts";
import { emptyIndex, type PluginIndex } from "./types.ts";

function single(inputs: Parameters<typeof applyDelta>[1], base: PluginIndex = emptyIndex()) {
  return applyDelta(base, inputs);
}

describe("applyDelta identity checks", () => {
  const cases: { name: string; input: ReturnType<typeof releaseInput>; reason: RegExp }[] = [
    {
      name: "manifest asset missing",
      input: releaseInput({ manifest: null }),
      reason: /no plugin\.json asset/,
    },
    {
      name: "invalid JSON",
      input: releaseInput({ manifestText: "{ nope" }),
      reason: /not valid JSON/,
    },
    {
      name: "JSON array",
      input: releaseInput({ manifestText: "[]" }),
      reason: /not a JSON object/,
    },
    {
      name: "JSON null",
      input: releaseInput({ manifestText: "null" }),
      reason: /not a JSON object/,
    },
    {
      name: "non-string id",
      input: releaseInput({ manifest: { id: 7, version: "0.1.0" } }),
      reason: /no string "id"/,
    },
    {
      name: "non-string version",
      input: releaseInput({ manifest: { id: "hello-plugin", version: 1 } }),
      reason: /no string "version"/,
    },
    {
      name: "version differs from tag",
      input: releaseInput({ tag: "0.2.0", manifest: { id: "hello-plugin", version: "0.1.0" } }),
      reason: /version "0\.1\.0" does not match tag "0\.2\.0"/,
    },
    {
      name: "archive asset missing",
      input: releaseInput({ assetNames: ["hello-plugin-0.1.0.tgz.sha256", "plugin.json"] }),
      reason: /no "hello-plugin-0\.1\.0\.tgz" asset/,
    },
    {
      name: "checksum asset missing",
      input: releaseInput({ assetNames: ["hello-plugin-0.1.0.tgz", "plugin.json"] }),
      reason: /no "hello-plugin-0\.1\.0\.tgz\.sha256" asset/,
    },
    {
      name: "archive named after another id",
      input: releaseInput({
        assetNames: ["other-0.1.0.tgz", "other-0.1.0.tgz.sha256", "plugin.json"],
      }),
      reason: /no "hello-plugin-0\.1\.0\.tgz" asset/,
    },
  ];

  for (const { name, input, reason } of cases) {
    it(`skips and reports: ${name}`, () => {
      const result = single([input]);
      assert.equal(result.index.plugins.size, 0);
      assert.deepEqual(result.added, []);
      assert.equal(result.problems.length, 1);
      assert.equal(result.problems[0]!.repository, input.repository);
      assert.equal(result.problems[0]!.tag, input.tag);
      assert.match(result.problems[0]!.reason, reason);
    });
  }

  it("indexes a valid release under its id", () => {
    const input = releaseInput({ tag: "0.2.0" });
    const result = single([input]);
    assert.deepEqual(result.problems, []);
    assert.deepEqual(result.added, [
      { id: "hello-plugin", version: "0.2.0", repository: "abinest/hello-plugin" },
    ]);
    const plugin = result.index.plugins.get("hello-plugin");
    assert.equal(plugin?.repository, "abinest/hello-plugin");
    assert.equal(plugin?.releases[0]?.version, "0.2.0");
  });

  it("keeps good releases when another one is bad", () => {
    const result = single([
      releaseInput({ tag: "0.1.0" }),
      releaseInput({ tag: "0.2.0", manifest: { id: "hello-plugin", version: "0.1.0" } }),
    ]);
    assert.equal(result.added.length, 1);
    assert.equal(result.problems.length, 1);
  });
});

describe("applyDelta release entries", () => {
  it("copies unknown manifest fields verbatim", () => {
    const manifest = { id: "hello-plugin", version: "0.1.0", description: "Says hello" };
    const result = single([releaseInput({ manifest })]);
    assert.deepEqual(result.index.plugins.get("hello-plugin")?.releases[0]?.manifest, manifest);
  });

  it("keeps an unsatisfiable engines range", () => {
    const manifest = {
      id: "hello-plugin",
      version: "0.1.0",
      engines: { core: "^99.0.0", sdk: "^0.1.0" },
    };
    const result = single([releaseInput({ manifest })]);
    assert.deepEqual(result.problems, []);
    assert.deepEqual(
      result.index.plugins.get("hello-plugin")?.releases[0]?.manifest.engines,
      manifest.engines,
    );
  });

  it("marks a pre-release", () => {
    const result = single([releaseInput({ tag: "1.0.0-rc.1", prerelease: true })]);
    assert.equal(result.index.plugins.get("hello-plugin")?.releases[0]?.prerelease, true);
  });

  it("uses the API asset URLs", () => {
    const input = releaseInput();
    input.assets[0]!.url = "https://api.github.com/repos/abinest/hello-plugin/releases/assets/123";
    const release = single([input]).index.plugins.get("hello-plugin")?.releases[0];
    assert.deepEqual(release?.assets.archive, {
      name: "hello-plugin-0.1.0.tgz",
      url: "https://api.github.com/repos/abinest/hello-plugin/releases/assets/123",
    });
    assert.equal(release?.assets.manifest.name, "plugin.json");
  });
});

describe("applyDelta ownership", () => {
  it("keeps an indexed id with its repository and reports the newcomer", () => {
    const base: PluginIndex = {
      plugins: new Map([
        ["hello-plugin", { repository: "abinest/hello-plugin", releases: [indexedRelease()] }],
      ]),
    };
    const result = single(
      [releaseInput({ repository: "abinest/hello-fork", tag: "0.2.0", publishedAt: "2025-01-01T00:00:00Z" })],
      base,
    );
    assert.deepEqual(result.added, []);
    assert.equal(result.index.plugins.get("hello-plugin")?.releases.length, 1);
    assert.equal(result.problems.length, 1);
    assert.match(result.problems[0]!.reason, /abinest\/hello-plugin/);
    assert.match(result.problems[0]!.reason, /abinest\/hello-fork/);
  });

  it("gives a new id to the repository that published it first", () => {
    const result = single([
      releaseInput({ repository: "abinest/a-plugin", id: "shared", publishedAt: "2026-01-02T00:00:00Z" }),
      releaseInput({ repository: "abinest/b-plugin", id: "shared", publishedAt: "2026-01-01T00:00:00Z" }),
    ]);
    assert.equal(result.index.plugins.get("shared")?.repository, "abinest/b-plugin");
    assert.deepEqual(
      result.problems.map((p) => p.repository),
      ["abinest/a-plugin"],
    );
  });

  it("compares each repository's earliest release of the id", () => {
    const result = single([
      releaseInput({ repository: "abinest/a-plugin", id: "shared", tag: "0.1.0", publishedAt: "2026-01-01T00:00:00Z" }),
      releaseInput({ repository: "abinest/a-plugin", id: "shared", tag: "0.2.0", publishedAt: "2026-03-01T00:00:00Z" }),
      releaseInput({ repository: "abinest/b-plugin", id: "shared", tag: "0.1.0", publishedAt: "2026-02-01T00:00:00Z" }),
    ]);
    assert.equal(result.index.plugins.get("shared")?.repository, "abinest/a-plugin");
    assert.equal(result.index.plugins.get("shared")?.releases.length, 2);
  });

  it("breaks a publish-time tie by repository name", () => {
    const result = single([
      releaseInput({ repository: "abinest/z-plugin", id: "shared" }),
      releaseInput({ repository: "abinest/m-plugin", id: "shared" }),
    ]);
    assert.equal(result.index.plugins.get("shared")?.repository, "abinest/m-plugin");
  });

  it("lets one repository publish several ids", () => {
    const result = single([
      releaseInput({ id: "hello", tag: "0.1.0" }),
      releaseInput({ id: "hello-plugin", tag: "0.2.0" }),
    ]);
    assert.equal(result.index.plugins.get("hello")?.releases.length, 1);
    assert.equal(result.index.plugins.get("hello-plugin")?.releases.length, 1);
    assert.equal(result.index.plugins.get("hello")?.repository, "abinest/hello-plugin");
  });
});

describe("applyDelta base entries", () => {
  function baseIndex(): PluginIndex {
    return {
      plugins: new Map([
        [
          "hello-plugin",
          {
            repository: "abinest/hello-plugin",
            releases: [
              indexedRelease({ version: "0.1.0" }),
              indexedRelease({ version: "1.0.0-rc.1", prerelease: true, publishedAt: "2026-02-01T00:00:00Z" }),
            ],
          },
        ],
        ["archived", { repository: "abinest/archived", releases: [indexedRelease({ id: "archived" })] }],
      ]),
    };
  }

  it("keeps entries whose releases or repositories are gone", () => {
    const base = baseIndex();
    const before = serializeIndex(base);
    const result = applyDelta(base, []);
    assert.equal(serializeIndex(result.index), before);
    assert.deepEqual(result.added, []);
  });

  it("does not re-check or change a known release", () => {
    const base = baseIndex();
    const before = serializeIndex(base);
    const promoted = releaseInput({ tag: "1.0.0-rc.1", prerelease: false, manifestText: "broken" });
    const result = applyDelta(base, [promoted]);
    assert.equal(serializeIndex(result.index), before);
    assert.deepEqual(result.problems, []);
  });

  it("appends a new release next to the base entries without mutating the base", () => {
    const base = baseIndex();
    const before = serializeIndex(base);
    const result = applyDelta(base, [releaseInput({ tag: "0.2.0", publishedAt: "2026-01-15T00:00:00Z" })]);
    assert.equal(serializeIndex(base), before);
    assert.deepEqual(
      result.index.plugins.get("hello-plugin")?.releases.map((r) => r.version).sort(),
      ["0.1.0", "0.2.0", "1.0.0-rc.1"],
    );
  });

  it("carries listing over, with and without a new release", () => {
    const base = baseIndex();
    const listing = { version: "0.1.0", icon: "listing/hello-plugin/icon.png" };
    const other = { version: "0.1.0", changelog: "listing/archived/CHANGELOG.md" };
    base.plugins.get("hello-plugin")!.listing = listing;
    base.plugins.get("archived")!.listing = other;
    const result = applyDelta(base, [releaseInput({ tag: "0.2.0" })]);
    assert.deepEqual(result.added.map((r) => r.version), ["0.2.0"]);
    assert.deepEqual(result.index.plugins.get("hello-plugin")?.listing, listing);
    assert.deepEqual(result.index.plugins.get("archived")?.listing, other);
  });

  it("reproduces the same index from an empty base", () => {
    const inputs = [
      releaseInput({ tag: "0.1.0", publishedAt: "2026-01-01T00:00:00Z" }),
      releaseInput({ tag: "0.2.0", publishedAt: "2026-01-02T00:00:00Z" }),
    ];
    const full = applyDelta(emptyIndex(), inputs);
    const stepwise = applyDelta(applyDelta(emptyIndex(), [inputs[0]!]).index, [inputs[1]!]);
    assert.equal(serializeIndex(full.index), serializeIndex(stepwise.index));
  });
});
