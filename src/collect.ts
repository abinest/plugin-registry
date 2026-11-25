import { MANIFEST_ASSET } from "./apply-delta.ts";
import { GitHubRequestError, type GitHubClient } from "./github.ts";
import { compareStrings, type ReleaseInput } from "./types.ts";

export const PLUGIN_TOPIC = "abinest-plugin";

interface RepositoryPayload {
  full_name: string;
  archived: boolean;
  topics?: string[];
}

interface ReleasePayload {
  tag_name: string;
  draft: boolean;
  prerelease: boolean;
  published_at: string | null;
  created_at: string;
  assets: { name: string; url: string }[];
}

export interface CollectResult {
  repositories: string[];
  releases: ReleaseInput[];
}

export async function collect(
  client: GitHubClient,
  isKnown: (repository: string, tag: string) => boolean,
): Promise<CollectResult> {
  const repositories = await pluginRepositories(client);
  const releases: ReleaseInput[] = [];
  for (const repository of repositories) {
    const payloads = await client.paginate<ReleasePayload>(
      `/repos/${repository}/releases?per_page=100`,
      (body) => expectArray(body, `releases of ${repository}`),
    );
    for (const payload of payloads) {
      if (payload.draft || isKnown(repository, payload.tag_name)) continue;
      const assets = payload.assets.map(({ name, url }) => ({ name, url }));
      const manifestAsset = assets.find((asset) => asset.name === MANIFEST_ASSET);
      releases.push({
        repository,
        tag: payload.tag_name,
        prerelease: payload.prerelease,
        publishedAt: payload.published_at ?? payload.created_at,
        assets,
        manifestText: manifestAsset ? await client.downloadAsset(manifestAsset.url) : null,
      });
    }
  }
  return { repositories, releases };
}

async function pluginRepositories(client: GitHubClient): Promise<string[]> {
  const payloads = await client.paginate<RepositoryPayload>(
    "/installation/repositories?per_page=100",
    (body) => expectArray((body as { repositories?: unknown }).repositories, "installation repositories"),
  );
  const selected: string[] = [];
  for (const repository of payloads) {
    if (repository.archived) continue;
    const topics =
      repository.topics ??
      (await client.getJson<{ names: string[] }>(`/repos/${repository.full_name}/topics`)).names;
    if (topics.includes(PLUGIN_TOPIC)) selected.push(repository.full_name);
  }
  return selected.sort(compareStrings);
}

function expectArray<T>(value: unknown, what: string): T[] {
  if (!Array.isArray(value)) throw new GitHubRequestError(`Unexpected response for ${what}`);
  return value as T[];
}
