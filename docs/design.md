# Design

Written on 2026-11-22, before the first release.

## Goal

Let an assistant answer questions about a Mac's Little Snitch firewall and make changes the owner approved. Anyone with Little Snitch 6 and Node.js should be able to install it.

A firewall controller that an assistant drives can do damage, so two things count as failure even if every feature works:

- A change happens that the owner did not approve.
- A change leaves the firewall in a state nobody intended, and the owner does not find out.

## What Little Snitch offers

The only supported way in is `littlesnitch`, the command-line tool inside the app. Facts found on Little Snitch 6.5:

- It needs root for everything except `--version`, `log` and `restrictions`.
- It needs "Allow access via Terminal", which is off by default.
- It can export the whole configuration as JSON (`export-model`) and replace it (`restore-model`). There is no command for one rule. Objective Development's documentation names export, edit and restore as the route for automation.
- It can switch profiles (`profile`) and rule groups (`rulegroup`), print traffic history as CSV (`log-traffic`) and list preferences.

Objective Development does not document the JSON format. The torsday/little-snitch-mcp project recorded it from version 6.3.3, and its issue tracker shows that 6.5 changed at least one field from text to a number.

## Approaches considered

### How to get root

1. Tell users to add a password-free `sudoers` rule. Simple, and the worst choice: any program on the Mac could then change the firewall, `export-model <file>` could overwrite system files, and the tool sits in a folder that the admin group can write to.
2. Install a privileged helper. It would need a signed, notarized binary and an installer. Too much for a project whose users should be able to read all of its code.
3. Use what macOS already has: Touch ID for sudo, and the administrator dialog of `do shell script`. Both prompts come from macOS, and the server never sees a password.

The server uses the third. For a read it tries `sudo` without a prompt first, then Touch ID, then the dialog. A change goes through the dialog only, because `sudo` cannot promise a prompt: a `NOPASSWD` rule makes it silent, and the server cannot see such a rule.

### How to change a rule

1. Write `.lsrules` files. The format is documented, but Little Snitch 6 only subscribes to them over HTTPS with a valid certificate, through its own window. A local server cannot do that.
2. Script the Little Snitch window. Brittle, and it needs Accessibility permission for the assistant's host.
3. Export, edit and restore the configuration. This is the documented route. Its risk is that a restore replaces everything.

The server uses the third and surrounds it with checks: a backup before, a read-back after, a comparison of the whole configuration, and an automatic restore of the backup when the comparison fails.

### How to hold the configuration in memory

The format is undocumented and changes between versions. Typed structures with every field named would break on the next release, which is what happened to the earlier project. The server instead treats the configuration as loose JSON:

- It reads only the fields it needs and passes everything else through untouched.
- It parses numbers losslessly, so a 64-bit value or a number written as `1.0` goes back exactly as it came.
- It reads dates in three forms (ISO text, seconds from 2001, seconds from 1970) and writes a new date in the form the other rules use.
- It shows fields it does not interpret under `other`, so nothing is hidden.

### How to identify a rule

Rules carry no id in the configuration. The server derives a reference from a hash of the rule's content, leaving out the two fields Little Snitch updates on its own (`lastUsed`, `useCount`). A reference therefore stops matching when the rule changes, which protects against editing a rule that is no longer what the assistant saw.

After a change, every rule that was not touched must come back with the same reference. The rule that was written must come back with every field as sent, known to this server or not. Only its dates and a short list of spellings may differ: a default left out or written out, a protocol as a name or a number, one remote as text or as a list.

### What the assistant may do by default

Nothing but read. The owner names the kinds of change at startup. A tool that is not allowed is not registered, so it does not appear in the assistant's tool list and cannot be called.

## What is left out of the first release

- Preferences cannot be changed. One preference switches terminal access off, and others stop the filter. A safe list of keys needs testing on a real install first.
- A rule cannot be placed in a profile or created disabled. The field names are not confirmed.
- Packet capture (`capture-traffic`) and live streams. They run until stopped and return payload data.
- Subscribing to blocklists and answering connection alerts. The command-line tool cannot do either.

## What an outside review changed

