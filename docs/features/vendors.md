# Vendors

One Feature. A **Vendor** is the maker of the agent a [Session](sessions.md) runs on: Claude Code (Anthropic) or Codex
(OpenAI). This page covers how the user picks a Vendor and signs in to it, what a Codex Session offers and lacks, how the
Orchestrator, Subagents, Binding and the Harness work on Codex, and how worfy runs each agent behind one seam. The Session itself (states, queue, Resume, history) is on [Sessions](sessions.md),
the Limits panel on [Transcripts and usage](transcripts-and-usage.md). Terms are explained in [Concepts](concepts.md).

## Vendors

### Behaviour

**Two Vendors.** Claude Code is required: the first-run checks need its sign-in ([Onboarding](onboarding.md)). Codex is
optional. A user who never signs in to Codex sees no error anywhere, and a build without Codex works the same, with Codex
named absent in Settings → Vendors. worfy signs in to each Vendor only by its subscription: Codex by a ChatGPT account. An
API key is never asked for, and Codex signed in with an API key counts as not signed in.

**Picking the Vendor.** "New session" in the sidebar opens a list, "New session on", with every Vendor this build runs: the
Project's default Vendor first, marked `default`, then the others. A Vendor nobody is signed in to stays in the list,
inactive, and its tooltip gives the reason, `Sign in to Codex in Settings → Vendors`. A pick starts the Session on that
Vendor; Esc or a click outside closes the list. Each time the list opens, main checks the sign-in of every Vendor it has not
yet found signed in. A Linked machine on a build without the list starts the Session on its Project's default Vendor at
once. "New session" in the Command palette uses the default Vendor too. The default Vendor is "Default vendor" in
[Project settings](projects.md), and Claude Code while none is chosen. A Session that "Ship ticket" starts always runs on
Claude Code. One Project holds Sessions of both Vendors side by side.

