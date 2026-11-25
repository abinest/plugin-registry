import {
  compareStrings,
  releaseKey,
  type IndexedPlugin,
  type IndexedRelease,
  type JsonObject,
  type PluginIndex,
  type Problem,
  type ReleaseInput,
  type ReleaseRef,
} from "./types.ts";

export const MANIFEST_ASSET = "plugin.json";

export interface DeltaResult {
  index: PluginIndex;
  added: ReleaseRef[];
  problems: Problem[];
}

interface Candidate {
  id: string;
  repository: string;
  tag: string;
  release: IndexedRelease;
}

/**
 * Appends the valid releases among `inputs` to `base`. Base entries are kept
 * as they are; a full rebuild is this function applied to an empty base.
 */
export function applyDelta(base: PluginIndex, inputs: ReleaseInput[]): DeltaResult {
  const plugins = new Map<string, IndexedPlugin>();
  const known = new Set<string>();
  for (const [id, plugin] of base.plugins) {
    plugins.set(id, { repository: plugin.repository, releases: [...plugin.releases] });
    for (const release of plugin.releases) known.add(releaseKey(plugin.repository, release.version));
  }

  const problems: Problem[] = [];
  const candidatesById = new Map<string, Candidate[]>();
  for (const input of inputs) {
    if (known.has(releaseKey(input.repository, input.tag))) continue;
    const checked = checkRelease(input);
    if ("reason" in checked) {
      problems.push(checked);
      continue;
    }
    const list = candidatesById.get(checked.id) ?? [];
    list.push(checked);
    candidatesById.set(checked.id, list);
  }

  const added: ReleaseRef[] = [];
  for (const [id, candidates] of candidatesById) {
    const owner = plugins.get(id)?.repository ?? earliestPublisher(candidates);
    for (const candidate of candidates) {
      if (candidate.repository !== owner) {
        problems.push({
          repository: candidate.repository,
          tag: candidate.tag,
          reason: `plugin id "${id}" belongs to ${owner}; ${candidate.repository} cannot publish it`,
        });
        continue;
      }
      const plugin = plugins.get(id) ?? { repository: owner, releases: [] };
      plugin.releases.push(candidate.release);
      plugins.set(id, plugin);
      known.add(releaseKey(owner, candidate.release.version));
      added.push({ id, version: candidate.release.version, repository: owner });
    }
  }

  added.sort((a, b) => compareStrings(a.id, b.id) || compareStrings(a.version, b.version));
  problems.sort(
    (a, b) =>
      compareStrings(a.repository, b.repository) ||
      compareStrings(a.tag, b.tag) ||
      compareStrings(a.reason, b.reason),
  );
  return { index: { plugins }, added, problems };
}

function earliestPublisher(candidates: Candidate[]): string {
  const firstPublished = new Map<string, string>();
  for (const { repository, release } of candidates) {
    const current = firstPublished.get(repository);
    if (current === undefined || release.publishedAt < current) {
      firstPublished.set(repository, release.publishedAt);
    }
  }
  const [winner] = [...firstPublished].sort(
    ([repoA, dateA], [repoB, dateB]) => compareStrings(dateA, dateB) || compareStrings(repoA, repoB),
  );
  return winner![0];
}

function checkRelease(input: ReleaseInput): Candidate | Problem {
  const problem = (reason: string): Problem => ({
    repository: input.repository,
    tag: input.tag,
    reason,
  });
  const manifestAsset = input.assets.find((asset) => asset.name === MANIFEST_ASSET);
  if (input.manifestText === null || manifestAsset === undefined) {
    return problem(`release has no ${MANIFEST_ASSET} asset`);
  }

  let manifest: unknown;
  try {
    manifest = JSON.parse(input.manifestText);
  } catch {
    return problem(`${MANIFEST_ASSET} is not valid JSON`);
  }
  if (typeof manifest !== "object" || manifest === null || Array.isArray(manifest)) {
    return problem(`${MANIFEST_ASSET} is not a JSON object`);
  }
  const { id, version } = manifest as Record<string, unknown>;
  if (typeof id !== "string") return problem(`${MANIFEST_ASSET} has no string "id"`);
  if (typeof version !== "string") return problem(`${MANIFEST_ASSET} has no string "version"`);
  if (version !== input.tag) {
    return problem(`${MANIFEST_ASSET} version "${version}" does not match tag "${input.tag}"`);
  }

  const archiveName = `${id}-${version}.tgz`;
  const checksumName = `${archiveName}.sha256`;
  const archive = input.assets.find((asset) => asset.name === archiveName);
  if (archive === undefined) return problem(`release has no "${archiveName}" asset`);
  const checksum = input.assets.find((asset) => asset.name === checksumName);
  if (checksum === undefined) return problem(`release has no "${checksumName}" asset`);

  return {
    id,
    repository: input.repository,
    tag: input.tag,
    release: {
      version,
      prerelease: input.prerelease,
      publishedAt: input.publishedAt,
      manifest: manifest as JsonObject,
      assets: {
        archive: { name: archive.name, url: archive.url },
        checksum: { name: checksum.name, url: checksum.url },
        manifest: { name: manifestAsset.name, url: manifestAsset.url },
      },
    },
  };
}