Before the first release, three models from other vendors reviewed the repository independently (2026-11-22). Two ruled "fix first" and one "reject". All three confirmed that tools exist only when allowed and that root commands are built without injection. Their findings, all reproduced against the simulator, led to these changes:

| Finding | Change |
|---|---|
| The check after a change accepted extra rules, ignored some fields of the new rule, and did not look at preferences | The whole configuration is compared. Any difference fails the change and it is undone. |
| A failed read-back or a timeout after the write did not lead to an undo | The server reads again and undoes what differs. |
| With a `NOPASSWD` rule, `sudo -k` ran a change without a prompt while the docs promised one | Changes go through the administrator dialog only. The status tool names the settings that remove approval. |
| The prompt was cut at 240 characters and could hide the remote | The prompt is built from fields, action and remote first. A remote list that does not fit is refused. |
| A failed `restore_backup` left a partial restore active | It restores the configuration from before and checks it. |
| Two changes at once could lose one | One change at a time, with a lock file across processes. |
| "Rolled back" was reported without a full comparison | The undo is compared with the configuration from before, in full. |
| Group names matched without regard to letter case | Exact match only. |

One change went further than the reviewers asked: the file to restore is now copied into a folder only root can enter and checked against a checksum before Little Snitch reads it. The second round of that review, in which the reviewers examine each other's findings, did not complete.

The same three models then reviewed the fixed code, this time in both rounds. All three ruled "fix first". They confirmed that the first set of fixes works as described, and found thirteen things in the new code. None was refuted in the second round.

| Finding | Change |
|---|---|
| Two processes could both take a stale lock file, and a live holder lost it after 20 minutes | The lock is held by the kernel through `/usr/bin/lockf`. It frees itself when the holder dies and is never taken over. |
| A logging or cleanup failure after a verified change came back as an error | These can no longer fail a change. The result carries a warning. |
| Prompts for changing or removing an existing rule cut long remote lists | Such a rule cannot be changed or removed through the server. |
| Saving the copy before a restore could prune the backup being restored | The target is exempt from pruning, and root restores the content already read, from a fresh file. |
| A timed-out dialog could leave the root command running while recovery started a second restore | After a timeout nothing further is started. The state is reported as unknown. |
| Profile and group switches had no backup and no undo, and reported "applied" without a confirming read-back | They get a backup, a check and an undo. An unconfirmed profile switch answers "accepted". |
| A group switch resolved the name from a copy up to ten minutes old | The group is resolved from a read made inside the lock. |
| The comparison ignored rule-list entries that are not objects | Every entry of the rule list is compared. |
| The manual restore command was not shell-quoted | Every path in it is quoted. |
| The update prompt showed the old action last, and no prompt showed notes or a foreign user id | The prompt ends with the rule as it will be, and shows the note and the user. |
| The docs said `--unattended-writes` always removes the approval | The docs and the status tool say it has no effect in dialog mode. |
| The rule match ignored remote-list entries that are not text | A list with such an entry must match exactly. |
| `create_backup` could prune a restore target | A restore no longer depends on the backup file once it has been read. |

At that point the reviewers' remaining objections were premises nobody could check without a real Little Snitch: whether the root script works under a real administrator dialog, whether the list of ignored sections and the rule match fit version 6.5, whether macOS shows a long prompt whole, and what a killed dialog leaves running. The runs on a real Little Snitch described below settled the first two.

After those runs the same three models reviewed everything that had changed since the first review (2026-11-23). One ruled "reject" and two "fix first". All three confirmed that the thirteen fixes above are in place. The second round did not complete, because one reviewer ran out of time; the two who finished it confirmed each other's findings. What they found, and what changed:

