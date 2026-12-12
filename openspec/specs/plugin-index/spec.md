# plugin-index Specification

## Purpose

Publishes a machine-readable, append-only catalog of the plugins released across the abinest organization, built from the `plugin.json` asset of each plugin release, so a host can find plugins, their versions, and their archives in one place.

## Requirements

### Requirement: Index is updated on a schedule and on demand
The repository MUST have a workflow that updates the index every night at 03:00 UTC through `schedule` and on manual `workflow_dispatch`. It MUST NOT be triggered by other repositories. Scheduled runs MUST always run in delta mode. Runs MUST NOT overlap: a new run waits for the running one, and a queued run is never cancelled in favor of an older one.

#### Scenario: Scheduled run
- **WHEN** the nightly schedule fires
- **THEN** the workflow updates the index in delta mode

#### Scenario: Manual run with defaults
- **WHEN** a maintainer starts the workflow from the Actions tab without changing any input
- **THEN** the workflow updates the index in delta mode

#### Scenario: Overlapping triggers
- **WHEN** a manual run is started while a scheduled run is in progress
- **THEN** the manual run starts only after the scheduled run finishes

### Requirement: Manual full rebuild
`workflow_dispatch` MUST accept a boolean input `full-rebuild` that defaults to `false`. When it is `true`, the run MUST NOT read the committed `index.json` and MUST build the index only from what GitHub returns in that run, downloading the manifest of every qualifying release.

#### Scenario: Release deleted, then full rebuild
- **WHEN** release `0.1.0` of `hello-plugin` is indexed, has been deleted on GitHub, and a maintainer runs the workflow with `full-rebuild` `true`
- **THEN** the written index has no version `0.1.0` of `hello-plugin`

#### Scenario: Topic removed, then full rebuild
- **WHEN** an indexed repository lost the `abinest-plugin` topic and a maintainer runs the workflow with `full-rebuild` `true`
- **THEN** the written index has none of that repository's releases

#### Scenario: Corrupt committed index
- **WHEN** the committed `index.json` is not valid JSON and a maintainer runs the workflow with `full-rebuild` `true`
- **THEN** the run succeeds and writes a valid index

### Requirement: Delta mode starts from the committed index
In delta mode the run MUST read the committed `index.json` and keep every entry in it. When the file is missing, is not valid JSON, or has a `formatVersion` other than `1`, the run MUST fail without writing or committing anything.

#### Scenario: Invalid committed index in delta mode
- **WHEN** the committed `index.json` is not valid JSON and the scheduled run starts
- **THEN** the run fails, names the problem, and the file is unchanged

#### Scenario: Unknown format version
- **WHEN** the committed `index.json` has `formatVersion` `2`
- **THEN** a delta-mode run fails and the file is unchanged

### Requirement: Only unindexed releases are read
In delta mode a release MUST be treated as already indexed when the index has an entry with the same repository and `version` equal to the release tag. The indexer MUST NOT download any asset of an already indexed release and MUST NOT re-check it.

#### Scenario: Known release
- **WHEN** the index lists `hello-plugin` `0.1.0` from `abinest/hello-plugin` and that release still exists
- **THEN** its `plugin.json` asset is not downloaded and its entry is unchanged

#### Scenario: New release
- **WHEN** `abinest/hello-plugin` publishes release `0.2.0` that the index does not list
- **THEN** its `plugin.json` asset is downloaded, checked, and the release is added under its `id`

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

### Requirement: Manual removal holds only while the release no longer qualifies
An entry removed from `index.json` by hand MUST be added again by the next run when its release still qualifies. Removing a release from the index permanently MUST be done by making it not qualify on GitHub (deleting the release, removing the topic, or archiving the repository) and then running a full rebuild.

#### Scenario: Hand-removed entry of a live release
- **WHEN** a maintainer removes `hello-plugin` `0.1.0` from `index.json` and the release still exists with valid assets
- **THEN** the next delta-mode run adds `hello-plugin` `0.1.0` again

### Requirement: Plugin repositories are discovered by topic
A repository MUST be indexed when it is accessible to the App installation, has the topic `abinest-plugin`, and is not archived. Any other repository MUST NOT contribute releases. Discovery MUST use the installation's repository list, not the search API.

#### Scenario: Topic present
- **WHEN** `abinest/hello-plugin` is covered by the installation and has the topic `abinest-plugin`
- **THEN** its releases are read

