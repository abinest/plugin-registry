# Proposal

## Why

Plugins live in separate private repositories across the `abinest` organization and publish GitHub Releases through the shared `abinest/gh-actions` release workflow, but nothing lists them. A host that wants to offer or install plugins has no single place to learn which plugins exist, which versions were released, and where their archives are. This repository is empty today and is the place for that catalog.

## What Changes

- Add a GitHub Actions workflow that updates the plugin index every night at 03:00 UTC (`schedule`) and on manual `workflow_dispatch`.
- Update the index as a delta by default: each run reads the committed `index.json`, downloads manifests only for releases not yet in it, and appends them. The index is append-only: entries are never removed or changed automatically when a release, topic, or repository disappears.
- Add a `full-rebuild` boolean input to the manual trigger (default `false`). When `true`, the run ignores the committed `index.json` and builds the index from scratch, so removals propagate, ownership of ids is recomputed, and a corrupt index can be recovered.
- Discover plugin repositories through the `abinest-plugin` topic among the repositories a read-only GitHub App installation can see; archived repositories are left out.
- For each published (non-draft) release, read the `plugin.json` release asset directly. The archive is never downloaded.
- Apply identity checks only (manifest is a JSON object with string `id` and `version`, `version` equals the release tag, archive and checksum assets are present and named after the manifest). Copy the manifest into the index verbatim. No engines, compatibility, or schema checks: those decisions belong to the host.
- Key the index by plugin `id`. The repository that indexed an `id` first keeps it; releases of that `id` from any other repository are skipped and reported.
- Write `index.json` deterministically and commit it only when its content changed, with a commit message that lists the releases added (and, on a full rebuild, removed).
- Treat GitHub API and network failures as fatal (no commit, failed run); treat bad release data as non-fatal (skip that release, report it in the job summary).
- Implement the indexer as a Node 22 TypeScript script with no runtime dependencies, tested with `node --test`.
- Document the `index.json` format, append-only behavior, manual removal, the GitHub App setup, and the plugin repository requirements in `README.md`.

## Capabilities

### New Capabilities
- `plugin-index`: discovering plugin repositories in the organization, reading their release manifests, and maintaining them as a committed, append-only `index.json` with a documented format.

### Modified Capabilities
<!-- None: this repository has no existing specs. -->

## Impact

- **This repository** (`abinest/plugin-registry`): new `package.json`, `src/` indexer and tests, `.github/workflows/build-index.yml`, `.github/workflows/ci.yml`, `index.json`, `README.md`.
- **Organization setup (manual, one time):** a GitHub App with Repository permissions `Contents: read` and `Metadata: read`, installed on the plugin repositories (or all repositories); its id stored as the repository variable `REGISTRY_APP_ID` and its private key as the repository secret `REGISTRY_APP_PRIVATE_KEY` in this repository.
- **Dependency on `abinest/gh-actions`:** the indexer reads a `plugin.json` release asset that the shared release workflow does not upload yet. That is a separate change in `abinest/gh-actions` (release carries `plugin.json` extracted from the archive as a third asset). Until it lands, releases are skipped as missing their manifest asset and the index stays empty.
- **Plugin repositories:** must carry the `abinest-plugin` topic and be covered by the App installation. `abinest/hello-plugin` already has the topic and no releases yet.
- **Consumers:** the abinest host is the intended reader. It needs a token to read `index.json` and download assets, since all repositories are private. Because the index is append-only, a consumer may find entries whose release no longer exists. No host change is part of this proposal.
- **No database, no runtime service.** Cross-repo triggering from release workflows is out of scope: the organization is on the GitHub Free plan, which cannot share organization secrets with private repositories.
