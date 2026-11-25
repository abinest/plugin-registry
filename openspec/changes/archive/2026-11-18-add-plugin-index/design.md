# Design

## Context

This repository is empty apart from OpenSpec. Plugin repositories are private, release through `abinest/gh-actions/.github/workflows/plugin-release.yml`, and that workflow guarantees the tag equals the archived manifest `version`, the archive is named `<id>-<version>.tgz`, and an existing release is never overwritten. The `plugin.json` release asset this indexer reads is added by a separate `abinest/gh-actions` change (see proposal.md - Impact). The organization is on the GitHub Free plan, so organization secrets cannot reach private repositories; that rules out a release-time trigger and leaves a schedule.

Behavior is defined in `specs/plugin-index/spec.md`. This document covers how it is built.

## Goals / Non-Goals

**Goals:**
- One code path for both modes: a full rebuild is a delta applied to an empty index.
- All indexing rules in a pure function, testable without GitHub.
- A strict split between "GitHub could not answer" (fatal) and "a release is bad" (reported, skipped).
- Download only what is new in delta mode.
- Zero runtime dependencies; the scheduled job installs nothing.

**Non-Goals:**
- Validating manifests against `@abinest/contracts`.
- Semver ordering of releases. Consumers sort by version themselves.
- A denylist for releases that should stay out of the index while still existing on GitHub.
- Serving the index over HTTP (Pages or a service). The committed file is the interface.

## Decisions

### Flow

```mermaid
flowchart TD
    T1[schedule nightly 03:00 UTC] -->|delta| W
    T2[workflow_dispatch<br/>full-rebuild: bool] --> W
    W[build-index.yml<br/>concurrency: build-index] --> A[create-github-app-token<br/>owner: abinest]
    A -->|installation token, read-only| MAIN

    subgraph MAIN [node src/main.ts]
      MODE{full-rebuild?}
      MODE -->|false| RD[read-index.ts<br/>parse committed index.json]
      MODE -->|true| EMPTY[empty index]
      RD -. missing / invalid / formatVersion != 1 .-> FAIL
      RD --> BASE[base index]
      EMPTY --> BASE
      BASE -->|known = repository + version| C[collect.ts]
      C -->|ReleaseInput list: new releases only| AD[apply-delta.ts<br/>pure]
      BASE --> AD
      AD -->|index, added, removed, problems| SER[serialize.ts]
      AD --> SUM[summary.ts]
    end

    C -->|GET /installation/repositories<br/>topic + not archived| GH[(GitHub REST API)]
    C -->|GET /repos/o/r/releases paginated<br/>drop drafts and known releases| GH
    C -->|GET /repos/o/r/releases/assets/id<br/>Accept: octet-stream, plugin.json only| GH
    C -. any non-2xx or network error .-> FAIL[throw: run fails<br/>index.json not written]

    SER --> IJ[index.json written]
    SUM --> GS[GITHUB_STEP_SUMMARY + ::warning::]
    SUM --> CM[commit-message.txt]
    IJ --> D{git diff index.json}
    D -->|changed| P[commit with commit-message.txt<br/>push with GITHUB_TOKEN]
    D -->|unchanged| N[no commit]
```

### Module layout

| File | Responsibility |
|---|---|
| `src/github.ts` | Minimal REST client on native `fetch`: auth header, API version header, `Link`-header pagination, asset download. Every non-2xx or network error throws `GitHubRequestError`. |
| `src/read-index.ts` | Parses the committed `index.json` into the index type; throws `IndexReadError` when the file is missing, not JSON, or not `formatVersion` 1. Structure checks only, enough to merge safely. |
| `src/collect.ts` | Discovers repositories, lists releases, drops drafts and releases for which `isKnown(repository, tag)` is true, downloads the `plugin.json` asset of the rest. Returns `ReleaseInput[]` (repository, tag, prerelease, `publishedAt`, asset list, manifest text or `null`). |
| `src/apply-delta.ts` | Pure: `(base, ReleaseInput[]) -> { index, added, problems }`. Identity checks, ownership, appending. Never removes or edits a base entry. |
| `src/serialize.ts` | Fixed key order, verbatim `manifest`, sorting, two-space indent, trailing newline. |
| `src/summary.ts` | `::warning::` lines, Markdown job summary, and the commit message. |
| `src/main.ts` | Parses `--full-rebuild`, reads `REGISTRY_TOKEN`; picks the base; wires the above; for a full rebuild computes `removed` by comparing the result with the committed file when that file is readable; writes `index.json` only after everything returned. |

### A full rebuild is a delta on an empty base
`apply-delta.ts` does not know the mode. In delta mode the base is the committed index and `isKnown` filters downloads; in a full rebuild the base is empty, so every release is "new" and every manifest is downloaded. Alternative considered: two separate builders. Rejected: the identity and ownership rules would be duplicated and drift. The only full-rebuild extra is `removed`, a diff computed in `main.ts` for the summary and commit message, never used to build the index.

