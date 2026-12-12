# Spec Delta

## ADDED Requirements

### Requirement: Listing files come from the newest stable release
A plugin's listing files MUST be read from the repository that owns its `id`, at the tag of its newest stable release: the non-prerelease release with the highest `major.minor.patch` version, where a version of any other form ranks below all of those. The files are `icon.png` and `CHANGELOG.md` in the repository root and the `.png` and `.webp` files directly in `screenshots/`.

#### Scenario: Later patch of an older line
- **WHEN** `hello-plugin` released `0.2.0` and afterwards `0.1.1`, and both are indexed by a full rebuild
- **THEN** its listing files are read at tag `0.2.0`

#### Scenario: Newer pre-release
- **WHEN** `hello-plugin` has release `0.2.0` and a newer pre-release `0.3.0`
- **THEN** its listing files are read at tag `0.2.0`

#### Scenario: Only pre-releases
- **WHEN** every indexed release of `hello-plugin` is a pre-release
- **THEN** its entry has no `listing`

### Requirement: Delta mode reads listing files only for a new newest stable release
A delta-mode run MUST read a plugin's listing files only when the release that is its newest stable one after the run was added by that run. In every other case the run MUST leave the plugin's `listing` and `listing/<pluginId>/` unchanged. A full rebuild MUST read the listing files of every plugin that has a stable release.

#### Scenario: New stable release
- **WHEN** a delta-mode run adds `hello-plugin` `0.2.0` and `0.1.0` was the newest stable release before
- **THEN** the listing files are read at tag `0.2.0` and `listing.version` is `0.2.0`

#### Scenario: Older release added
- **WHEN** `0.2.0` is indexed and a delta-mode run adds `0.1.1`
- **THEN** no listing file is read and `listing` is unchanged

#### Scenario: Tag moved after indexing
- **WHEN** the tag of an indexed release is moved to a commit with a different `icon.png`
- **THEN** delta-mode runs keep the stored files, and a full rebuild replaces them

#### Scenario: Release indexed before listing files were collected
- **WHEN** `hello-plugin` `0.1.0` is indexed without `listing` and has `CHANGELOG.md` at its tag
- **THEN** delta-mode runs add no `listing`, and a full rebuild adds it

### Requirement: A listing reflects exactly one release
When a plugin's listing files are read, `listing` and `listing/<pluginId>/` MUST be replaced by the usable files of that release alone. A file that release lacks, or that fails a check, MUST NOT be kept from an earlier release. When no file is usable, the entry MUST have no `listing` and the folder MUST be removed. A full rebuild MUST leave no file under `listing/` that the written index does not list.

#### Scenario: Icon becomes invalid
- **WHEN** `0.1.0` supplied an icon and `0.2.0` has an `icon.png` larger than 256 KiB and a valid `CHANGELOG.md`
- **THEN** `listing` has `version` `0.2.0` and `changelog` but no `icon`, and `listing/hello-plugin/icon.png` is removed

#### Scenario: New release without listing files
- **WHEN** `0.1.0` supplied listing files and `0.2.0` has none
- **THEN** the entry has no `listing` and `listing/hello-plugin/` does not exist

#### Scenario: Plugin dropped by a full rebuild
- **WHEN** a plugin with listing files no longer qualifies and a maintainer runs a full rebuild
- **THEN** its folder under `listing/` is removed

### Requirement: Listing files are checked before they are stored
A listing file MUST be stored only when it is a regular file, not a link or directory, and passes its check: `icon.png` has PNG content and is at most 256 KiB; a screenshot has the content its extension names (PNG or WebP) and is at most 2 MiB; `CHANGELOG.md` is at most 256 KiB. At most 8 screenshots are stored: the first that pass, in file name order.

#### Scenario: SVG named as a PNG
- **WHEN** `icon.png` holds SVG text
- **THEN** no icon is stored and a warning names the file

#### Scenario: Too many screenshots
- **WHEN** `screenshots/` holds ten valid images
- **THEN** the first eight by file name are stored and a warning names the others

#### Scenario: Unsupported file among screenshots
- **WHEN** `screenshots/` holds `a.gif`, `b.png` and `.DS_Store`
- **THEN** `b.png` is stored, a warning names `a.gif`, and `.DS_Store` is ignored without a warning

#### Scenario: Symbolic link
- **WHEN** `CHANGELOG.md` is a symbolic link
- **THEN** no changelog is stored and a warning names the file

### Requirement: Missing or invalid listing files do not block a release
When listing files are read, each of `icon.png`, a screenshot and `CHANGELOG.md` that is missing, and each file that fails a check, MUST be reported as a warning. The release MUST be indexed regardless.

#### Scenario: Release without listing files
- **WHEN** a new stable release has a valid `plugin.json` asset and none of the listing files
- **THEN** the release is indexed, the run succeeds, and warnings name the missing icon, screenshots and changelog

### Requirement: Listing files are stored only for well-formed plugin ids
Listing files MUST be written only for an `id` of at most 64 characters that matches `^[a-z][a-z0-9]*(-[a-z0-9]+)*$`. For any other `id` the run MUST NOT create, change or remove anything outside `index.json` on its behalf, MUST report a warning, and MUST still index its releases.

