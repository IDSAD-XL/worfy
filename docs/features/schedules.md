# Schedules

A **Schedule** is a rule of which Session to start and when: a Project, a Vendor and a model, the exact text of the
prompt, and a repetition or a single date. One start of it is a **scheduled run**: a new Session without a person
(unattended) on the Project's Canvas, in a git worktree of its own. A Schedule exists only after the user's Accept, and
it runs only on its own Machine, while worfy is open and the Machine is awake. It starts a Session and nothing else: no
worfy command, no Card, no Autopilot run. New to the terms: start with [Concepts](concepts.md). The reasons are in
[ADR-0118](../adr/0118-schedules.md).

## Schedule

### Behaviour

#### Where it shows

| Where | What |
|---|---|
| The **Schedules** View button | The Schedules view: every Schedule of the Machine. By default the button stands in the footer, after Runs, and moves like the other View buttons ([App shell](app-shell.md#view-buttons)). Its tooltip is "Schedules — sessions that start by time on this machine", "… on the Linked machine" in a window on one |
| Its badge | The Schedules of every Project that wait for an Accept or are paused after failed runs |
| Command palette | The row "Schedules" in the group View; it is found by "scheduled sessions", "scheduled runs", "cron" and "timer" too |
| The Project panel | Needs you lists a Schedule that needs Accept (Review) and one paused after three failed runs (Resume); both open the Schedules view on that Schedule: its card scrolls into sight, takes the focus and has an outline until the focus leaves it ([Project panel](project-panel.md)). The "+" of the panel has "Scheduled tasks", which opens the view too |
| The Assistant's chat | A card of a new Schedule, and a card «before → after» of a change ([Assistant](assistant.md)) |
| Settings → Schedules | The thresholds of the Limits for every Schedule that has none of its own ([App shell](app-shell.md#settings)) |

#### The Schedules view

The view lists the Schedules of the Machine by Project, the open Project first. Above the list stand the line
"Schedules run only on this machine while worfy is open and the machine is awake." and the button **New schedule**. A
Schedule whose Project worfy no longer has is listed under "Project not found".

A card shows the name, the Project, the Vendor and the model, the rule in words ("Weekdays at 07:40 (Europe/Berlin)"),
the next date or why there is none, the state as a chip, and the last run. A date is shown in the time zone of the rule;
when the Machine's zone gives another time, the Machine's time follows in brackets: `Mon 30 Nov, 07:40 (01:40
America/New_York)`.

| State | When | The line under the rule |
|---|---|---|
| Active | Accepted, not paused, with dates left | "Next: Mon 30 Nov, 07:40" |
| Paused | Paused by the user, from a Linked machine, after 3 failed runs, or because its Project is gone | "Paused by you", "Paused from <Machine>", "Paused after 3 failed runs", "Paused: Project not found" |
| Needs Accept | No consent: none on record, its prompt, Project, Vendor or model changed after the Accept, or its file changed by hand | "Does not run until you accept it" |
| Finished | A Once, or a rule with `COUNT` or `UNTIL`, whose last date is dealt with | "No dates left" |

The buttons of a card:

- **Run now** starts a run at once. It is inactive while a run of this Schedule goes on and for a Schedule that is not
  Active. A Run now goes even while the Project is paused.
- **Pause** on an Active Schedule; **Resume** on a paused one. Resume and Accept refuse a 21st Active Schedule on the
  Machine: "20 active schedules is the limit on this machine. Pause one first."
- **Edit** opens the editor; on a Schedule in Needs Accept the button is **Review and Accept**.
- **History** opens the history under the card.
- **Delete** asks "Delete schedule "<name>"? Its history goes too; worktrees and branches stay." with Delete and Cancel.
  Delete is the only way to delete a Schedule: no tool of the Assistant does it.

#### The editor

New schedule and Edit open the same editor. It works with the Assistant turned off. Its fields:

- **Name**: one line, up to 60 characters, not taken by another Schedule of the same Project. The branch of a run takes
  its slug from it.
- **Project**: a Project of this Machine. A run needs git: the Project's folder is a git repository, with a commit and
  not only a folder inside another repository, or its Profile names the repositories in it and each of them is one. For
  such a Project [over several](#a-project-over-several-repositories) a line says where a run goes, "Runs in: api,
  apps/web"; a run takes all of them, so there is nothing to choose. In any other Project the reason stands under the
  field, and Accept is inactive.
- **Vendor**: Claude Code or Codex. With Codex a line under the field says: "A run on Codex calls MCP
  tools without asking, also of integrations “Available to Autopilot”." It is a text only: it asks nothing, and holds neither
  Accept nor a run. To keep an Integration out of a run, turn that switch off for it
  ([Integrations](integrations.md)).
- **Model**: the exact model id, typed. Accept consents to this id.
- **Prompt**: the exact text each run's Session gets as its first message, in a monospace field, up to 20 000
  characters. Nothing trims or changes it. It calls a skill of the Project by its name, `/human-review`. When the Vendor is
  Codex and the Prompt calls one of the Project's [own skills](#the-projects-own-skills), a line under the field says so
  before Accept: "A run on Codex does not have /human-review: choose Claude Code to use the project's own skills."
  Accept still goes.
- **When**: a preset (Once, Hourly, Daily, Weekdays, Weekly, Monthly, Custom) with its date, time, days, day of month and
  **Time zone**, the Machine's zone by default. Custom shows an **RRULE** field, filled with the rule the other fields made.
- **Next runs:** the next three dates, counted by main. A rule main refuses shows why under the field, for example
  "More often than once an hour is not allowed".
- **Limits**: "Use global threshold (80 %)", with the global value of Settings, or a 5-hour window threshold and an
  optional weekly threshold of its own, from 1 to 100 %.

New schedule and a Schedule in Needs Accept always end with **Accept**. On a Schedule that holds its consent, a change of
the Prompt, the Project, the Vendor or the Model shows "This change needs a new Accept", and the button is **Accept**.
Any other change, the name, the rule or the Limits, is a **Save** and keeps the consent. A refusal of main stays in the
editor.

A press beside the editor does not close it. With unsaved edits Esc and Cancel ask "Close without saving your edits?" in
place of the buttons, as [Edit profile](projects.md) does: "Discard edits" closes the editor, "Keep editing", Esc or a
further edit goes back to it. Without edits Esc and Cancel close it at once.

An inactive Accept or Save looks inactive, and a line right above the buttons says why, one reason at a time:

| Reason | The line |
|---|---|
| The Project has no git repository, and its Profile names none (Accept only) | "Schedules need a git repository: each run works in its own worktree." |
| The Project folder is a git repository without a commit (Accept only) | "This repository has no commit yet: a run needs one to start from." |
| The Project folder is inside another git repository, and its Profile names none (Accept only) | "This folder is inside another git repository: add that repository's own folder as the project." |
| A repository its Profile names is missing, or cannot take a run (Accept only) | The one that is missing, by its place: "A run cannot work in this project: apps/web is not the top of a git repository." A Profile that could not be read is named in the same line. worfy looks again when its window gets the focus |
| worfy still looks where a run of the Project would work, for longer than 0.3 s (Accept only) | "Reading the repositories of the project…" |
| The Project is not in worfy's list any more (Accept only) | "Choose a project of this machine for this schedule." |
| A field is empty | "Fill in Name, Model and Prompt.", with the empty ones |
| The rule is refused | The text of the rule, the same as under the field |
| A threshold is not from 1 to 100 % | "A threshold is a share from 1 to 100 %." |
| Every date of the rule is in the past | "This rule has no dates after now: choose a later date." A Save is held by it only when the rule changed, so a Finished Schedule can still get another name |

#### In the Assistant's chat

The Assistant proposes a Schedule as a card with the fields of the editor and the three dates main counted. The user may
change any field on the card and press Accept; Edit… opens the editor with what is filled in on the card, a field that is
not right yet and its error too. main gives the Assistant the names of the Project's own skills, so it writes
`/human-review` into the prompt, not a path to a file; the card on Codex has the same two lines as the editor, and so does
a change that needs a new Accept. A change of a Schedule, and a Pause, a Resume or a Delete, comes as a card «before → after»; until the user's click the Schedule runs as it was.
An inactive Accept of a card says why above the buttons, as in the editor, and a card whose Accept gives consent has the
line "Runs in:" for a Project over several repositories. A Schedule the user could not accept, in a Project where a run
finds no git repository or not each one its Profile names, or with no dates left, never becomes a card: the Assistant's
tool refuses it with the same reason, for the Assistant to tell the user. A change that needs no new Accept is refused only for a new rule without
dates.
The Assistant only proposes: it never makes, changes, pauses, resumes or deletes a Schedule itself. The cards are
described on [Assistant](assistant.md).

#### The rule and the time zone

A rule is one of the presets or a subset of RRULE (RFC 5545): `FREQ` (HOURLY, DAILY, WEEKLY, MONTHLY), `INTERVAL`,
`BYDAY`, `BYMONTHDAY`, `BYHOUR`, `BYMINUTE` with exactly one value, and `COUNT` or `UNTIL`. Any other part is refused
with a text. A Schedule never runs more often than once an hour. A rule without dates is refused: "This rule has no
dates".

The rule lives in the wall time of its own IANA time zone. A change of the Machine's zone moves no date. A wall time the
clocks skip moves forward by the size of the change (02:30 on the night of the change to summer time is 03:30); of a
wall time that comes twice, the first one counts. A start the rule does not hold is not a date: "Weekdays" from a
Saturday begins on Monday.

#### Consent and Needs Accept

Accept is the user's consent to every future run of the Schedule while its prompt, Project, Vendor and model stay as
they were. A change of any of the four, by the editor, by a card of the chat or by a hand edit of the file, takes the
consent away: the Schedule is Needs Accept and starts nothing until Review and Accept. A Session of a run gets exactly
the accepted text, read from the Schedule at its start.

#### Limits

Right before a run starts, worfy compares the Limits with the threshold: the Schedule's own, else the one of Settings →
Schedules (the 5-hour window at 80 %, the weekly threshold off until the user picks one). A window used at its
threshold or above holds the run: its history line is "Skipped: Limits (5-hour window 84 % ≥ 80 %)", with no
notification and no later start. A window the Vendor refuses holds the run whatever the threshold; unknown Limits hold
none. A refusal ends at the reset of its window, or earlier when the Limits are reset early or the plan is raised
([Limits](transcripts-and-usage.md#limits)): the dates after that run again. A run is never stopped because the
Limits went over the threshold while it ran. A window shorter than a day is
under the 5-hour threshold, one of a day or longer under the weekly one: for Claude the 5-hour and the 7-day windows,
for Codex its primary and secondary windows by their length. The weekly window of one Claude model is under neither.
The windows are those of the Vendor account the Schedule's Project names ([Projects](projects.md)): a Project on "Work"
is held by Work's window only. There is no cap on the runs of different Schedules at once.

#### History

The History of a card holds the last 50 runs of the Schedule, newest first. A line has the planned time, how it came
("Scheduled", "Catch-up for 07:40", "Run now"), the duration, the outcome with its reason, **Open Session** ("No Session
was started" when the run ended before it had one, "Session not found" when the line lost its Session's id
or the Project of the run is gone), the branch, the PR of the branch ("PR #41", which opens
it), "offline" when the server could not be reached and the run started from the local default branch, and "worktree kept" with
**Remove worktree** when the run left its worktree. "Without the project's skills: <reason>" says that the Project's
[own skills](#the-projects-own-skills) could not be read. The PR comes onto the line once the Project's
[PR inbox](pr-inbox.md) sees an open PR of that branch, and stays there after the PR is merged or closed. A PR from the
fork of somebody else whose branch has the same name is not taken ([Gate and GitHub](gate-and-github.md)).

A line belongs to the Project its run went in. When you give the Schedule another Project, Open Session, the reviews, the PR
and Remove worktree of the earlier lines still go to the old one. A line written before worfy recorded the Project goes by
the Project the Schedule has now. While the last run is one of the old Project, Needs you of the new one says "Paused after 3
failed runs" in place of the reason of that run, and the Assistant's summary leaves the reason out.

A run that put [reviews into Review mode](#reviews-of-pull-requests) says "Reviewed 4 pull requests" ("Reviewing" while it
runs, "No review finished" when none is) over a link for each, `owner/name#41`. The link opens the PR in the
[Pull requests view](pr-inbox.md) of the Project, where Review mode shows the draft: in the inbox, or, when the inbox does
not have the PR because nobody asked you for its review, in the search for it. "not finished" stands beside a draft the run
did not finish, "handled by you" beside one you stopped, changed or discarded while the run wrote it, and "not reviewed"
beside one the run ended with nothing in it.

A run over several repositories has a line of each under its branch: the repository, its own PR, its own "offline", and,
once the run ended, "worktree kept", "branch kept" (the worktree is gone, a branch with commits is there) or "nothing
left". "files kept in its folder" beside Remove worktree says that no worktree is left there, only files the run put
beside them. Outcomes:

| Outcome | Meaning |
|---|---|
| Running | The run goes on, or its Session still closes and its worktree is put away |
| Done | The turn ended without a request and without an error, and no background task was left |
| Needs you: <reason> | A request waits in park, the Vendor is signed out, the Limits refused a turn of the run (a window used up while extra usage pays for the turn is no refusal), or a person took the Session over: they interrupted its turn or wrote in it |
| Error: <reason> | The worktree, the Session or the turn failed |
| Timed out after 2 hours | The run went past its 2 hours |
| Interrupted: worfy restarted during the run and did not continue it | See [A restart of worfy](#a-restart-of-worfy) |
| Skipped: <reason> | No run started: Limits, previous run still in progress, Project not found, model not available, consent lost, Project is paused |
| Missed (N): computer asleep / worfy closed | N dates passed without a run |

### How it works

The Schedules and their history are worfy's own state in the data folder of the Machine, never in the repository of a
Project and never in its Profile ([ADR-0005](../adr/0005-worfy-own-state-inventory.md)). The state of a Schedule is
counted, not stored: from its pause, its consent and the dates left after the last one dealt with.

**Consent is a fingerprint.** Accept writes the SHA-256 of the prompt, the Project id, the Vendor and the model id, the
time of the Accept and where it came from (the form, or the chat with the id of the proposal). Before every run main
counts the fingerprint again from what the file holds; a record without one, or one that does not match, is Needs
Accept. This is how boundary 3 of [ADR-0114](../adr/0114-assistant-app-session.md) holds for a repetition: the user's
click covers every run of that exact text.

**Dates are worfy's, never a model's.** One shared module parses the rule and counts its dates in the rule's zone with
`Intl.DateTimeFormat`. The editor, the card of the chat and the scheduler all show or use what main counted. "Not more
often than once an hour" holds by the subset itself (one `BYMINUTE`, an `INTERVAL` of at least 1) and is checked again
over the first 500 dates.

### Implementation

| What | Where |
|---|---|
| A Schedule, a scheduled run, the limits of 60, 20 000, 20 and 50 | `src/shared/schedules/schedule.ts` |
| The rule: presets, the RRULE subset, dates, words | `src/shared/schedules/recurrence.ts` |
| The store, the fingerprint, the state, the 20 Active | `src/main/schedules/store.ts` |
| The Limits threshold before a run | `src/main/schedules/limits.ts` over `src/main/agent/limits-gate.ts`; the field `scheduleLimits` of `src/shared/settings/app-settings.ts` |
| Whether a Schedule can be accepted, and why not: one check for the editor, the cards and the Assistant's tools | `src/shared/schedules/acceptance.ts` |
| Where a run of a Project would work, or why none can: the look of a run at its start | `schedulePlace` in `src/main/schedules/repositories.ts` |
| Channels: list, history, pause, create, update, accept, resume, delete, run now, remove worktree, next runs, place | `src/shared/ipc/schedules.ts`, `src/main/ipc/schedules.ts` |
| The view, the card, the history and its Remove worktree dialog, the words | `src/renderer/schedules/SchedulesView.tsx`, `src/renderer/schedules/ScheduleCard.tsx`, `src/renderer/schedules/ScheduleHistory.tsx`, `src/renderer/schedules/words.ts` |
| Opening the view on one Schedule | `src/renderer/schedules/open.ts` |
| The editor and its form | `src/renderer/schedules/ScheduleEditor.tsx`, `src/renderer/schedules/schedule-form.ts` |
| The question over unsaved edits, the same as in "Edit profile" | `src/renderer/projects/useDiscardQuestion.ts`, `src/renderer/projects/DiscardQuestion.tsx` |
| The View button and its badge | `src/renderer/shell/views.tsx`, `src/shared/layout/view-buttons.ts`, the Asks in `src/shared/asks/asks.ts` |
| Settings → Schedules | `src/renderer/settings/SchedulesSection.tsx` |

Two files in the data folder: `<WORFY_DATA_DIR>/schedules/schedules.json` with every Schedule, and
`<WORFY_DATA_DIR>/schedules/runs/<id>.json` with the last 50 runs of one. Both go through
`src/main/storage/json-file.ts`: a temporary file and a rename, and a file that does not read is set aside. A single
record that does not read, from a newer build or a hand edit, is left out and kept in the file as it is.

Main tests: `test/unit/schedule-recurrence.test.ts`, `test/unit/schedule-store.test.ts`,
`test/unit/schedule-limits.test.ts`, `test/unit/schedules-view.test.tsx`, `test/unit/schedule-editor.test.tsx`,
`test/unit/settings-schedules.test.tsx`, `test/e2e/schedules.spec.ts`.

## Scheduled run

### Behaviour

#### What a run does

At its date a run checks the Project (in worfy's list, its folder there, a git repository or [several in it](#a-project-over-several-repositories)), the model, the consent and
the Limits. The model of a Codex Schedule must be one that a live Codex Session of worfy lists (`model/list`, the models its picker hides included), else the
run is "Skipped: model not available"; while no Codex Session runs there is no list, and the id is taken as recorded.
The model of a Claude Code Schedule is taken as recorded: Claude Code lists its aliases (opus, sonnet), not every id it
runs.
Then it fetches the branch it starts from and makes a worktree on a new one. In a Project of one repository it starts from the
branch its Profile names (`worktree.base`), else from the default branch:

- the branch `schedule/<slug>/<YYYY-MM-DD-HHmm>`, the date in the rule's time zone;
- the folder `<Project>/.claude/worktrees/schedule-<slug>-<YYYYMMDD-HHmm>`, with `-2`, `-3` for a name already taken;
- the base `origin/<default branch>`, the branch that `origin/HEAD` names in your clone. When the fetch of it fails, worfy asks
  the server once more. A default branch the server no longer has (`main` renamed to `trunk`) gives way to the server's default
  branch now, and a branch it still has is fetched again; your `origin/HEAD` and the settings of the repository stay as they
  are. When the server cannot be reached, and in a repository without an `origin`, the base is the local branch and
  the line says "offline". When the server is there but refuses or [fails](#timing), or the second fetch fails, the run is an
  Error that names the branch. All of this takes little over three minutes at most. Two refusals still read as "offline": one of a server
  behind a proxy, and one of a server whose ssh alias stands only in a config file that your own `core.sshCommand` names
  (`ssh -F`);
- the fetch writes `origin/<branch>` of your clone, also in a clone made with `--depth` or `--single-branch`, which would leave
  an old commit there. When another fetch holds that name at the same moment, worfy fetches again and takes the commit the
  server names;
- with `worktree.base` in the Profile, everything above goes for that branch, `origin/develop` and `develop` alike, and no
  other takes its place: a branch the server does not have is the Error "origin has no branch develop, which worktree.base
  of the Profile names". worfy reads the Profile at each start, so a Schedule accepted earlier follows it too. A Project
  without a Profile, or with one that names no branch, starts from the default branch; a Profile that is there and cannot be
  read is an Error. A push of the run to that branch is refused at once, as one to the default branch is. In a Project
  [over several repositories](#a-project-over-several-repositories) `worktree.base` is not read.
- `upstream/dev` in `worktree.base`, in a clone with a remote `upstream`, is `dev` of that remote, unless `origin` has a branch
  with the whole name `upstream/dev`: that one goes first. When `origin` does not answer, it goes first only where your clone
  has it. Offline, `dev` of `upstream` is the last one fetched, never your own local `dev`. The run may push to `dev` of no
  remote.

**Under the Project's GitHub account.** When the Profile names a GitHub account (`github.account`), git fetches from GitHub, or
from a GitHub Enterprise Server gh is signed in to, as that account, whichever account gh has active on the computer
([Gate and GitHub](gate-and-github.md#github-access)). A refused command runs once more by your own git settings. When the server
refuses that too, the run is an Error at once, and its reason names the repository, the account and what to do: "GitHub did not show acme/shop to alice: check the account of the Project (Edit
profile, GitHub account)", followed by git's own words. When gh has no login of the account, the reason gives the command that
signs in. The checkout of the worktree goes the same way: it may bring files from the server too, in a partial clone or with
Git LFS. A submodule neither login may see does not stop the run. An ssh address, another server and a Project without an account go by your own git settings.

The branch has no upstream, so a plain `git push` leads nowhere by itself. No git command of the run starts a hook of
the repository. A new Session Node appears on the Project's Canvas: a Session of the Schedule's Vendor and model, with its
folder in the worktree, without a person, whose first message is the Schedule's prompt.

The Session runs with the Project's Auto-approval as it is: Off, Shadow, On or All ([Auto-approval](auto-approval.md)). Its
roots are the run's worktree, its folder of temporary files and the Session's scratchpad; the Project's working copy and
its `.scratch` are not. A Session without a person does not change its permission mode. It does not start Autopilot:
`autopilot_start` is refused in an unattended Session ([Starting Autopilot from a chat](autopilot-chat.md)).

**What a run writes to GitHub waits for the owner.** `git push`, `gh pr create` and every other write to GitHub of a run
never go out by themselves, on Claude Code and on Codex by one rule; the owner lifts it on Claude Code with Auto-approval
All, where they go out without a question. In every other Auto-approval mode they wait on Claude Code for the owner's Allow
or Deny in park, through Bash, PowerShell and Monitor alike, with an Attention item and a
notification; no answer within 60 minutes refuses them. Codex has no way to wait, so the Harness guard refuses them at
once, at All too: the run leaves its commits on its branch and shows in its last message the text it would have posted
([Skills, agents and hooks](skills-agents-and-hooks.md)). Without the Harness nothing holds a run on Codex. What counts as a
write:

- a comment, a review, a merge, an edit or a close of a pull request, an issue, a release: any command of `gh` that worfy
  does not know to only read, an alias or an extension too;
- `gh api` with a writing method or a body, and a GraphQL call that is not plainly a query, a query the shell appends the
  text of a variable to among them (`'query { … }'$MORE`); a variable as a value inside the query is fine;
- `curl`, `wget` and the web commands of PowerShell when they write to github.com.

It finds them inside other commands too: in `$(…)`, `bash -lc`, a here-document given to a shell, `find -exec`, `cmd /c`,
an assignment or a block of PowerShell. A command it cannot read, one nested more than eight levels deep for example, waits
like a write.

Reading goes without a question: `gh pr view`, `gh pr list`, `gh pr diff`, `gh pr checkout`, `gh api` with GET, `git fetch`.
The command is read as text: a script of the repository that runs `gh` or `git push` inside is not seen, nor is a write
through an MCP server. Codex on Windows does not say which shell runs a command, so there it is read as PowerShell and as
Bash, and waits when either reading finds a write. A PR comes only when the prompt asks for one and the owner allows the
push.

A run whose request nobody answered ends Needs you: "Bash got no answer in 60 minutes" once the 60 minutes passed, and
"Bash stopped waiting before you answered" when the turn or the Subagent that asked ended first. A request still open at
the end of the run gives "Bash waited for your answer when the run ended": it ends then too, unless a Subagent in the
background asked, whose card waits on in the Session. When,
before the 60 minutes, you interrupted the turn or it failed, the run ends for that reason.

**A run closes its own Attention item only.** The item closes when you answer the request, when the run ends in Error,
Timed out or Interrupted, and when worfy continues the run after a restart: the request of before the restart waits for
nobody, and the next one opens the item again. The item of a run that ended Needs you stays until you dismiss it,
or for 14 days, whatever later runs of the Schedule do, and so does an item about the Schedule itself, such as Missed.
Two runs of one day that both need you give two items.

**Background tasks hold the run.** When a turn ends while the Session still has live background tasks (a Subagent or a
command the agent did not wait for), the run goes on, after an error too: worfy waits for the tasks and for the turn
that the end of a task starts, and that turn's end is judged again. With no task left and no such turn within 2 minutes,
the run ends as its last turn did. A task that ended while the turn still ran may start a turn after it too, so the run
waits the same 2 minutes then; a turn in which no background task ran ends the run at once. worfy counts the tasks as
for [Autopilot](autopilot.md) ([ADR-0029](../adr/0029-autopilot-waits-for-background-tasks.md)). A task that never ends
holds the run to its 2 hours. On Codex the background tasks are the Subagents that work on after the turn; the end of one
starts no turn there, so the run ends with the last of them, without the 2 minutes.

**You may take a run over.** The Session of a run is yours, and the run ends Needs you, in three cases:

- you interrupt its turn ("its turn was interrupted");
- a message you wrote during a turn still waits in the queue when the turn ends ("you wrote in its Session"): it goes once
  the Session is yours, and the agent answers it there. When that turn failed, the reason names the failure too, and a
  message behind an agent that stopped waits for **Send queued**. So does a message behind an agent that refuses the change
  of hands or does not answer it within a minute: it stays in the queue, held, and a later answer neither sends it nor adds
  a second one. An Interrupt of yours in that minute holds it too. A message you write in that minute waits in the same way. When worfy quits meanwhile, the message is back in the queue of the same Session after the start, held, by the
  rules of [Sessions](sessions.md);
- you write while the run waits for its background tasks: the tasks go on in your Session.

The worktree stays, the next date is free at once, and a run you took over is no failure for the pause after three. The
Interrupt of worfy itself at the 2 hours hands nothing over: the Session closes, and a message that waits in its queue
then goes with it.

The text of the Schedule, and what worfy sends a run it continues after a restart, are worfy's own messages, not yours. An
agent that dies before its first turn ends the run as Error, a failure for the pause after three; a notice in the Session
says the message was not sent again.

**After the run.** Needs you hands the Session to a person as it is, in its worktree, with its background tasks and its
queue: its approval policy closes, the permission mode is the one of its Node, and from then on it is an ordinary
Session, not a scheduled run. The agent's process still has the variables of a run without a person
(`WORFY_SCHEDULED_RUN`, `WORFY_UNATTENDED`), by which the Harness's guard refuses a push on Codex and asks nobody on
Claude Code. So your first message in the Session goes to a new process without them, which resumes the same
conversation; the message waits until the old process has exited, at most some 8 seconds. While background tasks of the
run still live, the old process answers with its limits, and a line in the chat says so; your first message after they
end starts the new one. A task that has just ended still has its report to give: your message waits in the queue until the
agent has answered it, or 30 seconds when no report comes, and a line in the chat says so. Two tasks give two reports, one
after the other. A task of Codex gives none, and your message goes at once. Messages held in the queue stay held: yours
goes past them by itself. A message you let go with **Send queued** counts as yours. Nothing changes before the Session is
yours. Its folder of temporary files (`TMPDIR`) stays until that Session closes and its process exits. Any other end
closes the Session's process and removes that folder; its Node stays. What a quit or a crash left of such folders goes at the
next start of worfy, except for a run that goes on ([A restart of worfy](#a-restart-of-worfy)); worfy removes only
folders it made for a run. A worktree with no change, no
new or ignored file and no commit past its base goes with its branch. Any other worktree stays, and the history line
says "worktree kept"; so does one where a commit was made on a detached HEAD that no branch or tag holds. A clean worktree
stays too while another Session works in it, such as one you opened with "Fork from here" in the Session of the run: worfy
does not come back for it, so remove it with Remove worktree once you closed that Session. A branch with
commits is never deleted, not even when its line leaves the 50.

**Remove worktree** on such a line asks first: "Remove the worktree <folder>? Its uncommitted changes are lost; the
branch <branch> stays if it has commits." with Cancel and Remove. Remove deletes the folder with its uncommitted changes
(`git worktree remove --force`, which also forgets this one worktree when its folder is gone already) and deletes the
branch only while it still points at the run's base; a branch with commits stays, and so does its name on the line. So
does a branch git lists for a worktree at another path, one moved with `git worktree move`.
`<Project>` below is the one the run went in.
Remove is refused, and the refusal stays in the dialog, for a run under way, a worktree a live Session still works in
(Needs you handed it to a person), a run whose Session a message you wrote before a restart still waits for, during the run or
once the Session was yours (open it with **Continue** on its Node first, see [A restart of worfy](#a-restart-of-worfy)), a run of which worfy cannot
read now whether such a message waits, a folder outside `<Project>/.claude/worktrees/schedule-…` or a branch outside
`schedule/`, and a worktree whose HEAD no branch holds (a detached HEAD with commits, or a rebase stopped midway): put
those commits on a branch first. The dialog of a run [over several repositories](#a-project-over-several-repositories)
names everything that goes. Only a window of this Machine has the button: the channel is `local`.

#### A Project over several repositories

The folder of such a Project is no git repository itself: its Profile names the repositories in it. A run works over all of
them, and [the editor](#the-editor) and the cards of the chat say which they are before the Accept. That look is the one a
run takes again at its start: a repository that is gone by then makes the run an Error.

- **A worktree in each.** `<Project>/.claude/worktrees/schedule-<slug>-<YYYYMMDD-HHmm>` is then a plain folder, and the
  worktree of the repository `apps/web` lies in it at `apps/web`. The Session starts in the plain folder, so the
  neighbours lie side by side as in the Project. The branch has one name in all repositories, and a name taken in one of
  them gets `-2` in all. The base (the default branch of each, not `worktree.base` of the Profile), the fetch and
  "offline" are each repository's own; the line says "offline" when one is.
- **All or nothing.** When one repository fails, no run starts, the worktrees and branches already made for it go, and the
  line is an Error that names the repository. A repository outside the Project's folder, behind a link, inside another one
  of the list or listed twice is refused in the same way. A Profile that names no repository is "Project not found" and
  pauses the Schedule; a Profile that could not be read, the script missing included, is an Error.
- **The roots** are the worktrees, the folder of temporary files and the scratchpad; the plain folder above the worktrees is
  none. A push is judged by the repository it leaves from: its default branch is refused, any other waits for the owner.
- **The Project's instructions.** Claude Code reads the `CLAUDE.md` of the Project's folder from the folders above it. Codex
  does not look above a folder without git, so a run on Codex gets a copy of the Project's `AGENTS.override.md` and
  `AGENTS.md` (of `CLAUDE.md` when there is no `AGENTS.md`). What Claude Code ties to the Project's folder itself does not
  reach a run: its `.claude/settings.json`, the Project's Claude memory and the servers added with `claude mcp add` there.
- **After the run** each worktree is looked at on its own: the clean ones go with their branches, the others stay, and the
  plain folder goes once nothing is left in it. While another Session works in the plain folder or in one of the worktrees,
  all of them stay. Remove worktree takes every worktree that is left, and then the files beside
  them; one that is refused stays and is named with its reason, and the others go. A git repository made in the plain folder
  during the run is never removed, nor a link put in the place of one of its folders, nor anything behind it.
- **The dialog of Remove worktree** names the plain folder, each worktree left in it and any other file the run left there,
  and says that uncommitted changes and commits that no branch or tag holds are lost, while the branch stays in a
  repository where it has commits. After a refusal it names only what is left.
- **A restart of worfy** continues the run only when all its worktrees are in place.
- A PR goes with the repository it was opened in, and [the History](#history) has a line of each repository.

#### The Project's own skills

A run on Claude Code gets the private skills of its Project, the
[team reviewer](human-review.md) `/human-review` among them, as a Session with a person does; Autopilot and every other
Session without a person do not ([ADR-0102](../adr/0102-private-project-skills-in-profile-folder.md), its Amendment). So a
Schedule may prepare drafts of reviews every day, and nothing of them goes to GitHub before you send it.

**Other drafts are in the last message of the run's Session**: Open Session in the [History](#history) shows it. That is a
comment or an issue, and a review the run did not put into [Review mode](#reviews-of-pull-requests), as on Codex. worfy
tells a Session on Claude Code that this message must hold the whole draft: the pull request, the verdict, and each
comment with its file and line. The same goes for a review your prompt asks for and Review mode
[cannot take](#reviews-of-pull-requests). You post them by hand. After a Done run its worktree and its temporary files are gone, so
the Session cannot be continued: do not ask it to post, and a path to a draft file in it leads nowhere.

worfy reads the Profile folder at the start of each run, and again when it continues one after
a restart. A read that fails does not stop the run: it goes without the skills, and its line of the
[History](#history) says "Without the project's skills: <reason>". A run on Codex does not get them.

#### Reviews of pull requests

A run on Claude Code whose prompt asks for reviews puts them into [Review mode](pr-inbox.md), as an
Agent review does: worfy opens a review draft of the pull request on its head, and the run writes its comments, its
summary and the verdict it suggests there. In the morning the pull request has the chip **Review draft**; you read, change
and submit the review. The run writes nothing of it to GitHub: only your **Submit review** does. The last message of the
run lists what it reviewed and what it did not, with the reasons.

The run names a pull request, and worfy decides. It reads the pull request on GitHub as the Project's account. worfy starts
no draft when somebody has the review already, and the run then writes nothing of it:

- one with a review draft of yours: any you started, also an empty one, one you submitted, and one of a run you changed;
- one an Agent review writes now, or is starting;
- one an earlier run reviewed at the same commit, also when that run did not finish it, and, for an earlier run of the same
  Schedule, when you discarded its draft: Discard means "not at this commit". After new commits worfy opens a new draft in
  the place of the old one, unless you commented in it, changed or stopped it, or marked a file Viewed.

The new draft takes the place of a finished one too, also when you have not read it yet: its comments were on the lines of
older commits. It does so when the new review begins, so a run that crashes before its first comment leaves neither the old
review nor a new one; the next run then starts it again. A look at a draft does not keep it: a comment or a Viewed mark does.

worfy cannot take the review into Review mode at all when the pull request is your own, closed or merged, of a repository
that is not the Project's, or on a GitHub Enterprise server, when GitHub could not be read, and when the Project has no
Profile folder. When your prompt asks for such a review, the run writes the whole of it into its last message.

One run starts at most 10 reviews: it has 2 hours, and a review takes some ten minutes. The last message names the pull
requests left over. None of this ends the run: it goes on with the next.

**A review that found nothing is a review.** The run then writes a summary of one line and ends the draft. A draft the run
left with nothing in it and never ended is not a review: worfy removes it when the run ends, does not count it, and the next
run may start it again. When you are reading that pull request in Review mode then, you go on in a draft of your own, with the
summary and the comment you were typing.

**You may step in while the run writes.** **Stop**, **Take over**, a comment of yours and **Discard** end the writing of that
draft alone; the comments written so far stay, except after Discard, and the run goes on with its other pull requests.
Review mode says so while a run writes: "your first comment stops it, and the review is yours."

**No draft stays "being written".** The end of the run, whatever its outcome, ends its drafts: after Done they are finished,
after any other end "Agent stopped" with the comments written so far. A run worfy continues after a restart goes on with
its drafts, except those you stopped, changed or submitted meanwhile. When it is not continued, they are stopped at the
start of worfy. A draft that cannot be read just as the run ends is tried for about 5 seconds; one that cannot be read longer
shows "Agent stopped" the next time Review mode reads it.

One notification tells of all of them: "Done in shop. 3 review drafts wait for you in Review mode". A click on it opens the
first of them in the Pull requests view; on a Linked machine it opens the Session of the run. A review you submitted while
the run went on is not counted. A run that ends otherwise adds the number to the notification it sends anyway, and a click
on that one opens the Session.

**With "Read pull requests from GitHub" off** in the Project's settings the drafts are made all the same. The Pull requests
view then says that pull requests are not read and lists none, so a draft has no chip in a list to be found by: the links
in the History, the notification, and a search for `owner/name#41` lead to it.

#### Timing

- A date is run at its minute, with no random delay. Schedules of the same minute start one after the other.
- Runs of one Schedule never overlap: a date that comes while the previous run goes on gets "Skipped: previous run still
  in progress", and no catch-up.
- A run goes at most 2 hours from its first start, the wait for its background tasks included. Then worfy interrupts its
  turn and, a minute later, stops the Session if the turn has not ended: Timed out.
- Three runs in a row that end Error or Timed out pause the Schedule "after 3 failed runs". Done, Needs you and
  Interrupted end the row; Skipped and Missed lines neither count nor end it. Resume starts the count anew: the runs
  that ended before it no longer count.
- **A failure of the git server is none of the three.** It is an Error in the History, with its reason and a notification, but
  it neither counts nor ends the row, so an hourly Schedule goes on by itself once the server is back. A failure is an
  answer of 5xx or 429, or a connection the server breaks, by the words of git. A refusal counts: no rights, no such
  repository, a host key that does not fit. So does what worfy cannot tell for sure: an expired certificate, a failure the
  server puts in other words, and a git command that worfy stopped at its limit while it said nothing. That may be a silent
  server, and as well a credential helper or an ssh agent that waits for you, which does not pass by itself. The line names
  the step and the wait, never the arguments: "git fetch did not answer in 2 minutes and was stopped (it may have waited for
  a credential helper or a key)". In a Project
  over several repositories a repository that fails for another reason makes the run count.
- A Project that is paused ([Projects](projects.md)) starts no run of its Schedules at their dates, a catch-up included:
  "Skipped: Project is paused". Run now goes.
- While a run goes, worfy keeps the Machine from sleeping; between runs it does not.

#### Sleep and a closed worfy

At the start of worfy and when the Machine wakes, the dates that passed since the last one dealt with are dealt with
once each. When the latest of them is at most 6 hours old, it gets one catch-up run ("Catch-up for 07:40") and the
others one line "Missed (N)". When it is older, the dates get one line "Missed (N)" and an Attention item, and no run
starts. The reason is "worfy closed" after a start and "computer asleep" after a wake; dates that worfy has to try again keep
the reason first found for them.

A date whose run has no line yet when worfy quits (it waits for the run before it, or its checks still go) gets
"Missed (1)", worfy closed, at the quit, and no catch-up later. When the checks still end before worfy is gone, the line
of the run takes the place of that one: a date has one line in the history. A date that worfy could not deal with (its history or its
line could not be read or written) stays due, and worfy tries it again a minute later.

When the clock of the Machine was ahead and is set back, the dates after the correction run at their time again: worfy
notices it within the hour. A date that had its run by the wrong clock gets no second one; one that was only Skipped or
Missed by that clock runs when its time comes. When the clock was behind for a while and is set right, no date runs that lies
before the Schedule was made or resumed, or that it dealt with already. That holds when the clock was ahead first and then
too far behind as well. A Schedule made while the clock was behind that has had its run by then starts none for the hours the
correction jumps over. While the clock is behind, worfy cannot tell that it is wrong: a date that comes by it runs, unless
the history has a run of it.

A date that comes while worfy is quitting, by a quit or an Update, starts no run and stays due: the next start catches it
up. Run now is refused in these seconds: "worfy is quitting: the run did not start". A run past its 2 hours is still
interrupted.

#### A restart of worfy

A run that worfy's restart cut off goes on by itself after the start, under the rules of
[ADR-0108](../adr/0108-work-continues-after-a-restart-of-worfy.md): cut off less than an hour before, at most twice
within the hour, its 2 hours not over, its Project not paused. It goes on under the Vendor account its line records; a
run whose Project uses another account by then is not continued
([ADR-0125](../adr/0125-session-keeps-its-vendor-account.md)). Otherwise it ends Interrupted, with a notification. A run
that waited for its background tasks is cut off in the same way: the tasks died with worfy, and the agent goes on from
there. Its folder of temporary files is there as the quit left it; a run that ends Interrupted loses it. All of this goes by
the Project the run went in and the Vendor it started on, also when its Schedule has others by then; a line written before
worfy recorded the Vendor goes by the one the Schedule has.

A message you wrote in the Session during the turn, which still waited in the queue as worfy went — a quit, an Update or a
crash, on Claude Code or Codex — is not lost and never goes twice. When the run goes on, the message is back in the queue,
and the run ends as without the restart: "you wrote in its Session", the Session is yours, and only then the message goes.
When the run does not go on, or is over, nothing is sent: the Session's Node shows "Interrupted by restart", and its
**Continue** opens the Session as yours, in the worktree of the run, with the message held until **Send queued**. It waits
there over any number of restarts, and at an archived Node too; a Node you remove takes it with it. When a message to a
Session you had opened on that Node waits there as well, **Continue** gives both queues, held, in front the one whose Session was active longer ago: mostly the run's. If worfy gets
to the second of them only after you pressed **Continue**, that queue comes to the open Session then, held too, in front of what
is there, and everything there is held with it until **Send queued**. A Session you opened
on that Node before worfy brought the message back gets it at once, held. While a message waits, the worktree of a run that was over as
worfy went stays. Of an image only the name was kept, as in any Session ([Sessions](sessions.md)).

While the system refuses worfy the file with these messages (`live-sessions.json`), it does not know whether one waits. A run
that the restart cut off waits three seconds for the file. After that it is not continued: it ends Interrupted. The worktree of
a run stays, also of one that was over, and Remove worktree is refused with the path of the file. When worfy can read the file later in the same run of the app, a message there gets its
**Continue** at the next start, and the refusal says so ([Storage and diagnostics](storage-and-diagnostics.md#behaviour)).

When the last task had ended before the quit and worfy only waited its 2 minutes for a turn after it, the run is
over instead: it ends as its last turn did. A crash in these 2 minutes cuts it off. Its date was dealt with before it started, so it never gets a second run.

A run that is over is never Interrupted, however worfy goes: a quit, an Update or a crash. How it ended is written on its
line in the moment it ends, before worfy waits for the process of its Session (up to 9.5 seconds), for git and for the
review drafts. The history shows Running until these are done. When worfy goes before that, the next start does what is
left — a clean worktree goes, the drafts end — and the same line gets the outcome the run had, with its own notification if
that outcome has one. The Session is not continued. A run past its 2 hours whose turn is being interrupted as worfy quits is
over too: Timed out. Before the next start removes the worktree of a run on Claude Code, it waits for the previous
processes of the Session and stops those that worfy left, as for a run that goes on; no other Schedule and no date waits for
that. When such a process stays, or another program runs the Session, the worktree stays: "worktree kept". The previous
process of a run on Codex is not looked for. With either, a worktree you opened a Session in stays. A worktree
that git had removed as worfy went is not named any more, and its branch goes while it has no commit past its base.
"Restart when idle" waits for a run under way, from its date until
all of this is done ([Updates](updates.md)).

**A full disk.** When worfy cannot write how a run ended, it tries again after 5 seconds, then after twice as long each time,
up to 10 minutes, until the line is written or worfy quits. The history shows Running until then, and the notification comes
with the line, once. When worfy quits first, it tries once more to write how the run ended, and the next start tells of the
run. Only a run with no line on the disk at all is told of at once. These tries hold up nothing: no date, no other Schedule,
no Update and no quit. A date itself starts its run only once worfy can mark it on the disk as dealt with; until then it
stays due. If the disk was full already as the run ended and still is when worfy quits, nothing on it says that the run is
over, and the next start takes it for cut off.

#### Failures and what you see

The table of the epic's spec, as the code holds it. "Attention item" is an item of the source `schedule` in the
attention core of the Assistant, in the Schedule's Project, or in the Machine's scope when the Project is gone.

| Case | What worfy does | History | Attention item | Notification |
|---|---|---|---|---|
| The Machine slept or worfy was closed, the latest date at most 6 h ago | One catch-up run for the latest date | Catch-up for HH:MM; Missed (N−1) when there were more dates | — | — |
| The latest missed date more than 6 h ago | No run | Missed (N) | Yes | — |
| worfy closed during a run, back within an hour | The Session goes on (ADR-0108) | The outcome at its end | —; the one of its open request closes | — |
| worfy closed during a run for more than an hour | — | Interrupted | —; the one of its open request closes | Yes |
| worfy goes while a run that is over still closes | The next start puts away what is left; a worktree somebody works in stays | The outcome the run had | By that outcome | By that outcome |
| A date comes while worfy is quitting | No run; the next start catches it up | Catch-up for HH:MM | — | — |
| The end of a run cannot be written (a full disk) | Tried again until it is written; the next start does it when worfy quits first | Running, then the outcome the run had | By that outcome, once | By that outcome, once |
| worfy quits before the run of a date has its line | No run, no catch-up later | Missed (1): worfy closed | — | — |
| Windows, the window closed, the background off | worfy quits: as "worfy closed" | Missed or Catch-up | Past 6 h | — |
| The Limits at the threshold or above | No run | Skipped: Limits (the window and its share) | — | — |
| The Limits refuse a turn of a run | The turn stands | Needs you, at the end of the turn | Yes | Yes |
| A window is used up during a run, and extra usage pays for the turn | The run goes on | The outcome at its end | — | — |
| The previous run still goes | No run | Skipped: previous run still in progress | — | — |
| The Project is paused | No run; a Run now goes | Skipped: Project is paused | — | — |
| A run past 2 hours | Interrupt, then stop | Timed out | — | Yes |
| A run ends Done with drafts in Review mode | Its drafts are finished | Done; the pull requests it reviewed | — | Yes, one for the run |
| A turn ends with live background tasks, or one ended in it | The run waits for them and the turn after them, within its 2 hours | The outcome at its end | — | — |
| A person interrupts the turn, or writes in the Session | The Session is theirs, the worktree stays | Needs you | Yes | Yes |
| A request in park | Waits up to 60 minutes | Needs you when nobody answered | Yes | Yes |
| The agent dies before its first turn | A clean worktree goes | Error | — | Yes |
| The Project removed from worfy, or its folder gone, or neither a git repository nor a folder whose Profile names some | The Schedule pauses: "Project not found" | Skipped: Project not found | Yes, in the Machine's scope when the Project is gone | Yes |
| The model not available | No run | Skipped: model not available | Yes | Yes |
| Prompt, Project, Vendor or model changed without Accept | Needs Accept | Skipped: consent lost, once until the next Accept | Yes | Yes |
| The worktree (of several repositories: any of them) or the Session failed to start | The worktrees already made go | Error (the reason) | — | Yes |
| Three failures in a row | The Schedule pauses | — | Yes | Yes |
| The server of `origin` cannot be reached | The worktree starts from the local branch | The line says "offline" | — | — |
| The default branch was renamed on the server, and the Profile names none | The worktree starts from the new one | — | — | — |
| The branch of the Profile (`worktree.base`) is not on the server | No run | Error (the branch) | — | Yes |
| The server refuses the branch | No run | Error (the branch and git's reason) | — | Yes |
| GitHub refuses the Project's account and your own login, or gh has no login of the account and yours is refused | No run | Error (the repository, the account, what to do and git's reason) | — | Yes |
| The server fails | No run; none of the three failures | Error (the branch and git's reason) | — | Yes |

Notes on the table:

- **Model not available.** Only for Codex, and only while a Codex Session runs in worfy: its `model/list` is the list the
  id is checked against. Otherwise the id is taken as the Schedule holds it, and a model the Vendor refuses fails in the
  Session. The Model field is the exact id, typed, so a Schedule has no alias for worfy to resolve again before a run.
- **The server cannot be reached.** No network, no such host, or nobody answers there: worfy opens a connection to see. The
  history line says "offline".
- **Attention items.** The Assistant's built-in duty Waits for you shows the items of the source `schedule`, each kind,
  with Open; Open goes to the Schedule's Project.
- A notification names the Schedule (its title) and the Project, never the text of the prompt. It goes out with the
  Assistant turned off too.

#### On a Linked machine

A window on a Linked machine shows that Machine's Schedules of the Projects it sees, under "Schedules run only on <name>
while worfy is open there and that machine is awake." It has no New schedule, Edit, Run now, Resume or Delete. With Full
access a card has Pause, and the pause reads "Paused from <this Machine>"; Resume is only on the Machine of the
Schedule. With Read only there is no Pause. History opens with either level. A Schedule of a Project kept on its Machine
only is not shown, nor is a run that went in such a Project before the Schedule moved. The prompt and the reasons in the History, also why a
run went without the Project's skills, show placeholders in place of the values Masking hides
([Masking](masking.md)); the name of a Schedule goes as it is. A notification of a run that has a Session goes to the
Linked machines as a note of that Session ([Link](link.md)).

#### Windows

On Windows closing the last window quits worfy, and the dates then pass as "worfy closed". Settings → General has two
switches, shown only on Windows and off until turned on:

- **Keep worfy running in the background while schedules are active.** While it is on and a Schedule is Active or a run
  still goes, the last window closed leaves worfy running, with a tray icon whose menu has "Open worfy" and "Quit". With
  a window open there is no icon. When the last Active Schedule goes while no window is open, worfy quits.
- **Start worfy when I sign in.** The login item. With the first switch on and a Schedule Active, such a start opens no
  window, only the tray icon.

On macOS worfy lives without windows until Quit, and neither switch is shown. worfy cannot wake a sleeping Machine on
either system.

### How it works

**One scheduler in main, no scheduler of the OS** ([ADR-0118](../adr/0118-schedules.md), item 5). One timer waits for
the nearest date of every Schedule that may run and the nearest end of a run's 2 hours, at most an hour, then plans
again, so a change of the system clock is caught within the hour. Time is main's clock, which an e2e test sets with
`WORFY_NOW`. A date is "on time" when the timer comes at most 5 minutes after it; a later one counts as slept through.
Each date is marked dealt with before its run starts, so no date ever gets two runs. On `suspend` the timer stands until
`resume`.

**A clock set anew.** The mark "dealt with" is a time, and a clock that was ahead leaves it in the future. The scheduler
compares the clock of the Machine with one that nobody sets, at each look (at least once an hour while a Schedule is not
paused) and at each change of a Schedule. The difference, when it is more than a minute, is how far the clock was moved:

- Set back: a mark in the future goes back to the last look, so a date between the two is not lost. The history says which
  dates had their run. It holds 50 lines, so a Schedule with more runs than that by the wrong clock may repeat the oldest
  of them.
- Set ahead: the Schedule kept the mark it had before, and gets it back when the new time is past it. It keeps that mark
  when the clock is found set back, and when it deals with its first date after a start of worfy or after a jump ahead: the
  clock may have been wrong since then. No date runs that lies before the person's last click on the Schedule (Create,
  Accept, Resume, another rule) by the new time. The mark of a Schedule clicked while the clock was behind moves along with
  the clock. If the clock is then set back, the jump was the mistake, and the dates it skipped this way are still to come,
  but for those that passed while the Schedule had its runs by the clock ahead: these runs stand for them.
  A click made before worfy started is not moved: how far the clock was off then is not known. In doubt worfy runs
  nothing: a clock wrong by several different amounts within hours may leave a date with neither a run nor a line. So may a
  sleep of the computer while the clock was ahead.
- At a start nothing tells how far the clock was moved. A mark in the future goes back to now, and a kept one that has
  passed holds again. So when the clock was ahead, was set right and worfy was then closed past that mark, the dates up to
  it get neither a catch-up nor a "Missed" line.

**A refusal of the Limits in a run** is judged at the end of a turn, by the check Autopilot uses ([What counts as a
refusal](autopilot-faults.md#how-it-works)). Claude Code reports a used-up window as `rejected` also when extra usage pays
for the turn, so the report alone says nothing about the run.

**A worktree per run** (the exception of ADR-0005 for Schedules): the run never touches the user's working copy or
branch. worfy makes and removes only its own worktrees and branches `schedule/*`, and removes them only when they hold
nothing.

**The run's own approval policy** ([ADR-0098](../adr/0098-approval-policy.md), its Amendment for scheduled runs): the
roots are the run's own folders, the rest of worfy's data folder is a hard deny, and `git push` and `gh pr create` have
no allow rule. On Claude Code a hook on each shell call finds what writes to GitHub and asks the policy first: a hard deny
is refused at once, anything else waits for the owner. On Codex the guard hook of the Harness asks the same function: the
Harness runs with plain Node, so `scripts/build-scheduled-rule.mjs` builds the function into one module of it, and a test is
red when the module is not what the app's source gives. The Session gets the Project's private skills only together with
that hook. The Session starts through the seam of the Vendors ([ADR-0094](../adr/0094-vendor-seam.md)), so Claude
Code and Codex take one path, and carries the mark `WORFY_SCHEDULED_RUN`.

**Who tells the user.** While a run drives its Session, the Session's own notes and items are silent; the run raises
its own by the table above. The log names the ids of the Schedule and the run, never the prompt.

### Implementation

| What | Where |
|---|---|
| The scheduler: the timer, catch-up, Missed, sleep, 2 hours, three failures, keep-awake | `src/main/schedules/scheduler.ts` |
| A run: the checks, the worktree, the Session, the outcome, the table of notices; the model, Remove worktree, the PR of a line | `src/main/schedules/run.ts`, `src/main/schedules/run-sessions.ts` |
| The models a live Session of a Vendor lists | `modelsOf` in `src/main/agent/session/registry.ts` |
| The wiring in the app, the PR inbox it follows | `src/main/schedules/app.ts`, started by `src/main/index.ts`; `appPrInboxSource` in `src/main/ipc/pr-inbox.ts` |
| Waits for you, which shows the items | `BUILTIN_DUTIES` in `src/shared/assistant/duties.ts` |
| A run in a Project over several repositories: its worktrees, their removal, the instructions for Codex | `src/main/schedules/repositories.ts` |
| git under the Project's GitHub account | `src/main/github/account-git.ts`, `src/main/github/git-access.ts`, `src/main/github/account-git-app.ts` |
| The branch the Profile names; whether the server of `origin` is there, and whether it failed | `readBaseBranch` and `basePlaces` in `src/main/schedules/repositories.ts`; `src/main/schedules/reach.ts` |
| The line on MCP tools of a run on Codex | `codexToolsLine` in `src/shared/schedules/acceptance.ts` |
| Whether two paths name one folder of a run | `src/main/schedules/same-folder.ts` |
| The run's approval policy, its push and its other writes to GitHub | `src/main/schedules/approval.ts`, `src/main/vendors/claude/push-guard.ts`, `scheduledRunCommand` in `src/main/agent/product-guard.ts`; on Codex `harness/hooks/guard.mjs` with `harness/lib/scheduled-run-command.mjs` |
| The review drafts of a run: what it may name, the limit of 10, their end | `src/main/schedules/reviews.ts`; the drafts themselves — `startForRun` of `src/main/github/pr-review-draft.ts`, `src/main/github/pr-review-agent.ts` |
| The tool `review_draft_start` and what the Session is told of it; the script it writes with | `src/main/mcp/review-server.ts`, `src/main/mcp/agent-instructions-review.md`; `harness/bin/pr-review-draft` |
| What the Session of a run is told of its last message | `SCHEDULED_RUN_INSTRUCTIONS` in `src/main/vendors/claude/options.ts` |
| The Project's private skills of a run, and their names for the Assistant and the editor | `src/main/schedules/skills.ts`, `codexSkillsLine` in `src/shared/schedules/acceptance.ts` |
| Attention items and notifications | `scheduleAttention` in `src/main/assistant/core/sources.ts`, `notifySchedule` in `src/main/notify.ts` |
| The Session on the Canvas | `src/main/agent/node-sessions.ts` |
| A restart in the middle of a run | `src/main/agent/continuity.ts` |
| Windows: the background, the login item, the tray | `src/main/schedules/tray.ts`, `src/renderer/settings/GeneralSection.tsx` |
| A Linked machine | the channel marks in `src/shared/ipc/schedules.ts`, the filter in `src/main/ipc/schedules.ts` |

Main tests: `test/unit/schedule-scheduler.test.ts`, `test/unit/schedule-run-outcome.test.ts`,
`test/unit/schedule-run-model.test.ts`, `test/unit/schedule-run-lines.test.ts`,
`test/unit/schedule-approval-roots.test.ts`, `test/unit/schedule-windows-background.test.ts`,
`test/unit/schedule-skills.test.ts`, `test/unit/product-guard.test.ts`, `test/unit/scheduled-rule-build.test.ts`,
`test/contract/scheduled-run-writes.test.ts`, `test/contract/schedule-accept-place.test.ts`,
`test/contract/schedule-worktree.test.ts`, `test/contract/git-under-project-account.test.ts`,
`test/contract/schedule-base-branch.test.ts`, `test/unit/schedule-reach.test.ts`,
`test/contract/schedule-several-repositories.test.ts`,
`test/unit/schedule-several-approval.test.ts`, `test/unit/schedule-several-lines.test.ts`, `test/contract/schedule-claude-push.test.ts`,
`test/contract/schedule-run-handover.test.ts`, `test/contract/schedule-codex-start.test.ts`,
`test/contract/schedule-tray-wiring.test.ts`, `test/contract/schedule-review-drafts.test.ts`,
`test/contract/schedule-review-tool.test.ts`,
`test/contract/schedules-linked.test.ts`, `test/e2e/schedules-missed.spec.ts`, `test/e2e/schedules-linked.spec.ts`.
