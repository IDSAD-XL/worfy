# Onboarding

How a developer gets from a fresh install to one Ticket merged. This page has three sections. First run covers the checks
of the Machine and the actions that fix what they find. Getting started covers the guided list of six steps in a panel at the top right of the window.
Demo project covers the small Project that worfy creates for that list. Terms are explained in [Concepts](concepts.md).

## First run

### Behaviour

First run is a dialog over the window. It lists what worfy and the Harness need on this Machine, and it offers an action
for what can be fixed from there. Nothing changes until the user confirms it.

**When it opens by itself.** worfy decides once per window load. "Closed once" means the dialog was closed at least once on
this Machine, in any way.

| At the start | What opens |
|---|---|
| Never closed, new user | The page "Welcome to worfy", then the checks |
| Never closed, existing user | The checks |
| Closed once, and a check fails now that did not fail at the last close | The checks |
| Closed once, and no check fails that did not fail at the last close | Nothing |

"worfy version" and the Harness plugin row of a Harness behind this build never count here: they fail, but their signal
at the start is a toast, not this dialog. Nor do a row of a Project, a row a feature's failure made, or a row checked over
the network: First run is for setting the Machine up. The rows checked over the network are added after the start decides:
the start does not wait for the network. It decides by the rows the dialog would show: a row checked again while the checks of
the start ran, such as the Harness installed meanwhile, counts by its newer answer.