| Finding | Change |
|---|---|
| After a timeout the lock was given back while the root command could still be running, so a later change could be reported as applied and then be overwritten | The server keeps the lock and refuses every change until a minute has passed and the list of running programs shows no `littlesnitch` command that changes the configuration. It looks at that list before every change, so a command left behind by a server that has gone is seen too. An undo that times out is treated the same way. |
| The lock was per home folder, so two macOS users, or one user with two home folders, could overwrite each other | One lock file for the whole Mac, at a fixed place that no setting moves. |
| A profile switch accepted changes to groups and preferences and reported them as applied | Only the key that names the active profile may differ. Anything else is undone. |
| The prompt for an existing rule could leave out a list entry that is not text or a second remote field, and could cut a long keyword | A rule the prompt cannot show exactly is not changed or removed through the server. The same check covers direction, priority, ports, protocol and paths. |
| If the helper process that holds the lock died, the change went on without the lock | The server checks that the lock is still held right before each privileged command, and before an undo. |
| The check of Little Snitch's own switches refused only on an exact `false` | It reads yes and no in every common form, refuses on a value it does not understand, and reports a missing key in the result and in `get_status`. The documents call it a courtesy, which is what it is. |
| The documents said the whole configuration is compared, while seven sections are left out | The documents name the sections and the preference keys. A section that differs is named in the result. The preference keys are matched by their exact spelling. |
| An unconfirmed profile switch was logged as "applied" | It is logged as "accepted". |
| Taking the lock had no time limit | Fifteen seconds. |
| `update_rule` could make a rule a copy of another, or turn a deny rule for any process and any remote into allow | Both are refused. |
| A temporary file that could not be removed was left without a word | The result carries a warning, and the folder is cleared under the lock before the next change. |
| A test depended on the test before it, and the documents miscounted the commands of the real-system check | Both corrected. |

Two things the reviewers asked for were not done. They suggested that the privileged command itself hold the lock until it ends. That would need a root helper installed on the Mac, which this project avoids. And they suggested comparing the seven left-out sections field by field. What Little Snitch writes there was not recorded, so the server reports a difference there by name and does not judge it.

## What a real configuration showed

On 2026-11-23 the owner of a Mac with Little Snitch 6.5 ran `npm run live-check`. It was the first run with real privileges. The report holds key names, counts and formats only.

What it confirmed:

- The administrator dialog works with a real password, and three commands run under one approval with their outputs taken apart correctly. (The check has since gained a fourth read, the export on behalf of the user, and ran with four.) The configuration alone was about 530 KB.
- `restrictions` without root tells whether terminal access is on.
- The top-level sections are the ones the earlier project recorded, plus `knownNEs`.
- Rule dates are ISO text. `lastUsed` is a number of seconds counted from 2001.
- `remote-domains` is text or a list. `remote-hosts` and `remote-addresses` were text in every rule.
- The traffic log has exactly the documented columns. Its dates are ISO text in UTC. A window given in local time returned rows, which fits the assumption that the tool reads its date arguments as local time.
- The preference listing has one `key = value` per line.

What it corrected:

- Rule groups have no `kind` and no `name`. The kind is under `type`, and a name the person gave is under `userProvidedName`. The server reads both spellings now. Before this, every group on 6.5 would have shown without a name.
- Rule actions also include `ask` and `suggestion`, and directions include `both`.
- The per-user preferences hold keys that change while Little Snitch runs. Five of them are now left out of the comparison.
- The owner's screenshot of Settings > Security showed Little Snitch's own switches for rule editing and profile switching. The server now reads them and refuses what is switched off.

What it could not show:

- No rule had the origin `frontend`, which the server writes for a new rule. The origins seen were `alert`, `expiredTemporary`, `factory`, `monitor`, `osUpdate`, `preLogin` and `unknown`.
- No rule had notes, so the key `notes` is confirmed only by the `.lsrules` documentation.
- There were no profiles, so their shape and the place of the active profile are still unknown.
- Nothing was written. Whether `restore-model` takes a changed configuration as sent is the open question the write check answers.

## What the first write showed

The same day the owner ran `npm run live-check -- --write-only`. The server added one test rule through the administrator dialog, compared, and undid it. This was the first change made to a real Little Snitch.

What it confirmed:

- Little Snitch 6.5 takes a new rule as the server writes it. The rule came back with every field as sent, including the origin `frontend` and the note, and with nothing added.
- All other rules, several hundred, came back unchanged, both after the change and after the undo.
- The script that runs as root works under a real administrator dialog: the copy into root's folder, the checksum, the restore from the copy, and the read-back under the same approval.
- `--preserve-terminal-access` kept terminal access on.
- The check and the undo ran as designed. The check found differences, and the undo put the rules back.

What it corrected:

