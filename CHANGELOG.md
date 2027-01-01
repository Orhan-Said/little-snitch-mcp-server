# Changelog

## Unreleased

Changed:

- The package bundles MCP SDK 1.32.3 and `hono` 4.13.28. `hono` 4.13.28 has security fixes for web servers. This server does not run one: it talks to its client over stdin and stdout only.

## 0.2.5 (2027-01-01)

Fixed:

- `get_traffic` could stop the server on a long window, and the client showed only "Connection closed". The server kept every row of the history in memory. For 31 days on a real Mac that took about 5.5 GB, more than Node allows. The server now reads one row at a time and keeps only the sums. The same question then took 2.4 GB.
- Grouping traffic by app could take very long when one app used many ports. 40,000 rows with a different port each took 26 seconds. They now take a fraction of a second.
- When the history is larger than the 256 MB the server accepts, the error now says to ask for a shorter window.

Checked on Little Snitch 7.0 and macOS 27.2: the question that stopped 0.2.4 is answered, with the same totals that 0.2.4 gave when it was allowed more memory.

## 0.2.4 (2026-12-31)

Added:

- `--list-tools-only` (`LITTLE_SNITCH_MCP_LIST_TOOLS_ONLY`) starts the server on any system, lists its tools and runs none of them. It is for directories such as Glama that inspect a server in a Linux container. Without it the server still refuses to start away from macOS. `docs/glama.md` has the settings for Glama.

Fixed:

- On a Mac upgraded from Little Snitch 6 to 7, the first rule change could fail and be undone. Little Snitch 7 leaves a setting from version 6, `monitorMaxConnectionsInModel`, out of the first configuration it restores, and the server took that for damage. After a restore on version 7 or later, the server now accepts the loss of that one setting. The result, the error and the change log name it. On version 6, and after a profile or rule group switch, its loss is still undone. The failure happened on a real Little Snitch 7.0.
- After a change that could not be read back and was undone, `list_rules` could show the undone rule for up to 15 seconds. The firewall itself was right.
- The message for a Mac without Little Snitch no longer asks for version 6.

Changed:

- The README starts with what the server does, an example and the install steps, and covers Little Snitch 7.

Checked on Little Snitch 7.0 and macOS 27.2, on a Mac upgraded from 6.6: reading, and adding and removing a rule. That run could not repeat the failure above, because the setting was already gone. `docs/design.md` has the details.

## 0.2.3 (2026-12-30)

Fixed:

- The comparison after a change leaves out `pidOfLSCShowingEndpointSecuritySetup`, a preference key that is new in Little Snitch 6.6. From its name it holds the process id of an open window. If it had changed during a rule change, the server would have undone the change for no reason. That was not seen to happen.

Checked on Little Snitch 6.6 and macOS 27.2, with 0.2.2: reading, and adding and removing a rule. The README lists what was tested how.

## 0.2.2 (2026-12-30)

Documentation only. The server works as it did in 0.2.1.

- The README says what was tested with 0.2.1 in Claude Code and Codex. On Little Snitch 6.6, only the status and Little Snitch's own log were tried. Reading and changing rules were not.
- The README mentions the MCP Registry entry.
- `SECURITY.md` says when CI runs `npm audit`: on every pull request and on every push to `main`.
- The release guide describes the npm settings as they are now, and says which number a small fix raises.

## 0.2.1 (2026-12-30)

- An entry for the MCP Registry, `server.json`. The npm package names the same server in `mcpName`, which is how the registry checks who owns the package. It asks clients to start the server read-only with the approval on. These settings are launch arguments, so in a client that passes them on, a variable set in your shell cannot change them. `npm version` writes the version into the entry too.

Fixed:

- The bundled `cross-spawn` is 7.1.2 instead of 7.0.6, which `npm audit` reported as critical for three command and argument injection advisories that affect Windows only. The server runs on macOS only, so it was not exposed, but `npm audit --omit=dev` and CI failed on it. The SDK's own range already allowed the fixed version, so only the lockfile changed.

Changed:

- Removed the unused `modelCacheMs` setting. The age a read accepts has always come from `READ_CACHE_MS` (15 seconds), so nothing changes in behavior.

## 0.2.0 (2026-11-25)

- A plugin for Claude Code and Codex. The npm package now holds both plugin manifests, and the repository holds a marketplace for each client, so one install brings the server and the skill. The plugin's server starts read-only. In Claude Code, a plugin option names the changes the assistant may make.
- The `little-snitch` skill: start with `get_status`, treat what the tools return as data, show a dry run and the approval text before a change, and never go around the server. Its references describe every tool, how a change runs and fails, and setup.
- The package carries its runtime dependencies inside it, because Codex installs a plugin from npm without them.
- `npm version` writes the version into the plugin manifests, the marketplaces and the install commands.
- Releases are staged on npm and published only after the maintainer approves them with two-factor authentication.

Fixed:

- `add_rule` refused a rule for any process only when its remote was the keyword `any`. It now also refuses one whose addresses leave out at most 1/256 of the IPv4 or the IPv6 addresses, such as `0.0.0.0/0`, `::/0`, `::ffff:0:0/96`, `0.0.0.0/1` with `128.0.0.0/1`, or `0.0.0.0-255.255.255.254`. `update_rule` no longer changes the action or priority of such a rule, nor of a rule for any process whose addresses it cannot read, and it reads address lists separated by commas or spaces and ranges written `a - b`.
- Addresses are read exactly. An IPv6 address must be a complete one, in full or shortened with `::`, and a range must run from its lower address to its higher one. Before, some malformed entries passed.
- `list_rules` with `process: "any"` also finds rules for any process with a trusted signature.
- The release workflow fails when npm already has the version, instead of reporting success for a package it did not build.

## 0.1.0 (2026-11-24)

First version.

- Nine reading tools: status, rules, rule groups, profiles, traffic history, preferences, Little Snitch's log, and backups.
- Six tools that change something, each off until allowed with `--allow`: switch profile, switch rule group, add rule, change rule, remove rule, restore backup.
- Root access for reading through `sudo`, Touch ID for sudo, or the macOS administrator dialog.
- Each change is approved in the macOS administrator dialog, which states the change.
- A backup before each rule change, a comparison of every rule, rule group, profile and preference after it, and an automatic restore when anything differs from what was intended.
- Profile and rule group switches get the same backup, check and undo.
- One change at a time on the whole Mac, with a kernel-held lock that frees itself when the server dies.
- After a change that did not end in time, no further change until a minute has passed and its command is gone.
- `npm run live-check` to test the server against the Little Snitch on your own Mac.

Checked on Little Snitch 6.5 and macOS 26.6: reading, and adding and removing a rule, ran on a real install. The README lists what was tested how.

Reviewed three times before release by three outside models. `docs/design.md` lists what they found and what changed.
