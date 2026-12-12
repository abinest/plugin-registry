import { appendFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { applyDelta } from "./apply-delta.ts";
import { collect } from "./collect.ts";
import { createGitHubClient, type GitHubClient } from "./github.ts";
import { listingTargets, readListing, writeListingFiles } from "./listing.ts";
import { IndexReadError, readIndexFile } from "./read-index.ts";
import { serializeIndex } from "./serialize.ts";
import {
  escapeCommand,
  renderAnnotations,
  renderCommitMessage,
  renderSummary,
  type RunReport,
} from "./summary.ts";
import {
  compareStrings,
  emptyIndex,
  releaseKey,
  type PluginIndex,
  type Problem,
  type ReleaseRef,
} from "./types.ts";

export interface RunOptions {
  indexPath: string;
  fullRebuild: boolean;
  client: GitHubClient;
  commitMessagePath?: string | undefined;
  summaryPath?: string | undefined;
  log?: (text: string) => void;
}

export async function run(options: RunOptions): Promise<RunReport> {
  const log = options.log ?? ((text: string) => process.stdout.write(text));

  let base: PluginIndex;
  let committed: PluginIndex | undefined;
  let committedUnreadable: string | undefined;
  if (options.fullRebuild) {
    base = emptyIndex();
    try {
      committed = await readIndexFile(options.indexPath);
    } catch (error) {
      if (!(error instanceof IndexReadError)) throw error;
      committedUnreadable = error.message;
    }
  } else {
    base = await readIndexFile(options.indexPath);
  }

  const known = new Set<string>();
  for (const plugin of base.plugins.values()) {
    for (const release of plugin.releases) known.add(releaseKey(plugin.repository, release.version));
  }
  const { repositories, releases } = await collect(options.client, (repository, tag) =>
    known.has(releaseKey(repository, tag)),
  );
  const delta = applyDelta(base, releases);

  // Which release is newest stable is known only now that the delta is applied.
  const files = new Map<string, Uint8Array>();
  const folders: string[] = [];
  const listingWarnings: Problem[] = [];
  for (const target of listingTargets(delta.index, options.fullRebuild ? "all" : delta.added)) {
    const result = await readListing(options.client, target);
    const plugin = delta.index.plugins.get(target.id)!;
    if (result.listing) plugin.listing = result.listing;
    else delete plugin.listing;
    if (result.folder) folders.push(result.folder);
    for (const [path, bytes] of result.files) files.set(path, bytes);
    listingWarnings.push(...result.warnings);
  }

  let added = delta.added;
  let removed: ReleaseRef[] = [];
  if (options.fullRebuild && committed) {
    const before = releaseRefs(committed);
    const after = releaseRefs(delta.index);
    added = [...after.values()].filter((r) => !before.has(refKey(r)));
    removed = [...before.values()].filter((r) => !after.has(refKey(r)));
  }

  const report: RunReport = {
    mode: options.fullRebuild ? "full-rebuild" : "delta",
    repositories,
    added,
    removed,
    problems: delta.problems,
    listingWarnings,
    index: delta.index,
    ...(committedUnreadable === undefined ? {} : { committedUnreadable }),
  };

  // Written only after every request succeeded, so a failed run never leaves
  // a partial index behind. A full rebuild has every listing, so it starts over.
  await writeListingFiles(
    dirname(options.indexPath),
    options.fullRebuild ? ["listing"] : folders,
    files,
  );
  await writeFile(options.indexPath, serializeIndex(delta.index));
  if (options.commitMessagePath) await writeFile(options.commitMessagePath, renderCommitMessage(report));
  if (options.summaryPath) await appendFile(options.summaryPath, renderSummary(report));
  log(renderAnnotations([...report.problems, ...report.listingWarnings]));
  log(
    `${report.mode}: ${added.length} added, ${removed.length} removed, ` +
      `${report.problems.length} skipped, ${report.listingWarnings.length} listing warnings, ` +
      `${delta.index.plugins.size} plugins indexed\n`,
  );
  return report;
}

function refKey(r: ReleaseRef): string {
  return `${r.id}\u0000${releaseKey(r.repository, r.version)}`;
}

function releaseRefs(index: PluginIndex): Map<string, ReleaseRef> {
  const refs: ReleaseRef[] = [];
  for (const [id, plugin] of index.plugins) {
    for (const release of plugin.releases) {
      refs.push({ id, version: release.version, repository: plugin.repository });
    }
  }
  refs.sort((a, b) => compareStrings(a.id, b.id) || compareStrings(a.version, b.version));
  return new Map(refs.map((r) => [refKey(r), r]));
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      "full-rebuild": { type: "boolean", default: false },
      "commit-message": { type: "string" },
    },
  });
  const indexPath = positionals[0] ?? "index.json";
  const token = process.env.REGISTRY_TOKEN;
  if (!token) throw new Error("REGISTRY_TOKEN is not set");
  await run({
    indexPath,
    fullRebuild: values["full-rebuild"],
    client: createGitHubClient({ token }),
    commitMessagePath: values["commit-message"],
    summaryPath: process.env.GITHUB_STEP_SUMMARY,
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => {
    console.error(`::error::${escapeCommand((error as Error).message)}`);
    process.exitCode = 1;
  });
}
