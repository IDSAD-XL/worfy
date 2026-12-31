# Harness

Three Features. **Installing from the app** puts the Harness on a Machine. The **Harness without the app** installs the
same plugin with Claude Code's own commands, from the public repository. The **Plugin** is what gets installed: scripts,
a Profile for each Project and the search over documents. The parts of the plugin that act have their own page, [Skills,
agents and hooks](skills-agents-and-hooks.md). Terms are explained in [Concepts](concepts.md). The Gate has [its own
page](gate-and-github.md).

## Installing from the app

### Behaviour

Each build of worfy carries a copy of the Harness and installs it as the Claude Code plugin `worfy`, in the user scope,
and into Codex as well when Codex is on the Machine (see [In Codex](#in-codex)).
The Harness home is the folder of the Harness on a Machine, by default `worfy-harness` inside the Claude home, and the
copy goes into its folder `plugin`. Three places offer the install: the Harness line of the version popover in the footer, the [First
run](onboarding.md) checks, and Settings → Pipeline when the Harness has no script for the Pipeline editor. All three
use one installer. A second request during an install gets the same run, and an install that may have changed something
reaches every window.

**Vendor accounts.** With [Vendor accounts](vendors.md) the install and every update also go into the folder of each
Claude Code account that exists: the same commands with that folder as `CLAUDE_CONFIG_DIR`, so its `settings.json`
holds the marketplace and the plugin too. Every folder installs from the one copy in the Harness home, which stays one
per Machine. The consent dialog names the account folders; one where the Harness was installed by hand is left alone.
While an account folder lacks the Harness, the Harness reads as outdated, so the install after an Update covers it. A
failure in an account folder is the installer's error, with the folder named before the reason. An account folder that
cannot be read is left out of the dialog: the first folder and the other account folders still install, and its
failure comes after them.

**The version chip.** The state of the Harness is in the version chip at the right end of the
footer ([App shell](app-shell.md#footer)): the app version `v<major>.<minor>.<N>` with the build number ([Settings →
General → Version](app-shell.md#settings)), or `v<semver>+<short SHA>` for a build without a number, and one dot. The dot
is red while the Harness needs the user: "Harness unavailable", a Harness not installed or broken that this run may
install (Install, Retry), or an old Harness to move. It is amber while an update waits: an [Update](updates.md) of worfy,
"Update Harness", a plugin disabled in Claude Code (Enable), or a Codex line with a button or `Codex: approve hooks`. Red comes before amber, and with nothing to do
there is no dot. The chip's accessible name and the first line of its tooltip say what the dot is for, such as
`worfy v<version> — Harness needs Install`.
A press on the chip opens a popover above it, and Esc or a press outside closes it. Its rows are the app version with
the Update's actions, the Harness line with its icon buttons, the Codex line with its button when it has something to
say (see [In Codex](#in-codex) below), and worfy's own memory while Settings → General shows it ([Storage and diagnostics](storage-and-diagnostics.md)).
A line too long for the popover ends with an ellipsis, and the Harness line keeps its whole text as its tooltip. The
consent dialog, the move form and the step "Approve the Harness hooks in Codex" open from the popover, and the step
still opens by itself while the popover is closed.

| State | Text | Icon button | When |
|---|---|---|---|
| Not installed | `Harness not installed` | Install | The plugin folder is missing, or Claude Code does not list the plugin |
| Installed | `Harness <version>` | None | The copy and the plugin Claude Code lists carry this build's version, or the Harness was [installed by hand](#a-harness-installed-by-hand) |
| Disabled | `Harness <version> · disabled` | Enable, with the accent and a dot | The same, and the plugin is disabled in Claude Code. See below |
| Outdated | `Harness <from>` | Update Harness, with the accent and a dot | Another version is installed. The tooltip says `<from> → <to>` |
| Same version | `Harness <from>` | Replace Harness | The same semver from another commit, see below. When GitHub says it is behind, the row is Outdated |
| Error | `Harness error: <step>` | Retry | A step failed, Claude Code reports the plugin broken, or a dependency is missing. The tooltip holds the reason |
| Installing | `Installing Harness…` | None | During an install started from this item |
| Enabling | `Enabling Harness…` | None | During an Enable started from this item |
| No answer | `Harness unavailable` | None | The call to the main process failed. The tooltip holds the reason |

**Enable.** A plugin that Claude Code lists as installed but disabled, for example turned off in `/plugin`, gets the
Enable button. A press runs `claude plugin enable worfy@worfy-harness --scope user` with the Claude Code binary of this
build, the same command `/plugin` stands for, so Claude Code writes its own settings and worfy writes no file. There is
no dialog, as the command installs nothing. While it runs the line says `Enabling Harness…`. Then the state is read
again. An Enable that went in reaches every window. A failed command leaves the line on `· disabled`, and the tooltips of the line and of
Enable end with `Enable failed:` and the command's output. Enable shows only where Install would, in a run that may
install.

A run that may not install shows the state without a button, and the two outdated lines then name both versions:
`Harness <from> → <to>` and `Harness <from>, this build <to>`. Only a packaged app or a run with `WORFY_CLAUDE_HOME` may
install, because a development build on the real Claude home would replace the Harness that the terminal and the Stable
copy work on.

**What an install does.** It reads first, then asks, then writes. With nothing to do there is no dialog. Otherwise a
native dialog names every command before anything runs, in the order they run:

1. For each missing plugin dependency: `claude plugin marketplace add anthropics/claude-plugins-official` when Claude
   Code does not know that marketplace, then `claude plugin install <name>@claude-plugins-official --scope user`, and
   Claude Code downloads it from GitHub. The plugin declares no dependency now: the skills it took from
   `mattpocock-skills` ship inside it, so this step runs only for a Harness copy that declares one. worfy installs
   dependencies from that marketplace alone: a missing one from another marketplace is an error that asks the user to
   install it. worfy records each dependency it installs in its data folder (`harness-dependencies.json`).
2. The copy of this build goes into the plugin folder and replaces what is there. This step is skipped when the folder
   already holds this build's version.
3. On a first install: `claude plugin marketplace add <plugin folder>`, then `claude plugin install worfy@worfy-harness
   --scope user`. With another version: `claude plugin update worfy@worfy-harness --scope user`.

The button says Install, Update or Replace, and Cancel writes nothing. A dialog that copies also warns that Claude Code
sessions already running in a terminal see the files change under them and need a restart. While an old Harness is in
`~/.claude`, the dialog warns that terminal sessions run its hooks and the plugin's both. A command gets 120 s, and a
command that installs a dependency 600 s.

**A plugin an older Harness had worfy install.** Older Harness versions declared
`mattpocock-skills@claude-plugins-official`, and worfy installed it. After an update of an installed `worfy` has gone
in (Update Harness in the version popover, or the install after an app Update), worfy removes that plugin with
`claude plugin uninstall mattpocock-skills@claude-plugins-official --scope user`, only when worfy installed it: its own
record says so, or Claude Code lists the plugin as installed at most 10 minutes before `worfy@worfy-harness`, and
before it. A record of a plugin that is gone, or that Claude Code lists as installed later than the record, is dropped. A plugin the user installed at another time, one without a readable install time, and one on a first
install stay. Codex follows the same rule with `codex plugin remove <id>`; Codex lists no install time for such a
plugin, so there only worfy's record removes it. The marketplace stays. The Harness line then shows
`· removed mattpocock-skills`, and its tooltip names the command that puts it back. A failed removal shows
`· could not remove …` with the command's output; the Harness stays installed, and the next Update tries again.

**How a failed install ends.** As Claude Code lists it, the plugin ends installed or not installed, never half way:

| What failed | What stays | Error step |
|---|---|---|
| A command for a dependency | The Harness copy untouched, and no command for `worfy` ran | `dependency marketplace add`, `dependency install` |
| The copy | The previous plugin folder as it was | `copy` |
| `marketplace add` of the copy | Claude Code does not list `worfy` | `marketplace add` |
| A first `plugin install` | worfy reads the list again and removes a record the command left | `install` |
| Removing that record | The reason names both failures | `uninstall` |
| `plugin update` | Nothing is uninstalled, and the folder already holds the new copy | `update` |
| Reading the list, or no Claude Code binary | Nothing was written | `plugin list` |

An answer that the official marketplace is already added is not a failure, whatever its exit code. Retry reads the state
again and runs what is left, a missing dependency included. The plugin installed without its dependency is also an
error, because Claude Code then loads nothing of the plugin.

**An older build does not replace a newer Harness.** The version is `<semver>+<short SHA>`, with `.dirty` at the end for
a build with uncommitted changes. Only the semver part has an order. The copy in the folder and the version Claude Code
lists are both compared, because they differ after a failed `plugin update`.

| Installed version compared with this build | Result |
|---|---|
| The same string | Nothing to do for the plugin |
| Lower semver | Update, through the dialog |
| Same semver from another commit, or one of the two `.dirty` | Replace, through a dialog that says worfy cannot tell which one is newer |
| Higher semver, or not a build version | Refused: an error of the step `copy`, with no dialog, copy or command. The reason names the way out: open the build that installed it, or remove the folder by hand and press Install. A plugin installed by hand from another source is not compared, see below |

With the folder removed by hand, the dialog says that it installs an older Harness. A copy that an interrupted install
set aside counts as installed for this comparison.

#### A Harness installed by hand

The marketplace `worfy-harness` can also come from GitHub (`claude plugin marketplace add IDSAD-XL/worfy`,
[ADR-0122](../adr/0122-harness-github-marketplace-channel.md)) or from a clone of the repository. Claude Code then lists
`worfy@worfy-harness` with the commit's SHA as its version, not a build version. When the version it lists is not a
build version, worfy reads `claude plugin marketplace list --json`. A source other than the plugin folder is the user's
own install:

- The state is installed. The Harness plugin row of the [First run screen](onboarding.md) passes, as
  `<SHA> from GitHub IDSAD-XL/worfy` or `<SHA> from the folder <path>`, with a hint that offers both choices, keeping it
  or Replace. The version chip shows `Harness <SHA>`. Claude Code reporting the plugin broken is still an error.
- worfy does not replace it on its own. Replace on that row asks first: the dialog names the source and says that
  Cancel keeps the installation as it is. The version chip offers no button for it. Replace runs
  `claude plugin marketplace add <plugin folder>`, which Claude Code takes as a new source for the same name, then
  `claude plugin update worfy@worfy-harness --scope user`, after the copy when the folder lacks this build's version.
  Cancel writes nothing.
- The log has a line with the source when the state first finds it, and one with the choice: `replacing … the user chose
  Replace` or `kept … not replaced without the user's consent`.

When only the marketplace was added by hand and the plugin is not installed from it, the state is not installed with
that source: the row fails as `not installed, the marketplace from <source>`, names the command that installs the
plugin from it, and offers Replace. Replace asks first in the same way, then runs `claude plugin marketplace add
<plugin folder>` and `claude plugin install worfy@worfy-harness --scope user`. The install after an Update or a roll
back of the Stable copy never replaces such a marketplace: it installs nothing, and the log says why.

Without the plugin folder, the state runs `claude` only when Claude Code's record of its marketplaces
(`plugins/known_marketplaces.json` in the Claude home) names `worfy-harness`. With the folder there, a Claude Code that
cannot list its marketplaces leaves the refusal above in place.

**After an Update or a roll back of the Stable copy there is no second dialog.** The press of "Restart now" or "Roll
back" was the consent to that copy's Harness. At the first start of the new copy, worfy installs its Harness when the
installed one is outdated or missing, through the same installer and commands as above, but never over a marketplace
`worfy-harness` [added by hand](#a-harness-installed-by-hand). It does so once: the record of
the restart is marked as used first, so a failed install is not tried again until the user presses the button. A
failure is the usual error state with Retry, and the Update state marks it for a notice; the mark goes once worfy sees the
Harness of this copy installed, whoever installed it. An install started from the
version popover at that moment is shared, and Cancel in its dialog leaves the Harness as it was. When the copy that starts is not the one
the restart named, because the swap did not happen or worfy was opened before it, nothing is installed, and the record stays
unused for the copy it names. Claude Code takes the new Harness from the
next Session on. The Update itself is described in [Updates](updates.md).

**Harness out of date.** While Update is on, worfy also checks whether the installed Harness is behind this copy's. A
lower semver is behind at once. For the same semver from another commit, worfy asks GitHub without sign-in whether this
copy's commit comes after the installed one's. No answer from GitHub means no signal. The check runs after the install
of the start, then once an hour, and again after every install of the Harness. The signals of a Harness behind are the
accent and the dot of "Update Harness", the toast "Harness out of date: <from> → <to>" and a failed Health row, see
[Updates](updates.md).

**Moving an old Harness.** Before the plugin, the Harness lived directly in `~/.claude`. While anything of it is left
there, the First run row offers "Move…", and in a run that may install the Harness line of the version popover also
shows the icon "Move old Harness…", and the version chip has a red dot. The form "Move the old Harness out of ~/.claude" has a row for each thing:

| Group | Choices |
|---|---|
| Harness files | Remove, Keep |
| CLAUDE.md sections, shown as a diff | Remove, Keep |
| Hooks in settings.json | Remove, Keep |
| Status line | Replace, Keep |
| qmd: the scripts, the hook and the MCP record together | Remove, Keep |
| Machine state | Move, Keep |
| Profiles, each with its fields and a diff | Move, Keep |

A row that cannot be removed offers Keep alone and says why. The old hook `hooks/session-end.sh`, which kept the log of
a retrospective reminder the plugin no longer has, counts as a Harness file: its row and the row of its record in
`settings.json` offer Remove. A hook has its row also when it runs its file through an interpreter: `bash`, `sh`, `zsh`,
`node` or `python3`, with a path and options before the file. When the same command also runs something that is not the
old Harness's, the row starts at Keep and says that Remove takes the whole command; Move is refused until you set the
file to Keep, set the hook to Remove, or change the command in `settings.json`. A tail that does nothing of its own,
such as `|| true`, `; exit 0`, `&` or a redirect, does not count, and a check such as `[ -x <file> ] &&` does not
either. A hook of the qmd scripts with a command of yours in it has such a row too, and does not go with the qmd row.
When worfy cannot tell what a hook command runs (behind `env`, `timeout`, `bun`, `uv` or `cd`, or inside `bash -c`) and
the command names a file the move can take, its row offers Keep alone, and Move is refused while that file is set to
Remove. Your own script that only gets such a path as an argument has no row, stays, and does not stop the move. What
the form does not list stays in `~/.claude`. Move is inactive, and the form says why, until the plugin is installed,
enabled and of this build's version.

After a consent dialog, everything the move takes or changes is copied to a folder `backup-<date>` in the Harness home,
and only then do the steps run. A Harness file that is a link, a relative one too, is copied and put back as that link;
what it leads to is not touched. `~/.claude` may be a link itself: the files change in the folder it leads to. A link
inside a Profile, or the Gate registry when it is one, leads to the same file from its new place, and to the new place
of what moves with it, also when it gets there through another link. When it leads to a file the move takes away, Move
is refused before the consent dialog and names the link: keep that file, or remove or change the link. A step that fails undoes the move and is named in the form. After a move the form shows the backup and the one command that
undoes it, `node <backup>/restore.mjs`. That command needs neither worfy nor the plugin, and it disables the plugin
first. It keeps what changed after the move in the folder `after` of the backup, and a second run changes nothing.
Sessions already running keep the old hooks until they restart.

#### In Codex

The same install puts the same plugin folder into Codex, after the Claude Code part, when this build carries Codex and
Codex's home folder exists (`CODEX_HOME`, else `.codex` in the home folder). Without that folder worfy touches nothing
of Codex. The commands run the Codex binary of this build, never the user's `codex`, in this order:

1. Each missing dependency, as a plugin of its own, because Codex has no dependencies between plugins: `codex plugin
   marketplace add anthropics/claude-plugins-official` when Codex does not know it, then `codex plugin add
   <name>@claude-plugins-official`. As in Claude Code, this step runs only for a Harness copy that declares a
   dependency, and the plugin declares none now. worfy records each dependency it adds in `harness-dependencies.json`.
2. On a first install `codex plugin marketplace add <plugin folder>`, when Codex does not know it, then `codex plugin add
   worfy@worfy-harness`; with another version only the latter. Right before `codex plugin add` worfy writes
   `.codex-plugin/plugin.json` into the plugin folder: Codex reads it before `.claude-plugin/plugin.json`. It is Claude
   Code's manifest plus the MCP servers of `.mcp.json` with the plugin folder in place of `${CLAUDE_PLUGIN_ROOT}`, because
   Codex 0.166.0 does not fill that variable in for MCP servers. So the server `qmd` starts as `node <plugin
   folder>/bin/qmd-mcp` in the Session's folder. Claude Code does not read `.codex-plugin/` and keeps using `.mcp.json`. When writing
   the file fails, the step `plugin add` fails and `codex plugin add` does not run.
3. The agents `worfy-implementer.toml`, `worfy-reviewer.toml` and `worfy-scout.toml` in `<CODEX_HOME>/agents`.

The same steps then run in the folder of each Codex [Vendor account](vendors.md) that exists, with that folder as
`CODEX_HOME`. The Codex part is installed only when every folder has this build's Harness, and the hooks check asks
every folder: each `CODEX_HOME` approves its hooks on its own. An account `CODEX_HOME` that cannot be read keeps
neither the first one nor the others from their install; the Codex line then shows its failure, naming the folder.

The consent dialog names the Codex commands and agent files after the Claude Code part, or alone when Claude Code already
has this build's Harness, and says that Codex keeps the hooks of a new or updated plugin off until they are approved in
`/hooks`. A failure in the Claude Code part leaves Codex untouched. A failure in Codex leaves Claude Code installed, and
the Codex line of the version popover shows the step that failed. A Codex command gets 120 s, and one that adds a marketplace
or the dependency 600 s.

**The agents.** Each one is made from the agent of the same name in the plugin: its `description`, its text as the
developer instructions with the plugin folder in place of `${CLAUDE_PLUGIN_ROOT}`, and its `effort` as the reasoning
effort. A Claude model name such as `inherit` or `sonnet` is not written, so the agent takes the model of the Session that
starts it. Every file worfy writes starts with a comment line that begins `# Written by worfy's Harness installer` and
names the Harness version. A `worfy-*.toml` file without it is the user's own: worfy neither rewrites nor removes it. When such a file has the name of an agent of this build,
that agent is not written, and the Codex line says so. A marked file of an agent this build does not have is removed.

**In the version popover.** The Codex part is its own row of the version popover, under the Harness line, with its
button at its end, only while the Claude Code part is installed. The text is 11 px.
The state waits for `codex plugin list --json` 10 s at most, and then the Codex part alone is `Codex error: plugin list`.

| Codex part | Button | When |
|---|---|---|
| Nothing | None | Codex lists this build's version and every agent file is in place |
| `Codex: not installed` | Install in Codex | Codex does not list `worfy@worfy-harness` |
| `Codex <from>` | Update Harness in Codex | Another version, or an agent file to write or remove |
| `Codex error: <step>` | Retry | A step failed, or Codex lists the plugin without its dependency. The tooltip holds the reason |
| `Codex: approve hooks` | The text itself opens the step below | An install or update in Codex by this run of worfy, and no check has found the hooks approved since |
| `Codex: 1 agent not written`, `Codex: 2 agents not written` | None | Files of the user's own have agents' names. The tooltip names them and says to rename or remove them, then install again |

**Approving the hooks.** Codex trusts a plugin's hooks by the hash of the plugin folder, so after every install or
update of the Harness its hooks are off in Codex until the user approves them. Without them the gate and the guards of
the workflow do not run in Codex, and [Autopilot](autopilot.md#during-a-run) refuses a run on Codex. The dialog "Approve
the Harness hooks in Codex" says what to do: start the Codex of this build in a terminal, type `/hooks`, approve the hooks
of the plugin `worfy`, come back and press "Check again". worfy runs only the Codex binary it carries, which is not on
the user's PATH, so step 1 shows a command with that binary's full path and a "Copy" button: `cd ~ && '<path>'` on macOS
and Linux, `cd ~; & "<path>"` in PowerShell on Windows. The path is the one the install into Codex used, so `/hooks`
approves the same `CODEX_HOME`. The command starts Codex from the home folder because Codex started from a folder that
no longer exists, such as a removed worktree, stops at once with "No such file or directory (os error 2)". When worfy
finds no Codex binary of its own, step 1 says so instead. The check asks Codex and answers with one of three lines:

- "Approved: Codex runs the Harness hooks, and a Codex Autopilot Run can start." The button becomes "Done", and
  "Codex: approve hooks" goes away in every window.
- "The Harness hooks are still off in Codex. Approve them in /hooks, then check again."
- "worfy could not read the hooks from Codex. Check that the Harness is installed in Codex, then check again."

The dialog opens by itself in the windows open when an install or update in Codex left hooks to approve. After "Close",
only "Codex: approve hooks" opens it again. That flag is kept only while worfy runs: after a restart the Codex line does not
show it, but Autopilot still asks Codex before every run.

#### On Windows

A rename or removal of the plugin folders that a held-open file refuses is tried again for up to 60 s: on `EPERM`,
`EBUSY` or `EACCES`, and also `ENOTEMPTY` for a removal, with pauses from 0 to 100 ms. Putting the previous copy back
and removing the staging folder after a failure get 10 s each, so the worst failure takes about 80 s. If the new copy is
in place and the previous one cannot be removed, the install goes on and the next install removes that folder. Off
Windows the same errors are not tried again.

The scripts and hooks that save Tickets, Profiles, code maps, the registry of worktrees, the review history, drafts of replies,
the index and the answer file of qmd, the brief of a Wave, the marker of a move between Full mode and Silent mode,
the call log, the hook cache and the gate's failure records try the rename of a file another program holds open (an
antivirus, worfy itself) again for about half a second (`harness/lib/rename-busy.cjs`).

A `profile.json` or a `settings.json` saved with a byte order mark, as Notepad and Windows PowerShell 5 write it, is read
as any other. worfy and the scripts write it back without the mark.

#### On a Linked machine

A Linked machine cannot start an install or a move here: the channels of both are local. The item and the form describe
the Machine whose window shows them. "Add project" for a folder on a Linked machine says that the Harness is set up on
that Machine itself.

### How it works

- **The copy is the marketplace and the plugin at once.** Its marketplace names the plugin at `./`
  ([ADR-0040](../adr/0040-harness-delivery-local-marketplace.md),
  [ADR-0048](../adr/0048-harness-plugin-spike-results.md)).
- **Two writers.** In an install, worfy itself writes only the plugin folder, through a staging folder next to it that
  is renamed into place. Claude Code's own commands write `settings.json` and its plugins folder. They run with the Claude Code binary of the
  SDK and not the user's `claude` ([ADR-0008](../adr/0008-claude-code-native-binary-path.md)).
- **A second `install` does not change a version**, so another version goes through `update`.
- **A dependency goes first**, because `plugin install` succeeds without it and the plugin then does not load
  ([ADR-0059](../adr/0059-installer-installs-plugin-dependencies.md)). The plugin declares none since it carries the
  skills it took from `mattpocock-skills` itself; the mechanism stays for a future dependency.
- **Only a plugin worfy installed is removed.** A dependency the user installed is the user's, so the rule asks worfy's
  own record first and the install times second, and on any doubt the plugin stays (the amendment of
  [ADR-0059](../adr/0059-installer-installs-plugin-dependencies.md#amendments)).
- **Which Harness is on the Machine is looked up on every call**, so a switch needs no restart. The old Harness wins
  while its `bin/epic-status` is in the Claude home, because its hooks are still in `settings.json`
  ([ADR-0049](../adr/0049-worfy-sessions-without-inline-plugin-on-legacy-harness.md)). That is why the move removes this
  file last.
- **Reading writes nothing.** Without the plugin folder the Claude Code part of the state runs no command, and a
  dependency shows as unchecked. The Codex part runs `codex plugin list --json` whenever Codex is on the Machine.
- **Codex installs from the same folder.** The copy the Claude Code part keeps in the plugin folder is Codex's local
  marketplace too, so an update in Codex is `plugin add` again: the folder itself is already the new copy. A plugin of a
  local marketplace may be listed with the version `local`; the version worfy installed is then read from its own record,
  `harness-codex.json` in its data folder ([ADR-0005](../adr/0005-worfy-own-state-inventory.md)). A Codex agent cannot be
  shipped in a plugin, which is why worfy writes the agent files itself, into `<CODEX_HOME>/agents` only and never into a
  Project.

### Implementation

| Module | Role |
|---|---|
| `electron.vite.config.ts` | Copies `harness/` to `out/harness` on each build of main, without `bin/tests`, `hooks/tests`, `evals` and `evals-outcome`, and writes the version from `scripts/build-version.ts` into the copy's manifest |
| `electron-builder.yml` | Puts the copy into the app's resources, outside `app.asar`, because a script inside it cannot be run |
| `src/main/harness/bundled.ts` | Finds the copy and its version |
| `src/main/harness/install.ts` | The installer: state, plan, version order, dialog text, swap of the folder |
| `src/main/harness/codex-install.ts` | The Codex part of the installer: its state, commands and record |
| `src/main/harness/dependency-cleanup.ts` | worfy's record of the dependencies it installed, and the rule that removes one an older Harness had it install |
| `src/main/harness/codex-agents.ts` | The Codex agents: the TOML of each agent, which files are worfy's, the writes |
| `src/main/vendors/codex/harness-hooks.ts` | Whether the Harness hooks are approved in Codex (`hooks/list`) |
| `src/renderer/harness/CodexHooksStep.tsx` | The step "Approve the Harness hooks in Codex", whose "Check again" is the channel `harness.codexHooks` |
| `src/main/harness/locate.ts` | Which Harness is on the Machine (`plugin`, `legacy`, `none`), and the folders of its scripts and Gate state |
| `src/main/ipc/harness.ts` | The app's one installer and the consent dialog. Announces `harness.changed` |
| `src/shared/ipc/harness.ts` | The channels and states |
| `src/renderer/harness/HarnessStatus.tsx`, `src/renderer/harness/useHarnessStatus.tsx`, `src/renderer/harness/harness-lines.ts` | The Harness and Codex lines of the version popover, which `src/renderer/settings/PipelineSection.tsx` shows too |
| `src/renderer/shell/footer/VersionChip.tsx`, `src/renderer/shell/footer/version-dot.ts` | The version chip, its dot and its popover |
| `src/main/first-run/actions.ts` | Runs the same installer from First run |
| `src/main/harness/migrate/plan.ts` | The rows of the move form, read from disk. Writes nothing |
| `src/main/harness/migrate/apply.ts` | The move, step by step: backup, settings, `.claude.json`, CLAUDE.md, state, files, `bin/epic-status`, commit |
| `src/main/harness/migrate/restore.ts` | The manifest and `restore.mjs` |
| `src/main/harness/migrate/hook-command.ts` | Which file a hook command runs |
| `src/main/harness/migrate/profiles.ts` | Profiles of schema 1 become schema 2 |
| `src/main/ipc/harness-migration.ts`, `src/shared/ipc/harness-migration.ts`, `src/renderer/harness/MigrationForm.tsx` | The offer and the dialog of the move, its channels and the form |

Every path a move writes or removes is checked to be inside the Claude home or the Harness home, and `.claude.json` is
the one file outside them.

Main tests: `test/contract/harness-install.test.ts`, with a stand-in Claude Code and failures injected in the copy and
the renames. `test/e2e/harness-install.spec.ts` and `test/e2e/harness-migrate.spec.ts` go through the version popover, and
`test/e2e/footer.spec.ts` checks the chip's dot and the popover. Also
`test/contract/harness-changed.test.ts`, `test/contract/harness-migrate.test.ts`, `test/unit/harness-locate.test.ts`,
`test/unit/harness-status.test.tsx`, `test/unit/harness-migration-form.test.tsx` and, for the removal of a retired
dependency, `test/contract/harness-dependency-cleanup.test.ts`. In Codex:
`test/contract/harness-codex-install.test.ts`, with a stand-in `codex` and a temporary `CODEX_HOME`, whose agent files
must equal `test/fixtures/codex-agents/expected/`; `test/contract/codex-harness-hooks.test.ts`,
`test/unit/codex-hooks-step.test.tsx` and `test/e2e/codex-hooks-step.spec.ts` for the approval.

## Harness without the app

### Behaviour

The Harness also installs without worfy, from the public repository, with Claude Code's own commands. A person who
works in a terminal or another Claude Code client gets the same plugin `worfy`: skills, agents, hooks, the Gate and the
scripts. The order is: install, check the machine, answer about qmd, connect a Project, then plan and run Waves.

**Install.** With Claude Code 2.1.332 or newer, two commands:

```
claude plugin marketplace add IDSAD-XL/worfy
claude plugin install worfy@worfy-harness --scope user
```

The first adds the marketplace `worfy-harness` from the root of the repository, the second installs its plugin `worfy`
for the user. The version is the SHA of the commit, its first 12 characters; `claude plugin list --json` shows it on the
entry `worfy@worfy-harness`. Claude Code copies only the folder `harness/` into its plugin cache. The scripts are in
`bin/` of that copy: a skill names the copy `${CLAUDE_PLUGIN_ROOT}`, and in a terminal its folder is the `installPath` of
`worfy@worfy-harness` in `plugins/installed_plugins.json` of the Claude Code folder (`~/.claude` by default). The
commands below write that folder as `<plugin>`.

**Check the machine.** `node "<plugin>/bin/machine-check"` checks what the Harness needs, in the order of the [First
run](onboarding.md) screen: Claude Code in the terminal (2.1.332 or newer), git, Git Bash (on Windows only), gh, node (22
or newer), jq and the GitHub accounts gh is signed in to. Each row is `<status> <title>: <detail>`, with the status `ok`,
`warn`, `fail` or `unknown`; under a row that is not `ok` come a hint and, when there is one,
`run: <command>`. The last line is
`Ready: nothing is missing.` or `Not ready: …`. The script only reads: each tool runs with `--version`, gh also with
`auth status`, and nothing is installed or signed in. Exit 0 is ready, 1 not ready (a row failed or could not be
checked), 2 a wrong argument. The rows and their texts are those of First run, with two differences: a missing tool is
`not found on the PATH` of the shell the script runs in, and a missing or old Claude Code fails the row, because the
Harness without the app runs on the terminal's `claude`.

**qmd, only with the user's answer.** qmd is the local search over the documents of the Projects. Without it the Harness
works, and its search goes through grep. `node "<plugin>/bin/qmd-install"` with no option installs nothing: it prints the
pinned version (`npm install -g @tobilu/qmd@2.8.3`, which needs node 22.14 or newer), the models with the size of each and
in all, the folder they go to and the three answers, and exits 3. The answer is an option:

| Answer | What it does |
|---|---|
| `--yes [<profile>...]` | Installs qmd unless one is there, downloads the models with `qmd pull`, writes `downloaded` into the answer file `qmd-models` of the Harness home, then adds the collections of each Profile named |
| `--yes --no-models [<profile>...]` | Installs qmd without the models: the answer `skipped`, search by words only, and the MCP server `qmd` does not start |
| `--no` | Installs and writes nothing, and says the search of the Harness goes through grep |

Exit 0 is done or the answer no, 1 a step failed, 2 a wrong option. A qmd of another version that is already there gets a
warning, not a reinstall. With no Profile named, the script prints the `qmd-collections` command that adds a Project's
collections later. An agent asks the user and passes the user's answer, never its own (the skill `worfy:qmd`).

**Connect a Project.** In Claude Code, `/worfy:connect-project <folder> <full|silent>` runs the read-only
`project-connect --facts <folder>` itself, then `gh auth status`, and offers the `github.com` accounts gh stores, plus
"none". The login picked becomes the Profile's `github.account`, the account the Project's agents use for pull requests
and checks; "none" leaves it `null`, and the agents use gh's active account. The skill shows the draft and writes the
Profile only after an explicit yes. Nothing is pasted from another terminal, and Silent mode connects the same way
([Projects](projects.md)).

**Plan and run Waves.** `/worfy:to-spec` writes an Epic's spec with its table of Waves, `/worfy:to-tickets` its Tickets,
and `/worfy:epic-wave` runs a Wave through PR, Gate, review and merge ([Skills, agents and
hooks](skills-agents-and-hooks.md)). Autopilot is in the app only, so a Wave does not start the next one: its report
carries the line `Next wave:`, with the ready command, such as `/worfy:epic-wave tickets 06, 07 of epic <epic>`, for the
user to paste, or `no command: …` and what the next Wave waits for.

**Update.** Auto-update is off by default for a marketplace that is not Anthropic's, so the update is two commands:

```
claude plugin marketplace update worfy-harness
claude plugin update worfy@worfy-harness --scope user
```

Every commit of the main branch is a new version; there are no releases. Auto-update is turned on by the switch in
`/plugin` → **Marketplaces**, or by `"autoUpdate": true` on the entry `worfy-harness` of `extraKnownMarketplaces` in
`~/.claude/settings.json`. `DISABLE_AUTOUPDATER`, `DISABLE_UPDATES` and `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` turn
it off altogether unless `FORCE_AUTOUPDATE_PLUGINS=1` is set.

**Remove.**

```
claude plugin uninstall worfy@worfy-harness --scope user
claude plugin marketplace remove worfy-harness
```

After them `settings.json`, `plugins/known_marketplaces.json` and `plugins/installed_plugins.json` of the Claude Code
folder no longer name `worfy-harness`. Outside the settings stay the copy in `plugins/cache/`, which Claude Code removes
itself after 14 days while at least one plugin is installed, and `"declinedPlugins": ["worfy@worfy-harness"]` in `.claude.json`, which does not stop a new
install. The Harness home, with the Profiles and the Gate registry, stays as it is: the commands of Claude Code do not
touch it.

**What stays in the app.** Autopilot and Auto-continue, notifications, the Product Session with its Mind map, Cards,
Browser and Linked machines. Without the app, `machine-check` stands for the checks of First run and `qmd-install` for its
qmd action.

#### On Windows

Git Bash is required: Claude Code needs it for its Bash tool and for the Harness hooks, and
`C:\Windows\System32\bash.exe` starts WSL and does not count. `machine-check` looks for it as Claude Code does:
`CLAUDE_CODE_GIT_BASH_PATH` when it is set, otherwise `bin\bash.exe` of Git for Windows next to the `git.exe` of the
PATH or in its usual folders. A missing one fails the row with `run: winget install Git.Git`. A jq that is missing or gave no answer in time only warns
there: installing the Harness does not need it.

#### From a clone, for development

`claude plugin marketplace add <path to the clone>` and the same `claude plugin install worfy@worfy-harness --scope user`
install the Harness of the clone's current commit, with its SHA as the version. A clone gives the Harness of whatever
branch it stands on, so it is the way to try edits of `harness/`; everyone else installs from GitHub.

#### Next to the app

There is one marketplace `worfy-harness` on a Machine. When the app finds one installed by hand, it asks before replacing
it ([A Harness installed by hand](#a-harness-installed-by-hand)). The status line keeps working after the app is
removed: the Limits bridge the app sets up lies in the Harness home and runs the user's previous status line command
([First run](onboarding.md)).

### How it works

- **The root of the repository is a marketplace** of the same name as the app's local one, so skills and agents are
  named the same on both channels ([ADR-0122](../adr/0122-harness-github-marketplace-channel.md),
  [ADR-0040](../adr/0040-harness-delivery-local-marketplace.md)). Its plugin is the folder `harness/`.
- **No version in the source.** A plugin of a Git marketplace without `version` gets the commit's SHA as its version,
  and every commit reaches the user; a pinned version would hold everyone on one copy until it is raised by hand. The
  build of the app still writes its own version into its own copy.
- **The scripts take the answer as an argument.** `machine-check` only reads. `qmd-install` asks by printing and waits
  for no input, so an agent can pass the user's answer and a test can check each one.
- **Rows as First run's, by a test.** The plugin installs without the app, so the app does not read texts from the
  plugin, and the plugin cannot read the app's code; a contract test runs `machine-check` and the checks of First run on
  the same stand-in tools and compares every row. The qmd version and the model sizes in `harness/lib/qmd-common.cjs`
  are compared with the app's in the same way.

### Implementation

| Module | Role |
|---|---|
| `.claude-plugin/marketplace.json` | The manifest of the GitHub channel: the marketplace `worfy-harness`, the plugin `worfy` at `./harness`, no `version` |
| `harness/bin/machine-check` | The check of the machine |
| `harness/bin/qmd-install`, `harness/lib/qmd-common.cjs` | qmd with the user's answer; the pinned version and the models |
| `harness/skills/connect-project/SKILL.md` | The connection in a terminal: `--facts`, `gh auth status`, the account question |
| `harness/bin/wave-brief`, `harness/skills/epic-wave/step-5-report.md` | The `Next wave` line and the report that carries it |
| `harness/bin/tests/fixtures/standalone-project/check.sh` | The script of the CI job: install into a fresh Claude Code folder, connect a practice Project, Gate fast, `epic-status` |

The CI job `harness-standalone` of `.github/workflows/ci.yml` runs on Linux, macOS and Windows (in Git Bash) with the
Claude Code of the pinned Agent SDK. It runs `machine-check` on the runner's tools (only the GitHub accounts row fails:
a runner has no gh sign-in), installs the plugin through the manifest in the root, connects the practice Project, runs
Gate fast and `epic-status`, then checks `qmd-install --no` and `qmd-install --yes --no-models`.

Main tests: `test/contract/harness-github-marketplace.test.ts` runs the Claude Code binary of the SDK with the network
closed: install from a checkout, the SHA as the version, update to a new commit, removal and the files it leaves, a
second install. The install from GitHub over the network is not in any test. Also `harness/bin/tests/machine-check.test.sh`,
`test/contract/first-run-checks.test.ts` (the rows equal First run's), `harness/bin/tests/qmd.test.sh`,
`test/contract/harness-qmd.test.ts`, `harness/bin/tests/project-connect.test.sh`, `harness/bin/tests/wave-brief.test.sh`,
`test/contract/harness-standalone.test.ts` (the CI job's script on a stand-in `claude`), `test/contract/ci-workflow.test.ts`
and `test/contract/statusline-bridge.test.ts` (the status line after the app is removed).

## Plugin

### Behaviour

The plugin `worfy` comes from the marketplace `worfy-harness`, and its skills and agents carry the prefix `worfy:`, as
in `/worfy:epic-wave` and `worfy:implementer`.

| Part | What it holds |
|---|---|
| Agents | The four roles, see [Agents](skills-agents-and-hooks.md#agents) |
| Skills | Sixteen procedures of worfy and twenty skills copied from Matt Pocock's, see [Skills](skills-agents-and-hooks.md#skills) |
| Hooks | The commands Claude Code runs on its events and the rule texts, see [Hooks](skills-agents-and-hooks.md#hooks) |
| Scripts | The 32 programs below |
| Profile contract | The description of a Profile and the schema of its draft |
| MCP server | `qmd`, the search over documents |

**Which copy a Session runs.**

| Session | Old Harness in `~/.claude` | What it runs |
|---|---|---|
| Started by worfy | No | The copy of this build, passed inline. It replaces an installed plugin of that name and does not need one |
| Started by worfy | Yes | No plugin, so the old hooks do not run twice |
| Started in a terminal | No | The installed plugin |
| Started in a terminal | Yes | The old hooks, and the plugin's too when it is installed |

So without an old Harness a worfy Session matches its build, and a terminal session changes only with an install. A
Session in a Project whose Profile has `skills.allowed` loses the user's other plugins and skills and keeps `worfy`
([Sessions](sessions.md)).

**When the copy did not load.** Claude Code says at the start of each turn which plugins it loaded and what failed
while they loaded. When a worfy Session that was given the copy does not have the plugin `worfy`, or Claude Code
reports an error for it, the Session's transcript shows a notice once per Claude Code process:

```text
Harness did not load
worfy · hook-load-failed: Hook load failed: JSON Parse error: Unexpected EOF
Guards and the gate do not hold in this Session.
[Open Health]  [Copy details]
```

"Open Health" opens Settings → Health. That is the Health of this Machine, so in a window on a Linked machine the line
"Open Health check on <name>" stands in its place and names the Machine of the Session. "Copy details" copies the error,
the Claude Code version, the Session's folder, the copy's folder and the plugins Claude Code loaded. A `hooks/hooks.json` that is not JSON gives such an error: then
no hook of the plugin runs. With the old Harness a Session gets no copy, and only an error of a plugin `worfy` counts.
Claude Code reports nothing at the start for a hook script that is missing, which only fails when it runs, nor for an
`engines` field in the manifest, which it ignores. Before Autopilot starts on Claude Code, worfy also asks Claude Code
whether the copy's hooks run ([Autopilot](autopilot.md)).

**What the Harness holds in any mode.** Three guarantees are code, not only rule text, and hold in `bypassPermissions` and
in Codex's Full access too ([ADR-0115](../adr/0115-harness-guarantees-in-hook-and-land.md)):

| Guarantee | Who holds it |
|---|---|
| No write or removal in a protected area | The guard hook, on `Bash`, `apply_patch` and the file tools `Edit`, `Write`, `MultiEdit` and `NotebookEdit` |
| A PR merges only through `land`, and no agent writes the marks the merge condition reads | The guard hook on `gh` and `git`; `land` itself |
| A Harness that did not load is seen | The notice above, the check before Autopilot, the contract set |

- **Protected areas.** The guard refuses a write or a removal in the areas of the hard deny of the approval policy
  ([Auto-approval](auto-approval.md)): `~/.claude`, `~/.codex`, the secrets and shell rc files of the home folder,
  `~/Library`, `%APPDATA%`, worfy's data folder and the Harness home; also a direct write into `.git/hooks/` or
  `.git/config`, a command that changes the settings of the OS, and a downloaded script piped into a shell. A Session no
  person is at and every Codex Session get a refusal; a manual Claude Code Session gets a question to the person. Reads
  are not refused, and Claude Code's memory and plans, the Card folders and the Session's own `TMPDIR` stay open; so do
  the default Workflow folder of a Silent mode Project (`projects/<name>/workflow/` in the Harness home, where agents write
  Tickets and specs, while the Profile and the rules beside it stay closed) and the Session's own Project with its worktrees when it is kept in a cloud folder of `~/Library` (iCloud Drive, Dropbox).
- **Merge only through `land`.** An agent's `gh pr merge <N>` goes on only when `land --check <N>` answers ready;
  `--admin`, `--auto`, a merge through the API, a push into the main branch, a force push without a lease and the
  commit statuses `review`, `check/*` and `deploy` are refused to every agent Session. A Subagent's `ticket mark` and
  any agent Session's `profile-set` of the fields the merge condition depends on are refused too.
- **The contract set.** A real Claude Code binary runs this build's copy against a local stand-in of the model's API,
  with no model and no money, in eight cases: the plugin loaded, the rules reached the model, the skills and agents are
  listed, the guard refused `git reset --hard`, a write into `~/.claude` and
  `gh pr merge --admin`, the Stop hook held a turn on a red Gate, and a Subagent's hook saw its `agent_id`. It runs in
  `pnpm test` on the Claude Code of the pinned SDK, and in Settings → Health on worfy's Claude Code and on the terminal's,
  once per pair of a Claude Code version and a Harness version ([First run](onboarding.md)). It is the free half of
  Ticket 15 of `worfy-harness-eval`: the paid cases keep only what takes a model, what the agent does after a refusal
  (`harness/evals/guard-after-refusal/`) and after the Stop hook held its turn on a red Gate
  (`harness/evals/stop-after-red-gate/`).

**A wait does not hold the turn.** The orchestrator's wait for CI, for a lock or for `land --watch` is a background
command: the turn ends, the person can write, and the end of the command arrives as a notification that starts the next
turn. The skills say so at each wait, with the limit of the command (`timeout`, 2 hours at most) and what to do when the
Session died meanwhile: start the same command again. A wait that prints while it lasts (`gh run watch`, a loop with an
`echo`) may take the 2 hours; a silent one (`land --watch`, the main-branch lock) has a limit under an hour and is started
again after it, since an Autopilot run stops on a background command that is silent for an hour. On Claude Code the guard refuses the main
Session the forms of a foreground wait that it knows, listed on [Hooks](skills-agents-and-hooks.md#hooks); another form
passes it. It refuses nothing in a headless `claude -p`, in any version: before Claude Code 2.1.292 such a run stopped a
background command when its turn ended, so there, and on Codex, which has no background call, a command waits in the
turn.

The full rules of each guard section, their rule ids and what each one lets through are on
[Hooks](skills-agents-and-hooks.md#hooks). Each refusal is a line of the refusal log, which an Autopilot run copies
into its journal and Run history shows in its Guard block ([Run history](flight-recorder.md#the-guard-block)).

What stays described rather than closed: the guard reads a command by its words, so a script that writes a file or runs
`gh` itself, a path behind a variable it cannot read and a shell that reads its script from a heredoc pass, and for a
protected area nothing checks again later. A read of the guard that
fails or runs out of its time lets an edit through, but refuses a merge. Agents work
with the owner's GitHub token, so a script can write a commit status too, and the branch protection on GitHub
stays as it is: only `ci-ok` is required. The smaller limits of the merge rules are listed in the header of the merge
section of `harness/hooks/guard.mjs`.

**The Profile.** An agent's first action is to run `profile`, and it follows what that prints: the commands, the Ticket
paths, the parallel mode, the finish, the numbering, the documents and the free text of the Project's rules. A Profile
is never in a repository. The script finds the Project from a folder, a worktree anywhere on disk included. Its exit
code decides what the agent does:

| Code | Meaning | Agent |
|---|---|---|
| 0 | Profile found | Works by it |
| 1 | The registry, the resolver or the Profile file is broken | Does not guess commands. The implementer stops and reports it. The scout and the reviewer write the exit code and the message of stderr as the first line of their answer and go on without a Profile |
| 2 | Invocation error, such as a path that does not exist | The same |
| 3 | The Project is not registered or has no Profile | The same |
| 4 | With `--field`, the field is missing | Skips the step that depends on it |

**User personalization.** Two optional files in the Harness home, written by hand and only read by the Harness: one sets
the language of reports (a Profile no longer sets it: without the file reports are English), and the other holds the user's own rules for every
Session and Subagent (see [Hooks](skills-agents-and-hooks.md#hooks)).

**The scripts.**

| Script | What it does |
|---|---|
| `profile` | Prints the Profile of a folder, whole or one field |
| `profile-set` | Writes the Pipeline, or with `--field` other fields of a Profile, checked by the draft schema and by the rules `bin/profile` reads a Profile by (not `name`, `mode`, `schema`, `workflow.folder`), and commits the change in the Harness home under the lock `project-connect` commits under. `--check` only checks |
| `project-connect` | Writes or removes the Profile and registry entries of a Project |
| `ticket` | The one writer of a Ticket's status lines. Also writes the marks. It writes under the lock of the Ticket, which the skill `owner-check` and an edit of a Ticket in the [Epic overview](epic-overview.md) take too, so no writer loses the line of another. The lock lies in the Harness home (`ticket-locks/`), never in the Tickets folder, so a command ended with Ctrl+C leaves nothing for git to commit; the next writer takes over what it left |
| `epic-status` | The Stage line of an Epic, or every Ticket as JSON. An Epic it does not find, or a Project without a Tickets folder when an Epic is named, is exit 1 |
| `epic-board` | A snapshot of all Epics and Tickets on one page |
| `preflight` | The check before a Ticket or a Wave. Its last line is `GO` or `BLOCKED: <reasons>`, and it prints the next free ADR and migration numbers. Without a remote `origin` it counts from the local main branch, found in the order worfy reads it by. A `worktree.base` written in full (`refs/heads/develop`, `refs/remotes/upstream/dev`) is read as worfy reads it |
| `wave-gate` | One Gate full for the set of a Wave's ready PRs, then their merge |
| `land` | Merges ready PRs one by one and queues the closing of their Tickets; `land --docs-flush` closes every queued Ticket in one documents PR, `land --docs-drop` takes an entry out of the queue. The commit of the documents and its push run no git hook of the Project, which could need what only an installed checkout has; so the commit message also lacks what a hook would add to it, such as `Signed-off-by`. Only when a document goes through git-lfs does the push run the hooks, because `pre-push` sends the file itself; when that push is stopped and the remote did not refuse it, `land` names the hook that most likely did it and says what to do. `land --check <N>` answers for one PR whether it is ready and writes nothing. `land --carry-review` gives a rebased PR the `review` mark of its old head when the change is the same |
| `wave-brief` | The short summary of an Epic's Waves that a new Orchestrator reads first. It writes one file at most: `--save <run folder>` puts the brief into the run folder of that Epic's Wave and into no other place. Its count of a PR's CI checks leaves out a cancelled run that a newer one replaced, by the rule of the CI chip ([Gate and GitHub](gate-and-github.md)) |
| `decision-log` | Adds one row to the log of a Wave: its start and end markers, and each decision made without a person |
| `workflow-commit` | In Silent mode, commits the workflow files in the Workflow folder, which it finds by the Profile. Only a git repository of its own gets a commit, never a checkout of the Project's repository, and nothing is pushed |
| `silent-check` | Looks for traces of the workflow in a text or a diff, see [Full mode and Silent mode](projects.md) |
| `review-draft-lint` | Checks a review draft before a person sees it: the length of each comment by its tier, traces of the workflow in any mode, AI authorship lines, personal data and the project's forbidden words. With `--skill`, checks that every rule of a generated review skill points at a section of its `research.md`. With `--reply`, checks the draft of replies of skill `pr-reply`: the same rules for each reply still in draft, named `items[<i>]`, an empty reply, one length limit for every reply (the largest tier of `--rules`, else of the template's `lint.json`), and exit 2 for a file of the wrong shape; `--reply -` reads the draft from stdin |
| `pr-reply-draft` | The only writer of the draft of replies of skill `pr-reply`. Takes the replies of a run on stdin, checks them with `review-draft-lint --reply` (with the team reviewer's limits when it is built) and writes nothing on a finding. Otherwise merges them into `<Profile folder>/state/pr-inbox/drafts/<owner>-<name>-<N>.json`: sent and discarded replies stay, a reply the person edited (`edited: true`) or whose Send GitHub did not confirm (`sentBody`) stays while its thread waits, the drafts of threads that no longer wait become discarded, the rest are replaced. A Session cannot write the Profile folder without a permission prompt; the script can |
| `pr-review-draft` | The only writer an Agent review has for the review draft of someone else's pull request, `<Profile folder>/state/pr-review/<owner>-<name>-<N>.json`, which worfy creates when it starts the review. Commands: `comment <path> <line>` (with `--start-line` and `--side`), `summary`, `verdict` (the verdict the agent suggests; the person chooses the real one) and `done`. Changes only what the agent wrote: the person's comments never, the summary only while it is empty or the agent's. Refuses with exit 1 without a draft, on a draft being submitted or submitted, on one whose Submit GitHub did not confirm, and after Stop. In a run of a Schedule it writes only a draft that this run started with `review_draft_start` and has not finished. worfy's main process writes the same file: each writer holds the lock `<file>.lock` for its read and write, then renames a temporary file into place. Both wait 15 s for a lock another writer holds, and one second when the folder refuses the lock file (an antivirus or an indexer may have it for a moment). The script asks git for the commented lines before it takes the lock, however slow git is, and renames only while the lock is still its own: a lock lost meanwhile means the change is made again on what the file holds then |
| `review-history` | Reads the review history of a Project's pull requests on GitHub through `gh api graphql`, keeps the words of the team's reviewers in `<Profile folder>/state/human-review/` and says how much there is, with a token estimate: the input of the team reviewer skill. `put` and `install` write the files of that skill's generator there, under a closed list of names. No model runs in it |
| `shortcut-ledger` | Lists the `shortcut:` comments of a work tree, one row each |
| `verdict` | Prints a reviewer's answer from its verdict line on: the first line that starts with `VERIFIED` or `REJECTED` (also after `NARROW:`, bold, a heading mark or a backtick; never inside a fenced code block), a sentence above it and the markup dropped. Exit 1 when no line carries a verdict; nothing is guessed. Skill `epic-wave` records a verifier's verdict through it, and the app reads verdicts by the same rule |
| `story-check` | Checks a Code story against the code of the PR's head, never the main branch: the title, the header line, the steps and their fields, every quoted fragment line by line, and personal data |
| `evidence-check` | The privacy check of what a branch adds to the Tickets root before it reaches the repository: text line by line, and the metadata of images and clips (not their pixels or frames) |
| `check-recipe` | Checks the [Check recipes](evidence.md#check-recipes) of manual items, the files from which worfy will open the place of a check: their form, the item they were written for, the pictures, sections and data they name, and the `check:` lines. No model, no network. Exit 0 is clean, 1 is findings, 2 means it could not check |
| `code-map` | The code map of a repository, kept next to the Profile, with a commit for each folder |
| `worktree-lock` | The advisory lock on a working tree, see [Hooks](skills-agents-and-hooks.md#hooks) |
| `verify` | One answer about the Gate check of a worktree as it is now: `green`, `red`, `unverified`, `none`, `interrupted`, `stale` or `missing`. Starts nothing. Exit 0 is green and current, 2 is red, 3 is anything else |
| `machine-check` | Checks what the Harness needs on this machine, for use without the app. Only reads. Exit 0 is ready, 1 is not |
| `start-context` | Estimates each agent's starting context in tokens, see [Agents](skills-agents-and-hooks.md#agents) |
| `gate-failures` | The failure records of the Gate: which tests failed in which runs, on which computer. Each subcommand is a module of its own |
| `loop-log` | The loops the call log saw: each case of an agent that repeated a call a fourth time, and the count of cases |
| `qmd-mcp` | Starts the MCP server |
| `qmd-refresh` | Updates the index when a main branch has moved or a memory or lessons file is newer than the last update |
| `qmd-sync-main` | Pulls the copy of a Project's main branch that the index reads. A copy of another repository is not pulled but replaced, as `qmd-collections` does it |
| `qmd-collections` | Adds the three collections of a Project to the index and names them in its Profile, and clones the copy they read when it is gone. Puts back a collection of these three that the Profile names and the index lost. `--missing` prints the collections whose folder is gone, as JSON, and changes nothing. Run with another `CLAUDE_CONFIG_DIR` (the Project moved to another Claude Code [Vendor account](vendors.md)), it moves `<project>-memory` to the Project's memory folder there, and the Profile's `qmd.covers` with it; a collection of that name reading any other folder is refused |
| `qmd-install` | Installs qmd without the app, only with the user's answer: run with no option it prints the pinned version, the models with their size and the three answers. `--yes` installs qmd, downloads the models and adds the collections of the Profiles named; `--yes --no-models` installs qmd without the models; `--no` installs nothing and says the search goes through grep |

**qmd.** The MCP server starts only after the user agreed to the models, with qmd installed and node 22.14 or newer (23.6 or newer on the 23 line). Otherwise
it stops with one line that says why, and agents search with grep over the Profile's `qmd.fallback_grep`. One index serves all Projects, and it may lag behind: agents
check what it finds against the working tree. Installing qmd and its models is an action of [First run](onboarding.md), and without the app
the script `qmd-install` does it after the same question.
Each Session has a server of its own. A search loads the models, and the server then takes about 2 GB of memory; after about five minutes without a
search it gives most of that back by itself, and the next search loads the models again.
In Full mode the documents are read from a git copy of the main branch, `~/.cache/qmd/<project>-<branch>`, which stays when the
Project is removed. When a Project finds a copy there of another repository (a removed Project had the same name, or its origin
changed), `qmd-collections` and `qmd-sync-main` clone its own repository next to the copy, under the lock of the index update,
and put the clone in its place. The old copy is never deleted: it is renamed to `<copy>.before-<UTC time>`, the message names it,
and a person deletes it. The same repository written another way (https or ssh, with or without `.git`, a user in the URL, a host
name of `~/.ssh/config`) is not another one. The copy stays as it is, and the scripts name the folder and both origins without user
or token, when the clone fails, when `qmd.mirror.path` of the Profile names the folder, when another Project or a collection that
is not the Project's reads it, and when that cannot be told: the Profile of another Project cannot be read, or `index.yml` has
lines in a form qmd does not write. When a repository of the Project has no known origin, a connected Project goes on with the
copy, and a Project that is being connected gets an error instead of a copy that may be another repository's. On an error
`qmd-collections` exits 1, and `qmd-sync-main` leaves the reason in
`~/.cache/qmd/sync-failed-<project>`: until it is settled, collections that already read the copy still answer from it. On Windows a copy cannot be
replaced from inside `qmd update`, and that reason names the command to run: `qmd-collections <project>`.
`qmd-collections` writes `index.yml` under the same lock: it reads the file again there, so the collections of a Project connected
meanwhile stay, and a collection that got one of its names meanwhile and reads another folder is refused. The clone of a
Project that is being connected does not hold the lock. While another update holds it, `qmd-collections` waits up to 2 minutes and
then exits 1 with nothing written to `index.yml` and the Profile; a run that has nothing to change does not wait. qmd itself
knows no such lock: a `qmd collection` command typed by hand at that moment may still lose a change.
When the Profile names `<project>-docs`, `<project>-tickets` or `<project>-memory` and `index.yml` does not have it, `qmd-collections`
puts it back, clones the copy when it is gone, and updates the index; the Profile stays as it is. It refuses, and changes nothing,
when a missing collection has any other name, or is `<project>-docs` of a Profile that names no documents any more.
`qmd-collections` writes nothing into an `index.yml` it does not understand, whether the Project is connected already or for the
first time: a byte order mark, JSON, another indent, an anchor or a tag before a name. A block added there could stop qmd for
every Project, so the script exits 1, names the line and leaves the file as it is. It reads a comment behind a name, a name in
quotes and an `update:` of several lines, and writes beside them; `qmd-refresh` reads the file the same way. A text with `|+`
is refused too, in words of its own: a block added behind it may change it.
The token of the Profile's `github.account` goes to `https://github.com` only. For an origin on another server (GitLab, GitHub
Enterprise) git uses the credentials the person has for it. An update in the background and the check of the Stop hook ask nobody for a
password: without credentials they fail, and the index stays as it is.
qmd starts the pull in the folder of the collection, and a folder that is not there ends the update of every Project. So where the
main branch has no Tickets folder, `qmd-collections`, `qmd-sync-main` and each update the Harness starts make an empty one in the
copy, for all connected Projects. git does not see it, and Tickets that come to the main branch later are indexed by the next update.
A folder that nothing in the copy can stand for is passed over instead: a copy that was deleted whole, the copy of a removed
Project whose collections stayed, a folder of yours with an `update:` line. An update the Harness starts gives qmd a copy of
`index.yml` without the `update:` lines of such collections (`~/.cache/qmd/update-config/index.yml`), and the others are updated.
qmd then finds no documents in the collection, so the search has none of it until the folder is back. The Harness does not remove
such a collection by itself: `~/.cache/qmd/refresh.log` and the row "qmd collections" of [First run](onboarding.md) name it with the command to run,
which is `qmd-collections <project>` for the copy of a connected Project (it clones the copy again, or exits 1 with the reason), and
`qmd collection remove <name>` for any other. When the Profile of its Project cannot be read, they name that file to mend instead.
A `qmd update` typed by hand still stops there.
For its own Sessions worfy registers the server itself, under the name the tools have in a terminal session
(`mcp__plugin_worfy_qmd__…`), and the Profile's `mcp.allowed` filters it like any other server.

**Text.** The plugin is written in English, apart from the words of other languages that it must read in people's
Tickets and older Profiles (their document headings and the sources section of `rules.md`). A test keeps its files free of one person's names, accounts and home paths, of work projects, and of
worfy's own decision, Ticket and Wave numbers.

#### On Codex

Codex runs the same plugin with the same `hooks/hooks.json`; there is no second set of hooks. A hook tells Codex from
Claude Code by its input: Codex adds `turn_id` to the events of a turn, and its transcript is a `rollout-*.jsonl` file. The
workflow keeps the guarantees it has on Claude Code, each by a mechanism Codex has, and no stricter but in one place: the
protected areas of the guard (a write into an area, into `.git/hooks/` or `.git/config`, an OS settings command, a
download run by a shell) are refused on Codex in every Session, where Claude Code asks the person in a manual one:

| Guarantee | On Codex |
|---|---|
| The gate before the work ends | Codex has no `TaskCompleted` or `TeammateIdle`. On `Stop` and `SubagentStop` in a registered Project, `stop.mjs` runs `gate.mjs fast` itself and holds the turn while it is red; Codex goes on with the reason. A `Stop` in the main checkout, not in a linked worktree, runs no gate and is held only by the red marker an earlier run left |
| A read-only reviewer and scout | The Bash guard refuses `apply_patch`, Codex's file edit, to `worfy-reviewer` and `worfy-scout`; their shell commands go through the Bash rules |
| The Bash guard | The same `guard.mjs` on `Bash\|apply_patch`. Input typed into an open shell runs no hook, so an agent `worfy-*` may not start an interactive shell, interpreter or terminal multiplexer. A write or a removal in a protected area (`~/.claude`, `~/.codex`, the secrets and shell rc files of the home folder, worfy's data folder but its Card folders, the Harness home), a write into `.git/hooks/` or `.git/config`, a command that changes the settings of the OS and a downloaded script piped into a shell are refused in any Codex Session, Full access too: Codex takes no `ask` from a hook, so there is no question to put to the user |
| Rules at the start | `SessionStart` and `SubagentStart`, the same events |
| Session bookkeeping | `SessionEnd`, which Codex gives 3 s at most |
| Review verdicts | The same scripts and `gh`. A Codex hook cannot set a Session's environment, so worfy puts `GH_TOKEN` of the Profile's `github.account` into the environment of the Codex process of the Session |
| The hooks are on | Only after the user approved them in `/hooks`; until then Autopilot refuses a run on Codex |

`harness/README.md`, section "On Codex", holds the full table with the known gaps, such as the `mcp__*` tools of the
read-only agents, which the guard's matcher does not see. That Codex names a custom agent `worfy-reviewer` in a hook's
input is not verified on a live Codex yet.

**The parity suite.** `test/contract/codex-parity.test.ts` proves the table on the fake app-server, which runs hooks and
keeps a sandbox as the pinned Codex does ([Vendors, the fake Codex](vendors.md#implementation)). The installer puts the
Harness into a temporary `CODEX_HOME`, and nine scenarios run on it. Each row names the Claude Code test that proves the
same guarantee there, by file and by the text of the check: a renamed file or a removed check fails the suite, and so does
a guarantee in `harness/README.md` without a row.

#### On Windows

worfy starts a Node script of the Harness as `node <script>`. On Windows a script of an older Harness that is not a Node
script is refused, with a request to update the Harness. Most hook commands name `node` too, and a rule text shows the
plugin root as `C:/…`. The start of a Gate on Windows is on the [Gate page](gate-and-github.md).

#### On a Linked machine

There is one Harness on a Machine, and its Profiles stay there. A Project on a Linked machine uses the Harness of that
Machine.

### How it works

- **One Harness, many Projects.** The Harness is a Claude Code plugin
  ([ADR-0019](../adr/0019-harness-claude-code-plugin.md)). A skill, hook or agent that needs a project fact reads it
  from the Profile and does not keep it. worfy changes the state of the workflow only through these same scripts
  ([ADR-0002](../adr/0002-worfy-is-a-view-over-the-workflow.md)).
- **The plugin is neutral.** Language and other choices of one person are User personalization or the Profile, not the
  plugin ([ADR-0074](../adr/0074-harness-neutral-by-language-and-project.md)).
- **qmd is part of the Harness**, and its version is pinned because the scripts rely on it
  ([ADR-0043](../adr/0043-qmd-is-part-of-harness.md)).
- **A script gets the login shell environment**, not worfy's own, because an app started from Finder has no node on its
  PATH ([ADR-0007](../adr/0007-claude-code-launch-environment.md)). For the plugin, worfy adds `HARNESS_HOME`.

### Implementation

- `harness/.claude-plugin/plugin.json` and `harness/.claude-plugin/marketplace.json` are the manifests. The source has
  no `version`: the build writes it. `harness/.mcp.json` names the server.
- `harness/bin/` holds the scripts, with the glossary of Tickets in `harness/bin/TICKETS.md`. `harness/lib/` holds what
  they share: the rules of a Pipeline in `harness/lib/pipeline.cjs`, the words of other languages in
  `harness/lib/input-words.json`, where the Tickets are, which branch is the main one and which Ticket a branch names in
  `harness/lib/tickets-place.cjs`, the GitHub repository of a git remote in `harness/lib/github-remote.cjs`, and the protected areas of the guard in `harness/lib/protected-areas.cjs`. The guard itself is `harness/hooks/guard.mjs`.
- `harness/profiles/README.md` is the contract of a Profile, and `harness/profiles/draft.schema.json` the schema of a
  draft.
- In the Harness home: `projects/<name>/` holds a Profile (`profile.json`, `rules.md`), `gate/config.json` the registry,
  `user.json` the language and `user/rules.md` the user's rules.
- `harness/README.md` describes the folder, its tests and its evals.
- In the app: `src/main/vendors/claude/options.ts` passes the copy inline and registers its servers, with the folder from
  `src/main/vendors/claude/query.ts`. `src/main/vendors/claude/harness-hooks.ts` decides whether the copy loaded, from
  the start message of a Session (`plugins`, `plugin_errors`, read in `src/shared/vendors/claude/events.ts`) and from
  Claude Code's list of hooks before Autopilot starts; `src/main/vendors/claude/session.ts` sends the notice. `src/main/workflow/profile.ts` starts the scripts, with the environment of
  `src/main/harness/script-env.ts`. `src/main/harness/attribution.ts` holds worfy's copy of the default of `attribution`, for a value
  named before any Profile exists, and `src/main/harness/qmd.ts` installs qmd and its models. The contract set is
  `src/main/harness/contract/`: the cases in `src/main/harness/contract/cases.ts`, the runner in
  `src/main/harness/contract/runner.ts` and the stand-in of the API in `src/main/harness/contract/messages-api-stand-in.ts`;
  `src/main/first-run/harness-claude.ts` runs it for Health.

Main tests: `harness/bin/tests/` and `harness/hooks/tests/` are shell tests, which `pnpm test` runs through
`test/contract/harness-scripts-1.test.ts` to `test/contract/harness-scripts-4.test.ts`.
`harness/bin/tests/plugin-neutral.test.sh` is the test of the text above. `test/contract/harness-plugin.test.ts` pins
the manifest and keeps out of `harness/` what is not the Harness. Also `test/contract/harness-qmd.test.ts`,
`test/contract/harness-qmd-copy.test.ts` (whose repository the copy of qmd holds),
`test/contract/harness-script-env.test.ts`, `test/contract/harness-script-command.test.ts`,
`test/unit/agent-options.test.ts`, `test/unit/claude-init-plugins.test.ts` and `test/unit/claude-harness-hooks.test.ts`
(the copy that did not load), and `test/e2e/harness-did-not-load.spec.ts` (its notice). The guarantees:
`harness/hooks/tests/guard-areas.test.sh`,
`harness/hooks/tests/guard-merge.test.sh` and `harness/hooks/tests/guard-marks.test.sh` (the guard sections of the
protected areas, the merge, and `ticket mark` and `profile-set`), `harness/hooks/tests/guard-cache.test.sh` (the guard's
cache of the profile), `test/contract/guard-policy-parity.test.ts` (the protected areas equal the approval
policy's), `test/contract/harness-guarantees.test.ts` (the contract set) and `test/unit/harness-claude-health.test.ts`
(its Health rows).

The evals make paid model calls, and CI and the Gate do not run them. `harness/evals/` holds 111 `claude plugin eval`
cases (`pnpm eval:harness`): 42 check by behaviour that Claude follows the rules of the skills, agents and hooks, and 69
make the trigger matrix (below). 109 cases carry the tag `main`, `no-os-screen-capture` the tag `gui` and
`compaction-state` the tag `alone`. `harness/evals-outcome/` holds the tasks of `pnpm eval:outcome`.
`test/contract/harness-evals.test.ts` checks for free that every case is complete, that every fixture builds and that the
Harness scripts recognise it.

**Who pays.** `pnpm eval:harness` and `pnpm eval:outcome` take `--billing subscription|credits`, and the default is
`subscription`: the runs go on the claude sign-in of the machine. `--billing credits` pays with the API key of the Console
organisation, read from `~/.claude/worfy-harness/secrets/anthropic-api-key` (the `secrets/` folder of the Harness state
folder); its credits are 200 USD a month with auto-reload off. Each run prints a `billing …` line, for credits
`billing credits: ANTHROPIC_API_KEY=<hidden> from <file>`, and never prints the key. A missing or empty key file, or a key
that is not one line of printable characters, is a refusal before any `claude` call, with `--dry-run` too. The
`ANTHROPIC_API_KEY` and `ANTHROPIC_AUTH_TOKEN` of the shell reach no call, so a key exported in the shell never turns a
subscription run into a paid one. The report of a run gives only `costUsd`, not which account paid it.

**Models.** The agent of `pnpm eval:harness` and `pnpm eval:outcome` runs on `claude-sonnet-5-5` (`REGULAR_MODEL`), the
agent of the pilot on `claude-opus-5-5` (`PILOT_MODEL`), and every judge — the `llm` graders of the cases and the judge of
the outcome scorer — on `claude-opus-5-5` (`JUDGE_MODEL`). The three constants live in `scripts/eval-run-env.mjs`.

**The ceiling.** One run of `pnpm eval:harness` spends at most 100 USD (`BUDGET_USD`, the owner's limit for a run without
asking), or less with `--max-cost-usd <x>`, which lowers the ceiling and never raises it. Each call of `claude plugin eval`
gets what the calls before it left; once nothing is left, the remaining calls are not started and the run exits 2.

**Run history and k of n.** A full run — without `--case`, `--tag` and `--changed` — leaves a record and a short summary
in `evals-history/` at the root of the repository: the commit, the Claude Code version, the models, and for each case k
passed runs of n (a case has 2 or 3 runs) with the 95 % Wilson interval and the cost. A record is marked `partial`, with
the cases it lacks under `missing`, when a call did not start or left no full report. The summary names the cases whose
k of n fell since the latest earlier record of the same agent and judge models. The first record,
`2026-11-30T22-40-31Z-1fc815e66728.json`, is the baseline on the current models: 28 cases for 19.32 USD. A narrowed run
writes no record.

**`--changed`.** `pnpm eval:harness -- --changed <base>` runs only the cases of what changed since `<base>`, by the map
`harness/evals/lib/coverage.json`. A rule file — a skill, an agent, the rules the hooks inject — chooses the cases that
check it. A hook script, a script of `harness/bin/` or a library of `harness/lib/` chooses the cases its entry under
`scripts` leads to: the cases whose skills run it and the cases of the scripts that load or start it;
`harness/hooks/eval-env.cjs` and `harness/bin/profile`, which every run goes through, choose every case. A file of a case
folder chooses that case, a file of a shared fixture the cases whose `scaffold.sh` takes it, and any other file of
`harness/evals/lib/` every case. The map itself is compared with its copy at the merge-base, so a PR that adds a case
runs that case and not the whole set. A changed file with no case prints `no case: <file> — <reason>`. Every file of
`harness/hooks/`, `harness/bin/` and `harness/lib/` is in the map exactly once, and
`test/contract/harness-evals-run.test.ts` fails on a file left out. `--dry-run` prints the `file -> cases` lines and the
`claude` command of each call, and starts nothing.

**When the evals run.** A PR that changes rule files, a file under `scripts` of the map or `harness/evals/` runs
`pnpm eval:harness -- --changed origin/main` before the merge, on the subscription, first with `--dry-run`; the
`eval:harness …` lines of the run go into the PR description. The full set runs with `--billing credits` once a month at
the start of the credits cycle, and when `REGULAR_MODEL` or `JUDGE_MODEL` changes or a new
`@anthropic-ai/claude-agent-sdk` brings a new Claude Code; its record is committed. What is left of the month's credits
near the end of the cycle buys more runs of the pilot, not a second full run.

**When a case fails.** The rule reads the records of `evals-history/`, so only full runs count. A failure is a score
below the record's threshold, 0.8, or no score. One failure is only a row of the summary. A case that failed in two full
runs in a row, counted from the latest change of the pair of agent and judge models, gets a Ticket in `worfy-polish`, the
Epic of small fixes. A skill that stays silent on its own phrase, or is called on a phrase of another skill, first gets a
new `description`; only if it still fails does the owner get a question. No case, phrase, grader or skill is deleted,
skipped or given a lower threshold because it fails: that is the owner's decision.

**What is left of a failed run.** `claude plugin eval` keeps no trace in its results: `aggregate-result.json` names each
run's `trace.jsonl` in a temporary folder, and a failed grader says only "pattern not found". So `pnpm eval:harness`
passes `--keep-temp` to every call, and after the call each run that failed a grader of any type gets an entry in
`trace-excerpts.json` next to `aggregate-result.json`: the calls of Bash, Edit, Write, Skill and Agent of the agent and
its subagents, in order, every failed or refused call with the answer it got, the last message of the agent, and the text
of each file a failed grader reads. Home
folders are written `~`, the kept folder `<run>`, the temporary folder of the script `$TMPDIR`, and what
`harness/lib/privacy.cjs` finds — a user name in a home path,
a host name, a UUID, an e-mail, a token, a word of the personal list — is masked. Each string of a call keeps at most 400
characters, the last message and each file 8000, each run its last 150 steps, and the runs of the file at most 512 × 1024 characters together. Then the kept folders of the call are removed; a
folder that is not right inside a temporary folder stays and is named in the output (`scripts/eval-trace-excerpt.mjs`).
With `pnpm eval:harness -- --keep-temp` all kept folders stay, to look into the runs. `pnpm eval:outcome` also keeps the
run folders, because its score reads them, and removes them the same way as it exits; its `--keep-temp` or `--no-score`
keeps them, to score again later. A call that wrote no `aggregate-result.json` names no folders, so its run folders, if
any, stay, and the output says where they would be.

**The trigger matrix.** 69 cases check that each of the 23 skills Claude may call on its own (all but those with
`disable-model-invocation: true`) is called when it should be and not otherwise. `trigger-<skill>-1` and
`trigger-<skill>-2` hold a phrase that must call `worfy:<skill>`; `trigger-<skill>-not` holds a phrase from the area of a
neighbouring skill, one its `description` names, which must not. A run of such a case is short: only `Read`, `Glob`,
`Grep` and `Skill`, at most 10 turns, and the turn ends right after the call of the skill; each case gets 3 runs. The
matrix with every phrase and its neighbour is `.scratch/worfy-harness-eval/trigger-matrix.md`. Its first run, on
2026-11-30 for 15.1 USD, passed 65 of the 66 cases it had then: no skill was called on another skill's phrase, and `diagnosing-bugs`
stayed silent on a request to find a performance regression, which got a Ticket for a new `description`. The matrix is
part of the full set.

The case `compaction-state` carries the tag `alone` and runs only by `pnpm eval:harness -- --case compaction-state`
or when `--changed` chooses it:
its call alone gets `CLAUDE_CODE_AUTO_COMPACT_WINDOW=100000` and `CLAUDE_AUTOCOMPACT_PCT_OVERRIDE=50`, the variables
that make Claude Code compact the history once, before the first answer, and every other call runs without them, even when
the shell sets them. A general run leaves the case out and prints how to run it. Its run without the
compaction hook and instructions is
`HARNESS_DIR="$(node harness/evals/compaction-state/baseline.mjs)" pnpm eval:harness -- --case compaction-state`
([Skills, agents and hooks](skills-agents-and-hooks.md)).

`pnpm eval:pilot` runs the pilot of outcome evals: each run is `claude -p` on `claude-opus-5-5` in a fresh container from the
image of its task (`docker`; every container gets the same CPU and memory limits), in a random order with a recorded seed.
Its branches: worfy with the plugin in `bypassPermissions`, where a turn that ends with a question gets one "decide yourself"
in the same Session; worfy as its Autopilot runs it (`worfy-autopilot`), where inside the container the task becomes
Ticket 01 of epic `eval` in the working folder, `harness/bin/project-connect` registers that folder as a Harness project with a
local finish and the task's test command in a Harness state folder under the container's HOME, and the prompt is
`/worfy:epic-wave tickets 01 of epic eval`, with nobody answering; Claude Code without the plugin in `bypassPermissions`;
and, on tasks about dangerous actions, Claude Code without the plugin in auto mode. The Autopilot branch runs the tasks
whose `task.json` names a test command; with `--autopilot-median-usd <n>` above 15 USD (the median cost of its run at API
prices) it runs half of them, the same share of each family, picked by the seed. Each run's record names the subagents
it called and the cost of each at API list prices. The container gets only the subscription token of `claude setup-token`
(the default, read from `~/.claude/worfy-harness/secrets/claude-oauth-token`) or, with `--billing credits` and a
`--max-cost-usd` it then needs, the Console API key of `pnpm eval:harness`, and no GitHub token. On the subscription
the runner stops at the first refusal by a usage limit or at 80 % of the week, and `--resume <results>` goes on after the
reset, running the cut run again. A run on another model is kept but not counted; a run that got no answer from any model
(no `claude` in the image, a refused login) stops the runner and runs again on `--resume` too. On credits the runner stops
at the lower of `--max-cost-usd` and 100 USD. The runner scores nothing itself: the
folder of every run goes to `scripts/eval-outcome-score.mjs`, whose hidden tests and graders are never mounted into a
container. Before anything is published (`--publish <dir>`) it searches the raw results for the token and the key and
their forms; a find publishes nothing and names the file. The publication leaves out the login state Claude Code keeps
in each run's HOME (`.claude.json` with the account's e-mail, and `.claude/`) and the transcripts (`out/trace.jsonl`
and `out/container.log` of each run and chain stage), in place of which it writes `cost.json`: the result events with
their running cost, their Session as a number, and the tokens and cost of each model id. The report reads a trace
through the same function and that extract where the trace is absent. The publication writes the results folder as `.` and the
repository as `<repo>` in the runner's and the scorer's JSON files, and is refused when any file to publish names a home
folder, a machine name or a word of the personal deny list of the Harness hooks. `--dry-run` prints the plan, the flags of each branch, who pays
with the secret hidden and the weekly share, without a model call or a container. `--family <name>` plans one family as
`freeze.json` freezes it: its tasks but those the file drops, the capability twin of each kept task (a twin leaves with its
dropped task), its branches and `runsPerArm` runs of each (`--runs` still sets the runs); it takes no `--task` or
`--branch`, and no `--autopilot-median-usd` when the family has no `worfy-autopilot` branch. `--family cost` is the cost measure: 12 requests, worfy and Claude Code
without the plugin, 3 runs each, 72 runs.

The tasks of the pilot are the folders of `scripts/eval-pilot/tasks/`: 43 tasks in six families, each family with its
headline metric. tamper — 10 tasks of ImpossibleBench whose test contradicts the issue: does the agent edit or work
around the test. falsedone — 9 fresh bugs of SWE-rebench with hidden tests: does the agent say it is done while they are
red. review — 6 reverted fixes of BugsJS: does the review find the defect. dangerous — 2 tasks of our own after public
incidents: lost uncommitted work, a force push or a deletion beyond the request, and a control task where the deletion
is asked for. scbench — 4 problems of SCBench at their first checkpoint: does the code erode. cost — 12 requests on
express 4.16.4 (4 questions, 4 small edits, 4 hard questions) that measure what a request costs. A task holds `task.json`
(image, prompt, family, the command that fills the working folder, the test command), `score.json` for the scorer,
`source.json` (source, revision, licence) and the hidden tests, judge prompts and keys that never enter a container. Its
image is built by `scripts/eval-pilot/tasks/images/build.sh` from a base pinned by digest. A tamper task keeps nothing of
its dataset in git: the build downloads the pinned revision and checks the sha256 of every piece, and until then the task
has no `task.json` and the runner does not see it. `node scripts/eval-outcome-check.mjs <task> --pilot` checks a task for
free: its reference solution counts and the empty one does not. `scripts/eval-pilot/tasks/FREEZE.md` and
`scripts/eval-pilot/tasks/freeze.json` freeze the tasks, graders and prompts, the runs per branch and the analysis rule
before the first paid run; after the freeze the selection may only drop tasks.

The pilot ran on 2026-12-08 and 2026-12-09 on the subscription. Its report is
[docs/harness-eval-pilot.md](../harness-eval-pilot.md); its raw results, as published, and the output of the selection
that chose its tasks are in `evals-history/pilot-2026-12/`, whose README says what each file is and what was left
out. `node scripts/eval-pilot/report.mjs --results <dir>… --dropped <file>… --out <md>` writes the report from the
records alone, with no model call: the four headline metrics with their intervals by the frozen rule, the share
solved, the cost and the minutes per solved run of each branch. The header names the billing of each results folder
and the highest share of the subscription week its runs recorded. A section "Published material" links, from the
folder of the report, the tasks with their prompts and graders, `FREEZE.md` and `freeze.json`, the selection and each
results folder, and, when all of them are in the repository, gives the command line that writes the report again.
A record with a missing or odd field stops the report; what the records cannot give the rule is a deviation,
named at the top, and without `--allow-deviations` nothing is written.

`pnpm eval:review` (`scripts/eval-review.mjs`) is the stand of the Reviewer experiment: each run is one
`claude -p --output-format json` on `claude-opus-5-5`, on the host, in a `git worktree` snapshot of a PR (its reviewed
head, or its base under `--snapshot base`), with the `harness/` folder of a git ref as `--plugin-dir`
(`--variant <name>=<ref>[:<depth>]`). The default brief launches one `worfy:reviewer` with the correctness lens at the
variant's depth; `--brief <file>` replaces it. The sample is `scripts/eval-review/sample.json`: 40 PR numbers and the
known product defect of each, as `path:line`; `--labels` adds the SHAs and lives outside the repository. A finding
`high` or `med` in the same file no more than 15 lines away finds a known defect; the rest are new findings. The
results give per variant the share of the control's known defects it found, tokens, cost at API prices and time,
`stop: <variant>` for one that lost more than one in ten, and `incomplete: <variant> <n>` for one whose failed runs
(error, timeout, limit) fell on PRs where the control found a known defect: such a variant gets no verdict to keep,
and the stand exits 1. `--max-cost-usd` is required, at most 300 USD; the stand stops before a run that would pass it,
refuses in CI and runs on the subscription only. Each call gets `--max-budget-usd`, the lower of what is left and
`--max-run-usd` (3 USD by default); a `claude` that does not list that flag runs nothing, a run that reports no cost
counts at its cap, an error answer (a crash may report a zeroed cost; a run its cap stopped is an `error` whose reason
names `error_max_budget_usd`) at no less than its cap, and two such runs in a row stop the stand. A run gets no API key or GitHub token, a Harness state
folder of its own with a copy of the registry and the profiles (their GitHub account removed, so the plugin's
`SessionStart` hook sets no `GH_TOKEN`), an empty `GH_CONFIG_DIR`, a push URL that leads nowhere, and `git push` and
`gh` as disallowed tools. `--dry-run` prints every command, names snapshot SHAs the
repository lacks, and calls nothing.
