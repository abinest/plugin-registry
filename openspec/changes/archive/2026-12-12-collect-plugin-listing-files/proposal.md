# Proposal

## Why

The index records only each release's manifest and asset links, so a host cannot show a plugin's icon, screenshots or changelog without downloading the plugin. The host side that reads these files from the registry already exists (abinest/abinest#81), but the indexer does not write them yet (abinest/plugin-registry#2).

## What Changes

- For each plugin, copy `icon.png`, the PNG and WebP files of `screenshots/`, and `CHANGELOG.md` from the plugin repository at the tag of its newest stable release into `listing/<pluginId>/` in this repository. "Newest stable" is the highest `major.minor.patch` version among releases that are not pre-releases, which is how the host chooses it.
- Record the copies in an optional `listing` field of the plugin entry in `index.json`: `version`, `icon`, `screenshots` and `changelog`. `formatVersion` stays `1`.
- In delta mode, read the files only when the run adds a release that becomes the plugin's newest stable one. A tag moved afterwards changes nothing until a full rebuild. A full rebuild recreates every listing.
- `listing` and `listing/<pluginId>/` always reflect that one release. A file it lacks, or one that is invalid, is dropped rather than carried over from an older release; when no file is usable, the plugin has no `listing`. **This is the one exception to append-only delta runs.**
- Enforce the host's limits (icon PNG up to 256 KiB, up to 8 screenshots of up to 2 MiB each, changelog up to 256 KiB) and check image content, not just file names. A missing or invalid file is a warning; the release is indexed either way.
- Write listing files only for ids that match the host's plugin id format, because the id becomes a folder name and the indexer does not otherwise restrict it.
- Commit `listing/` together with `index.json` in the workflow.
- Say in `README.md` which listing files are collected. The format reference for the `listing` field belongs to the documentation site (abinest/docs#29), where the index format is already documented.

## Capabilities

### New Capabilities
<!-- None. Listing files are part of the plugin index. -->

### Modified Capabilities
- `plugin-index`: adds collecting, validating and storing listing files and the `listing` field; changes the requirements on delta-mode immutability, failure atomicity, problem reporting and committing to cover them.

## Impact

- **Code:** new listing module under `src/`; changes to `types.ts`, `read-index.ts`, `serialize.ts`, `apply-delta.ts`, `github.ts`, `main.ts`, `summary.ts`, `check-index.ts` and their tests. `read-index.ts`, `serialize.ts` and `apply-delta.ts` currently keep only `repository` and `releases`, so a delta run would otherwise erase `listing`.
- **Workflow:** `.github/workflows/build-index.yml` commits only `index.json` today.
- **Repository:** new `listing/` directory with binary files that stay in git history, about 16.5 MiB per plugin release in the worst case.
- **No change needed** to the GitHub App permissions (`Contents: read` covers it), to `abinest/gh-actions` (files are read from the tree at the tag, not from release assets), or to the host.
- **Existing releases** get their listing only after a manual run with `full-rebuild`.
- **Out of scope:** adding listing files to the plugin repositories and template (abinest/abinest#83 to #86) and the documentation site (abinest/docs#29).