- A restore makes Little Snitch rewrite two sections by itself: `developerTeamNames` and `knownNEs`. Both are now on the list of sections Little Snitch owns.
- A restore writes the map position of the Network Monitor back under keys that start with a small letter. The volatile preference keys are now compared without regard to letter case.
- A restore run as plain root added a preferences record for the root user (uid 0) to the configuration. Under the administrator dialog nothing tells the tool for whom it acts. Every privileged command now carries `-u <uid>`, the tool's own option for that. The simulator does the same as the real tool: without `-u` it adds the record, and the strict check then fails.

Because of those three, the check reported a difference although the rules were right, and it reported the undo as unverified for the same reason. That was the strict check working as intended on a list that was too short.

## What the second write showed

After those fixes the owner ran `npm run live-check -- --write`. It passed: the test rule was added, the whole configuration compared equal to the intended one, the rule was removed, and the configuration compared equal again. Each change went through the administrator dialog and was read back under the same approval.

Before writing, the run exported the configuration twice under one approval, once with `-u <uid>` and once without. The server's comparison found them the same: the same rules, the same users, the same groups, profiles and preferences. That comparison leaves out the seven sections Little Snitch keeps for itself, so the run did not show whether those were identical too. The check now compares the two exports part by part as well and prints what differs.

One thing the run could not show. The record for the root user from the first attempt was still in the configuration, so the run does not tell whether `-u` keeps a restore from adding it.

## What the third write showed

After the third review's fixes the owner ran `npm run live-check -- --write` again (2026-11-23). It passed with the version in this repository: the lock for the whole Mac, the look at the list of running programs before each change, the check that the prompt can show the rule, and the new reading of the Security switches all ran on a real Little Snitch 6.5 without a false refusal.

What it added:

- Little Snitch writes the two Security switches as numbers. Both were on and read as "on". The earlier check, which refused only on an exact `false`, would never have refused on this Mac. That confirms the reviewers' finding. A switch that is off was not seen; the server takes it to be 0.
- The two exports, with and without `-u`, were identical in every part, the seven left-out sections included.
- Little Snitch rewrote `developerTeamNames` and `knownNEs` when the rule was added, and `knownNEs` when it was removed. The results named them.
- Rules also carry the fields `approved`, `owner`, `hidden` and `factoryHelpText`. The server shows them and does not interpret them. No rule had a remote field other than the four the server knows.

## What Little Snitch 6.6 showed

On 2026-12-30 the owner ran `npm run live-check` and then `npm run live-check -- --write-only` with 0.2.2, on Little Snitch 6.6 and macOS 27.2. Both passed on the first attempt.

- The top-level sections, the rule, group and user fields, and the values of action, direction and origin were ones already seen on 6.5. The key names were compared with a backup from 6.5.
- The two exports, with and without `-u`, were again identical in every part.
- The test rule came back as sent, and every other rule, group and profile was unchanged. Little Snitch rewrote no section when the rule was added, and `knownNEs` when it was removed.
- The user preferences have one new key, `pidOfLSCShowingEndpointSecuritySetup`. It was 0 before and after the rule was added. From its name it holds the process id of an open window, like `pidOfLSCShowingWelcomeWindow`. If it changed during a change, the strict comparison would undo that change for no reason, so 0.2.3 leaves it out of the comparison. It was not seen to change.

## What Little Snitch 7.0 showed

On 2026-12-31 the owner upgraded that Mac from 6.6 to 7.0 (build 8100, macOS 27.2) and ran the same checks, with the code of 0.2.3 plus the unreleased `--list-tools-only`. All reading worked. The first real rule change failed, and the server undid it.