### Known release key is repository + version
The release workflow makes the tag equal the manifest `version` and refuses to overwrite a release, so `(repository, tag)` identifies a release before its manifest is downloaded. Alternative considered: asset id. Rejected: it is not visible in the index format the host reads, and a deleted-and-recreated release would then be re-added with a second entry for the same version.

### Ownership rule
`apply-delta.ts` first assigns owners for ids present in the base (their recorded `repository`). For ids not in the base, it groups the valid new releases by id and picks the repository whose earliest release of that id has the earliest `publishedAt`, then the smallest repository name. A full rebuild uses only the second step, which is why ownership can move there (see Risks).

### Discovery through `/installation/repositories`, not search
Search is eventually consistent and capped. The installation list is exact and paginated, and its repository objects carry `topics` and `archived`. Alternative considered: `GET /orgs/abinest/repos` - it can list repositories the installation cannot read, which would turn into 404s that look like infrastructure errors.

### Asset download and redirects
`GET /repos/{owner}/{repo}/releases/assets/{id}` with `Accept: application/octet-stream` answers 302 to a signed storage URL. Native `fetch` follows it and drops `Authorization` on the cross-origin hop, which is what the storage host expects. The `url` written to the index is the API URL so consumers use the same mechanism.

### Error classification
`github.ts` and `read-index.ts` throw; nothing catches those errors, so the process exits non-zero before `index.json` is written. Data problems are values returned by `apply-delta.ts`, never exceptions. Transient 5xx are not retried inside the run: the next scheduled run is the retry.

### Node TypeScript without a build step
Scripts run with `node --experimental-strip-types` on Node 22, matching how `abinest/hello-plugin` runs its tests. `tsconfig.json` sets `noEmit`, `erasableSyntaxOnly`, `allowImportingTsExtensions` and `verbatimModuleSyntax` so `tsc` checks exactly what Node can strip. Dev dependencies are `typescript` and `@types/node` only, managed by pnpm (`packageManager` `pnpm@10.32.1`). The scheduled job does not run `pnpm install`; CI on pull requests runs `pnpm install`, `pnpm typecheck`, `pnpm test`, and validates `index.json` with `read-index.ts`.

### Commit step
The job checks out the default branch, runs the script with `--full-rebuild` when the input is `true`, then `git diff --quiet -- index.json` decides whether to commit. The message comes from `commit-message.txt` written by `main.ts` (`Update plugin index` or `Rebuild plugin index`, followed by `+<id>@<version>` and `-<id>@<version>` lines); the file lives outside the repository checkout so it is never committed. Commits use the `github-actions[bot]` identity. The job has `permissions: contents: write` only, and the `concurrency` group `build-index` with `cancel-in-progress: false` keeps pushes sequential.

### Release ordering by `publishedAt`
Sorting by publish time with `version` as a string tie-breaker is deterministic without implementing semver comparison.

## Risks / Trade-offs

- [Append-only entries can point at deleted releases; the host may fail to download them] → Documented for consumers; a full rebuild drops them.
- [A hand-removed entry comes back while its release still qualifies] → README documents permanent removal: make the release not qualify, then run `full-rebuild`.
- [Frozen values go stale, e.g. `prerelease` after a release is promoted] → A full rebuild refreshes them.
- [Ownership can move on a full rebuild when the owner's earliest releases were deleted and another repository has older releases of the same id] → Reported as an id conflict in the summary; the maintainer reviews the rebuild commit before relying on it.
- [A wrong repository can win an id first in delta mode] → Fix by making its releases not qualify (remove the topic) and running a full rebuild.
- [A hand edit that breaks `index.json` stops every scheduled run] → CI validates `index.json` on pull requests; a full rebuild recovers a broken file.
- [Up to a day (more under GitHub schedule delays) before a release appears] → Maintainers can run the workflow manually.
- [Branch protection on the default branch rejects the bot push] → Allow `github-actions[bot]` to bypass; documented in the README.
- [The index is empty until the `gh-actions` change ships the `plugin.json` asset] → Expected; such releases are reported every run as missing the asset, which keeps the dependency visible.
- [Releases that fail the checks are downloaded again every run] → Only failing releases are retried; their count stays small and each is reported.
- [Installation repository objects might omit `topics`] → `collect.ts` falls back to `GET /repos/{owner}/{repo}/topics`; verified against the real API during implementation.

## Migration Plan

1. Create the GitHub App (Contents: read, Metadata: read, no webhook), install it on the plugin repositories, set `REGISTRY_APP_ID` and `REGISTRY_APP_PRIVATE_KEY` in this repository.
2. Merge this change; run the workflow manually once and check the job summary.
3. Rollback: disable the workflow. The last committed `index.json` stays valid.
