# Releasing

How a new version reaches npm. The workflow builds and stages it, and only the maintainer can make it public, with two-factor authentication.

A release is tagged on a branch and merged into `main` only after npm has it. The plugin marketplaces and the README on `main` name an exact version, and `/plugin marketplace add` and `codex plugin marketplace add` read `main`, so `main` must never name a version that npm does not have.

## The two npm settings

Two npm settings make the protections below true. They are made once for the package, not for each release. These commands make them, and each asks for two-factor authentication:

```bash
npm trust github little-snitch-mcp-server --file release.yml --repo Orhan-Said/little-snitch-mcp-server --env npm --allow-stage-publish
```

```bash
npm access set mfa=publish little-snitch-mcp-server
```

To check them:

- `npm trust list little-snitch-mcp-server`, which also asks for two-factor authentication, shows one GitHub publisher for `Orhan-Said/little-snitch-mcp-server`, workflow `release.yml`, environment `npm`, allowed to stage only.
- The package's access page on npmjs.com, under Publishing access, has "Require two-factor authentication and disallow bypass 2fa tokens" selected. npm has no command that reads this setting back.

A new trusted publisher shows "Pending validation" until the workflow uses it, with a deadline 48 hours after it was created. For this package the deadline was 2026-11-27 00:23 UTC. 0.2.0 was staged and approved before it, and the workflow could still stage 0.2.1 on 2026-12-30, so staging and approving a release was enough. If you ever create the publisher again, stage and approve a release within its 48 hours. If staging fails because npm no longer accepts the workflow, look at the access page, and create the publisher again with the command above if it is missing or marked invalid.

## Each release

A release with only small fixes, documentation included, raises the third number by one: 0.2.1 becomes 0.2.2. In step 1, `npm version patch --no-git-tag-version` does that.

The commands use 0.2.1 as the example version.

1. On a branch, not on `main`, set the new version and add it to `CHANGELOG.md` with the date:

   ```bash
   npm version 0.2.1 --no-git-tag-version
   ```

   This writes the version into `package.json` and `package-lock.json`. Then `scripts/sync-version.mjs` writes it into both plugin manifests, both marketplaces, `server.json` (the MCP Registry entry), and the install commands in the README and the skill, stages those files and prints their names. A test fails when any of them names another version.

   If `package.json` already names the version, npm stops with "Version not changed". Add `--allow-same-version` to the command. The script stages a file only in the run that changes it, so read `git status` before you commit.

   Add `package.json`, `package-lock.json` and `CHANGELOG.md` to the same commit.

2. Push the branch, open a pull request into `main`, and wait until CI passes. Ask the MCP Registry whether it accepts `server.json`. This publishes nothing, and has to answer `{"valid":true,"issues":[]}`:

   ```bash
   curl -X POST -H 'Content-Type: application/json' --data-binary @server.json https://registry.modelcontextprotocol.io/v0.1/validate
   ```

3. Tag the branch's last commit and push the tag. A tag cannot be moved or deleted afterwards, so tag only a commit whose CI passed.

   ```bash
   git tag -a v0.2.1 -m "0.2.1" && git push origin refs/tags/v0.2.1
   ```

4. The Release workflow checks that the tag matches the version and that npm does not have that version yet. It then runs the packed-plugin check, the type-check, the tests and the build, and stages the version on npm. Its log ends with `+ little-snitch-mcp-server@0.2.1 (staged with id <id>)`. Nothing is public yet.
5. Look at what was staged:

   ```bash
   npm stage list little-snitch-mcp-server
   npm stage view <id>
   npm stage download <id>
   ```

   `download` saves the tarball in the current folder. `tar -tzf <file>` lists what is in it: the plugin manifests, `skills/`, `dist/` and the bundled `node_modules/`.
6. Approve it. npm asks for two-factor authentication.

   ```bash
   npm stage approve <id>
   ```

   If something is wrong, `npm stage reject <id>` deletes the staged version. The tag cannot move, so release the fix as the next version from the same branch.
7. Check the release from the registry: `npm view little-snitch-mcp-server@0.2.1`, and `npm audit signatures` in a project that installs it, which also checks the provenance statement.
8. Before merging, install the plugin from the branch in both clients. This is the first install through each client's own npm route.

   Claude Code:

   ```text
   /plugin marketplace add Orhan-Said/little-snitch-mcp-server#<branch>
   /plugin install little-snitch@little-snitch
   ```

   Codex:

   ```bash
   codex plugin marketplace add Orhan-Said/little-snitch-mcp-server --ref <branch>
   codex plugin add little-snitch@little-snitch
   ```

   In a new session of each, `/mcp` must show the server connected, and asking for the Little Snitch status must call `get_status`. If either fails, do not merge. Fix it on the branch and release the next version, since a published version cannot be replaced.
9. Merge the pull request with a merge commit or a fast-forward, not a squash, so the tagged commit stays in `main`'s history. Only now do `main`'s marketplaces and README name the new version.
10. Create the GitHub release from the changelog entry:

    ```bash
    gh release create v0.2.1 --verify-tag --title "0.2.1" --notes-file <file with the changelog entry>
    ```
11. Publish the version to the [MCP Registry](https://registry.modelcontextprotocol.io), which other MCP directories read. The registry holds `server.json` only, and accepts it when the npm package of that version names the same server in `mcpName`. A published version cannot be changed there.

    Publish the file from the tag, not the one in your folder, so that the entry is the one the tests checked:

    ```bash
    brew install mcp-publisher
    entry="$(mktemp)"
    git show v0.2.1:server.json > "$entry" && mcp-publisher validate "$entry"
    mcp-publisher login github
    mcp-publisher publish "$entry"
    ```

    `login github` prints a code to enter on github.com, and has to be done as `Orhan-Said`. Check the entry with `curl "https://registry.modelcontextprotocol.io/v0.1/servers?search=little-snitch-mcp-server"`.

## What protects a release

- npm trusts one publisher for the package: GitHub Actions, repository `Orhan-Said/little-snitch-mcp-server`, workflow `release.yml`, environment `npm`, allowed to stage and not to publish. This is the first setting above.
- The package's access setting on npm requires two-factor authentication for every publish and refuses tokens that bypass it. This is the second setting above.
- The `npm` environment on GitHub accepts only `v*` tags, and tags cannot be moved or deleted.
- The workflow uses only GitHub's own actions, each pinned to a commit, and no cache. It fails when npm already has the version, so it never reports success for a package it did not build.
- `main` names a version in its marketplaces only after npm has it.