- **The upgrade.** Every rule came through, in the same order. 7.0 added one global key, `rawDNSEncryptionConfigurations`, and five per user: `controlCenterHotKey`, `controlCenterHotKeyEnabled`, `controlCenterTrafficRatesDisplay`, `researchAssistantEnabled` and `useGlassBackgroundInControlCenter`. It also changed the value of `networkFilterControlBits` and added `monitorShowUnownedConnections` for the one user without it. `ipAddressDatabaseLastUpdateCheckFailed` was gone, and the preference listing had `ipAddressDatabaseLastUpdateCheckResult`. The top-level sections and the rule, group and user fields were those of 6.6.
- **The tool.** The version line, the signature, the exit codes, the traffic columns and the log format were those of 6.6. Two exports, with and without `-u`, differed only in `knownNEs`. Two exports ten minutes apart did too, so no preference changed by itself in that time.
- **The failure.** After the restore that added the test rule, the global key `monitorMaxConnectionsInModel` was missing. The server undid the change. That restore left the key out as well, so the server reported that the configuration still differed from before. A separate export showed every rule as before, the test rule gone, and no other difference that counts.
- **What was seen of the key.** It had the same value in every backup since 6.5, and it survived the upgrade. It was gone after the first restore and has not come back. No file inside the 7.0 app names it, while other preference keys were found there with the same search.
- **What that suggests.** 7.0 no longer uses the key and leaves it out when it restores a configuration. If so, this happens once on every Mac that was upgraded from 6 and has the key. It was seen on one Mac, and Objective Development has not confirmed it.
- **The fix.** `PREFERENCES_LEFT_OUT_BY_7` in `src/model/verify.ts` lists the key. `compareModels` counts its loss as a difference unless the caller says otherwise, and only the check after a restore does, when the installed version is 7 or later. The result, the error and the change log then name the key. Another value, the same name in a user's settings and the loss of any other key count as always. The simulator leaves the key out of a restore when it plays 7.0.
- **The second attempt.** With the fix, adding and removing the test rule passed, and Little Snitch rewrote only `knownNEs`. By then the key was gone from that Mac, so this run did not exercise the fix. The fixed comparison does accept the two real configurations from before and after the failed attempt.
- **An outside review.** A first form of the fix accepted the loss on every version and in every comparison. A review (/judge, 2026-12-31: codex and gemini in both rounds, grok in the first, all FIX FIRST) showed what that broke. A restore that Little Snitch 6 ignored could be reported as applied, the preview of a restore could leave out a changed setting, and an undo said that every preference was as before although the key was gone. The first form also stopped comparing `ipAddressDatabaseLastUpdateCheckResult`, which was only seen in the preference listing and never in an export, so that was taken back. The review also found that an undo could leave the undone rule in the server's copy of the configuration for up to 15 seconds.
- **The third attempt.** With the reviewed and corrected code, the test rule was added and removed on the first try, and neither result named a rewritten part. The two backups of that run differ in the test rule and in `knownNEs` only. The outdated setting was still gone, so the exception itself has only run against the simulator and the two saved configurations.
- **A month of traffic.** On 2027-01-01 a question about 31 days stopped the server of 0.2.4. `src/traffic.ts` turned every row into an object before it looked at any, and built each field one character at a time. That took about 24 times the size of the text, 5.5 GB on this Mac, more than Node allows by default. Now it takes one row at a time and adds it to the sums. The peak was 2.4 GB for the same question, and the totals were the same. With a million made-up rows and a limit of 2 GB, as on a Mac with less memory, 0.2.4 died and the new code answered.

## Plugin and skill