#### Scenario: Id that would leave the listing folder
- **WHEN** a valid release declares `id` `..` and its repository has an `icon.png`
- **THEN** the release is indexed without `listing`, a warning is reported, and no file is written or removed outside `index.json`

### Requirement: Listing field format
A plugin entry with stored files MUST have `listing` with `version`, the release they were taken from, and only the keys for files that exist: `icon` (`listing/<id>/icon.png`), `screenshots` (array of `listing/<id>/screenshots/NN.<png|webp>`, `NN` from `01` in file name order) and `changelog` (`listing/<id>/CHANGELOG.md`). Stored files MUST be byte-identical to the source. `formatVersion` stays `1`.

#### Scenario: Full listing
- **WHEN** `hello-plugin` `0.2.0` has `icon.png`, `screenshots/call.webp`, `screenshots/home.png` and `CHANGELOG.md`
- **THEN** `listing` has `version` `0.2.0`, `icon` `listing/hello-plugin/icon.png`, `screenshots` `listing/hello-plugin/screenshots/01.webp` and `listing/hello-plugin/screenshots/02.png`, and `changelog` `listing/hello-plugin/CHANGELOG.md`, and each of those files exists

#### Scenario: Repeated full rebuild
- **WHEN** two full rebuilds see the same releases and files
- **THEN** both produce byte-identical `index.json` and `listing/`

## MODIFIED Requirements

### Requirement: Indexed entries are never removed or changed in delta mode
A delta-mode run MUST only add releases and plugins. It MUST NOT remove a plugin or release, and MUST NOT change any value of an existing entry, including `prerelease`, `publishedAt`, `manifest`, and `assets`, even when the release, its repository, or the repository's topic no longer qualifies. The one exception is `listing` and its files, which are replaced or removed when the run adds a new newest stable release.

#### Scenario: Release deleted
- **WHEN** release `0.1.0` of `hello-plugin` is indexed and has since been deleted on GitHub
- **THEN** a delta-mode run keeps the `0.1.0` entry unchanged

#### Scenario: Repository archived
- **WHEN** an indexed repository is archived
- **THEN** a delta-mode run keeps all of its entries unchanged and adds none

#### Scenario: Pre-release promoted
- **WHEN** release `1.0.0-rc.1` was indexed with `prerelease` `true` and is later edited on GitHub into a normal release
- **THEN** a delta-mode run keeps `prerelease` `true` for that entry

#### Scenario: Listing survives an unrelated run
- **WHEN** `hello-plugin` has `listing` and a delta-mode run adds a release of another plugin only
- **THEN** the `hello-plugin` `listing` and its files are unchanged

### Requirement: GitHub and network failures leave the index unchanged
In either mode, any failed GitHub API request, network error, or rate limit response MUST fail the run without writing or committing `index.json` or any file under `listing/`.

#### Scenario: Releases request fails
- **WHEN** listing the releases of one plugin repository returns HTTP 502
- **THEN** the run fails and the committed `index.json` is unchanged

#### Scenario: Rate limited during a full rebuild
- **WHEN** a request returns HTTP 403 or 429 with the rate limit exhausted during a full rebuild
- **THEN** the run fails and the committed `index.json` is unchanged

#### Scenario: Listing file request fails
- **WHEN** downloading a screenshot returns HTTP 502 after other listing files were read
- **THEN** the run fails and `index.json` and `listing/` are unchanged

### Requirement: Data problems are reported without failing the run
Skipped releases, id conflicts and listing file problems MUST NOT fail the run. Each MUST be reported as a workflow warning and listed in the job summary with the repository, the release tag and the reason, listing file problems apart from skipped releases. The summary MUST state the mode, the releases added in the run, the releases removed in a full rebuild, and the total plugins and releases in the index.

#### Scenario: One bad release among good ones
- **WHEN** one new release has a version that differs from its tag and another new release is valid
- **THEN** the run succeeds, the valid release is added, and the summary lists the skipped release with the reason

#### Scenario: Bad listing file
- **WHEN** an added release has an invalid `icon.png`
- **THEN** the summary reports it as a listing warning and does not count the release as skipped

### Requirement: Index is committed only when it changes
After a successful run, the workflow MUST commit `index.json` and the changes under `listing/`, including removals, to the default branch in one commit with `GITHUB_TOKEN`, only when they differ from what is committed. The commit message MUST list each added release as `<id>@<version>` and, for a full rebuild, each removed release. An unchanged index with unchanged listing files MUST NOT create a commit.

#### Scenario: Nothing changed
- **WHEN** a run produces an index and listing files identical to the committed ones
- **THEN** no commit is created and the run succeeds

#### Scenario: New release
- **WHEN** a delta-mode run adds `hello-plugin` `0.2.0` with listing files
- **THEN** one commit updating `index.json` and `listing/hello-plugin/` is pushed and its message lists `hello-plugin@0.2.0`

#### Scenario: Only listing files changed
- **WHEN** a full rebuild finds a moved tag with a different `icon.png` and `index.json` is unchanged
- **THEN** the new icon is committed