#### Scenario: Topic missing
- **WHEN** a repository is covered by the installation but has no `abinest-plugin` topic
- **THEN** none of its releases are added to the index

#### Scenario: Repository outside the installation
- **WHEN** a repository has the `abinest-plugin` topic but the App is not installed on it
- **THEN** none of its releases are added and the run does not fail

### Requirement: Organization is read with a read-only App token
The indexer MUST read other repositories only with an installation token of a GitHub App that has Repository permissions `Contents: read` and `Metadata: read` and no write permission. The App id MUST come from the repository variable `REGISTRY_APP_ID` and the private key from the repository secret `REGISTRY_APP_PRIVATE_KEY`. The token that writes to this repository MUST be the workflow's own `GITHUB_TOKEN`.

#### Scenario: Missing App configuration
- **WHEN** `REGISTRY_APP_ID` or `REGISTRY_APP_PRIVATE_KEY` is not set
- **THEN** the run fails before reading any repository and `index.json` is unchanged

### Requirement: Published releases are indexed, including pre-releases
Every published release of a discovered repository MUST be considered, across all pages of the releases list. Draft releases MUST NOT be indexed. Pre-releases MUST be indexed and marked with `prerelease: true`; the indexer MUST NOT decide whether a consumer uses them.

#### Scenario: Draft release
- **WHEN** a repository has a draft release `0.3.0`
- **THEN** version `0.3.0` is not added to the index

#### Scenario: Pre-release
- **WHEN** release `1.0.0-rc.1` is published as a GitHub pre-release and passes the identity checks
- **THEN** it is added with `prerelease: true`

### Requirement: Manifest is read from the release asset
The indexer MUST read a release's manifest only from the release asset named `plugin.json`, downloaded through the GitHub API. It MUST NOT download the archive and MUST NOT read `plugin.json` from the repository tree.

#### Scenario: Manifest asset present
- **WHEN** a release not yet indexed has assets `hello-plugin-0.2.0.tgz`, `hello-plugin-0.2.0.tgz.sha256` and `plugin.json`
- **THEN** the indexed manifest is the content of the `plugin.json` asset and the `.tgz` is not downloaded

#### Scenario: Manifest asset missing
- **WHEN** a release has no asset named `plugin.json`
- **THEN** that release is skipped and reported, and the run continues

### Requirement: Releases pass identity checks before indexing
A release MUST be added only when its `plugin.json` asset parses as a JSON object with a string `id` and a string `version`, `version` equals the release tag name, and the release has assets named `<id>-<version>.tgz` and `<id>-<version>.tgz.sha256`. A release that fails any check MUST be skipped and reported with the reason.

#### Scenario: Valid release
- **WHEN** release tag `0.2.0` has a `plugin.json` asset with `id` `hello-plugin` and `version` `0.2.0` and assets `hello-plugin-0.2.0.tgz` and `hello-plugin-0.2.0.tgz.sha256`
- **THEN** the release is added under `hello-plugin`

#### Scenario: Version differs from tag
- **WHEN** release tag `0.2.0` has a `plugin.json` asset with `version` `0.1.0`
- **THEN** the release is skipped and reported

#### Scenario: Invalid manifest JSON
- **WHEN** the `plugin.json` asset is not valid JSON, is a JSON array, or has a non-string `id`
- **THEN** the release is skipped and reported

#### Scenario: Archive asset missing
- **WHEN** the `plugin.json` asset is valid but the release has no `<id>-<version>.tgz.sha256` asset
- **THEN** the release is skipped and reported

### Requirement: Manifest is copied verbatim
The indexer MUST NOT validate a manifest beyond the identity checks. Fields such as `engines`, `persona`, `storage`, `ui`, and any field unknown today MUST be copied into the index unchanged, with the same values, and MUST NOT cause a release to be skipped.

#### Scenario: Unknown field kept
- **WHEN** a valid release's `plugin.json` contains `"description": "Says hello"` in addition to the known fields
- **THEN** the indexed manifest contains `"description": "Says hello"`

#### Scenario: Unsatisfiable engines kept
- **WHEN** a valid release's `plugin.json` has `engines.core` `"^99.0.0"`
- **THEN** the release is added with that `engines` value

### Requirement: Index format
`index.json` MUST be a JSON object with `formatVersion` `1` and `plugins`, an object keyed by plugin `id`. Each plugin MUST have `repository` (`<owner>/<name>`) and `releases`, an array whose items have `version`, `prerelease`, `publishedAt` (ISO 8601 UTC), `manifest` (the verbatim manifest), and `assets` with `archive`, `checksum` and `manifest`, each holding the asset `name` and `url`. The file MUST NOT contain run-specific values such as a generation time.

