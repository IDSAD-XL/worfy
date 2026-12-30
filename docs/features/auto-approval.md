# Auto-approval

How worfy answers a permission request of the agent of an [Autopilot](autopilot.md) run: the modes Off, Shadow and On,
the approval policy, a request parked for the owner and where to see the decisions; and the mode All, which says yes to
every permission request in every Session of the Project. New to the terms: start with [Concepts](concepts.md).

## Auto-approval

### Behaviour

#### The mode and the approval policy

Auto-approval decides what worfy answers when the agent of a run asks for a permission. It is set per Project on the
Machine of the Project, in the Orchestrator's Modes menu ([Orchestrator modes](orchestrator-modes.md)), and is Off until set. The mode is
kept in worfy's own `app-settings.json`, not in the Profile, which the agent could change itself. While worfy runs with
a debugging port or the Node inspector open, Off applies whatever is saved. A run reads the mode at each request. Off,
Shadow and On act only in a Session without a person; All acts in every Session of the Project ([below](#all)).

| Mode | What the agent gets | What the journal gets |
|---|---|---|
| Off | The refusal of an unattended Session, as without Auto-approval. The policy is not asked. | `refused-dialog` |
| Shadow | The same refusal as at Off: no hint, no park. | `auto-approval` with what the policy would have done: `would-allow`, `would-deny`, `would-park`, or `hard-deny`. |
| On | The policy's decision (below). | `auto-approval` with `allow`, `deny`, `park` or `hard-deny`; a park also gets `park-answered` or `park-expired` when it ends. |
| All | Yes. The policy is not asked; a question or a plan is answered as at On. | `auto-approval` with the mode `all`: `allow` and the rule `mode-all` for a permission request, the policy's outcome and rule for a question or a plan. |

The approval policy judges each request in a fixed order and gives one outcome with the rule that decided it:

- **deny with a hint**: the agent can rewrite the request. A question with answer options is always this ("decide by
  the rules of the Project, or write the question into the owner questions of the Ticket"); so is a command the
  policy cannot read in full (a command substitution in a target, `eval`, a loop over a variable target, a variable with
  no known value), a symbolic link on the path, a delete of a whole root, and a write to git's config, hooks or
  attributes. What the policy did not read it never allows. The hint is fixed text of the rule, never a piece of the
  request.
- **allow**: every target is inside the roots of the run — the worktrees of the Tickets of the current Wave, the
  Project's `.scratch`, the run's own temporary folder and the Session's scratchpad — and an allow rule passes every
  action: file programs inside the roots without the network, an `sh`/`bash`/`zsh -c` script whose every action another
  rule passes, git in a worktree of the Wave without push and without deleting a branch, and Edit, Write, MultiEdit,
  NotebookEdit (Claude Code) or a file change (Codex) inside the roots. A push is never allowed.
- **park**: parsed, but only a person can decide, such as a push or a tool the policy does not know. The request waits
  on the Orchestrator's Session for at most 60 minutes, as described under [During a run](#during-a-run).
- **hard deny**: refused at Shadow and On, and no answer lifts it. The secrets and settings of the home folder
  (`~/.claude`, `~/.codex`, `~/.ssh`, `~/.gnupg`, `~/.config/gh`, `~/.gitconfig`, `~/.config/git`, `~/.npmrc`, the shell
  rc files, `~/Library`), the folders of the [Vendor accounts](vendors.md) and the Claude Code and Codex folders the
  Session runs with (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`), with the same `projects/*/memory` and `plans` open as in
  `~/.claude`, and `%APPDATA%` and worfy's data folder (except the run's own temporary folder), to write,
  delete or read; writing into the Harness home, but for the default Workflow folder of a Silent mode Project in it
  (`projects/<name>/workflow/`: a write there goes to the person, as in a Workflow folder chosen elsewhere), the folders of
  other live Sessions and other worktrees; programs that
  change the system or app settings (`sudo`, `launchctl`, `security`, `crontab`, `defaults write` and the like);
  `chmod` and `chown` outside the roots; a force push, a push that deletes, a push to the default branch or a branch of
  another worktree, and deleting, checking out or committing on such a branch; running what was downloaded
  (`curl … | sh`); sending a file from outside the roots.

Paths are compared by their names. On macOS a letter with a mark (`é`, `й`) is one name whether it is written as one
character or as a letter and its mark, because the disk may keep the one form while git, the Profile or the agent gives
the other: a Project with such a letter in its path, in `~/Library/CloudStorage` too, has its `.scratch` and worktrees
as roots, and a hard deny holds in both forms. The guard hook compares paths the same way. On Linux and Windows the two
forms are two folders.

Of a command the policy judges the program it runs, not every word: the program itself, the one behind the wrappers the
guard hook knows (`env`, `nohup`, `xargs`, `timeout`, `command` and so on, with their options), and the commands in the
script of a shell's `-c`, of PowerShell's `-Command` and `-EncodedCommand` and of `cmd /c`. So `env sudo true`,
`nohup networksetup …` and `xargs sudo` are refused. The words after `env` are read by its own rules, the text of `-S`
too (`env A-B=x sudo true`, `env -S "sudo true"`); a command whose words after `env` cannot be read waits for the owner. And
`gh issue edit 12 --add-label security` or `grep -rn sudo docs` is an ordinary command, which waits for the owner (park;
in a [Schedule](schedules.md) a question). A download is refused only when a shell or an interpreter gets it, directly,
behind a wrapper or further down the pipe (`curl … | sh`, `curl … | env python3`, `curl … | tee x | bash`);
`curl … | jq .name` waits for the owner, and `git push` is no download.

Where to see the decisions: Run history lists them in its Auto-approval block, with the counters and, in Shadow, the
Project's Shadow decisions so far ([Flight Recorder](flight-recorder.md#the-auto-approval-block)). When the run is over
the Orchestrator's chat gets one line, `Auto-approval: allowed 3, denied 1, parked 0` or `Shadow: would allow 2, would
deny 1, would park 0`. A switch from Shadow to On is the owner's: worfy never changes the mode itself.

#### All

All answers yes to every permission request of every Session of the Project on this Machine: the Sessions you started and
their Subagents, an Autopilot run and [Schedules](schedules.md), on Claude Code and on Codex. A Session belongs to the
Project whose folder it works in, a worktree of it included. The mode is read at each request, so a switch counts from
the next one; a mode that cannot be read counts as Off. It is for an owner who takes the responsibility: the approval
policy is not asked, so neither its hard deny nor its park holds here.

- **What gets a yes:** every request a Vendor would otherwise show as a permission card or, in a run, refuse. On Claude
  Code: a command, a write, a call of an Integration's tool, a question of the guard hook in a Session with a person, and
  the write of a Schedule to GitHub. On Codex: its approval of a command, of a file change (one with a `grantRoot` too, by
  which Codex may write under that folder until the Session ends) and of a call of an MCP tool, and its request for more
  permissions of the sandbox, which is granted until the turn ends; in the other modes worfy answers that last one with an
  error. In Claude Code's Plan only mode a request to write is a permission as well and gets a yes; the plan itself waits
  for you.
- **A Product Session too:** its write outside its folder, which asks in every permission mode otherwise, gets a yes, for
  this one write. That chat draws no tool calls, so it gets a line of its own with the tool, the path and the mark
  `auto-approved` ([Product Session](product-session.md)).
- **One request at a time.** Each yes covers one request. Nothing goes to the Always allow list, no rule is written to the
  Vendor's settings, and "accept for this Session" is never the answer. After a switch to another mode the next request is
  asked again.
- **What stays with you:** a question with answer options, a plan to approve, a proposed Profile change, a Card's question,
  the Start Autopilot window an agent opens and the input an MCP server asks for. These are choices, not permissions. In a Session without a person they are answered
  as at On.
- **What stays refused:** what a hook refuses, since that is no request: the guard's refusals, a push of a scheduled run on
  Codex, a merge past `land`. See [the hard deny without a request](#how-it-works).
- **Turning it on** asks once in the Modes menu ([Orchestrator modes](orchestrator-modes.md#auto-approval)), and then
  answers yes to the permission cards open now in the Project's Sessions, a parked request of a run too. Questions and
  plans stay open. So does the parked file change of Codex with a `grantRoot`, whose card has no Accept: the agent asks
  again.
- **Where to see it:** the call has the mark `auto-approved` in the transcript, on the line of icons of Compact and on a
  Subagent's row with the number of its calls. A few requests of Codex get the yes but no
  mark. One is its request for more permissions of the sandbox: the transcript has no call for it. Of the others the
  request does not say which call it is about. Of a call of an MCP tool worfy takes the one running call
  with that server, tool and arguments: two alike at once stay without the mark, as does one worfy did not see start. So
  does a request for network access that Codex sends without its command. Only the open window keeps the marks, and nothing saves them: a window that
  was closed and opened again, or reloaded, has none for the calls before, and a Schedule that ran with no window open
  leaves none. A transcript read from its file has none either. A run also writes the journal line of the table above,
  counts it in Run history, and adds `Auto-approval All: allowed 5` to the line at the end; what the policy refused or
  parked, a question or a plan, is named there only when there was some: `Auto-approval All: allowed 5, denied 2`. A
  Schedule has no such journal.

The agent cannot turn All on: the mode is not in the Profile, and no tool of worfy, no Card and no Schedule writes it.
The chat of the Assistant can only propose it: a card with the text of that question, and your Accept
([Assistant](assistant.md)). A
worfy older than this mode reads it as Off for that Project and keeps the other settings; it skips such a journal line. A
window of an older worfy on a Linked machine shows the mode as not available. This
window cannot turn All on there: the toast says that worfy on that Machine does not know the mode yet and needs an update.

#### During a run

While a run goes on:

- On either Vendor the Project's Auto-approval mode changes what happens to a permission request; it is read
  at each request, so a switch counts from the next one. Off: the refusal of an unattended Session, as in
  [Autopilot, During a run](autopilot.md#during-a-run). Shadow: the approval policy judges the request,
  the journal gets an `auto-approval` line with what it would have done (`would-allow`, `would-deny`, `would-park`) and
  the rule, and the model still gets the refusal of Off. On: the policy's decision is the answer — an allowed request
  runs, a denied one is refused with the rule's hint, and a hard deny is always refused. A request only a person can
  decide is parked: it opens on the Orchestrator's Session as a permission card that names the rule and the paths, with
  Allow and Deny but no Always allow, so one answer covers that one request. During the Orchestrator's own turn the
  Session shows that it needs permission; a background task's parked request leaves an idle Session idle. The end of the
  turn does not end the park of a Subagent in the background: it waits on for its 60 minutes, through the next turns too,
  unless that Subagent ends first ([Sessions](sessions.md), "A request of a Subagent in the background"). It does not hold
  off the stop of a hung turn (`turn-hung`, [Autopilot faults](autopilot-faults.md)), and that stop ends the park. A
  notification "Parked: `<tool>` in `<folder name>`" goes out, and the other Subagents go on. The owner's answer is
  the answer to the agent; with no answer in 60 minutes, or when the run stops, the request is refused with a hint, and
  while the run is stopping a request is not parked but refused at once. A parked request keeps its background task
  from counting as stalled. The journal gets `park` when it is parked, then `park-answered` or `park-expired`.
  An Allow whose command worfy could not start ([Sessions](sessions.md#session)) is `park-answered` with that as its reason.
  When the run is over, the Orchestrator's chat gets one line that counts the run's decisions. It comes at the stop when
  nothing is left running, and also when the run gives the Orchestrator back to a person with its turn or background
  tasks still running ([after any other stop](autopilot-faults.md#after-any-other-stop)): their later requests go to the person, not to the
  policy. After Stop autopilot with a turn or tasks still running, and when the give-back could not change the Session,
  the line comes once the run's turn and background tasks have ended and the Orchestrator is back, the app quits, or the
  next run takes the Session over. A request of those tasks after such a stop is judged by the run's policy and
  journaled as during the run, and the line counts it; once the next run has opened its own policy, the requests are
  judged by that policy and belong to the next run. The line reads `Auto-approval: allowed 3,
  denied 1, parked 0` for On, `Shadow: would allow 2, would deny 1, would park 0` for Shadow, with `hard-denied N` added
  when there was a hard deny, and both, On first, when the mode was switched during the run. The end of a park is not
  counted again. A run with no decision gets no line. Run history lists the decisions
  ([Flight Recorder](flight-recorder.md#the-auto-approval-block)).
  On a Codex Orchestrator the request is Codex's approval of a command, a file
  change or a call of an MCP tool, and the answer is `accept` or `decline`: Codex's answer carries no text, so the rule's hint reaches only the
  journal. A command is judged in the folder Codex names for it. Codex wraps each command in the login shell
  (`/bin/zsh -lc '<script>'`). A wrapper of `zsh`, `bash` or `sh` — by name or from `/bin`, `/usr/bin`,
  `/usr/local/bin` or `/opt/homebrew/bin` — with `-lc` or `-c` and one quoted script word with nothing after it
  (single-quoted, or double-quoted with every `$` and backquote escaped) is judged as `<shell> -c '<script>'` (the
  login profile is the owner's own and outside every root); any other wrapper is not approved. Codex's `shell_environment_policy` may leave variables out of a command's shell. worfy pins the home
  folder and the run's variables (`TMPDIR` and its git environment) in every command's shell of the thread
  (`shell_environment_policy.set`), but Codex applies the owner's `include_only` after these pins, so it may still drop
  any of them. When a Codex request is judged, no variable has a known value: a command that uses one — `TMPDIR`,
  `HOME`, `USERPROFILE` or a secret included — or makes a folder with `mktemp -d` outside macOS is not approved, and no
  value of one reaches the journal. A `~` at the start of a word is still judged as the `HOME` the app-server started
  with, while bash, zsh and Git Bash with `HOME` dropped take the home folder from the user database: the two are
  assumed to be the same folder (on Windows with a custom `HOME`, such as `D:\home`, they may differ). Git on Codex is judged as git without the run's git environment,
  so the policy approves no git command there and parks the ones it would allow on Claude Code. A file change is
  judged by each path it writes, the new path of a rename and its `grantRoot` included. A request with a `grantRoot`
  (writes under a folder for the rest of the Session) is never accepted by the policy, input to a running command and
  a request for network access are parked, and no answer is ever "accept for this Session". A parked Codex request
  waits on the card as Claude Code's does, with Accept, Decline and "Decline and stop the turn"; the card also shows
  Codex's reason and, for network access, the host. A parked file change with a `grantRoot` offers no Accept, since
  Codex would take it as writes under that folder until the Session ends: the agent can ask again for each file. The
  owner's pick is Codex's answer, and a park that ends without one is declined. Codex's request to approve
  a call of an MCP tool ([Vendors](vendors.md)) is answered the same way: declined in Off and Shadow; in On parked
  with the rule `unknown-tool`, since the policy knows no MCP tool, on Claude Code either, with Accept and Decline. In a
  scheduled run a call of an Integration's tool that Codex asks about is refused at once instead, with the rule
  `scheduled-write`. Today Codex does not ask: a run without a person has Full access, where Codex makes the call without a
  request, so this refusal keeps no Integration out of a run. Its switch "Available to Autopilot" does: a Session without a
  person gets no Integration that has it off. The journal names the tool, never its arguments. A request Codex withdraws, or one
  Interrupt cancels, while it is being judged gets no journal line on Codex
  and is not parked; on Claude Code each judged request gets one. An unattended Codex runs in Full access, so it
  asks nothing for now. Each request is judged in the environment the agent's process started with: its
  whole shell environment, so `CDPATH`, `BASH_ENV`, `ZDOTDIR`, `ENV`, `IFS` or a `GIT_` variable there makes a command
  it changes not approved. Git is read again at each request that writes a file or runs git, in the Project's root and,
  when a worktree may have config of its own (`git config --worktree`, an `includeIf`), in the checkout each git
  command runs in and in each worktree of the Wave: a hook or a program the agent put into the git config since is
  seen; where the refs are kept in reftable, the default branch is read from git as well. When git lists the config
  but will not name the git folders (a path key with no value, such as `core.excludesFile`), they are read from the
  `.git` folder or file and its `commondir`, and only when git listed that repository's config; otherwise the facts
  count as unknown and no write or git command is approved. Writing a config file the
  environment names (`GIT_CONFIG_GLOBAL`, `GIT_CONFIG_SYSTEM`, `XDG_CONFIG_HOME/git/config`), even an empty one, is
  never approved, as writing `.git/config`. A request that only reads, and runs no git, reads no git. Git in a worktree
  whose `.git` file or `commondir`
  names a git folder other than the Project's, or cannot be read, is judged as git whose hooks are not known: a command
  a hook or the config could change is not approved. Writing a config file git reads — one an
  `include.path` or `includeIf` names too, also before it exists — is never approved, as writing `.git/config`.
- In Shadow, On and All the run's agent (Claude Code, or Codex's app-server) starts with the run's own temporary folder as `TMPDIR`
  (`<data folder>/autopilot-tmp/<run>`) and a git environment: `GIT_CONFIG_PARAMETERS` turns off the owner's
  `log.showSignature` and `format.pretty` and keeps git from opening a bare repository above the folder, and
  `GIT_NO_LAZY_FETCH=1` keeps a partial clone from fetching through `core.sshCommand` while the repository has hooks or
  programs in its config. This does not stop hooks or filters themselves: while there are any, the policy approves git
  only for reading refs and objects. An agent whose process started without that environment (in Off, or before the
  repository got a hook) gets no git approved. On macOS `mktemp -d` ignores `TMPDIR`, so a folder it makes is outside
  every root; `mkdir -p "$TMPDIR/<name>"` is approved (not on Codex, where no variable has a known value), and the hint of a refusal in the home folder names it. In Off
  the agent starts as before, with neither. The folder is removed when the run ends; a run that could not start its
  policy has none. A Session another run took over keeps its folder, as does a crash or a quit;
  such folders go the next time worfy starts.

### How it works

The policy sees only the requests the agent asks. In `bypassPermissions` Claude Code runs most commands without asking,
so Auto-approval makes a run no less safe than `bypassPermissions` is: it only says yes to part of what used to get no.
All is the owner's step beyond that, an Amendment of 2026-12-26 to the same ADR: the mode is read on the Session's gate,
the one place every permission request of either Vendor passes, before the policy or a card.
The decision and its reasons are recorded in [ADR-0098](../adr/0098-approval-policy.md).

**The hard deny holds without a request too.** The guard hook of the Harness, which Claude Code and Codex run on every
tool call in any permission mode, refuses a write or a removal in the same areas, by the same ids: the secrets and
settings of the home folder, `%APPDATA%`, worfy's data folder and the Harness home, and also a direct write into
`.git/hooks/` or `.git/config`, a command that changes the settings of the OS and a downloaded script run by a shell. So
these hold in `bypassPermissions` and in Codex's Full access, where the policy sees no request
([ADR-0115](../adr/0115-harness-guarantees-in-hook-and-land.md)). Who is stopped how:

| Session | A write into a protected area |
|---|---|
| No person at it: an Autopilot run, any unattended Session worfy starts (`WORFY_UNATTENDED=1`) | Refused |
| Any Codex Session, a manual one too | Refused: Codex takes no question from a hook |
| A manual Claude Code Session, in worfy or in a terminal | Claude Code asks the person, even in `bypassPermissions`; in worfy at Auto-approval All worfy says yes |

Four things differ from the policy. The guard does not refuse reads, since agents read the rules of the Harness; the
policy still refuses a read of a secret where it sees the request. Claude Code's memory and plans, the Card folders and
the Session's own `TMPDIR` stay open to the guard, and so does the default Workflow folder of a Silent mode Project. The policy is stricter with a download: it refuses any interpreter
that gets one (`curl … | python3 -c '…'`), knows a few more of them (`tcsh`, `lua`, `osascript`), reads what `find -exec`
runs, and takes a read behind a wrapper (`env schtasks /query`) for a change; the guard lets these go on. And the rules
that depend on the roots of a run (`chmod` outside them, sending a file from outside them, other Sessions and worktrees)
stay with the policy, which knows the roots. A command its parser does not judge (`A=1 sudo …`, `if …; then sudo …`) the
policy refuses with a hint, where the guard names the rule. Of PowerShell the guard reads only what `-Command` or
`-EncodedCommand` gives, the policy also a command without either. A backslash inside a word of a script (`s\udo`) hides the
program from the policy, not from the guard. A contract test keeps the two lists equal, and the way both find the program
of a command, with a row for each of these differences. The guard reads a command by its words: a script that writes a
file itself passes it. The full list is on [Hooks](skills-agents-and-hooks.md#hooks).

### Implementation

#### Modules

The modules of the Auto-approval item of the Modes menu are listed on the [Orchestrator modes](orchestrator-modes.md#modules) page,
and those of the counters of a run's decisions on the [Flight Recorder](flight-recorder.md#modules) page.

#### Tests

| Test | Covers |
|---|---|
| `test/unit/auto-approve-shell.test.ts` | The parser of a shell command for Auto-approval: the examples of the spec, each construct outside the grammar, words and quotes, the variables a command surely gets, Git Bash on Windows. |
| `test/contract/auto-approve-shell-sh.test.ts` | The parser against real shells (sh, bash, dash and zsh where installed, Git Bash on Windows): the words it reads are the words the shell passes. |
| `test/unit/auto-approve-policy.test.ts` | The approval policy: hard deny in every mode, questions, commands outside the grammar, each allow rule, the attacks of the spec (delete everything, a link to the home folder), git config and hooks, other worktrees and the default branch, Windows paths, the hints. |
| `test/unit/auto-approve-roots.test.ts` | The roots and hard areas: links and globs on disk, the folder of `mktemp -d`, roots recorded at the start and moved since, what a copy brings along, Windows path forms. |
| `test/unit/auto-approve-run.test.ts` | The policy of a run: its git environment and what it reads of the repository, the context of each request, the command and the targets as the journal keeps them, the Claude driver by mode, and no write into the Project. |
| `test/unit/auto-approve-park.test.ts` | Park: the wait on the gate, the 60-minute limit, a stop of the run (also while the request is on its way), the notification. |
| `test/unit/auto-approve-summary.test.ts` | The decisions of a run in its journal, their counters for Run history and the line in the Orchestrator's chat at the end of a run. |
| `test/contract/approve-all.test.ts` | All on the Session's gate and in Claude Code Sessions with a person: a command, a Subagent's write, an MCP tool, what stays with the person, the cards open when it is turned on, a mode that cannot be read. |
| `test/contract/app-registry-approve-all.test.ts` | The app's Sessions read All from the Project of their folder. |
| `test/unit/transcript-approved.test.tsx` | The mark `auto-approved` in the transcript: a call, the line of icons, a Subagent's steps and its row; the line of a Product Session's write; that the approvals take no place in the history. |
| `test/contract/permissions-background.test.ts` | A parked request of a background Subagent after the end of the turn: the owner's answer, the 60 minutes, a Force stop and a graceful one. |
| `test/contract/auto-approve-claude.test.ts` | Auto-approval of an unattended Claude Code Session: Off unchanged byte for byte, Shadow, On, All, a switch during the run, the run's environment, a policy that cannot start or throws, a parked request of a background task, a Stop during a park. |
| `test/contract/auto-approve-codex.test.ts` | The same on Codex over the fake app-server: Off, Shadow, On, All (with a person too), the variables pinned in Codex's shell and the owner's `include_only` that may drop them, the login-shell wrapper, a request closed while judged, a park and its ends, a file change with a `grantRoot`; a call of an MCP tool in each mode and in a scheduled run. |
| `test/contract/auto-approve-setting.test.ts` | The mode in `app-settings.json`: per Project, garbage read as Off, writes only through its channel, a mode an older worfy does not know, an edit made outside worfy, a Linked machine, the debugging port and the inspector. |
| `test/contract/guard-policy-parity.test.ts` | The protected areas and rule ids of the Harness's guard equal those of the policy on Linux, macOS and Windows, and a table of commands gets the same hard decision from both. |
| `harness/hooks/tests/guard-areas.test.sh` | The guard's protected areas in every permission mode: refusals, the question in a manual Session, what stays open. |
| `test/e2e/auto-approve.spec.ts` | The built app under Playwright's debugging port: the Modes menu shows Off in force with the reason, the saved mode is read at start, nothing is written. |
