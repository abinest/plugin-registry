import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { missingListingFiles } from "./check-index.ts";
import type { PluginIndex } from "./types.ts";

describe("missingListingFiles", () => {
  it("names listed files that are not there", async () => {
    const root = await mkdtemp(join(tmpdir(), "registry-check-"));
    await mkdir(join(root, "listing/hello/screenshots"), { recursive: true });
    await writeFile(join(root, "listing/hello/icon.png"), "png");
    const index: PluginIndex = {
      plugins: new Map([
        [
          "hello",
          {
            repository: "abinest/hello",
            releases: [],
            listing: {
              version: "0.1.0",
              icon: "listing/hello/icon.png",
              screenshots: ["listing/hello/screenshots/01.png"],
              changelog: "listing/hello/screenshots",
            },
          },
        ],
        ["plain", { repository: "abinest/plain", releases: [] }],
      ]),
    };
    assert.deepEqual(await missingListingFiles(index, root), [
      "listing/hello/screenshots/01.png",
      "listing/hello/screenshots",
    ]);
  });
});
