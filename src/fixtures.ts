import { GitHubRequestError, type GitHubClient } from "./github.ts";
import type { IndexedRelease, JsonObject, ReleaseAsset, ReleaseInput } from "./types.ts";

export const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]);
export const WEBP = new TextEncoder().encode("RIFF....WEBPdata");

export type TreeFile = Uint8Array | string | { link: string };
/** The files of each tag, by path; one level of directories is supported. */
export type TaggedFiles = Record<string, Record<string, TreeFile>>;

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

/** Answers the tree and blob requests for `tags`; `blobs` records the downloaded paths. */
export function fakeTrees(tags: TaggedFiles) {
  const blobs: string[] = [];
  const bytesOf = (file: TreeFile) =>
    file instanceof Uint8Array
      ? file
      : new TextEncoder().encode(typeof file === "string" ? file : file.link);

  function entries(tag: string, directory: string) {
    const found = new Map<string, object>();
    for (const [path, file] of Object.entries(tags[tag] ?? {})) {
      if (!path.startsWith(directory)) continue;
      const [name, ...rest] = path.slice(directory.length).split("/");
      found.set(
        name!,
        rest.length
          ? { path: name, mode: "040000", type: "tree", sha: `t~${tag}~${name}/` }
          : {
              path: name,
              mode: typeof file === "object" && "link" in file ? "120000" : "100644",
              type: "blob",
              sha: `b~${tag}~${path}`,
              size: bytesOf(file).length,
            },
      );
    }
    return [...found.values()];
  }

  const client: Pick<GitHubClient, "getJson" | "getBytes"> = {
    async getJson<T>(path: string): Promise<T> {
      const ref = decodeURIComponent(path.split("/git/trees/")[1] ?? "");
      if (ref.startsWith("refs/tags/")) {
        const tag = ref.slice("refs/tags/".length);
        if (tags[tag]) return { tree: entries(tag, "") } as T;
      } else if (ref.startsWith("t~")) {
        const [, tag, directory] = ref.split("~");
        return { tree: entries(tag!, directory!) } as T;
      }
      throw new GitHubRequestError(`unexpected ${path}`, 404);
    },
    async getBytes(path: string): Promise<Uint8Array> {
      const [, tag, file] = path.split("/git/blobs/")[1]!.split("~");
      blobs.push(file!);
      return bytesOf(tags[tag!]![file!]!);
    },
  };
  return { client, blobs };
}
