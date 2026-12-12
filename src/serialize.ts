import {
  FORMAT_VERSION,
  compareStrings,
  type IndexedPlugin,
  type IndexedRelease,
  type Listing,
  type PluginIndex,
} from "./types.ts";

export function compareReleases(a: IndexedRelease, b: IndexedRelease): number {
  return compareStrings(b.publishedAt, a.publishedAt) || compareStrings(b.version, a.version);
}

// The plugins object is written by hand: a JS object would move integer-like
// ids ahead of the others and treat "__proto__" specially, breaking the sort.
export function serializeIndex(index: PluginIndex): string {
  const ids = [...index.plugins.keys()].sort(compareStrings);
  if (ids.length === 0) {
    return `${JSON.stringify({ formatVersion: FORMAT_VERSION, plugins: {} }, null, 2)}\n`;
  }
  const entries = ids.map((id) => {
    const plugin = pluginJson(index.plugins.get(id)!);
    return `    ${JSON.stringify(id)}: ${JSON.stringify(plugin, null, 2).replaceAll("\n", "\n    ")}`;
  });
  return `{\n  "formatVersion": ${FORMAT_VERSION},\n  "plugins": {\n${entries.join(",\n")}\n  }\n}\n`;
}

function pluginJson(plugin: IndexedPlugin) {
  return {
    repository: plugin.repository,
    releases: [...plugin.releases].sort(compareReleases).map((release) => ({
      version: release.version,
      prerelease: release.prerelease,
      publishedAt: release.publishedAt,
      manifest: release.manifest,
      assets: {
        archive: { name: release.assets.archive.name, url: release.assets.archive.url },
        checksum: { name: release.assets.checksum.name, url: release.assets.checksum.url },
        manifest: { name: release.assets.manifest.name, url: release.assets.manifest.url },
      },
    })),
    ...(plugin.listing ? { listing: listingJson(plugin.listing) } : {}),
  };
}

// JSON.stringify leaves out the keys that are undefined.
function listingJson({ version, icon, screenshots, changelog }: Listing) {
  return { version, icon, screenshots, changelog };
}
