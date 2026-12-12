import { mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { GitHubRequestError, type GitHubClient } from "./github.ts";
import { compareReleases } from "./serialize.ts";
import {
  compareStrings,
  type IndexedRelease,
  type Listing,
  type PluginIndex,
  type Problem,
  type ReleaseRef,
} from "./types.ts";

// The host's rules, copied from `@abinest/contracts` (PLUGIN_ID_PATTERN,
// PLUGIN_LISTING_LIMITS, detectPluginImageType) so that a run installs nothing.
const PLUGIN_ID = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
const PLUGIN_ID_LENGTH = 64;
const ICON_BYTES = 256 * 1024;
const SCREENSHOT_BYTES = 2 * 1024 * 1024;
const SCREENSHOTS = 8;
const CHANGELOG_BYTES = 256 * 1024;

const ICON = "icon.png";
const SCREENSHOT_DIR = "screenshots";
const CHANGELOG = "CHANGELOG.md";
const RAW = "application/vnd.github.raw+json";

export interface ListingTarget {
  id: string;
  repository: string;
  /** The newest stable version, which is also the release's tag. */
  version: string;
}

const VERSION = /^\d+\.\d+\.\d+$/;

// Versions of any other form rank below every `major.minor.patch` one.
function compareVersionsDesc(a: string, b: string): number {
  const left = VERSION.test(a) ? a.split(".").map(Number) : undefined;
  const right = VERSION.test(b) ? b.split(".").map(Number) : undefined;
  if (!left || !right) return left ? -1 : right ? 1 : 0;
  return right[0]! - left[0]! || right[1]! - left[1]! || right[2]! - left[2]!;
}

/** The release a host takes a plugin's listing from. */
export function newestStable(releases: IndexedRelease[]): IndexedRelease | undefined {
  // Index order first: the host keeps it for versions that compare as equal.
  return [...releases]
    .sort(compareReleases)
    .sort((a, b) => compareVersionsDesc(a.version, b.version))
    .find((release) => !release.prerelease);
}

/**
 * The plugins whose listing files have to be read: in a full rebuild every one
 * with a stable release, otherwise those whose newest stable release is among
 * `added`.
 */
export function listingTargets(index: PluginIndex, added: ReleaseRef[] | "all"): ListingTarget[] {
  const targets: ListingTarget[] = [];
  for (const [id, plugin] of index.plugins) {
    const version = newestStable(plugin.releases)?.version;
    if (version === undefined) continue;
    if (added !== "all" && !added.some((r) => r.id === id && r.version === version)) continue;
    targets.push({ id, repository: plugin.repository, version });
  }
  return targets.sort((a, b) => compareStrings(a.id, b.id));
}

export interface ListingResult {
  listing: Listing | undefined;
  /** The stored files, by their path relative to the repository root. */
  files: Map<string, Uint8Array>;
  /** The folder these files replace; absent when the id cannot name one. */
  folder?: string;
  warnings: Problem[];
}

interface TreeEntry {
  path: string;
  mode: string;
  type: string;
  sha: string;
  size?: number;
}

/** Reads and checks the listing files at the tag of one release. */
export async function readListing(
  client: GitHubClient,
  { id, repository, version }: ListingTarget,
): Promise<ListingResult> {
  const files = new Map<string, Uint8Array>();
  const warnings: Problem[] = [];
  const warn = (reason: string) => warnings.push({ repository, tag: version, reason });

  // The id becomes a folder name, and the index accepts any string as an id.
  if (id.length > PLUGIN_ID_LENGTH || !PLUGIN_ID.test(id)) {
    warn(`no listing files are stored for plugin id "${id}", which is not a valid plugin id`);
    return { listing: undefined, files, warnings };
  }
  const folder = `listing/${id}`;

  const tree = async (ref: string): Promise<TreeEntry[]> => {
    const path = `/repos/${repository}/git/trees/${encodeURIComponent(ref)}`;
    const body = await client.getJson<{ tree?: unknown }>(path);
    if (!Array.isArray(body.tree)) throw new GitHubRequestError(`Unexpected response for ${path}`);
    return body.tree as TreeEntry[];
  };

  /** The content of `entry`, or undefined with a warning when it cannot be stored. */
  const readFile = async (
    entry: TreeEntry,
    name: string,
    maxBytes: number,
  ): Promise<Uint8Array | undefined> => {
    // Links are blobs too, told apart only by their mode.
    if (entry.type !== "blob" || !entry.mode.startsWith("100")) {
      warn(`${name} is not a regular file`);
    } else if (entry.size === undefined || entry.size > maxBytes) {
      warn(`${name} is larger than ${maxBytes / 1024} KiB`);
    } else {
      return client.getBytes(`/repos/${repository}/git/blobs/${entry.sha}`, RAW);
    }
    return undefined;
  };

  const root = await tree(`refs/tags/${version}`);
  const listing: Listing = { version };

  const icon = root.find((entry) => entry.path === ICON);
  if (!icon) {
    warn(`${ICON} is missing`);
  } else {
    const bytes = await readFile(icon, ICON, ICON_BYTES);
    if (bytes && imageExtension(bytes) !== "png") {
      warn(`${ICON} is not a PNG file`);
    } else if (bytes) {
      listing.icon = `${folder}/${ICON}`;
      files.set(listing.icon, bytes);
    }
  }

  const directory = root.find((entry) => entry.path === SCREENSHOT_DIR);
  if (!directory) {
    warn(`${SCREENSHOT_DIR}/ is missing`);
  } else if (directory.type !== "tree") {
    warn(`${SCREENSHOT_DIR} is not a directory`);
  } else {
    const entries = (await tree(directory.sha))
      .filter((entry) => !entry.path.startsWith("."))
      .sort((a, b) => compareStrings(a.path, b.path));
    if (entries.length === 0) warn(`${SCREENSHOT_DIR}/ holds no screenshot`);
    const screenshots: string[] = [];
    for (const entry of entries) {
      const name = `${SCREENSHOT_DIR}/${entry.path}`;
      const extension = /\.(png|webp)$/.exec(entry.path)?.[1];
      if (extension === undefined) {
        warn(`${name} is not a .png or .webp file`);
        continue;
      }
      if (screenshots.length === SCREENSHOTS) {
        warn(`${name} was left out: at most ${SCREENSHOTS} screenshots are stored`);
        continue;
      }
      const bytes = await readFile(entry, name, SCREENSHOT_BYTES);
      if (!bytes) continue;
      if (imageExtension(bytes) !== extension) {
        warn(`${name} is not a ${extension === "png" ? "PNG" : "WebP"} file`);
        continue;
      }
      // Generated names: no file name of a plugin repository reaches the disk.
      const number = String(screenshots.length + 1).padStart(2, "0");
      const path = `${folder}/${SCREENSHOT_DIR}/${number}.${extension}`;
      screenshots.push(path);
      files.set(path, bytes);
    }
    if (screenshots.length) listing.screenshots = screenshots;
  }

  const changelog = root.find((entry) => entry.path === CHANGELOG);
  if (!changelog) {
    warn(`${CHANGELOG} is missing`);
  } else {
    const bytes = await readFile(changelog, CHANGELOG, CHANGELOG_BYTES);
    if (bytes) {
      listing.changelog = `${folder}/${CHANGELOG}`;
      files.set(listing.changelog, bytes);
    }
  }

  return { listing: files.size ? listing : undefined, files, folder, warnings };
}

/** Removes `folders` below `root`, then writes `files`, given relative to `root`. */
export async function writeListingFiles(
  root: string,
  folders: string[],
  files: Map<string, Uint8Array>,
): Promise<void> {
  for (const folder of folders) await rm(join(root, folder), { recursive: true, force: true });
  for (const [path, bytes] of files) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), bytes);
  }
}

// Judged by content: a file name does not stop an SVG from arriving as `.png`.
function imageExtension(bytes: Uint8Array): "png" | "webp" | undefined {
  const has = (signature: string, offset: number) =>
    [...signature].every((char, i) => bytes[offset + i] === char.charCodeAt(0));
  if (has("\x89PNG\r\n\x1a\n", 0)) return "png";
  if (has("RIFF", 0) && has("WEBP", 8)) return "webp";
  return undefined;
}
