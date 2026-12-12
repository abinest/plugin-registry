# abinest/plugin-registry

An append-only index of the plugin releases published across the `abinest` organization. A scheduled workflow reads the `plugin.json` asset of every plugin release and records it in [`index.json`](index.json). abinest instances read that file to find plugins, their versions and their archives. The workflow also copies each plugin's [listing files](#listing-files) into `listing/`.

The registry only indexes. It does not decide whether a plugin is compatible with an instance or whether a manifest is valid for it.

## Adding a plugin

A plugin repository is indexed when:

1. it has the **`abinest-plugin`** topic,
2. the registry's GitHub App is installed on it (or on all repositories), and
3. it releases with the [shared plugin release workflow](https://github.com/abinest/gh-actions).

A new release appears after the next nightly run at 03:00 UTC, or right away after a manual run (Actions → Build plugin index → Run workflow).

The index format, the rules for ids, and how to remove a release are in the documentation:

**[Publishing to the registry →](https://abinest.github.io/docs/plugins/publishing-to-registry)**

## Listing files

A plugin repository can provide what abinest shows next to the plugin:

| File           | Rules                                                        |
| -------------- | ------------------------------------------------------------ |
| `icon.png`     | PNG, up to 256 KiB                                           |
| `screenshots/` | `.png` and `.webp` files, up to 2 MiB each; the first 8 by name |
| `CHANGELOG.md` | up to 256 KiB                                                |

The files are read at the tag of the plugin's newest stable release: the highest version that is not a pre-release. They must be regular files, not symbolic links, and an image's content must match its extension. A missing or invalid file is reported as a warning in the run, and the release is indexed all the same. Plugin ids that abinest does not accept get no listing files.

Unlike releases, listing files are not append-only. `listing/<id>/` and the `listing` field of the plugin always show one release:

- A new newest stable release replaces them. A file it does not have is removed, not kept from the release before.
- An older release or a pre-release changes nothing.
- Changing a file or moving a tag after the release was indexed changes nothing until a [full rebuild](#full-rebuild). So release again, or ask for a rebuild.
- Releases indexed before the registry collected these files get them with a full rebuild.

Do not edit `listing/` by hand; the workflow writes it.

## Maintaining this repository

### GitHub App

Create an organization GitHub App with repository permissions **Contents: Read-only** and **Metadata: Read-only**, and no webhook. Install it on the plugin repositories, or on all repositories of the organization.

In this repository set:

| Name                       | Kind             | Value                          |
| -------------------------- | ---------------- | ------------------------------ |
| `REGISTRY_APP_ID`          | Actions variable | The App's id                   |
| `REGISTRY_APP_PRIVATE_KEY` | Actions secret   | A private key of the App (PEM) |

The workflow mints a short-lived, read-only installation token from these. It pushes `index.json` and `listing/` with its own `GITHUB_TOKEN`.

### Branch protection

The workflow pushes directly to the default branch as `github-actions[bot]`. If the branch is protected, allow that actor to bypass the rules, or the commit step fails.

### Full rebuild

Run the workflow manually with **full-rebuild** to rebuild `index.json` and `listing/` from every qualifying release. Use it to drop deleted releases, refresh values and listing files frozen at indexing time, or recover from a broken file. Review the commit it produces: its message lists the added (`+`) and removed (`-`) releases.

### Development

Node 22.19 or newer and pnpm 10. The indexer has no runtime dependencies.

```sh
pnpm install
pnpm test          # node --test
pnpm typecheck     # tsc
pnpm check-index   # validates index.json and the files it lists
REGISTRY_TOKEN=<installation token> pnpm build-index                   # delta
REGISTRY_TOKEN=<installation token> pnpm build-index --full-rebuild
```

`REGISTRY_TOKEN` must be an installation token of the App, because the indexer lists repositories through `/installation/repositories`, which a personal token cannot call.

## License

[Apache-2.0](./LICENSE)