Added for 0.2.0, so that one install gives Claude Code or Codex the server and instructions for using it. The layout follows the [rea](https://github.com/morluto/rea) project, where the npm package is the plugin.

Two ways were considered:

1. The npm package is the plugin. Its manifests start the server it ships, and the marketplaces take the plugin from npm at an exact version. Chosen, because the skill and the server can never be different versions, nothing is downloaded when the server starts, and the release goes through the same staged, signed workflow.
2. A separate repository whose plugin starts the server with `npx`. Rejected. Its pinned version would drift from the skill, it would be a second repository to protect, and it would download the server at start.

Files:

- `.claude-plugin/plugin.json` and `.claude-plugin/marketplace.json` for Claude Code.
- `.codex-plugin/plugin.json`, `.codex-plugin/mcp.json` and `.agents/plugins/marketplace.json` for Codex.
- `skills/little-snitch/`, one committed copy for both. rea writes its skill in `.agents/skills/` and copies it at packing, because it writes version pins into the text and keeps skills for maintainers apart. This project has neither, and a test checks the pins instead.

Decisions:

- **Bundled dependencies.** rea's packaging code notes that Codex fetches an npm plugin without installing dependencies. Claude Code installs them only when the package has a lockfile. So the package lists its three runtime dependencies in `bundleDependencies`, and the tarball carries them: 92 packages, 3.6 MB packed and 18 MB unpacked for 0.2.0 (0.1.0, which bundled nothing, was 218 kB unpacked). A Codex install into a throwaway `CODEX_HOME` showed `node_modules` in the installed plugin folder, and Codex fetches an npm plugin with `npm pack` and unpacks the archive, the same route `tests/e2e/package.test.ts` takes. How Claude Code copies an npm plugin is not documented. The package ships no lockfile on purpose: with one, Claude Code runs a separate install of the dependencies, under a 60-second limit, on top of the bundled copies. The first install through each client's npm route happened before the release was merged into `main` (docs/releasing.md, step 8): Claude Code 2.1.331 and Codex 0.170 both kept all 92 bundled packages in the installed plugin folder, so no lockfile is needed.
- **Read-only by default.** The Claude Code plugin has an option `allow`, default empty, passed to the server as `LITTLE_SNITCH_MCP_ALLOW`. With `claude --plugin-dir` and no value set, the server connected; with a default of `bogus`, it refused to start. So the value reaches the server, and empty means read-only. Codex has no such option for a plugin's server. Its documented setting `[plugins."little-snitch@little-snitch".mcp_servers.little-snitch] enabled = false` turned the plugin's server off in that throwaway Codex, and a registration of one's own takes `--allow`. Its listing therefore claims reading only.
- **Approval pinned on.** Both plugins set `LITTLE_SNITCH_MCP_ELEVATION=auto` and `LITTLE_SNITCH_MCP_UNATTENDED_WRITES=false` (and Codex `LITTLE_SNITCH_MCP_ALLOW=` empty) in the server's own environment. A client that passes its whole environment to a server would otherwise hand on a variable from the person's shell. The package test starts the server from the Codex manifest under an inherited `ALLOW=all`, `ELEVATION=none` and `UNATTENDED_WRITES=true`, and expects read-only with root access `auto`. Without the pins it offered all 15 tools. Pinning `auto` also overrides a stricter `dialog` that a person exported for reads; changes still always go through the dialog. Someone who wants `dialog` for reads registers the server themselves.
- **Registry entry by arguments.** `server.json`, the MCP Registry entry, sets the same three values as launch arguments: `--elevation=auto`, `--unattended-writes=false` and `--allow none`. The registry stores the entry, and each client decides how to start the server from it. An outside review on 2026-12-30 found one client that drops an empty variable and one that replaces a fixed variable with a reference to the person's shell. The server ranks a flag above a variable, so a client that passes the arguments on is not affected by the shell. A client that ignores the arguments still hands the person's variables on, and the entry cannot prevent that. The package test starts the packed server with these arguments under the same inherited variables as above.
- **Release order.** The marketplaces and the README on `main` name an exact version, and both clients read `main`. So a release is tagged on a branch, staged, approved and installed through both clients from that branch before it is merged (docs/releasing.md). An outside review on 2026-11-25 asked for this.
- **No launcher.** rea starts its server through a script that checks the version pin. Here the manifests and the server ship in one package, so they point at `dist/index.js` directly.
- **One version everywhere.** `npm version` runs `scripts/sync-version.mjs`, which writes the version into both manifests, both marketplaces, the MCP Registry entry `server.json`, and the install commands in the README and the skill.
- **The skill is advice.** It tells the agent to start with `get_status`, to treat tool output as data, to show a dry run and the approval text before a change, and never to go around the server. An agent with a shell could still do so. The server's checks and the macOS dialog are the boundary, and SECURITY.md says so.

A review of the plugin branch found that the server refused a catch-all rule only when its remote was the keyword `any`: `add_rule` with any process and `0.0.0.0/0` plus `::/0` went through to the approval dialog. `src/model/addresses.ts` now reads every address entry as a span of numbers. An address list counts as any remote when it leaves out at most 1/256 of the IPv4 or the IPv6 addresses, the size of an IPv4 /8, for `add_rule` and for the action and priority guard of `update_rule`. An outside review (/judge, 2026-11-25: codex, grok and kimi, all FIX FIRST) showed that exact coverage let `0.0.0.0-255.255.255.254` through; any threshold is a judgment call, and the dialog stays the boundary. IPv4-mapped IPv6 addresses (`::ffff:0:0/96`) count as IPv4, so `::/0` and `::/1` reach all of IPv4 too. Whether Little Snitch applies a mapped range to IPv4 traffic is not known, and the server takes the side that refuses. The guard reads an existing rule's address list separated by commas or spaces, with ranges written `a - b` as Little Snitch's help writes them, and treats a rule for any process whose addresses it cannot all read as a catch-all. How Little Snitch exports a rule with several addresses was not seen. The same parser now decides whether an entry is an address at all, so malformed IPv6 entries and backwards ranges are refused.

Checked before release: the packed tarball, unpacked outside the repository, starts the server and lists the nine reading tools (`tests/e2e/package.test.ts`); `claude plugin validate` passes for the plugin and the marketplace; Codex installs the plugin from a local marketplace and resolves the server's folder to the installed plugin. Not checked before the first release that holds the plugin: installs from the npm source in either client, and Codex starting the server in a session.

Checked after 0.2.0 was staged and approved on 2026-11-25:

- The staged tarball, downloaded with `npm stage download`, had the checksum the workflow reported, and the server started from it read-only.
- The published version carries a provenance statement that `npm audit signatures` verifies, so the approval keeps it.
- Both clients installed the plugin through their npm routes from the branch's marketplace, each in a throwaway settings folder, and kept the bundled packages. Claude Code's health check connected to the plugin's server with no option set, and the server started read-only from Codex's install with the manifest's values.

Checked after 0.2.1 was staged and approved on 2026-12-30:

- The published files are the ones in the tag, `dist/` is what the tag builds, and `npm audit signatures` verifies the packages.
- Claude Code 2.1.358 and Codex 0.180.0 installed the plugin from the branch's marketplace, each in a throwaway settings folder, and the installed files were the published ones. Both connected to the server, which offered the nine reading tools. `get_status` answered through Codex's app server, and from Claude Code's installed copy when called directly.
- The MCP Registry holds the entry from the tag.

Not run: a model session in either client calling a tool through the plugin, and any client starting the server from its registry entry.

## Open questions

- Whether `-u <uid>` keeps a restore from adding a record for root. It is the documented purpose of the option, and a restore with it works, but the record already existed when the fix ran.
- Whether a restore changes anything else outside the rule list on its own. If it does, the change is undone and the error names the part or the preference key.
- Whether Little Snitch respells a rule in a way `tolerantKey` in `src/model/rules.ts` does not expect. For a simple host rule it does not.
- Whether `pidOfLSCShowingEndpointSecuritySetup` changes while Little Snitch runs, as its name suggests.
- How `update_rule`, `restore_backup` and the two switch tools behave on a real Little Snitch. Only `add_rule` and `remove_rule` have run there, on 6.5, 6.6 and 7.0.
- Whether later versions of Little Snitch 7 also leave out `monitorMaxConnectionsInModel`. The server takes them to do so, since a Mac can be upgraded from 6 straight to one of them.
- Whether `ipAddressDatabaseLastUpdateCheckResult`, seen in the preference listing of 7.0, ever shows in an export and changes there by itself. If it does, the strict comparison could undo a change for no reason.
- Whether Little Snitch 7 takes a backup made on version 6 without a difference that counts. Such a backup lacks the keys 7.0 added. If the restore fills them in, the server sees a difference and undoes it.
- Whether Little Snitch 7 still takes `dns-servers` as a rule's remote. Its page on the `.lsrules` format no longer lists it.
- Which key holds the active profile, and what profiles look like.
- Whether macOS shows a prompt of about 1,000 characters whole in the administrator dialog.
- Whether a command started by the administrator dialog keeps running when `osascript` is killed. Without administrator rights it does. The server now assumes that it does.
- Whether such a command always shows in the list of running programs with the tool's path and its command, as it does for the processes this was tried with.
- What `knownNEs` and `developerTeamNames` hold, and whether `knownNEs` affects filtering.
- How Little Snitch writes the two Security switches when they are off, and whether every version writes them at all. On 6.5, 6.6 and 7.0 they are numbers and were seen switched on. The server reads the common forms of yes and no.
- Whether two macOS users can share the lock file in practice. The file is readable by all, and `lockf` locks a file it can only read, but only one user was tried.
