import type { IndexedRelease, JsonObject, ReleaseAsset, ReleaseInput } from "./types.ts";

export function assetUrl(repository: string, id: number): string {
  return `https://api.github.com/repos/${repository}/releases/assets/${id}`;
}

let nextAssetId = 1000;

export interface ReleaseFixture {
  repository?: string;
  id?: string;
  tag?: string;
  version?: string;
  prerelease?: boolean;
  publishedAt?: string;
  manifest?: JsonObject | null;
  manifestText?: string | null;
  assetNames?: string[];
}

/** A release that passes every identity check unless overridden. */
export function releaseInput(fixture: ReleaseFixture = {}): ReleaseInput {
  const repository = fixture.repository ?? "abinest/hello-plugin";
  const id = fixture.id ?? "hello-plugin";
  const tag = fixture.tag ?? "0.1.0";
  const version = fixture.version ?? tag;
  const manifest =
    fixture.manifest === undefined
      ? { id, version, engines: { core: "^0.1.0", sdk: "^0.1.0" } }
      : fixture.manifest;
  const manifestText =
    fixture.manifestText !== undefined
      ? fixture.manifestText
      : manifest === null
        ? null
        : JSON.stringify(manifest, null, 2);
  const names = fixture.assetNames ?? [
    `${id}-${version}.tgz`,
    `${id}-${version}.tgz.sha256`,
    ...(manifestText === null ? [] : ["plugin.json"]),
  ];
  const assets: ReleaseAsset[] = names.map((name) => ({
    name,
    url: assetUrl(repository, nextAssetId++),
  }));
  return {
    repository,
    tag,
    prerelease: fixture.prerelease ?? false,
    publishedAt: fixture.publishedAt ?? "2026-01-01T00:00:00Z",
    assets,
    manifestText,
  };
}

export function indexedRelease(fixture: {
  repository?: string;
  id?: string;
  version?: string;
  prerelease?: boolean;
  publishedAt?: string;
  manifest?: JsonObject;
} = {}): IndexedRelease {
  const repository = fixture.repository ?? "abinest/hello-plugin";
  const id = fixture.id ?? "hello-plugin";
  const version = fixture.version ?? "0.1.0";
  return {
    version,
    prerelease: fixture.prerelease ?? false,
    publishedAt: fixture.publishedAt ?? "2026-01-01T00:00:00Z",
    manifest: fixture.manifest ?? { id, version },
    assets: {
      archive: { name: `${id}-${version}.tgz`, url: assetUrl(repository, 1) },
      checksum: { name: `${id}-${version}.tgz.sha256`, url: assetUrl(repository, 2) },
      manifest: { name: "plugin.json", url: assetUrl(repository, 3) },
    },
  };
}
