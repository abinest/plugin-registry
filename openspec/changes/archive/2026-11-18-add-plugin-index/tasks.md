# Tasks

## 1. Project scaffolding

- [x] 1.1 Add `package.json` (`type: module`, `private`, `packageManager` `pnpm@10.32.1`, `engines.node` `>=22.19`, scripts `build-index`, `test` = `node --test --experimental-strip-types src/*.spec.ts`, `typecheck` = `tsc --noEmit`, `check-index`), add `typescript` and `@types/node` as dev dependencies with `pnpm add -D`, and verify `pnpm install` succeeds and `pnpm-lock.yaml` is created
- [x] 1.2 Add `tsconfig.json` with `noEmit`, `strict`, `erasableSyntaxOnly`, `allowImportingTsExtensions`, `verbatimModuleSyntax`, `module`/`moduleResolution` `nodenext`, and `.gitignore` for `node_modules`; verify `pnpm typecheck` passes on an empty `src/`
- [x] 1.3 Commit the initial `index.json` as `{ "formatVersion": 1, "plugins": {} }` with a trailing newline and verify it parses with `node -e`

## 2. Index model, reading and serializing

- [x] 2.1 Define the index, `ReleaseInput`, and `Problem` types in `src/types.ts` matching the spec's Index format requirement; verify with `pnpm typecheck`
- [x] 2.2 Implement `src/read-index.ts` throwing `IndexReadError` for a missing file, invalid JSON, or `formatVersion` other than `1`, and wire it to the `check-index` script; verify `src/read-index.spec.ts` covers each failure and a valid file
- [x] 2.3 Implement `src/serialize.ts` (sorted plugin ids, releases by `publishedAt` desc then `version`, fixed key order outside `manifest`, two-space indent, trailing newline); verify tests that reading then serializing a serialized index is byte-identical, shuffled input serializes identically, and an empty index yields `{ "formatVersion": 1, "plugins": {} }`

## 3. Applying a delta (pure)

- [x] 3.1 Implement identity checks in `src/apply-delta.ts` (JSON object, string `id`/`version`, `version` equals tag, `plugin.json`/`.tgz`/`.tgz.sha256` assets present and named from the manifest) returning a `Problem` per skipped release; verify table-driven tests in `src/apply-delta.spec.ts` cover each scenario of "Manifest is read from the release asset" and "Releases pass identity checks before indexing"
- [x] 3.2 Append valid releases with the verbatim manifest and API asset URLs, marking pre-releases; verify tests for unknown field kept, unsatisfiable engines kept, pre-release, and archive URL `https://api.github.com/repos/abinest/hello-plugin/releases/assets/123`
- [x] 3.3 Implement ownership (base owner keeps the id; new ids go to the earliest-published repository, ties by name) with a `Problem` naming both repositories; verify tests for "Newcomer claims an indexed id" and, under "Earliest publisher owns a newly claimed id", "Two new repositories in one run", and "One repository, several ids"
- [x] 3.4 Verify with tests that every base entry comes out unchanged (deleted-release, archived-repository, and promoted-pre-release inputs leave base entries byte-identical after serialization) and that an empty base plus all releases reproduces a full rebuild

## 4. GitHub access

- [x] 4.1 Implement `src/github.ts` on native `fetch`: bearer token, `X-GitHub-Api-Version`, `Link`-header pagination, asset download with `Accept: application/octet-stream`, and `GitHubRequestError` for any non-2xx or network failure; verify `src/github.spec.ts` with a stubbed `fetch` covers multi-page pagination, a 502, a 403 with `x-ratelimit-remaining: 0`, and a 429
- [x] 4.2 Implement `src/collect.ts` with an `isKnown(repository, tag)` predicate: list `/installation/repositories`, keep repositories with topic `abinest-plugin` that are not archived (fall back to `/repos/{owner}/{repo}/topics` only if the list omits `topics`), list releases of each, drop drafts and known releases, download only the `plugin.json` asset of the rest; verify `src/collect.spec.ts` with a fake client covers topic missing, archived repository, draft release, missing manifest asset, a known release triggering no download, and that no `.tgz` asset is ever downloaded
- [ ] 4.3 Check against the real API with a local installation token that `/installation/repositories` returns `topics` and that an asset download follows the redirect; record the outcome in the PR description and remove the topics fallback if it is not needed

## 5. Entry point and reporting

- [x] 5.1 Implement `src/summary.ts` rendering `::warning::` lines, a Markdown summary (mode, added and removed releases, totals, skipped releases with repository, tag and reason, id conflicts), and the commit message (`Update plugin index` or `Rebuild plugin index` with `+<id>@<version>` / `-<id>@<version>` lines); verify `src/summary.spec.ts` covers a delta with one added and one skipped release and a rebuild with one removed release
- [x] 5.2 Implement `src/main.ts`: parse `--full-rebuild`, read `REGISTRY_TOKEN` (fail fast when missing), use the committed index as base in delta mode and an empty base otherwise, compute `removed` against the committed file in a full rebuild when it is readable, write `index.json` and the commit message file only after everything succeeded, append the summary to `GITHUB_STEP_SUMMARY` when set; verify tests that a `GitHubRequestError` leaves the existing file unchanged in both modes, an invalid committed index fails delta mode but not a full rebuild, and a hand-removed entry of a live release is added back
- [ ] 5.3 Run `pnpm build-index` locally with a real installation token in both modes and verify it writes a valid `index.json` (empty until the `gh-actions` change ships `plugin.json` assets) and reports releases missing the asset

## 6. Workflows

- [x] 6.1 Add `.github/workflows/build-index.yml`: `schedule` `0 3 * * *`, `workflow_dispatch` with boolean input `full-rebuild` (default `false`), `concurrency` `build-index` with `cancel-in-progress: false`, `permissions: contents: write`, checkout, `setup-node` 22, `actions/create-github-app-token` with `vars.REGISTRY_APP_ID`, `secrets.REGISTRY_APP_PRIVATE_KEY` and `owner: abinest`, run `src/main.ts` with the App token as `REGISTRY_TOKEN` and `--full-rebuild` only when the input is `true`, then commit and push `index.json` as `github-actions[bot]` with the generated message only when `git diff --quiet -- index.json` fails; verify with `actionlint`
- [ ] 6.2 Add `.github/workflows/ci.yml` on `pull_request` and `push` to the default branch running `pnpm install --frozen-lockfile`, `pnpm typecheck`, `pnpm test`, `pnpm check-index`, and `actionlint`; verify it passes on the PR for this change and fails on a branch where `index.json` is made invalid

## 7. Documentation

- [x] 7.1 Write `README.md`: purpose, `index.json` format with an example entry, downloading an asset from its `url` with `Accept: application/octet-stream` and a token, append-only behavior and what it means for consumers, permanent removal and when to use `full-rebuild`, GitHub App permissions and installation, `REGISTRY_APP_ID` / `REGISTRY_APP_PRIVATE_KEY`, branch protection note, manual run, and what a plugin repository needs (topic, installation, `plugin.json` release asset); verify every scenario of "Index format and setup are documented" is answered

## 8. Integration check

- [ ] 8.1 After merge and App setup, run the workflow manually three times and verify: a delta run succeeds and its summary lists `abinest/hello-plugin`; a second delta run creates no commit; a run with `full-rebuild` `true` succeeds and creates no commit when nothing was removed on GitHub

## Workflow follow-up

- Ship the separate `abinest/gh-actions` change that uploads `plugin.json` as a release asset, then release `abinest/hello-plugin` and confirm it appears in `index.json`.
- Archive this change after review.
