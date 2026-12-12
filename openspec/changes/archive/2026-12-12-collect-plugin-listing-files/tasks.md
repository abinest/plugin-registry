# Tasks

## 1. Keep `listing` through the index

- [x] 1.1 Add an optional `listing` (`version`, `icon?`, `screenshots?`, `changelog?`) to `IndexedPlugin` in `src/types.ts`, parse it in `src/read-index.ts` (a malformed one is an `IndexReadError`) and write it after `releases` with a fixed key order in `src/serialize.ts`; verify tests in `read-index.spec.ts` and `serialize.spec.ts` for a full, a partial, an absent and a malformed `listing`, and that read then serialize is byte-identical
- [x] 1.2 Carry `listing` over in `src/apply-delta.ts`; verify a test in `apply-delta.spec.ts` that a base `listing` comes out unchanged, both for a plugin that gets a new release and for one that does not
- [x] 1.3 Make `src/check-index.ts` fail when a path listed in `listing` does not exist next to the index file; verify with a test for a missing and a present file, and that `pnpm check-index` passes on the committed index

## 2. Select and read listing files

- [x] 2.1 Add to `GitHubClient` in `src/github.ts` a method that returns a response body as bytes with a given `Accept` header, and update the fake clients in the existing tests; verify a `github.spec.ts` test that non-UTF-8 bytes come back unchanged and that a 502 throws `GitHubRequestError`
- [x] 2.2 Create `src/listing.ts` with the pure selection of plugins to refresh (newest stable release by `major.minor.patch`, other forms lowest, index order on ties; all plugins in a full rebuild, only those whose selected release was added in a delta run); verify tests in `src/listing.spec.ts` for every scenario of "Listing files come from the newest stable release" and "Delta mode reads listing files only for a new newest stable release"
- [x] 2.3 Add the reading of one release to `src/listing.ts`: id check, root tree at `refs/tags/<tag>`, `screenshots` tree, blobs, the type, mode and size checks, generated screenshot names, and warnings; verify tests with a fake client for every scenario of "Listing files are checked before they are stored", "Missing or invalid listing files do not block a release", "Listing files are stored only for well-formed plugin ids" and "Listing field format", including that oversized files and links are never downloaded

## 3. Write listings and report them

- [x] 3.1 Wire the listing phase into `src/main.ts`: read after the delta, set or delete `listing`, then replace `listing/<id>/` (delta) or all of `listing/` (full rebuild) and write `index.json` last; verify tests in `main.spec.ts` for every scenario of "A listing reflects exactly one release", a tag moved between two delta runs, and a failed blob request leaving `index.json` and `listing/` unchanged in both modes
- [x] 3.2 Report listing warnings apart from skipped releases in `src/summary.ts` (own summary section and `::warning::` annotations, counted in the final log line); verify `summary.spec.ts` tests that a listing warning appears there and not under "Skipped"

## 4. Workflow and README

- [x] 4.1 Change the commit step of `.github/workflows/build-index.yml` to stage `index.json` and `listing/` (including removals) and commit only when something is staged; verify with `actionlint`, and by running the step's script in a temporary git repository for added files, removed files, no change and no `listing/` directory
- [x] 4.2 In `README.md`, say which listing files are collected, their limits, that they come from the newest stable release's tag, that `listing/` is written by the workflow and is not append-only, and that existing releases need a full rebuild; verify each scenario of "Delta mode reads listing files only for a new newest stable release" can be predicted from the text

## 5. Integration check

- [x] 5.1 Run `pnpm typecheck`, `pnpm test` and `pnpm check-index`, and verify all pass
- [x] 5.2 Read the listing of `abinest/hello-plugin` `0.1.0` from the real API with a short local script and a personal token; verify it returns a byte-identical `CHANGELOG.md` and warnings for the missing icon and screenshots

## Workflow follow-up

- After merge, run the workflow with `full-rebuild`, check the commit and the job summary, then run it once in delta mode and confirm no commit is created.
- Document the `listing` field on the documentation site (abinest/docs#29).
- Archive the change after review.
