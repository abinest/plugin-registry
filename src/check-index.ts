import { stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { readIndexFile } from "./read-index.ts";
import type { PluginIndex } from "./types.ts";

/** The paths the index lists under `listing` that are not files below `root`. */
export async function missingListingFiles(index: PluginIndex, root: string): Promise<string[]> {
  const missing: string[] = [];
  for (const { listing } of index.plugins.values()) {
    if (!listing) continue;
    for (const path of [listing.icon, ...(listing.screenshots ?? []), listing.changelog]) {
      if (path === undefined) continue;
      const stats = await stat(join(root, path)).catch(() => undefined);
      if (!stats?.isFile()) missing.push(path);
    }
  }
  return missing;
}

async function main(): Promise<void> {
  const path = process.argv[2] ?? "index.json";
  const index = await readIndexFile(path);
  const missing = await missingListingFiles(index, dirname(path));
  if (missing.length) throw new Error(`${path} lists files that do not exist: ${missing.join(", ")}`);
  const releases = [...index.plugins.values()].reduce((n, p) => n + p.releases.length, 0);
  console.log(`${path} is valid: ${index.plugins.size} plugins, ${releases} releases`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => {
    console.error(`::error::${(error as Error).message}`);
    process.exitCode = 1;
  });
}
