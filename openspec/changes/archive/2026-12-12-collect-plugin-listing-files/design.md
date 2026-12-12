# Design

## Context

Behavior is defined in `specs/plugin-index/spec.md`; see proposal.md - Why for motivation. What shapes the approach:

- `read-index.ts`, `serialize.ts` and `apply-delta.ts` copy only `repository` and `releases` of a plugin entry. Any new field is dropped unless all three carry it.
- The workflow decides whether to commit from `git diff -- index.json`, which sees neither other paths nor untracked files.
- The host (`abinest/abinest`, `plugin-registry.catalog.ts`) picks the newest stable release by `major.minor.patch`, ranks other version forms lowest, and breaks ties by index order. The index itself is ordered by `publishedAt`.
- The host accepts only paths under `listing/<pluginId>/`, adds `listing.version` to file URLs, and caches a served file for a day.
- Release tags can be annotated (`abinest/hello-plugin` `0.1.0` is). `GET /repos/{o}/{r}/git/trees/refs%2Ftags%2F<tag>` resolves annotated tags; `tags%2F<tag>` answers 422.

## Goals / Non-Goals

**Goals:**
- Listing rules testable without GitHub.
- The existing split: GitHub could not answer is fatal, bad data is a warning.
- Nothing written until every request has succeeded.
- Still no runtime dependencies.

**Non-Goals:**
- Resizing or re-encoding images, or checking their dimensions.
- Rewriting relative links in `CHANGELOG.md`.
- Keeping files of earlier releases.
- Aligning the README requirement of `plugin-index` with the README, which already defers the index format to the documentation site.

## Decisions

### Listing is a second phase, after the delta

```mermaid
flowchart LR
    C[collect.ts] --> A[apply-delta.ts]
    A --> T[pick plugins to refresh]
    T --> L[listing.ts<br/>read and check files]
    L --> S[set listing on the index]
    S --> W[write listing/ then index.json]
```

Which release is newest stable is known only once the delta is merged. Reading files inside `collect.ts` was rejected: it would download them for releases that are not the newest.

Selecting plugins is pure. Order releases as `serialize.ts` does, sort them stably by version the way the host does, and take the first non-pre-release. A full rebuild selects every plugin that has one. A delta run selects a plugin only when that release is in `added`.

Alternative considered: refresh whenever `listing.version` differs from the newest stable version. It would backfill old entries without a full rebuild, but it reads every plugin without listing files again each night.

### Read through the trees and blobs APIs
`listing.ts` lists the root tree at `refs/tags/<tag>` (URL-encoded), lists the `screenshots` tree by its sha, and downloads blobs by sha with `Accept: application/vnd.github.raw+json`. Tree entries carry mode and size, so links and oversized files are rejected before download, and a missing file is a missing entry rather than a 404. The contents API was rejected because a missing directory answers 404, which the client treats as a failed run.

`GitHubClient` gets one method that returns bytes; `downloadAsset` returns text and would corrupt images.

### Host rules are copied, not imported
The id pattern, size limits, screenshot count and PNG/WebP signatures live as constants in `listing.ts`, next to a comment naming their source in `@abinest/contracts`. Depending on that package was rejected to keep the scheduled job free of installs.

### Stored names are generated
Screenshots are stored as `01.<ext>` to `08.<ext>` in the order of their source names (code-unit order, as `abinest pack` sorts them). No file name from a plugin repository reaches the file system. The only outside value in a path is the id, which must match the host's pattern.

### Writing
File contents are held in memory until all reads finish; the worst case is about 16.5 MiB per plugin. `listing/` is resolved next to the index file. A full rebuild removes it and writes it anew. A delta run removes and rewrites only `listing/<id>/` of refreshed plugins with a well-formed id. `index.json` is written last.

### The field survives delta runs
`IndexedPlugin` gets an optional `listing`. `read-index.ts` checks its shape and fails on a malformed one like any other structural error, `apply-delta.ts` carries it over, and `serialize.ts` writes it after `releases`. `check-index.ts` also fails when a listed file does not exist, so CI catches a hand edit.

### Warnings are reported apart from skipped releases
The run report gets a second `Problem` list for listing files, with its own summary section and the same `::warning::` annotations.

### Commit step
Stage `index.json` and `listing/` with `git add --all`, then commit when `git diff --cached --quiet` reports a difference. `git add` fails on a path that neither exists nor is tracked, so the step creates `listing/` before staging.

## Risks / Trade-offs

- [A moved tag plus a full rebuild changes files under the same `listing.version`] → The host shows the old image for up to a day.
- [The host changes a limit or the id pattern] → The host checks files again when serving; update the constants here.
- [The tag moves between publishing the release and the run] → The files reflect the tag at run time. Stored files then stay fixed until a full rebuild.
- [Binary files stay in git history] → Limits cap one release at about 16.5 MiB; acceptable at the current number of plugins.
- [Listing warnings appear only in the run that reads the files] → A full rebuild reports them again.
- [A hand-removed `listing` is not restored by delta runs] → Run a full rebuild.

## Migration Plan

1. Merge. Nightly runs collect listings for new stable releases from then on.
2. Run the workflow once with `full-rebuild` to fill in existing releases, and review the commit.
3. Rollback: revert. The previous indexer drops `listing` on its next run; delete `listing/` by hand.
