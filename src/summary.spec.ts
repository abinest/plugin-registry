import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { indexedRelease } from "./fixtures.ts";
import { renderAnnotations, renderCommitMessage, renderSummary, type RunReport } from "./summary.ts";

function report(overrides: Partial<RunReport> = {}): RunReport {
  return {
    mode: "delta",
    repositories: ["abinest/hello-plugin"],
    added: [{ id: "hello-plugin", version: "0.2.0", repository: "abinest/hello-plugin" }],
    removed: [],
    problems: [
      {
        repository: "abinest/hello-plugin",
        tag: "0.3.0",
        reason: 'plugin.json version "0.2.9" does not match tag "0.3.0"',
      },
    ],
    listingWarnings: [],
    index: {
      plugins: new Map([
        [
          "hello-plugin",
          {
            repository: "abinest/hello-plugin",
            releases: [indexedRelease(), indexedRelease({ version: "0.2.0" })],
          },
        ],
      ]),
    },
    ...overrides,
  };
}

describe("renderSummary", () => {
  it("renders a delta run", () => {
    assert.equal(
      renderSummary(report()),
      [
        "## Plugin index (delta)",
        "",
        "Index holds 1 plugins and 2 releases.",
        "",
        "Repositories read (1): `abinest/hello-plugin`",
        "",
        "### Added (1)",
        "",
        "- `hello-plugin@0.2.0` from `abinest/hello-plugin`",
        "",
        "### Skipped (1)",
        "",
        "| Repository | Tag | Reason |",
        "| --- | --- | --- |",
        '| abinest/hello-plugin | 0.3.0 | plugin.json version "0.2.9" does not match tag "0.3.0" |',
        "",
        "### Listing warnings (0)",
        "",
        "None.",
        "",
      ].join("\n"),
    );
  });

  it("lists removals in a full rebuild", () => {
    const text = renderSummary(
      report({
        mode: "full-rebuild",
        added: [],
        problems: [],
        removed: [{ id: "hello-plugin", version: "0.1.0", repository: "abinest/hello-plugin" }],
      }),
    );
    assert.match(text, /^## Plugin index \(full rebuild\)$/m);
    assert.match(text, /### Removed \(1\)\n\n- `hello-plugin@0\.1\.0` from `abinest\/hello-plugin`/);
    assert.match(text, /### Skipped \(0\)\n\nNone\./);
  });

  it("says when removals are unknown", () => {
    const text = renderSummary(
      report({ mode: "full-rebuild", committedUnreadable: "index.json is not valid JSON" }),
    );
    assert.match(text, /removals are unknown: index\.json is not valid JSON/);
  });

  it("lists listing warnings apart from skipped releases", () => {
    const text = renderSummary(
      report({
        problems: [],
        listingWarnings: [
          { repository: "abinest/hello-plugin", tag: "0.2.0", reason: "icon.png is missing" },
        ],
      }),
    );
    assert.match(text, /### Skipped \(0\)\n\nNone\./);
    assert.match(
      text,
      /### Listing warnings \(1\)\n\n[^#]*\| abinest\/hello-plugin \| 0\.2\.0 \| icon\.png is missing \|/,
    );
  });

  it("escapes pipes in table cells", () => {
    const text = renderSummary(
      report({ problems: [{ repository: "abinest/x", tag: "1.0.0", reason: "a | b" }] }),
    );
    assert.match(text, /a \\\| b/);
  });
});

describe("renderAnnotations", () => {
  it("writes one warning per problem and escapes newlines", () => {
    const text = renderAnnotations([
      { repository: "abinest/x", tag: "1.0.0", reason: "line one\nline two 100%" },
    ]);
    assert.equal(text, "::warning::abinest/x 1.0.0: line one%0Aline two 100%25\n");
  });
});

describe("renderCommitMessage", () => {
  it("lists added releases in delta mode", () => {
    assert.equal(renderCommitMessage(report()), "Update plugin index\n\n+hello-plugin@0.2.0\n");
  });

  it("lists added and removed releases in a full rebuild", () => {
    assert.equal(
      renderCommitMessage(
        report({
          mode: "full-rebuild",
          removed: [{ id: "old", version: "0.1.0", repository: "abinest/old" }],
        }),
      ),
      "Rebuild plugin index\n\n+hello-plugin@0.2.0\n-old@0.1.0\n",
    );
  });

  it("has only a subject when nothing was added or removed", () => {
    assert.equal(renderCommitMessage(report({ mode: "full-rebuild", added: [] })), "Rebuild plugin index\n");
  });
});