#### Scenario: Single released plugin
- **WHEN** the only indexed release is `hello-plugin` `0.1.0` from `abinest/hello-plugin`
- **THEN** `index.json` has `formatVersion` `1` and `plugins.hello-plugin` with `repository` `abinest/hello-plugin` and one release whose `version` is `0.1.0` and whose `assets.archive.name` is `hello-plugin-0.1.0.tgz`

#### Scenario: No indexed plugins
- **WHEN** the committed index is empty and no release passes the checks
- **THEN** `index.json` is `{ "formatVersion": 1, "plugins": {} }`

### Requirement: Asset URLs are GitHub API URLs
Each asset `url` in the index MUST be the GitHub REST API URL of that release asset (`https://api.github.com/repos/<owner>/<name>/releases/assets/<asset_id>`), which a client with a token downloads by sending `Accept: application/octet-stream`. The browser download URL MUST NOT be used, because it does not work with a token for private repositories.

#### Scenario: Archive URL
- **WHEN** asset `hello-plugin-0.1.0.tgz` of `abinest/hello-plugin` has id `123`
- **THEN** its index `url` is `https://api.github.com/repos/abinest/hello-plugin/releases/assets/123`

### Requirement: First repository to index an id keeps it
A plugin `id` MUST belong to one repository. In delta mode, an `id` already in the index belongs to its recorded `repository`, and releases with that `id` from any other repository MUST be skipped and reported naming both repositories.

#### Scenario: Newcomer claims an indexed id
- **WHEN** `hello-plugin` is indexed from `abinest/hello-plugin` and `abinest/hello-fork` publishes a valid release with `id` `hello-plugin`
- **THEN** the `hello-fork` release is skipped and reported naming both repositories, and the `hello-plugin` entry is unchanged

### Requirement: Earliest publisher owns a newly claimed id
When several repositories claim an `id` that is not in the base index (in one delta-mode run, or in a full rebuild), the repository whose earliest qualifying release of that `id` has the earliest `publishedAt` MUST own it, with ties broken by repository name in ascending order. Releases of that `id` from the other repositories MUST be skipped and reported.

#### Scenario: Two new repositories in one run
- **WHEN** neither repository is indexed, `abinest/a-plugin` first released `id` `shared` on 2026-01-02 and `abinest/b-plugin` on 2026-01-01
- **THEN** `plugins.shared.repository` is `abinest/b-plugin` and the `abinest/a-plugin` releases are reported

#### Scenario: One repository, several ids
- **WHEN** `abinest/hello-plugin` released `0.1.0` with `id` `hello` and `0.2.0` with `id` `hello-plugin`, and no other repository uses either id
- **THEN** `plugins.hello` and `plugins.hello-plugin` each list one release from `abinest/hello-plugin`

### Requirement: Index output is deterministic
The same index content MUST always serialize to byte-identical `index.json`. Plugin keys MUST be sorted by `id`, releases MUST be sorted by `publishedAt` descending with `version` as tie-breaker, object keys outside `manifest` MUST follow a fixed order, and the file MUST use two-space indentation and end with a newline.

#### Scenario: Nothing new on GitHub
- **WHEN** a delta-mode run finds no release that the index does not already list
- **THEN** the written `index.json` is byte-identical to the committed one

#### Scenario: Different API order
- **WHEN** two full rebuilds see the same releases returned in a different order
- **THEN** both produce byte-identical `index.json`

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

### Requirement: Index format and setup are documented
`README.md` MUST document the `index.json` format with an example, how a consumer downloads an asset from its `url`, that the index is append-only, how to remove an entry permanently, when to use `full-rebuild`, the GitHub App permissions and the `REGISTRY_APP_ID` and `REGISTRY_APP_PRIVATE_KEY` settings, and what a plugin repository needs to be indexed.

#### Scenario: Plugin author reads the README
- **WHEN** a plugin author wants their plugin in the index
- **THEN** the README tells them to add the `abinest-plugin` topic, have the repository covered by the App installation, and release with the shared workflow that uploads `plugin.json`

#### Scenario: Maintainer removes a plugin
- **WHEN** a maintainer wants a release gone from the index
- **THEN** the README tells them to make the release not qualify on GitHub and run the workflow with `full-rebuild` `true`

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