**The Orchestrator and Autopilot on Codex.** The Project's Orchestrator runs on the default Vendor too, read at its next
start: "New Orchestrator Session", or the next start of worfy. It keeps that Vendor while it runs, and so does each new Session of
the Orchestrator that Autopilot starts for a Wave. A saved Session of the other Vendor is not resumed: a new one starts, and the old one stays
in the history ([Sessions, Orchestrator](sessions.md#behaviour)). Autopilot drives a Codex Orchestrator the way it drives a
Claude Code one, unattended, in the preset Full access. It weighs the budget by the Codex windows, waits for a used-up
Codex window to reset, and stops with `vendor-quota` when Codex refuses a turn while no window is used up. A run on Codex
is refused while the Harness's hooks are not approved in Codex's `/hooks`. The details are in
[Autopilot](autopilot.md#during-a-run).

**Signing in to a Vendor.** Settings → Vendors has one row per Vendor this build runs, Claude Code marked `required` and
Codex `optional`. A signed-in row shows `Signed in: <email> · <plan>`, as the first-run sign-in check does. A Vendor nobody
is signed in to has "Sign in to <Vendor>". For Codex, main starts the ChatGPT sign-in and opens its page in the browser;
the row says "Finish the sign-in in your browser…", offers "Cancel", and then shows the account the sign-in ended with. Pressed
again while that sign-in goes on, in Health check or after Settings was closed, the button opens the page of the same sign-in
once more. The address of the page is in no message and no log. A sign-in left open is cancelled after 10 minutes, and when
worfy quits. For Claude Code the row names the command to run in a terminal, one's own or a Terminal Node, `claude`, says where to get
Claude Code when the terminal does not know that command, and offers "Check again"; in
a window that shows a Linked machine it says that the Node must be of a Project of this Machine, whose sign-in the row
shows. A Vendor this build does not carry says `Codex is not part of this build of worfy.` and offers nothing. A check or a
sign-in that fails is a line in its row; nothing pops up. worfy keeps no tokens: each Vendor keeps its sign-in in its own home
folder.

**Vendor accounts in Settings → Vendors.** A Vendor with one account keeps the row above. A Vendor with two accounts or more
shows a list of them instead: the label, who the account was confirmed signed in as (`<email> · <organisation>`), and the
state of its folder's sign-in now — `Signed in · <plan>`, `Not signed in`, or `Signed in as another account: …` when the
folder holds a sign-in other than the confirmed one. Each account has "Sign in again", "Rename" and, for any but the first,
"Remove". A label typed in "Rename" and not saved is not lost: another section or a close of Settings asks first. "Sign in
again" opens a Terminal Node on the active Project's Canvas and types the command with the account's
folder in front of it, `CLAUDE_CONFIG_DIR='<folder>' claude` (Codex: `CODEX_HOME='<folder>' codex login`; in PowerShell
`$env:CODEX_HOME = '<folder>'; codex login`; the first account has no such variable), so a shell profile that sets the
variable itself does not win. The user signs in there and presses "Check again"; the Node goes when its shell ends.
The accounts are this Machine's. In a window that shows a Linked machine, "Sign in again" opens nothing and its row says to open
a Project of this Machine first.
"Remove" asks first and says the folder stays: worfy takes the
account off its list and never deletes the folder. When Projects use the account — their settings name it, see
[Projects](projects.md) — it names them and removes only on "Remove anyway". The second account of a Vendor binds every
Project of the Machine that names none to the Vendor's first account, so adding an account moves no Project. The flow
that adds an account is built — a label (and a label for the first account, `Default` by
default), then "New folder" (`~/.claude-<label>`, `~/.codex-<label>`) or "Use existing folder", the Terminal of the
sign-in, and `<label>: <email> · <organisation>` to confirm. What is typed in it is not lost either: until the account is
added, another section or a close of Settings asks first. But no button opens it yet: it appears once Sessions run in
an account's folder. "Copy settings from "<first label>"", on by default for a New folder, copies once CLAUDE.md,
settings.json without its status line, MCP servers, sign-in keys and the tokens and folder variables of its `env`,
skills, agents, commands and plugins (Codex: AGENTS.md, prompts, skills); never the sign-in, MCP servers, transcripts,
history or memory. When the copy fails, the new folder is removed, no account is added, and the error names a code, not
a path. A Codex folder worfy makes
starts with `mcp_oauth_credentials_store = "file"` in its config.toml. Nothing is written in an existing folder. These
channels are `local`: a Linked machine never adds, removes or signs in to an account of this Machine. Each account
folder gets its own sign-in row in Health check ([Onboarding](onboarding.md)), the Harness installed and updated in it
([Harness](harness.md)), and the guard's protection of `~/.claude` and `~/.codex` ([Auto-approval](auto-approval.md)).

**Vendor badge.** The Vendor shows as its name beside its logo, drawn in the text colour (Claude's starburst for Claude Code,
the OpenAI mark for Codex): on a live Session Node before its folder, short (`Claude`, `Codex`, the whole name in the
tooltip); in the Session view's header after the title; in the rail's first block, "Vendor"; in the Vendor list of "New
session". The Limits panel and the rows of "In transcripts" show the logo alone, with the name in the tooltip. The
Orchestrator has no badge. The agent's messages in the transcript are labelled with the Vendor's name, `claude` or `codex`;
the Orchestrator's stay `orch`.

**A Codex Session's chat.** It works as a Claude Code Session does ([Sessions](sessions.md)). A message sent during a turn
waits in the Session's queue and goes after the turn's result. Interrupt cancels the open approval requests and stops the
turn; right after `/compact`, before Codex has named its turn, it stops that turn as soon as it is named. The end of a turn leaves the approval of a Subagent's thread open: it ends with that thread's own turn. Closing, a crash and Resume behave as for Claude Code; Resume continues the same Codex thread. Codex's
thinking shows as the summary Codex gives of it. A turn ends when Codex says it completed, in any status, or reports
an error it does not retry; the Session is then idle. A turn waits for Codex's Stop hooks after the
answer, and under Codex the Harness's Stop hook runs the gate, which may take minutes: while a Stop hook runs, the
transcript shows a "Stop hook" row with a spinner after the answer. The exception is a Session in the main checkout of the
repository, not in a linked worktree, such as the Orchestrator: its Stop runs no gate and is only held while a red marker
of an earlier run is there; a Subagent's stop there still runs it. A hook run that ends silently takes its row away;
one that blocked, failed or said something stays, as a hook of Claude Code does.

Codex's web search and its look at an image file are calls in the chat too, a search with what it searched for or the page it
opened. A call Codex never ends, as of an MCP tool that an Interrupt cut off, ends with its turn and says `Cut off before it
had a result: it may or may not have run.` A command of a turn that completed may run on in the background and ends when
Codex says so. When Codex runs a turn on another model than the picked one, a notice tells it once for each such model, and the model picker's
tooltip and the usage of that turn name the model that answers; the next turn is on the picked one again. A notice tells too when it could not take a setting
of its own, and when it asked a question with a form, which worfy does not show: Codex goes on without the answer, and the
notice repeats the question. The plan Codex keeps of a turn is not shown.

**Model, effort and permissions of a Codex Session.** The three pickers under the input field offer what Codex offers.

- Model: the models the running Codex lists, first "Default (<model>)", the model Codex marks as its default. A change holds
  from the next turn on. On "Default" the picker's tooltip names the model Codex runs once a turn starts.
- Effort: the levels the picked model lists, lowest first. With no level picked the picker's tooltip names the level Codex
  runs at: the one it named when the Session started or resumed, if the model has it, else the model's default level from
  Codex's list. At a start the named level is `model_reasoning_effort` of the user's `config.toml`; at a resume it may be the
  level of the last turn. "Default" picked after a level goes back to the level shown before. After a resume with a level
  picked, "Default" is the model's default level.
- Permissions: three presets in Codex's words, with the description as the tooltip of each row.

| Preset | Description |
| ------ | ----------- |
| Read only | Codex reads files and asks before it edits a file or runs a command. |
| Auto | Codex edits files and runs commands in the project folder; it asks before anything outside it. |
| Full access | Codex edits any file and runs any command, with network access, without asking. With the Harness's hooks approved, its guard still refuses a write into the protected areas of the home folder, `.git/hooks/` or `.git/config`, a command that changes the settings of the OS and a downloaded script run by a shell ([Skills, agents and hooks](skills-agents-and-hooks.md)). |

A new Codex Session takes the saved choice in Codex's terms: Bypass permissions, the default, is Full access; Accept edits is
Auto; Ask before tools and Plan only are Read only. Every effort level of Claude Code is one of Codex's too, `max` included;
a level Codex has no name for becomes the model's default. The choice is saved per Node, as for Claude Code, and holds after a
restart of worfy and a Resume.

**Permission requests of a Codex Session.** Codex asks before a command, a file change or a call of an MCP tool (below), and the same card as for Claude
Code appears in the transcript, headed "Permission request". A command shows whole, with the folder it runs in, `in
<folder>`; a file change shows its files, one per line. A file the change also moves shows both paths whole, the old one,
an arrow and the new one; the files the change deletes stand once more under the list, `Deletes: <files>`. What the change
writes in a file is in the row of the call, above the card. The head of the card names the files the same way, and so does the journal of an unattended run
about a request it refused with Auto-approval off. A request for network access has a line with the host and the protocol,
`Network access to <host> (<protocol>)`, with a command or without one. A request to send input to a command that runs
already has the line `Input to a running command`, and its title says "Codex wants to send input to a running command".
Needs you, the notification and the Orchestrator's status block word these two the same way: `Input to a running command:
<text>`, and for network access without a command its line. A call of an MCP tool that worfy cannot name is `A tool of the
MCP server <server>` there. When Codex says why it asks for a command or a file change, its reason stands under the head, in
place of the title, and nowhere else on the card. Hidden characters, those of the reason too, are spelled out as `\uXXXX`, as on
every permission card ([Sessions](sessions.md)): a file name with a line break in it stays one line. The answers are Codex's,
in its order:

- Accept: this one request.
- Accept for this Session: this request and the same one again, until the Session ends. A command is the same when its
  text, its folder, its environment and its kind (a command, or input to a command that runs) are, and, when it asks for
  network access, the host and the protocol. A file change is the same when it names the same files, moves each renamed
  file to the same place, and asks for the same folder to write under for the rest of the Session, or none. When one of
  these differs, Codex's request opens a card again.
- Decline: refuses this request, and the turn goes on.
- Decline and stop the turn: refuses it and stops the turn.

A request whose command or files worfy cannot name offers no "Accept for this Session". A request for network access is one
of these: Codex sends it without a command and a folder. Interrupt, closing the Session and a crash cancel an open request.

**A call of an MCP tool.** On Read only and Auto Codex asks before it calls a tool of an MCP
server, unless the server marks the tool as safe (as only reading, for one): the tools of worfy (Canvas, Browser), of an
Integration and of the person's own servers alike. The card names the call `mcp__<server>__<tool>`, as its row in the transcript does, says
"Codex wants to call the tool <tool> of the MCP server <server>" and shows the arguments. When Codex words its question
another way, the card shows the question, and worfy takes the tool from the call that runs in the same thread; when that
does not tell either, the card names the server alone. The card, the Ask and the Orchestrator's status block spell out the hidden characters of
the names and of the question (`\u200B`), a line break too. On a Linked machine Masking reads the text before that, so a word right after such a character is
masked. The answers:

- Accept: this one call.
- Accept this tool for this Session, when Codex offers it and worfy knows the tool: this tool of this server, with any
  arguments. Codex keeps the answer itself, until its process ends, so after a Restart it asks again. An answer for good, which Codex would write into its
  config, is not offered.
- Decline: refuses the call, and the turn goes on. There is no "Decline and stop the turn" here, since Codex stops no turn
  for a refused MCP call.

A request of a Subagent ends with the turn of that Subagent, as its other requests do. An unattended Session answers by
[Auto-approval](auto-approval.md#during-a-run). With Auto-approval at All worfy accepts each request of any Codex Session
of the Project, for that one request ([Auto-approval](auto-approval.md#all)).

An MCP server can also ask the person for input itself, with a form to fill in or a page to open. worfy has no form for it: the
request is declined, and the Session says "The MCP server <server> asked for input, which worfy does not show here: the
request was declined."

The result of a file change in the transcript has a line per file: `add`, `update` or `delete` and its path, and for a moved
file both paths with an arrow between. The window spells the hidden characters of the paths out, as those of that server's
name: the event carries them as they came, so that Masking knows a word beside one before a Linked machine reads it. A line
break in a path is `\u{A}` in the event already, for a change is one line. A Codex Session that moves a file into a Card's folder
becomes the Session that last edited the Card, as one that writes a file there.

**Slash menu of a Codex Session.** "/" opens the same menu as for Claude Code. It lists two commands the app server of Codex
runs, `/compact` and `/review`, then the Codex skills that are enabled, each with its description. `/review` reviews the
uncommitted changes, or follows the instructions typed after it. `/compact` and `/review` run only between turns: sent
during one, they come back as a notice to send again once the turn ends. A review is a turn like any other: Interrupt stops it,
its text shows once, and a message sent meanwhile waits in the queue and starts the next turn. A message that starts with a skill's name calls
that skill. The last line of the menu, "Not every command is listed", is inactive; its tooltip says that the other Codex
commands work only in its own terminal.

**Subagents of a Codex Session.** Codex keeps each Subagent as a thread of its own, and worfy builds the Session's tree of
Subagents from those threads. They show on the Canvas and in the rail as Claude Code's do ([Sessions,
Subagent](sessions.md#subagent)), with the name and type the model gave them, the model, the first line of the thread's
preview and a status:

| Status | When |
| ------ | ---- |
| `running` | Codex reports the agent started, working again after a message, running or still starting, or there is no report and its thread is active |
| `done` | Codex reports it completed or shut down, or there is no report and its thread is not active |
| `interrupted` | Codex reports it interrupted, or a Subagent the Session started itself was still running when the Session's last turn was interrupted, or nothing says how it ended and it gave no sign since worfy started, or for 90 minutes |
| `error` | Codex reports it errored or not found, its spawn failed, or its thread ended in a system error |

The reports come from the thread of the agent that started it. For a Subagent that thread has no end of, worfy reads the
Subagent's own thread: when the last turn there completed, failed or was interrupted, the Subagent is `done`, `error` or
`interrupted`. A turn with no end recorded may still run, the Session's own turn too, and its Subagents with it. In a thread worfy started, one whose last sign is older than the
worfy that runs now is over, since its Codex ended with the worfy before. In any thread, one of a terminal too, a Subagent that
gives no sign for 90 minutes, nor does any it started, is given up as `interrupted`, as in the chat below. With a sign after that, it is `running` again when worfy next reads the tree.

The children Codex starts by itself (a review, a compaction, the memory consolidation, the guardian) are not shown, and
neither is anything under them. A Codex Subagent has no transcript worfy reads, so its Node opens none. While one of
them runs, worfy asks for the tree again every 5 seconds, and each ask starts a short-lived Codex process; two windows on
one Session share the asks. The thread of a Subagent that has ended is not read again until Codex says it changed. When Codex dies or does
not answer in the middle, the last tree stays; one thread it refuses to read, or gives in a form worfy cannot read, hides none of the others.

While the Session's turn runs, its Sequence shows a lane for each Subagent the Session itself started, and its transcript a row,
as for Claude Code and as the history shows them later. A Subagent that still works when the turn ends is a background task
of the Session: Autopilot, "Restart when idle", Close and Restart wait for it or ask about it. It is one until its own turn or
its thread ends, the Session's next turn is interrupted or the process of Codex ends; one that gives no sign for 90
minutes is given up, so an end Codex never sends holds nothing for ever. The others end with the turn. Codex starts no turn when such
a task ends, so Autopilot goes on at once, without the two minutes it gives Claude Code. In the Session's thread Codex records no end of a Subagent
that worked on after the turn, so the history shows it as running, and as stopped after a restart of worfy, though the
conversation goes on; its Node and its row in the rail show the end its own thread has. One the agent gives a new task works again in the same row and the same lane, and ends as that task does.

**Binding of a Codex Session.** A Codex Session binds to a Ticket by the same rules as a Claude Code Session
([Workflow, Binding](workflow.md#binding)). Its signals come from the commands of its Codex thread: the last
`ticket claim`, the folder of the last command (else the thread's own folder), and the branch checked out in that folder
now. An edit of a Ticket's file binds nothing, as for Claude Code. Skills and Subagents of a Codex Session give no
signal. The "ticket done" rule of the automatic Archive reaches a Codex Session the same way.

**The Harness in Codex.** The one installer of the Harness, the version popover's and First run's, also installs it into Codex
as a Codex plugin, and writes its three agents `worfy-implementer`, `worfy-reviewer` and `worfy-scout` into Codex's agents
folder. Codex keeps the hooks of a new or updated plugin off until the user approves them in `/hooks`, and the Codex line of
the version popover shows how. The install, the approval and how each guarantee of the workflow holds on Codex are on
[Harness](harness.md#in-codex).

**What a Codex Session does not have.** worfy emulates nothing a Vendor lacks. The capability `hooks` is off for Codex,
with the reason "worfy does not run hooks in Codex yet."; the Harness's hooks are run by Codex itself, once approved.
One-off requests — the Project profile draft, [Terminal AI](terminal.md), a Code story and a question about its lines —
run on Claude Code only: on a Codex Project a Code story does not start, nor does a question, and the progress bar shows
that reason. `@path` in the text of such a request stays text: Claude Code attaches no file to it
(`src/main/vendors/claude/attachments.ts`).

**Limits per Vendor.** The Limits panel of the toolbar has a section per Vendor: Claude Code's 5-hour and 7-day windows, and
while the user is signed in to Codex, the windows its plan reports, labelled by their length (`5h`, `weekly`), which the toolbar shortens (`weekly` shows as `7d`).
The separate quota Codex keeps for one model is not shown and changes none of these windows. The details
are in [Limits](transcripts-and-usage.md#limits).

**Codex Sessions on the Canvas.** The Codex threads of the Project, started in worfy or in a terminal, are in the Session
history as `worfy · Codex` or `terminal · Codex`. A thread started outside worfy that changed in the last 10 minutes gets a
read-only Node by itself, with its transcript read from Codex, and Resume continues it on a live Node. The details are in
[Sessions](sessions.md).

**GitHub in a Codex Session.** A Codex hook cannot set a Session's environment, so worfy puts `GH_TOKEN` of the
Profile's `github.account` into the environment of the Codex process. When that token cannot be had, for example because
gh has no login for that account or the Profile could not be read, the Session still starts. Its transcript opens with a notice that GitHub is not
available to the Session and why, followed by an "Open Health check" link; in a window on a Linked machine, "Open Health
check on <name>", a line that names that Machine, stands in its place. When gh has no login for the account, or GitHub
refused it, or the Profile could not be read, the GitHub access row of its Project fails in Health check at once and is checked again
there. For an unread Profile the row's advice goes by the cause, as that check gives it (see [Gate and GitHub](gate-and-github.md)). A gh that is
not installed or gave no answer in time leaves the row as it was. Neither the notice, the row nor the log holds a token.

**Codex sign-in in Health check.** Health check has a "Codex sign-in" row in its group Codex, always non-critical,
because Claude Code is the default Vendor and a Codex Session says itself what it lacks. Signed in, the row shows
`<email> · <plan>`. Signed out, it warns and offers "Sign in to Codex…", the same sign-in as in Settings → Vendors, whose page a
second press opens again; the checks run again once it is over. When `CODEX_HOME` names a folder that is not there, the row warns with its path. A Codex app-server that does not start or does not answer
makes the row "Couldn't check" instead of a failure. A build without Codex, or a Machine where Codex was never run (no Codex home folder), has
no row, so a user who never chose Codex gets no warning for it. The row never opens First run by itself.

**worfy's tools in Codex.** A Codex Session in a Project gets the same MCP servers as a Claude Code Session, `worfy-canvas`
(Canvas, and Cards with `worfy.ask`) and `worfy-browser`, over HTTP on `127.0.0.1` with a token of its own process. The
details are in [Cards](cards.md) and [Browser](browser.md). Codex waits up to 11 minutes for a call of a `worfy-canvas`
tool, not its default of 60 seconds, so `autopilot_start` and `profile_propose` can wait 10 minutes for the user. Codex
never asks about the call of `profile_propose`: the proposal itself is a permission request with Accept and Decline, the
same card as in a Claude Code Session. About the other canvas tools and the Browser Codex asks by the preset, as about any MCP tool ("A call of an MCP tool" above). The enabled Integrations of the Project come the same way,
each under its server name, with the Project's tools filter; the service's token stays in worfy
([MCP servers of a Session](mcp-servers.md#codex)).

**MCP servers in Codex.** A Codex Session has the same chip «MCP n/m» and popover as a Claude Code Session, with
Reconnect and Sign in. The user's own servers are shown as they are: the Profile's list is not applied to them in Codex,
so no row is "not allowed" and none offers Allow. There is no Turn off for this Session, since Codex cannot turn a server
off for one thread only, and opening the popover takes in no new server. The details are in
[MCP servers of a Session](mcp-servers.md#codex).

**Search.** "In transcripts" in the Command palette searches the Project's Codex threads together with Claude Code's
transcripts ([App shell](app-shell.md)).

**Getting started.** While Codex is in this build, the Getting started panel has the optional link "Use Codex too", which
opens Settings → Vendors ([Onboarding](onboarding.md)).

### How it works

- **One neutral model.** The rest of worfy speaks only worfy's types: the events of a Session (`AgentEvent`), the entries of
  a transcript, the Limits windows (`LimitWindow`) and the capabilities. Each Vendor's driver translates its agent into them.
  Why: a third Vendor is a new driver, not a change across the app ([ADR-0094](../adr/0094-vendor-seam.md)).
- **Capabilities, not names.** The interface never checks which Vendor a Session runs on. It reads the capabilities of the
  Session's Vendor: yes-or-no flags (Subagents, hooks, MCP in the app's process, the canvas tools, steer, resume, a list of
  past Sessions, a stable model change, a one-off request without tools, a complete slash menu, the Harness), where Limits
  come from, the permission presets and the effort levels. Every missing flag carries the reason a tooltip shows. A Session
  whose capabilities main cannot give is taken for a Claude Code Session, as a Node saved without a Vendor is.
- **A driver in parts.** Each Vendor's driver has the same parts, and `harnessHooks` is optional:

  | Part | What it gives | Claude Code | Codex |
  | ---- | ------------- | ----------- | ----- |
  | capabilities | Flags and lists | Static, with the models of a live Session | Static, with the models of a live Session |
  | session | Start and resume a Session | Agent SDK `query()` | `thread/start`, `thread/resume`, `turn/start` |
  | account | Who is signed in; the sign-in | `accountInfo()` | `account/read`, `account/login/start` |
  | limits | Limits windows | `rate_limit_event`, the status line, the usage request | `account/rateLimits/read`, `account/rateLimits/updated` |
  | history | Past Sessions and their transcripts | JSONL files in `~/.claude/projects` | `thread/list`, `thread/read` |
  | commands | The slash menu | `supportedCommands()` | `skills/list` and two built-in commands |
  | mcp | worfy's MCP servers | In the app's process | HTTP on `127.0.0.1` |
  | oneShot | A one-off request | `query()` | Refused |
  | harnessHooks | Whether the Vendor runs the Harness's hooks now | None: Claude Code runs a plugin's hooks without an approval | `hooks/list` |

- **Only the Claude Code driver imports the Agent SDK.** Nothing else in worfy imports it, so the SDK's messages never reach
  the Session layer or the renderer.
- **Codex runs as `codex app-server`.** worfy talks to it in JSON-RPC over stdin and stdout. Each Session has its own
  process. Every check of the account, poll of the Limits and read of the history starts a short-lived process of its own
  and closes it after the answer; these run in worfy's own empty folder, not in a Project. The handshake names the client
  `worfy` and asks for no experimental API, so worfy cannot lean on experimental methods: the server refuses them. Each
  incoming message is checked against the JSON Schema of the pinned Codex; one that fails becomes an `unknown` event and a
  line in the log, not a crash.
- **Codex's items become worfy's events.** Streamed text gives `delta`, a finished agent message `text`, a reasoning summary
  `thinking`. Commands, file changes, MCP tool calls, web searches and looks at an image give `tool_use` and `tool_result`; a
  call its turn left open gives a `tool_result` marked `cutOff`, and its late end nothing. The end of a turn gives `result`,
  token use gives `context`, and an approval request gives `permission_request` with the answers Codex takes: four for a
  command or a file change, up to three for a call of an MCP tool, which Codex sends as an elicitation (`mcpServer/elicitation/request`). The events of
  other threads of the process, a Subagent's, are not shown in the Session's transcript: only that Subagent's commands, file
  changes and MCP calls go out, as `tool_use` and `tool_result` under its thread's id, for its status line (Sessions,
  Subagent), and its start and end, as `subagent` events (`subagent-events.ts`). The tree of Subagents is read from the threads (`thread/list`, `thread/read`) in a short-lived process of its own. In a thread read back from the history,
  Codex's items about Subagents become `subagent` events, so the Session's history shows a row per Subagent, and a turn
  that failed or was interrupted gives its `result`, but not the last turn while its end is not recorded, unless worfy started the thread and it gave no sign since this worfy started (its `updatedAt` is no such sign: a resume may move it); the turn inside a `/review`, which Codex always records as interrupted, gives none.
- **The queue is worfy's.** A Codex Session queues messages in main as a Claude Code Session does. Codex's own queue is an
  experimental method. The driver can steer a running turn (`turn/steer`), but the Session hands it a message only between
  turns.
- **A pinned Codex.** worfy runs the Codex version it ships, never one the user installed: `@openai/codex` 0.166.0, an exact
  version in `package.json`. The protocol types and JSON Schema in the repository are generated by that version, and lint
  checks that they match it. Codex is Apache-2.0: its LICENSE and NOTICE go into the build's resources, in a folder `codex`.
- **Codex's home is the user's.** Codex keeps its sign-in and threads in `CODEX_HOME`, else `.codex` in the home folder.
  A `CODEX_HOME` set in a file of the login shell, such as `.zshrc`, counts however worfy was opened: the Sessions of the
  first account run in that folder, the same one `codex login` in a Terminal signs in to, and its account, its Limits, its
  settings and the Harness are read and written there. When the shell sets none, or gave no environment in time, worfy's own
  `CODEX_HOME` counts. The folder is taken once and stays the same until worfy starts again, also when the shell answers late.
  Until then the folder is a guess: the Orchestrator keeps a conversation Codex does not find there, and Resume and the empty
  transcript say that the shell did not answer and that worfy is to be started again.
  A relative path does not count, and `~` at the start is the home folder. A folder that is not there is named in the row
  "Codex sign-in" of Health check when that row is shown, and in worfy's log.
- **Conversations of another folder.** worfy moves no thread: those begun in `~/.codex` before `CODEX_HOME` named another
  folder stay there and are not in the list. Resume and the empty transcript of such a Session, and the Orchestrator that
  begins a new conversation instead, say "Codex looked in <folder>; older conversations are in ~/.codex". They are still
  there for `CODEX_HOME=~/.codex codex resume` in a Terminal, and in worfy when `CODEX_HOME` is taken out of the file of the
  shell and worfy starts again.
- **The folders worfy looks for.** worfy looks at `.codex` in the home folder and at `CODEX_HOME` of the login shell's environment, the one the Sessions get
  (`src/main/storage/vendor-homes.ts`), and only whether one of them exists: without any Codex counts as not signed in, and
  no Codex process starts for the account, the Limits or the history.

#### Windows

The binary is `codex.exe` from the package of the platform, x64 or arm64. The process starts without a shell. A thread's folder is compared with the Project root with either separator and in any case.

### Implementation

| What | Where |
| ---- | ----- |
| Vendor ids, labels, logos, the sign-in hint | `src/shared/vendors/vendor.ts` |
| Capabilities and Claude Code's | `src/shared/vendors/capabilities.ts` |
| The driver interface and its parts | `src/main/vendors/driver.ts`, `src/main/vendors/session.ts`, `src/main/vendors/account.ts`, `src/main/vendors/limits.ts`, `src/main/vendors/history.ts`, `src/main/vendors/commands.ts`, `src/main/vendors/mcp.ts`, `src/main/vendors/one-shot.ts`, `src/main/vendors/harness-hooks.ts` |
| The driver of a Vendor | `src/main/vendors/registry.ts` |
| The Claude Code driver | `src/main/vendors/claude/`; the translation of SDK messages `src/shared/vendors/claude/events.ts` |
| The Codex driver | `src/main/vendors/codex/index.ts`, one file per part: `capabilities.ts`, `session.ts`, `account.ts`, `limits.ts`, `history.ts`, `commands.ts`, `mcp.ts`, `one-shot.ts`, `harness-hooks.ts` |
| Codex process, JSON-RPC client, schema check | `src/main/vendors/codex/launch.ts`, `src/main/vendors/codex/app-server.ts`, `src/main/vendors/codex/rpc.ts`, `src/main/vendors/codex/schema.ts` |
| Codex items to events, approvals | `src/main/vendors/codex/items.ts`, `src/main/vendors/codex/approvals.ts` |
| The Codex sign-in row of Health check | `src/main/first-run/vendor-checks.ts` (tests: `test/contract/codex-account.test.ts`); a Session without GH_TOKEN: `test/contract/codex-session-gh-token.test.ts` |
| The pinned binary | `src/main/vendors/codex/binary.ts`, `electron-builder.yml`, `build/codex/` |
| Generated protocol types and schema | `src/main/vendors/codex/protocol/`, `scripts/codex-protocol.mjs` |
| The Vendor of a Session and "New session" | `src/main/agent/node-sessions.ts`, `src/main/agent/app-registry.ts` |
| Vendor picker and badge | `src/renderer/session/NewSessionVendor.tsx`, `src/renderer/session/VendorBadge.tsx`, `src/renderer/session/rail/VendorRail.tsx` |
| Settings → Vendors | `src/renderer/settings/VendorsSection.tsx`, `src/main/ipc/vendors.ts`, `src/shared/ipc/vendors.ts` |
| Vendor accounts: the list, the New folder and Copy settings, the sign-in read in an account's folder, the Terminal of a sign-in | `src/main/vendors/accounts-store.ts`, `src/main/vendors/account-folders.ts`, `src/main/vendors/account-sign-in.ts`, `src/main/vendors/claude/account-folder.ts`, `src/renderer/settings/sign-in-terminal.ts` (tests: `test/contract/vendor-account-folders.test.ts`, `test/contract/vendors-accounts-ipc.test.ts`, `test/unit/settings-vendor-accounts.test.tsx`, `test/e2e/vendor-accounts.spec.ts`) |
| Pickers, permission card and slash menu by capabilities | `src/renderer/session/useCapabilities.ts`, `src/renderer/session/composer/Pickers.tsx`, `src/renderer/session/PermissionCard.tsx`, `src/renderer/session/SlashMenu.tsx` |
| Codex Sessions of the Project | `src/main/vendors/codex/sessions-on-canvas.ts` |
| Subagents of a Codex Session | `src/main/vendors/codex/subagents.ts`, `src/main/vendors/codex/subagent-events.ts`, `src/main/ipc/claude-home.ts`, `src/renderer/claude-home/subagents.ts` |
| Binding signals of a Codex Session | `src/main/vendors/codex/binding.ts`, `src/main/ipc/bindings.ts`, `src/main/layout/archive.ts` |
| The Vendor of the Orchestrator, the refusal of a Codex run | `src/main/agent/app-orchestrators.ts`, `src/main/agent/orchestrator.ts`, `src/shared/ipc/orchestrator.ts` |
| The Harness in Codex | `src/main/harness/codex-install.ts`, `src/main/harness/codex-agents.ts`, `src/renderer/harness/CodexHooksStep.tsx` |

**Data flow.** "New session" with a Vendor goes to main, which checks the sign-in through the Vendor's account part and
starts the Session on its driver. The Session takes `AgentEvent`s from the driver's SessionHandle, whatever the Vendor, and
sends them to every window. The renderer asks `agent.capabilities` for the Session's capabilities and draws the pickers, the
permission card and the slash menu from them.

**The fake Codex.** Tests never start the real Codex, never sign in and never read the developer's `~/.codex`. Under
`WORFY_CODEX=fake` the driver starts `test/fixtures/codex-app-server/fake-app-server.mjs` instead of the binary: under
worfy's own executable in a development run, under `node` of the PATH in the packaged app, whose RunAsNode fuse is off
(`scriptRunner` of `src/main/program.ts`). The fake plays a script of `test/fixtures/codex-scripts/` step by step: `WORFY_CODEX_SCRIPT` names
it (`turn` by default), `WORFY_CODEX_LOG` is the file where the fake writes worfy's requests, and `WORFY_CODEX_HOME` keeps
its threads. The fake also runs the hooks of a plugin installed in its `CODEX_HOME` by the rules of the pinned Codex
(`test/fixtures/codex-app-server/hook-runner.mjs`): a hook runs only once it is approved with the right hashes,
`PreToolUse` can deny a tool, `Stop` and `SubagentStop` can hold a turn, and `SessionEnd` gets 3 s at most. It answers
`hooks/list` from that plugin. It keeps a thread's sandbox: `read-only` refuses a file change and a command that writes,
and no sandbox lets a file change reach outside the thread's folder. `WORFY_CODEX=absent` stands for a build without Codex. Under vitest the real binary refuses to start even
without `WORFY_CODEX`. `test/setup-contract.ts` and `test/e2e/launch-env.ts` set `WORFY_CODEX=fake` and a `CODEX_HOME` in a
temporary folder for every run.

**The compatibility suite.** `test/contract/codex-compat.test.ts` ties the tests to the pinned Codex. The recordings of the
live app-server in `test/fixtures/codex-messages/` must be of the pinned version, every recorded message must pass its JSON
Schema, and every step of the fake's scripts must have a kind, key paths and types the recordings have, or an exception that
names why. The owner takes the recordings with `scripts/codex-capture.mjs --use-my-login`, which runs the pinned Codex with
a `CODEX_HOME` in a temporary folder; it refuses without that flag and under CI.

**Main tests.**

- The seam: `test/contract/vendor-sdk-imports.test.ts` (only the Claude Code driver imports the SDK),
  `test/contract/vendor-imports.test.ts`, `test/unit/vendor-driver-types.test.ts`, `test/contract/session-vendor-parts.test.ts`.
- The Codex driver: `test/unit/codex-capabilities.test.ts`, `test/unit/codex-items.test.ts`, `test/unit/codex-rpc.test.ts`,
  `test/unit/codex-binary.test.ts`, `test/unit/codex-in-build.test.ts`, `test/unit/codex-protocol.test.ts`,
  `test/unit/codex-limits.test.ts`, `test/unit/codex-history.test.ts`, `test/contract/codex-app-server.test.ts`,
  `test/contract/codex-session.test.ts`, `test/contract/codex-account.test.ts`, `test/contract/codex-history.test.ts`,
  `test/contract/codex-session-limits.test.ts`, `test/contract/codex-session-mcp.test.ts`, `test/contract/codex-fake.test.ts`,
  `test/contract/codex-fake-hooks.test.ts` (the fake's hooks and sandbox).
- Subagents and Binding: `test/contract/codex-subagents.test.ts`, `test/unit/subagent-trees.test.tsx`,
  `test/e2e/codex-subagents.spec.ts`, `test/contract/codex-binding.test.ts`.
- The Orchestrator and the Harness on Codex: `test/contract/codex-orchestrator.test.ts`,
  `test/contract/app-orchestrators.test.ts`, `test/contract/codex-harness-hooks.test.ts`,
  `test/contract/harness-codex-install.test.ts`, `test/contract/codex-parity.test.ts`, `test/e2e/codex-hooks-step.spec.ts`.
- The interface: `test/contract/sessions-vendor.test.ts`, `test/contract/vendors-ipc.test.ts`,
  `test/unit/settings-vendors.test.tsx`, `test/unit/vendor-badge.test.tsx`, `test/unit/permission-card.test.tsx`,
  `test/e2e/vendor-picker.spec.ts`, `test/e2e/codex-session.spec.ts` (presets, the slash menu and an approval on the fake),
  `test/e2e/onboarding-codex.spec.ts`, `test/e2e/limits-vendors.spec.ts`, `test/e2e/codex-sessions-on-canvas.spec.ts`,
  `test/e2e/codex-transcript-search.spec.ts`.
