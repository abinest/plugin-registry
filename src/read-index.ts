import { readFile } from "node:fs/promises";
import {
  FORMAT_VERSION,
  type AssetRef,
  type IndexedPlugin,
  type IndexedRelease,
  type JsonObject,
  type PluginIndex,
} from "./types.ts";

export class IndexReadError extends Error {
  override name = "IndexReadError";
}

export async function readIndexFile(path: string): Promise<PluginIndex> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    throw new IndexReadError(`Cannot read ${path}: ${(error as Error).message}`);
  }
  return parseIndex(text, path);
}

// Checks only the structure apply-delta and serialize rely on; manifests stay
// opaque objects.
export function parseIndex(text: string, source = "index.json"): PluginIndex {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (error) {
    throw new IndexReadError(`${source} is not valid JSON: ${(error as Error).message}`);
  }
  const root = expectObject(data, source);
  if (root.formatVersion !== FORMAT_VERSION) {
    throw new IndexReadError(
      `${source} has formatVersion ${JSON.stringify(root.formatVersion)}, expected ${FORMAT_VERSION}`,
    );
  }
  const plugins = new Map<string, IndexedPlugin>();
  for (const [id, value] of Object.entries(expectObject(root.plugins, `${source}: plugins`))) {
    plugins.set(id, parsePlugin(value, `${source}: plugins[${JSON.stringify(id)}]`));
  }
  return { plugins };
}

function parsePlugin(value: unknown, path: string): IndexedPlugin {
  const plugin = expectObject(value, path);
  const releases = plugin.releases;
  if (!Array.isArray(releases)) fail(`${path}.releases`, "an array");
  return {
    repository: expectString(plugin.repository, `${path}.repository`),
    releases: releases.map((release, i) => parseRelease(release, `${path}.releases[${i}]`)),
  };
}

function parseRelease(value: unknown, path: string): IndexedRelease {
  const release = expectObject(value, path);
  const assets = expectObject(release.assets, `${path}.assets`);
  if (typeof release.prerelease !== "boolean") fail(`${path}.prerelease`, "a boolean");
  return {
    version: expectString(release.version, `${path}.version`),
    prerelease: release.prerelease,
    publishedAt: expectString(release.publishedAt, `${path}.publishedAt`),
    manifest: expectObject(release.manifest, `${path}.manifest`) as JsonObject,
    assets: {
      archive: parseAsset(assets.archive, `${path}.assets.archive`),
      checksum: parseAsset(assets.checksum, `${path}.assets.checksum`),
      manifest: parseAsset(assets.manifest, `${path}.assets.manifest`),
    },
  };
}

function parseAsset(value: unknown, path: string): AssetRef {
  const asset = expectObject(value, path);
  return {
    name: expectString(asset.name, `${path}.name`),
    url: expectString(asset.url, `${path}.url`),
  };
}

function expectObject(value: unknown, path: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) fail(path, "an object");
  return value as Record<string, unknown>;
}

function expectString(value: unknown, path: string): string {
  if (typeof value !== "string") fail(path, "a string");
  return value;
}

function fail(path: string, expected: string): never {
  throw new IndexReadError(`${path} must be ${expected}`);
}