New and existing are defined under [Getting started](#getting-started).

**Other ways in.** The Command palette's "First-run checks" opens the checks at any time, with or without a Project.
"Open checks" of step 1 of Getting started does the same. So do the buttons "First-run checks…" of the "Add project" dialog,
when the Harness stops the connection or gh is missing. Settings → Health shows the same rows, actions and "Check again".
Opening that section runs the checks, and closing Settings does not count as closing First run. Settings → Health is
Health check: the Health check button on the sidebar rail and the palette's "Health check" open it
([app-shell.md](app-shell.md#sidebar)).

**The page "Welcome to worfy".** It explains three concepts in short texts: Project + Harness, Orchestrator and Canvas. Under
them, the link "worfy Guide" opens the [worfy Guide](app-shell.md#worfy-guide) over First run, which stays on this page. The
checks already run behind it. "Next" goes to them. "Close" closes the dialog like any other close, so the page does not come
again by itself. Opened in any other way, First run starts on the checks.

**The page "Meet Assistant".** Between the welcome page and the checks, worfy offers the
[Assistant](assistant.md) once, while the offer stands: the Assistant is off, has never introduced itself, and the
user has neither turned it on nor refused it. The page says what the Assistant does and never does, and that it uses the
user's Claude Limits; it shows no price. "Turn on and meet" turns the Assistant on, and it introduces itself in its
section. "Not now" refuses the offer for good. Either one goes on to the checks. Closed on this page, First run closes as
from the welcome page, and the offer stays at the top of the Assistant's section.

**The checks.** Each row has a chip (OK, Warning, Failed, Unknown, or Running… while its action runs), what was found, a line
of what to do, and sometimes a command with "Copy" or an action button. A row not in OK names its level beside its name:
"Critical" or "Non-critical". A row that could not be checked says "Couldn't check: <reason>" in place of what was found,
and its chip is grey, not the colour of a failure. A row whose check still runs has the chip "Checking…" and no such
words. A chip at the top sums up the result: "Everything is ready" or
"2 failed · 1 warning · 1 not checked · 1 being checked". While a check runs there is no such chip: the "Check again" button says
"Checking…" with a spinner instead.

**The order.** The rows that matter most come first, in First run and in Settings → Health alike: critical rows not in OK,
then the other rows not in OK, then the rows in OK. Rows stay in their group; inside a group they go in that order, and the
groups go by their first row. Groups whose rows weigh the same keep the order of the table below. The rows of a Project are
a group of their own per Project, "Projects · <name>"; the Codex sign-in and the Linked machines have their groups too.

**Fix.** A row that a safe button repairs (it only does what can be undone and touches nobody else's data) shows that button
as "Fix", in the primary colour; its tooltip says what it does ("Use alice"). The other buttons of the row keep their names.

| Group | Row | What it asks | When it is not OK |
|---|---|---|---|
| Claude Code | Sign-in | The account of a Claude Code process, within 60 s | Failed when not signed in, with `claude` to run and then /login — in a Terminal Node, or in a terminal while no Project is there; without `claude` in the terminal the row first says to install Claude Code —, and when there is no answer. With two Claude Code accounts or more the title ends with the first account's label, and the row is critical only while a Project of the list uses that account |
| Claude Code, Codex | Sign-in · `<label>` | One row per [Vendor account](vendors.md) added after the first: the sign-in read in its folder | Failed when not signed in, with "Sign in…", which opens the account's sign-in Terminal. A Claude Code account's row is critical only while a Project of the list uses it; a Codex account's row is never critical |
| Codex | MCP sign-ins · `<label>` | With two Codex accounts or more, whether each Codex folder keeps its MCP sign-ins in a file (`mcp_oauth_credentials_store = "file"` in its `config.toml`) | Warning, non-critical, when it does not: the accounts then share them in the system keychain. "Fix" asks first, then writes that line into that folder's `config.toml`; one that is a link stays a link and the file it leads to is written, with its permissions kept. When the top level of the file cannot be read (a string or an array without an end) or sets the key twice, nothing is written, and the error names the line to correct by hand |
| Claude Code | Claude Code in the terminal | `claude --version` against the version this build carries | Warning when missing, older or unreadable, with `claude update` unless it is missing. Sessions in worfy run their own copy either way |
| Command-line tools | git, gh, jq | `--version` | Failed, with `brew install <tool>`, which needs Homebrew, as the row of a missing tool says; the git of macOS without the Command Line Tools fails with `xcode-select --install`, and one stopped by the license of Xcode with `sudo xcodebuild -license accept` (below); `unknown`, with nothing to install, when it gave no answer within 15 s |
| Command-line tools | git identity | `user.name` and `user.email`, asked outside any repository | Warning, with the two `git config --global` commands |
| Command-line tools | node | Version 22 or newer | Failed, with `brew install node`; `unknown`, with nothing to install, when it gave no answer within 15 s |
| GitHub | GitHub accounts | `gh auth status` | Failed when gh is missing, and when no account is signed in, with "Sign in…"; `unknown`, without a button, when gh gave no answer within 15 s |
| worfy | worfy version | The Update state of this copy; only where Update is on (the packaged Stable copy, or `WORFY_UPDATE=1`) | Failed with "<version> available" while an Update waits (not after a roll back from it), with "update failed", the last line of the build log and "Show log" after a failed build, and with "<tool> not found" and its install command when the build did not find git, node or pnpm |
| Harness | Harness plugin | The installer's state | Failed when not installed ("Install"), on an installer error ("Retry"), and when an older version is installed ("Update"). Warning when disabled, with `claude plugin enable worfy@worfy-harness`, or when the same version from another build is installed ("Replace"); that one fails with "Update" once GitHub says the installed build is the older one. Passed, as `<SHA> from <source>` with "Replace", when the Harness was installed by hand from GitHub or a clone; failed as `not installed, the marketplace from <source>` with "Replace" when only its marketplace was added by hand ([Harness](harness.md#a-harness-installed-by-hand)) |
| Harness | Plugin dependencies | The plugins the Harness plugin needs | Failed when one is missing, with "Install…". Warning when they could not be checked yet |
| Harness | Harness scripts | `profile --help`, run the way the Epics read runs it, within 15 s | Failed with the exit code or signal and what the script said: worfy then reads no Epics. Warning without a Harness or without that script |
| Harness | Harness on Claude Code | The contract set of the Harness (the real binary against a stand-in of the Messages API: no model, no key, no sign-in) with the Harness copy of this build, once on worfy's own Claude Code ("<version> (worfy)") and once on the terminal's ("<version> (terminal)"; no row without `claude` on the PATH). It runs once per pair of a Claude Code version and a Harness version, and no other row waits for it: the row reads "running the checks…" until the answer comes. The answer is kept in worfy's data folder (`harness-claude.json`) when every check ran, and "Run again" runs it anew. Quitting worfy stops a run under way | Failed when a check of the set failed: the row names the check ("guard-reset-hard: the guard did not refuse…"), a toast with "Open Health" comes, and "Copy details" copies every check's answer. Not checked when the set could not run (the binary did not start, a `claude.cmd` of npm on Windows), which says nothing about the Harness. Warning when Claude Code names a plugin warning. The terminal's row on a newer version than worfy's copy has "Changelog". No paid eval runs here |
| Harness | Old Harness in ~/.claude | Files of the old Harness | Warning, with "Move…" |
| qmd | qmd | Version 2.8.3 | Warning when another version is there, or when it is not installed: "Install…", or a command to install node first when node is missing or older than 22.14 (or 23.0 to 23.5) (`brew install node`, on Windows `winget install OpenJS.NodeJS.LTS`). An installed qmd on such a node warns too |
| qmd | qmd models | Whether the question of the models was answered | Warning with the size and "Skip…", and "Download…" once qmd is installed. After a skip the row is OK, and "Download…" stays while qmd is installed |
| qmd | qmd collections | The collections of each connected Project that has a Profile, and the folders of all collections that have a command to update them | Warning with "Set up…", or with what to install first. Warning for a collection whose folder is gone, which qmd does not update, a removed Project's too: the row names it with the command that clones the copy again or removes the collection |

Codex is an optional [Vendor](vendors.md). The row "Codex sign-in" is there when this build has Codex and Codex was used here: OK with
the account, Warning with "Sign in to Codex…" when it is not signed in, Warning with the path when `CODEX_HOME` names a folder that is not there, Unknown when its app-server did not start. It never opens
First run by itself.

The size of the models is 2.4 GiB, or 2.2 GiB when a Profile has its documents in Russian. The qmd rows report what they find
only as a warning, because the Harness searches with grep without qmd. They look for qmd on the PATH, then in the global folder
of npm (`npm prefix -g`), as the Harness scripts do, so that folder need not be on the PATH. A tool gets 15 s to answer. A
check that throws is Failed with the error, and the other rows still run.

**Actions.** An action that changes something first shows a native dialog with "Confirm" and "Cancel" that names what will
happen: the command, the folder and the download. Only "Confirm" runs it. "Use <login>" is the exception: the click writes `github.account` at once, with no dialog. Actions run one at a time, and the First run dialog
cannot be closed while one runs. After an action the checks run again, except after "Sign in…". An action that failed makes the row of its check Failed with "The last
attempt failed: …", until the next attempt or until the check itself passes.

- "Install", "Update", "Replace", "Retry" and "Install…" on the Harness rows run the Harness installer. A development build
  shows the state and offers no such button, unless `WORFY_CLAUDE_HOME` points it at a sandbox.
- "Install…" on the qmd row runs `npm install -g` for qmd in the login shell. The models are a separate step. When npm ends
  well and qmd is neither on the PATH nor in the global folder of npm, the action fails and names that folder.
- "Download…" and "Skip…" answer the question of the models. "Set up…" runs the collections script for each Project that lacks
  them. The install has 10 minutes, the download 2 hours and the script 30 minutes for each Project: at the limit worfy ends the command with everything it started,
  and the row says which limit passed. Quitting worfy asks them to end: a program that ignores SIGTERM may outlive it, and so may
  one on Windows when `taskkill` does not start in time. After the limit or a quit the models already downloaded stay, and the
  next "Download…" takes a model cut off in the middle from its start, up to 1.2 GiB.
- "Sign in…" asks, then puts a Terminal Node on the Canvas of the active Project with `gh auth login` typed in, and the dialog
  closes. The user answers gh's questions there and checks again. Without a Project the row has no button and shows the command
  to copy. In a window that shows a Linked machine it opens nothing, see [On a Linked machine](#on-a-linked-machine).
- "Move…" opens the move form of the old Harness, which asks on its own.
- "Fix" runs the safe button of its row. GitHub access of a Project offers it, for the login
  worfy found, and so does the MCP sign-in of a Codex account.

**"Check again"** first reads the login shell environment again, so a tool added by an rc file since the start shows up. A
Project of the sidebar whose Layout failed to read then tries again at once. It answers when the rows checked over the
network have answered too.

**git stopped by the license of Xcode.** After Xcode was installed or updated by itself, the git of macOS answers every
command with an error until a person accepts Apple's license. The row git then says "git is stopped by the Xcode license"
and gives `sudo xcodebuild -license accept`, with the note that the command accepts Apple's license. worfy neither runs it
nor accepts anything for you. As the other screens have no git to read from, each window says it once too, in a message
with "Copy command" and "Open Health"; it goes by itself when git answers again. Closed, it does not come back until git
has worked in between. On macOS the row also asks the git worfy itself finds: a worfy opened from Finder does not have the
PATH of your terminal, so the git of Xcode may be stopped while the terminal has another one. The two git rows are
checked again when a read of worfy meets the refusal, when the git of those reads answers after it (a fetch that works by
another git does not count), and, while the row says so, each time a
worfy window gets the focus.

**The report between checks.** The rows always come with their level: `critical` when the main work does not go without
the row, `non-critical` when a feature only degrades. `gh` and GitHub accounts are critical only while a Project of this
Machine has its `origin` on GitHub. A row that could not be checked (no network, a timeout) is `unknown`, and that is never
critical. A feature that fails on a row says so to the report, and the row is out of `ok` at once, with no request to the
network. One check of that row follows, at most once a minute per Project. The same feature working again takes the row
back to `ok` without a check. When a worfy window gets the focus, the rows not in `ok` whose last check is over 5 minutes
old are checked again. Only a row with a check of its own is checked this way, GitHub accounts among them; the other rows of the
Machine wait for "Check again" or Settings → Health. There is no timer. Every change of the report goes to the windows.

The Harness row is also checked again after each install of the Harness from worfy. Of two answers for a row the one whose
check began later stays: a check of all rows that began before the install does not put the old version back, at the start
of worfy and after "Check again" alike. The rows checked over the network follow the same rule.

**"Start Getting started"** stands beside "Close" for a new user until step 6 of Getting started is marked. It closes First run
like "Close" and shows the Getting started panel, expanded and with the focus on its heading.

**What worfy sends.** While worfy has an address to send its [daily Report](storage-and-diagnostics.md#the-daily-report) to and the
switch "Send daily reports" is on, "worfy now reports its own errors" stands between the checks and the buttons, always in sight. It is
the text of the notice other users get after the start; "Close", or 3 seconds in front, counts as having been told.

#### Windows

The list is the same, with these differences. The first line of the dialog says "PC" in place of "Mac". Tools are looked for
on the PATH of the environment worfy builds for a Session, not of a login shell. A missing tool's command is `winget install`
with `Git.Git`, `GitHub.cli`, `jqlang.jq` or `OpenJS.NodeJS.LTS`. A tool that does not answer has its whole process tree ended.

- jq is not required: missing, broken or without an answer in time, it is a Warning.
- **Git Bash** (Command-line tools): found as Sessions find it. Failed when it is not found, and when
  `CLAUDE_CODE_GIT_BASH_PATH` names a missing file or a file under the Windows folder, such as the WSL launcher.
- **Windows version** (group Windows): build 19044, Windows 10 21H2, or newer, else Failed. An unreadable build is a Warning.
- **Architecture** (group Windows): anything other than x64 is a Warning. It prefers the architecture of the machine over that of
  the worfy process.
- **PowerShell** (group Windows): OK with PowerShell 7. With Windows PowerShell only, a Warning with
  `winget install Microsoft.PowerShell`.
- **Limits from terminal** (Claude Code): whether the status line of Claude Code runs the Limits bridge in the Harness home
  (`~/.claude/worfy-harness/statusline-bridge.mjs` on Windows), with its file there, in the folder of every Claude
  Code account, else a Warning that names each account without it. "Set up…" reads the accounts at the click, copies the
  bridge from the app into the Harness home and changes only that one setting in each folder, after a dialog that shows the
  command now and the new one. A `settings.json` that is a link, into a folder of dotfiles for example, stays a link: the
  file it leads to is written, and a link that leads nowhere is refused. Two Claude Code accounts whose `settings.json` are
  one file are refused before the dialog, since the command names one account. A development build has no bridge of its own,
  and the row has no button.

#### On a Linked machine

First run and Settings → Health always describe the Machine whose screen shows them. A Linked machine cannot run these checks
or actions here. In "Add project" for a folder on a Linked machine, the dialog says that the Harness is set up on that Machine
itself, in its own first-run checks, and that gh is signed in there.

A window that shows a Linked machine still checks this Machine, but the Canvas in it is the Linked machine's. So "Sign in…" of
GitHub accounts and of a Vendor account asks nothing and opens no Terminal there. Its tooltip, and a line in the dialog after a
press, say `Open a Project of this Machine first: this sign-in is this Machine's, and its Terminal opens on that Project's
Canvas.` The command of the GitHub row can still be copied. The sign-ins that need no Canvas work as usual and open on this
Machine: Codex in the browser, an Integration in its own window.

### How it works

**Checks only read, and actions always ask.** A check writes nothing. worfy does not install git, gh, node or jq: it gives the
command to copy. What it does run, it names first.

**The environment is the one agents get.** A check that passes here has to mean that a Session will find the tool. So the
tools run with the login shell environment ([ADR-0007](../adr/0007-claude-code-launch-environment.md)) and on Windows with the
environment built for a Session ([ADR-0057](../adr/0057-agent-environment-on-windows.md)). The Harness scripts row uses the
runner and environment of the Epics read, so it fails for the same reasons as that read.

**Sign-in is a question to Claude Code.** A Claude Code process starts as for a Session and answers `accountInfo()`
([ADR-0009](../adr/0009-claude-code-login-check-account-info.md)). It gets no prompt and may use no tool, and it closes after
the answer, an error or the timeout.

**The mark.** Closing the dialog writes worfy's own file `first-run.json` in the data folder
([ADR-0005](../adr/0005-worfy-own-state-inventory.md)) with the checks that failed at that moment. At each later start main runs
the checks and opens the dialog only for a failure that is new, so a known failure does not come back at every start. A failed
action counts only while its check does not pass, so a cause fixed outside worfy does not open the dialog.

### Implementation

- `src/main/first-run/checks.ts` holds every check and `runChecks`. The system, its release, its architecture and the
  answers of the tools come in through `CheckDeps`, so tests check Windows on any machine.
- `src/main/first-run/actions.ts` holds `FirstRunActions`: the dialogs, one action at a time, and the failures kept per row. The
  work itself is in `src/main/harness/install.ts`, `src/main/harness/qmd.ts` and, for Limits from terminal,
  `src/main/harness/migrate/apply.ts`.
- `src/main/first-run/health-reports.ts` holds the report between checks: the rows of the last checks, the rows checked over
  the network, the features' messages (`reportFailure`, `reportOk`) and the checks of one row. The level of each row is
  `src/shared/health/severity.ts`, with the worst level of a report.
- `src/main/first-run/git-row.ts` checks the two git rows again as the license of Xcode stops git and lets it go. What git
  answered worfy's reads is noted in `src/main/git/xcode-license.ts`, the message of the window is
  `src/renderer/shell/xcode-license-toast.ts`, and the command is in `src/shared/health/xcode-license.ts`.
- `src/main/ipc/first-run.ts` wires them to the app, writes and reads the mark, and tells Getting started about each report. The
  channels are in `src/shared/ipc/first-run.ts`, all with the access mark `local`; `firstRun.reportChanged` carries each
  change of the report.
- `src/renderer/shell/FirstRun.tsx` is the dialog. `src/renderer/shell/FirstRunConcepts.tsx` is the welcome page.
  `src/renderer/shell/FirstRunChecks.tsx` draws the rows in their order (`checkBlocks`, `rowRank`) with their level and
  Fix, and runs the actions for the dialog and for `src/renderer/settings/HealthSection.tsx`. `src/renderer/shell/first-run-store.ts` keeps the state outside React.
- `WORFY_FIRST_RUN_AUTO=0` keeps the dialog from opening by itself, for e2e runs other than its own.
- Main tests: `test/contract/first-run-checks.test.ts`, `test/contract/health-reports.test.ts`,
  `test/contract/health-git-row.test.ts`, `test/unit/xcode-license-toast.test.tsx`,
  `test/unit/health-severity.test.ts`, `test/unit/settings-health.test.tsx`, `test/unit/first-run-windows.test.ts`,
  `test/unit/first-run-concepts.test.tsx` and `test/e2e/first-run.spec.ts`, which uses the stand-in tools of
  `test/fixtures/first-run-tools/`.

## Getting started

### Behaviour

Getting started is a floating panel in the top right corner of the window, under the toolbar. While the window shows the Session
view, the panel stands lower: under the Session's header and the place of its find bar, so "Detailed", Interrupt and the ⌘F find
bar stay uncovered. It is about 320 px wide and as
tall as its content, up to 70 % of the window; only a smaller window makes its content scroll inside. It holds six steps that take
one Ticket of the Demo project from the Orchestrator through review to merge. It blocks nothing and is never a modal window.

**The panel's layer.** The panel stands above the Canvas, the Sessions and the sidebar, and below every dialog and menu: First run,
Add project, Connect, the folder browser, the Command palette, Settings and the menus all open over it. It has no backdrop and does
not hold the focus. A click outside its box reaches what is under it. Toasts keep out of the panel and of its pill: they stack below
it in the same column.

**Collapsed.** The button at the right of the panel's heading, with the tooltip "Collapse", leaves only a pill "Getting started ·
n/6" in the same corner, where n is the number of marked steps. A click on the pill expands the panel again. Collapsed or not is kept
in the app settings, so it outlives a restart and is the same in every window of the Machine. A pill is not hidden Getting started:
"Skip" hides both.

**New and existing user.** worfy decides this once, before the first window, and does not decide it again.

| User | Decided by | What they get |
|---|---|---|
| New | No Project in the list, not counting the Demo project | The panel shows by itself, and First run, if it was never closed, starts with the welcome page |
| Existing | A Project in the list, or a Project list that did not read and was set aside | The panel stays hidden, with no pill. One notice in the corner, "New: Getting started — a guided demo of worfy.", with "Open" and "Not now" |

The notice stays until the user answers or closes it. However it left, it does not come back in a later window or start. "Open"
shows the panel.

An existing user is offered the Assistant once in the same way, while the offer stands: one notice in the corner, "New:
Assistant, worfy’s own agent, tells you what waits across your Projects and why. It is off until you turn it on.", with "Meet
Assistant" and "Not now". "Not now" refuses the offer for good. "Meet Assistant" opens the Assistant's section, where the
offer stands with "Turn on and meet". Closed any other way, the notice does not come back, and the offer stays in the
section. A new user gets the offer on the page "Meet Assistant" of First run instead. Nothing is forced: the Assistant stays
off until the user turns it on.

**The steps.** A step marks itself when the fact is true, in any order, also when the work was done another way. The first
unmarked step is the current one, and only it has a button. A button is a shortcut, not a condition. A marked step shows a
check mark, with the time in a tooltip.

| Step | Marked when | Button |
|---|---|---|
| 1 Check your setup | A report of the checks has no failed row among those the demo needs (below). A warning does not count | "Open checks" |
| 2 Open the demo project | The Demo project exists and is in the list of Projects | "Create demo project" |
| 3 Meet the Orchestrator | A turn of the demo's Orchestrator ends | "Open the Orchestrator" |
| 4 Ship the ticket | The demo Ticket has passed Implementing | "Ship the ticket" |
| 5 See the review | The demo Ticket has passed Agent review | None |
| 6 Merge | The demo Ticket's status is `done` | None |

The checks that step 1 looks at are Sign-in, git, git identity, node, jq, Harness plugin, Plugin dependencies and Harness scripts.
Any report counts: at the start, "Check again", after an action, or in Settings → Health. git identity only warns, so step 1 can be
marked while "Create demo project" would still refuse for lack of a commit author.

Steps 3 and 4 make the demo the window's Project, open its Orchestrator and put a ready text in the input field: "What is planned
in this project?" and `/worfy:ship-ticket todo 01`. Nothing is sent: the user sends it. A text is not put over what the user has
already typed.

**The ring on the next thing to press.** While the panel is expanded, a ring of the accent colour with a soft pulse marks one
element: the current step's button; "Check again" of First run while step 1 is current and First run is open; the send button of
the demo Orchestrator's field while the text of step 3 or 4 lies in it, or the user's edit of it. Once that field sends anything,
there is no ring until the step is marked, so nothing asks for the turn a second time. An emptied field gives the ring back to the
step's button, which puts the text in again. A target that is not on screen, such as a send button in a closed Session view
or a disabled one, gives way to the step's button, which opens it again. While the demo is being created, in steps 5 and 6, on the
screen Done, on the pill and while the panel is hidden there is no ring. Nothing is dimmed or blocked, and the focus and the Tab
order stay as they are. With reduced motion the ring stands still. A screen reader hears the current step as before.

Removing the Demo project takes back steps 2 to 6. Apart from that a marked step stays: a later failed check does not take back
step 1. The steps go on being marked while the panel is hidden or collapsed, or the window shows another Project.

**Hints.** While Getting started shows, as the panel or as its pill, and the demo Ticket stands on a Stage with a hint, the hint is a line under the current step,
or under step 6 once all are marked and "Show steps" has brought the list back. Each hint is also a toast once, across windows and restarts. That toast belongs to the Demo project, so it shows only while that
Project is active.

| The demo Ticket | Hint |
|---|---|
| Queued, with step 3 marked and step 4 not | An Epic is a goal; a Ticket is one piece of work in it. Both are files in the project, under .scratch/. |
| Implementing | The Orchestrator started the work in its own worktree — a separate checkout, so main stays untouched. |
| Agent review | The reviewer started. It reads the change and runs the project's checks itself. |
| Implementing again after a failed review | The reviewer found a problem — this is the rework round. The Orchestrator fixes it on the same branch. |
| Gate & merge | Review passed. The Orchestrator runs the Gate — the project's full checks — and merges. |
| Done | Merged. The ticket is done. |

**A review that finds nothing.** The demo is made so that the review probably finds a problem, but this is not certain. When step 5
is marked and no rework round was seen, the step says "This time the review found nothing." and offers "Show an example". That opens
a recorded example in place: the reviewer's REJECTED with its finding, the Orchestrator's fix and the reviewer's VERIFIED.

**Done.** Once step 6 is marked, the panel shows "Done — the ticket is merged" in place of the steps, with "Connect your own
project" and "Remove the demo project". "Show steps" brings the list back until the panel is next mounted.

**The worfy Guide.** "worfy Guide" at the bottom of the panel, left of "Skip", under the steps and under Done alike, opens the
[worfy Guide](app-shell.md#worfy-guide). The panel stays as it was.

**Leaving and coming back.** "Skip" at the bottom hides the panel and leaves no pill, removes nothing and says where it comes back
from. The Command palette's "Getting started" shows the panel again at any time, expanded and with the focus on its heading, with or
without a Project.
"Connect your own project" under the steps is not part of the demo: "Connect…" opens the same "Add project" as "+" of Projects,
and so does "Connect your own project" of Done. Both work while the sidebar is collapsed, and leave it collapsed.
While Codex is in this build, the footer has the link "Use Codex too" between "worfy Guide" and "Skip", under the steps and under
Done alike. It is optional and not a step: nothing marks it, and the count `n/6` leaves it out. It opens Settings → Vendors, where
the sign-in is ([Vendors](vendors.md)). Leaving it alone changes nothing; the sign-in to Claude Code stays a check of step 1. It
adds no height to the panel, so the toasts still fit under the panel in the Session view.

#### Windows

The steps and texts are the same. Step 1 also looks at Windows version, Architecture, PowerShell and Git Bash.

#### On a Linked machine

The state belongs to the Machine it is on, and a Linked machine cannot read or change it. A window that shows a Linked machine still
shows the Getting started of its own Machine.

### How it works

**A view over facts.** Steps come from what happened, not from what was pressed: the checks, the list of Projects, the Sessions, and
the Stages and status of the Ticket. So a step done another way counts, and a review that ran while the window was elsewhere counts
too. Main writes no status of a Ticket: the Stages and the Harness's files stay the source
([ADR-0002](../adr/0002-worfy-is-a-view-over-the-workflow.md)). The state itself is worfy's own file `getting-started.json`
([ADR-0005](../adr/0005-worfy-own-state-inventory.md)).

**The user sends the messages.** The buttons of steps 3 and 4 only prepare the text, so the Orchestrator is seen as the Session that
does the work.

### Implementation

- `src/main/getting-started/state.ts` is the state file. Each write is one synchronous read, change and write, and nothing is kept in
  memory between calls, so several sources cannot drop each other's mark. Keys this build does not know are kept.
- `src/main/getting-started/progress.ts` marks the steps. Its `GettingStartedProgress` subscribes to the state, the Project list, all
  Session events and the Stages of the demo, whose subscription closes when the Project leaves the list. `firstRunPasses` holds the
  checks that step 1 looks at.
- `src/main/ipc/getting-started.ts` holds the handlers and `startGettingStarted`, which `src/main/index.ts` runs before the first
  window. That first read decides new or existing. The channels are in `src/shared/ipc/getting-started.ts`, all with the access mark
  `local`.
- `src/renderer/getting-started/GettingStartedPanel.tsx` is the panel and its pill, drawn into `<body>` at z-index 80 and mounted by
  `src/renderer/shell/AppShell.tsx`. Its root and the pill carry `data-toast-keep-out`, which the toasts' placement avoids. Collapsed
  is `sidebar.collapsed.GettingStartedSection` of the app settings, the key of the sidebar section the panel replaced.
  `src/renderer/getting-started/store.ts` holds main's snapshot in the window. The window marks no step: it changes the state only by
  asking main to show or hide Getting started (`section`), the notice, a hint shown, the
  cost, and creating or removing the demo. `src/renderer/getting-started/hints.ts` chooses the hint.
  `src/renderer/getting-started/notice.ts` is the notice. `src/renderer/getting-started/ReviewExample.tsx` and
  `src/renderer/getting-started/DoneScreen.tsx` are the recorded example and the screen Done. `src/renderer/session/pending-input.ts`
  holds the ready text and what became of it: offered, in the field, or sent.
- `src/renderer/getting-started/highlight.ts` chooses the ring's target. The panel puts `data-getting-started-ring` on the one
  element with that `data-getting-started-target`: its step buttons, "Check again" in `src/renderer/shell/FirstRunChecks.tsx` and
  the send button in `src/renderer/session/MessageInput.tsx`, which also names its Node. It looks again after each change of the
  state and of the page. `src/renderer/getting-started/highlight.css` draws the ring as an outline of the element itself.
- `WORFY_GETTING_STARTED_AUTO=0` keeps the panel hidden for a new user and reads the notice as shown, for the e2e tests.
- `WORFY_ASSISTANT_OFFER_AUTO=0` keeps the notice offering the Assistant to an existing user from showing by itself, for the
  e2e tests.
- Main tests: `test/contract/getting-started-state.test.ts`, `test/unit/getting-started-progress.test.ts`,
  `test/unit/getting-started-panel.test.tsx`, `test/unit/getting-started-hints.test.ts`, `test/unit/getting-started-notice.test.tsx`,
  `test/unit/getting-started-highlight.test.ts`, `test/e2e/getting-started.spec.ts`, `test/e2e/getting-started-entry.spec.ts`,
  `test/e2e/getting-started-hints.spec.ts`, `test/e2e/getting-started-done.spec.ts` and `test/e2e/getting-started-highlight.spec.ts`.
  `test/e2e/onboarding-codex.spec.ts` checks "Use Codex too", with Codex in the build and without it.
  `test/e2e/guide-entry-links.spec.ts` checks the links to the worfy Guide in the panel and in First run.

## Demo project

### Behaviour

The Demo project is a small todo CLI in a local git repository, with no GitHub. It has one Epic, `todo`, and one Ticket, `01`: add
`done <n>`, which marks a task done. Agents really work in it and use the user's Claude Code usage. worfy says so under step 2, with
no prices.

**Creating it.** "Create demo project" in step 2 asks nothing and spends no tokens. The step shows each stage as a line:

1. Creating the folder: `worfy-demo` in the home folder, or `worfy-demo-2`, `-3` and so on up to `-100` when the name is taken.
   The user does not choose the folder.
2. Writing the files.
3. Making the first commit, by the author git knows, with signing and the `pre-commit` and `commit-msg` hooks turned off for that
   one commit.
4. Connecting the project to the Harness, with its own Profile `worfy-demo`.
5. Adding the project to the list.
6. Opening the Orchestrator. The Project then becomes active. No message is sent. While a page of the Project on screen may
   hold unsaved changes, that one stays until "Leave with unsaved changes?" is answered ([Browser](browser.md)); after
   "Stay" the demo waits in the list.

**When it cannot be created.** The step shows "Could not create the demo project:" and the reason. The main reasons:

| Reason | What to do |
|---|---|
| The home folder is inside the system's temporary folder, which the system cleans | Nothing is created there, ever |
| git knows no commit author | Run the two `git config --global` commands in the message |
| git cannot be run | Install git |
| The name and the 99 folders after it are taken | Free one of the folders |
| The Harness cannot be run, or does not know `--no-qmd` | Check or update the Harness in the first-run checks |
| The Harness has a Profile named `worfy-demo` that this demo did not create | Remove or rename it. worfy leaves it as it is |
| The Gate registry still has the demo's entry, but its Profile is gone, because a removal was cut short | Take the entry with the profile `worfy-demo` out of `gate/config.json` in the Harness home, then try again |
| The Harness refuses the Project for another reason | The message gives the Harness's words |

A failure while creating undoes what this call made: the Project leaves the list, the previously active Project is active again
unless you opened a third one meanwhile, the Profile is removed and the folder is deleted. What could not be undone is named after "Not undone:". The checks of the author and the
home folder come first, so a refusal there creates nothing.

**When a demo has to leave the list.** The Project of a demo whose folder was deleted by hand, of one that was cut short and of
one that could not be created leaves the list, which closes its pages. When a page in it may hold unsaved changes, a native
dialog asks first: "Remove with unsaved changes?", with the Browsers it is about. "Stay" is the default and changes nothing:
the step says that the Project stays, and the next "Create demo project" asks again.

**When worfy was closed in the middle.** The next "Create demo project" puts it right:

- What a creation left is removed and the demo is created anew, when both worfy's own record and the Profile `worfy-demo` name the
  folder. The Profile, the row in the list and the folder go. The Project's folder in worfy's data folder stays, and the new demo
  takes it up. This asks nothing while the folder is exactly as worfy left it, its `.git` included, and no Session or Terminal works
  in it. Otherwise a native dialog asks "Create the demo project again?" and names the folder. It also names the git worktrees of the
  demo's repository in other folders: they stop working, and their files stay. "Cancel" is the default and changes nothing.
- A folder that no Profile names, because worfy was closed before step 4, stays, and the demo gets the next free name.
- A demo that lost its Profile, because its removal was cut short, is connected to the Harness again. Its folder stays as it is.

**When the demo is being removed.** "Create demo project" waits until the removal ends, and a removal waits for a creation.

**How it differs from another Project.** It is in Full mode, and a Ticket finishes locally: a green Gate full, then the branch is merged
into `main` of that repository. There are no PRs and no CI. Its Pipeline has five Stages: Queued, Implementing, Agent review, Gate &
merge and Done. Its review lenses are correctness and tests. qmd is not set up for it.

**What makes a rework round likely.** The check of a change and Gate fast run only the fast tests, which cover `add` and `list`. Gate
full runs every test, including a task that is already done and a number outside the list. The Ticket does not mention these cases.
Until the Ticket is done, the fast tests pass and the whole suite fails only in the tests of `done`.

**Cost.** Under step 2, while there is a demo, the switch "Demo agents" offers "Sonnet — a bit cheaper" and "Opus — a bit more
expensive". The demo starts on Sonnet with effort medium. Opus uses the model's default effort. The pick is saved for the demo's
Orchestrator and reaches a running Session from its next turn. If that Session refuses it, the switch says that the pick is saved for
the next start and that the running Session kept its settings. The switch changes only the demo.

**Removing it.** "Remove the demo project" is on the screen Done, so it is offered once step 6 is marked. "Remove project…" in the
context menu of the demo's row in Projects runs the same removal at any step. Nothing removes the demo by
itself: not Skip, not Done, not a restart. First worfy checks that the folder is the demo it made, and otherwise refuses with nothing
touched, before asking anything. The folder may not be the root of a disk, the home folder or a folder above it, or overlap worfy's
data folder. The Harness must also know it as `worfy-demo`, with that Profile tied to this folder alone. If worfy was closed during an
earlier removal, the Profile may be gone already: when there is no Profile `worfy-demo`, no other Project's Gate entry names the
folder, and the folder still holds the demo's repository with its Ticket, the removal goes on without step 2 below. It asks first, as
always. An entry of the demo that is still in the Gate registry stays there, and the next creation says what to do with it.

Then a native dialog asks "Remove the demo project?", names the folder and says that this cannot be undone. It also names the git
worktrees of the demo's repository in other folders. "Cancel" is the default and does nothing. After "Confirm":

1. The demo's Orchestrator stops and cannot open until the removal ends, and every Session and Terminal working inside the folder, or in
   a git worktree of the demo's repository elsewhere, is closed and waited for. The folder of such a worktree is not deleted: what
   you have there stays, without its repository.
2. The Profile goes, with its entries in the Gate registry and its runs. If this fails, nothing is deleted and the panel says why.
3. The Project leaves the list, and its folder in worfy's data folder is deleted.
4. Steps 2 to 6 are taken back. Step 1 stays.
5. The folder is deleted, with 5 tries at most and 1 s between them.

The toast "The demo project was removed." says that it worked. If something stays, the panel names it with the reason. Claude Code's
transcripts of the demo stay, since they are Claude Code's data. After a removal the list of steps is back, and step 2 can create a new
demo.

#### Windows

Creating and removing the demo run the same code on both systems. The temporary folder that is refused is `%TEMP%`. The Profile writes
its worktree commands with `/` separators and single quotes, for Git Bash.

#### On a Linked machine

The Demo project does not exist for a Linked machine. It is not in the list the Linked machine gets. A call that names it, by id or by
a path inside it, is refused with `<name> is local to this Machine`, and events that name it are not passed on, nor are the
notifications of its Sessions and Tickets. "Linked machines can work with my Projects" does not change this.

### How it works

**A template, not a draft.** Connecting another Project asks a Session to draft the Profile. The demo has its Profile ready in the
template, so nothing spends tokens until the user sends the first message.

**The files.** The template is code, not a build resource, so the packaging does not change for it:

```text
worfy-demo/
  package.json                          no dependencies; scripts test:fast and test
  bin/todo.js                           the CLI: add and list
  src/todo.js                           reads and writes todo.json in the current folder
  test/fast/todo.test.js                add and list
  test/full/cli.test.js                 the CLI as a user runs it, done and its edge cases included
  README.md
  .gitignore                            todo.json and .claude/worktrees/
  .scratch/todo/spec.md                 the Epic
  .scratch/todo/issues/01-done-command.md   the Ticket
```

**Marks without GitHub.** The agents' `review` mark is normally a commit status on GitHub, and this repository has no `origin`. In Full
mode with `workflow.finish` `local-green` and no `origin`, `bin/ticket mark` writes the marks file that Silent mode uses, and worfy reads
the Stages from it ([ADR-0045](../adr/0045-one-ticket-one-repository.md),
[ADR-0067](../adr/0067-pipeline-in-profile-and-sha-bound-agent-marks.md)). Both sides apply the same rule. The file is
`<Harness home>/runs/worfy-demo/marks/todo-01.json`.

**Sonnet or Opus for the whole demo.** The switch changes only the Orchestrator's picks. The Orchestrator does the work itself, and the
reviewer it starts inherits its model (`model: inherit`); the reviewer's effort comes from its own definition
([harness/agents/reviewer.md](../../harness/agents/reviewer.md)), since the demo's profile names no `agents`.

**A creation leaves a record before it can fail.** The Profile's name can be taken once, so a Profile that a cut creation left would
refuse every later one. worfy therefore writes the folder and a digest of its content into `getting-started.json` (`creatingDemo`)
before it connects the project, and the record `demo` takes its place at the end. The record alone deletes nothing: the Gate registry
must tie `worfy-demo` to the same folder. The digest covers `.git` too, so a commit, a stash, a hook or a file that git ignores makes
worfy ask; the index is compared by `git status`. The number of entries and their size are compared first, so the contents of a large
folder are not read when it is plain that something was added. A question too many is possible, a deletion without one is not. When worfy quits, a
`project-connect` of the demo still running is killed, and none is started.

**Every Profile of the demo differs.** Its rules end with the line "Connected at" and the time. A removal killed before the commit in the
Harness home leaves the old Profile committed there, and writing the same text again would give `project-connect` nothing to commit.

**Removal is proven first.** The removal deletes a folder that a file names, so it trusts the file only when the Harness agrees. The
Orchestrator is held closed because a window that opens meanwhile would otherwise start a Session in that folder. The record goes before
the folder, because the Stages watch the folder while the record names it, and a watched folder can be busy on Windows.

### Implementation

- `src/main/getting-started/demo-template.ts` holds the files and the Profile draft, including the Gate registry entry with the fast
  script `test:fast` and the full script `test`. It does no input or output.
- `src/main/getting-started/demo.ts` holds `createDemo`, its `DemoCreator` (one creation at a time, a second call gets the same answer),
  `DemoCostSwitch`, and `DemoQueue`, in which the creations and the removals run one after another. A record whose folder is there reopens that demo, unless neither the Harness nor the folder's content says it is
  the demo: then only the record is dropped. A record whose folder is gone is dropped, and its Profile is
  removed only while the Gate registry still ties it to that folder. `clearUnfinished` removes what a cut creation left. The Orchestrator opens with `CHEAPER_SETTINGS` before the Project
  becomes active, because the app opens the active Project's Orchestrator by itself and it would start on the default settings.
- `src/main/getting-started/remove.ts` holds `removeDemo`, `removeUnfinished`, `DemoRemover` and `protectedReason`. `keepClosed` of
  `src/main/agent/app-orchestrators.ts` holds the Orchestrator closed.
- `harness/bin/project-connect` connects with `--no-qmd` and removes with `--remove`. `harness/bin/ticket` writes the marks, and
  `marksInFile` of `src/main/workflow/stages.ts` reads the same rule.
- `localOnly` of `src/main/projects/store.ts` marks the Project. `src/main/link/caller.ts` and `src/main/link/ipc-adapter.ts` refuse the
  calls and drop the events.
- git, the Harness scripts, the Project list, the Orchestrators and the state come in through `DemoDeps`, `CostDeps` and `RemoveDeps`.
  `src/main/ipc/getting-started.ts` wires the app's. `src/renderer/getting-started/CostSwitch.tsx` is the switch.
- Main tests: `test/contract/getting-started-demo.test.ts`, `test/contract/getting-started-remove.test.ts`,
  `test/contract/getting-started-wiring.test.ts`, `test/contract/getting-started-cost.test.ts`, `test/contract/demo-template.test.ts`, which runs the template's own tests and the real
  `project-connect --check`, `test/unit/demo-template.test.ts`, `test/unit/getting-started-cost-switch.test.tsx` and
  `test/unit/link-caller-local-only.test.ts`.
