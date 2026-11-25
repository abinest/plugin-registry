export type Json = null | boolean | number | string | Json[] | JsonObject;
export type JsonObject = { [key: string]: Json };

export const FORMAT_VERSION = 1;

export interface AssetRef {
  name: string;
  url: string;
}

export interface IndexedRelease {
  version: string;
  prerelease: boolean;
  publishedAt: string;
  manifest: JsonObject;
  assets: {
    archive: AssetRef;
    checksum: AssetRef;
    manifest: AssetRef;
  };
}

export interface IndexedPlugin {
  repository: string;
  releases: IndexedRelease[];
}

// A Map rather than an object so that ids such as "__proto__" or "123" keep
// their identity and sort order.
export interface PluginIndex {
  plugins: Map<string, IndexedPlugin>;
}

export interface ReleaseAsset {
  name: string;
  url: string;
}

/** A published release as read from GitHub, before any indexing rule runs. */
export interface ReleaseInput {
  repository: string;
  tag: string;
  prerelease: boolean;
  publishedAt: string;
  assets: ReleaseAsset[];
  /** Content of the `plugin.json` asset, or null when the release has none. */
  manifestText: string | null;
}

export interface Problem {
  repository: string;
  tag: string;
  reason: string;
}

export interface ReleaseRef {
  id: string;
  version: string;
  repository: string;
}

export function emptyIndex(): PluginIndex {
  return { plugins: new Map() };
}

export function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function releaseKey(repository: string, version: string): string {
  return `${repository}\u0000${version}`;
}
