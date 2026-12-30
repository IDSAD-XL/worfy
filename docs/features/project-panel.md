# Project panel

Where a window starts and what stands beside the Orchestrator's conversation. Two Features. **The start of a window**
is the view a window opens on: the conversation of the Project's Orchestrator, or the Canvas. The **Project panel**
stands right of that conversation and answers three questions about the Project: what waits for you (Needs you), what
the work made (Results) and what is in work (In work). An **Ask** is one thing that waits for you now in one Project.
Terms are explained in [Concepts](concepts.md); the conversation itself is a Session view, on [Sessions](sessions.md).

## The start of a window

### Behaviour

**The view a window opens on.** A window opens on the Orchestrator's conversation of the active Project, with the
Project panel beside it, or on the Canvas. "Open worfy on" in Settings → General chooses: Orchestrator until changed,
or Canvas. The choice is kept on the Machine and holds for the next window; the windows already open keep their view.
The Canvas stays a view with its View button ([App shell](app-shell.md#view-buttons)).

- A change of Project keeps the view on screen: the conversation shows the Orchestrator of the Project now open, the
  Canvas its Canvas. A Project the window has shown before is there at once, with its conversation and In work as they were
  left, and is read again behind that ([Projects](projects.md#project-switcher)).
- A Project that has an Orchestrator shows its conversation while the Orchestrator starts; "Starting the Orchestrator…"
  stands only in one that has none yet.
- A window that starts on the conversation lays the Canvas out once, unseen, then hides it. Its first show finds React
  Flow, its Terminals and its Browsers at their real size, as in a window that started on the Canvas.
- When worfy cannot start the Orchestrator, "Starting the Orchestrator…" gives way to "The Orchestrator did not start:"
  with the reason and **Retry**, which asks again.
- In a window on a Linked machine whose Projects cannot be reached, the line that says why stands over the Session view
  too, not only over the Canvas ([Link](link.md)).

**Ways back to the conversation.**

- Every other Session but a Product Session, a read-only one too, has "← Orchestrator" at the start of its header, in
  place of the Session's icon. It opens the Orchestrator's conversation, as the palette's "Go to Orchestrator" does. A
  header under 1200 pixels wide shows the arrow alone; its name and tooltip still say where it goes. A Subagent's window
  keeps its arrow back to its parent instead.
- "N need you" on a Project's card in the sidebar opens that Project, then its Orchestrator's conversation with the
  panel on Work ([App shell](app-shell.md#sidebar)).
- A Code story and the Runs view opened from the conversation or the panel go back there on Esc
  ([Code stories](code-stories.md), [Flight Recorder](flight-recorder.md)). Esc in the conversation's input field
  leaves the turn running ([Sessions](sessions.md)).

### How it works

- The view belongs to the window, not to a Project. A window asks main for "Open worfy on" once, when it opens, and
  starts on that view unless the person has already opened one. A refusal of main leaves the default, the
  Orchestrator's conversation. A change of Project never changes the view. Why: [ADR-0119](../adr/0119-window-start-and-project-panel.md).
- The conversation is the Orchestrator's ordinary Session view, not a view of its own.
- The e2e tests start on the Canvas: their launch sets `WORFY_OPEN_ON=canvas`, which main answers while the Machine has
  not chosen, and never writes to the settings file. The spec of the start on the conversation sets `orchestrator`.

### Implementation

| What | Where |
|---|---|
| The view a window starts on, the Canvas laid out once unseen, where Esc leads back | `src/renderer/session/navigation.ts` |
| "Open worfy on" in Settings → General | `src/renderer/settings/GeneralSection.tsx`, the setting `openOn` in `src/shared/settings/app-settings.ts`, the e2e override in `src/main/settings/store.ts` |
| "The Orchestrator did not start" and Retry | `src/renderer/session/SessionView.tsx` |
| The line of a Linked machine over the Session view | `src/renderer/machines/WithMachineNotice.tsx` |
| "← Orchestrator" | `src/renderer/project-panel/ToOrchestrator.tsx` |

Main tests: `test/unit/open-worfy-on.test.tsx` (the setting, the start view, a change of Project, Retry, the line of a
Linked machine), `test/unit/view-return.test.tsx` (where Esc goes back), `test/e2e/orchestrator-start.spec.ts` (the start
on the conversation in the built app within the start budget, a question answered from Needs you, both themes,
accessibility, the first show of the Canvas after the start), `test/e2e/session-back.spec.ts` (a Subagent's window back
to its parent, the palette to the Orchestrator).

## Project panel

### Behaviour

**Where it stands.** Right of a Session's transcript stands the rail: Binding and Subagents. The Orchestrator has the
Project panel in its place, and no other Session has it; it shows once the Layout names the Node the Orchestrator.

- The panel is 320 pixels wide. Its left edge drags it from 320 to 640 pixels, and so do ← and → on that edge; a double
  click puts back 320. The width is kept in the app settings of the Machine, as the sidebar's.
- The conversation keeps at least 360 pixels. Short of room the panel narrows to 320 pixels, then folds into a strip of
  40 pixels at the window's right edge, with the number of Asks. A click on the strip opens the panel over the
  conversation, and Esc closes it again. With the sidebar at its default width, a window 1280 pixels wide shows the
  whole panel and one 800 pixels wide the strip.
- The chevron right of the tabs, "Collapse the Project panel", folds it into the strip by choice, kept on the Machine
  too; a click on the strip in a window with room unfolds it.
- "+" left of the chevron, "Add to the Project panel", has two items: Scheduled tasks opens the Schedules view, and Pin a
  Card pins a Card of the Project as the tab Pinned Card ([Results and Library](results.md), "Pinned Card").
- Toasts and Getting started stand at the right edge of the conversation, left of the panel, of the strip and of the
  panel opened over it, as far as a whole toast still fits in the window ([Notifications](notifications.md)).

**Tabs.** Work, Context and Session, and Pinned Card while the Project pins a Card, walked with ← and → once a tab has
the focus. Only the open tab is drawn. The panel
opens on Work; back from a Subagent's window it shows the tab it was left on, until the window is reloaded. The tab Work
and the strip carry the number of Asks.

**Work** holds four sections, Needs you, Results, In work and Waiting, in this order. A row opens its details in place of the
sections, with "← Work" back. Results — what the work made, as tiles, with the Library behind "View all" — is
described on [Results and Library](results.md).

#### Needs you

What waits for you in the Project, one Ask per line, each starting with its verb. There is no section at all when nothing
waits. An Ask of a Session has the title its Node shows on the Canvas; a title that worfy has not read yet comes a moment
later, and until then the line says "Session" and the beginning of its id. The Asks, in the order of the list:

| Verb | What waits | What the Ask shows | Where the answer goes |
|---|---|---|---|
| Answer | A Session's question with options | The question, its options and "Other", one question at a time | That Session |
| Allow | A Session's permission request | The command or action whole, Allow, Deny and the other options | That Session |
| Allow | A Profile change a Session's agent proposes (`profile_propose`) | The line "Agent proposes <field> = <value>"; the proposal's card from the Session: Field, Now, Proposed, Reason, Accept and Decline | That Session, whose Accept writes the field |
| Resume | An Autopilot run a restart cut off | What cut it off and when, Resume, Discard | Autopilot |
| Resume | An Autopilot run that ended in a failure | The reason from the run's journal, "Start again…", Dismiss | The Start Autopilot window over its Epic |
| Resume | A Session in error | The error and a field: your message continues the conversation | That Session |
| Resume | A Session a restart cut off | Why worfy did not continue it, Continue | That Session |
| Resume | A Ticket a run left to you over unknown side effects | The calls without a result, "Checked, include" | Autopilot, which takes the Ticket back |
| Resume | A Schedule paused after three failed runs | Its last error (none of a run that went in another Project), Resume | The Schedules view, on that Schedule |
| Question, Action or Answer | A Ticket of the group Waits for you | Its question whole with its options, or its one step, or — an old Ticket — its `Blocked reason:`; Details, Open Ticket | The Orchestrator, in your words |
| Answer | A round of questions a Session waits with (`/grill-me`, `/grill-with-docs`, `/wayfinder`) | Their number and titles: "5 questions: Storage, Retries, …" | That Session, which the line opens on its [poll](sessions.md) |
| Answer | A Product Session that ended its turn and waits | Its topic and the first lines of its last message | That Session, which the line opens |
| Review | The pull requests of Needs my review, Needs my answer and Needs a fix | One Ask for all of them, "N PRs need you" | The Pull requests view |
| Review | A Schedule that needs Accept | Its name, "Not accepted yet" or "Changed since the last Accept" | The Schedules view, on that Schedule |
| Accept | Ready to check of Acceptance | One Ask for the whole group, "N checks are ready" | The Acceptance view, on the first of them |

A Ticket with a `Question:` and with a check in Ready to check gives both lines: its Question, and the check in "N checks
are ready". The answer takes the Question away and leaves the check, Pass and Fail the other way round. Beside a check
an `Action:` or a bare `Blocked reason:` gives no line of its own: most often it is the check itself.

The questions and permission requests come first, the oldest first. Update first, Failed, In work and Older of
[Acceptance](acceptance.md) are not Asks.

**One Ask open.** Of the Asks answered in the panel one stands open, and a line of another opens it in place of the one
open; the other lines lead to their view or Session. A Session's question and its permission request open as the
Session's own card and are answered the same way as in that Session. An Ask of the Orchestrator itself is one line, and a
click scrolls the conversation to its card, so the same question is never drawn twice on one screen; its Ask without a
card (its Session in error) opens the Orchestrator, which is started again if it is down. When worfy cannot open it, a
toast says why.

**The Ask you are at stays open.** Without a choice of yours the first Ask answered in the panel is the open one, and a
question that comes first takes its place. A click on a line is your choice, and so is the focus or an input in the open
Ask: the Asks that come later are lines and close nothing. The choice ends when its Ask goes, or when its answer reads
"Sent"; then the first of the others opens. What you typed and did not send — an answer to a Ticket, a
message to a Session in error — stays while another Ask, another tab of the panel, the details of a row or another
Project is shown, and goes with its Ask; a new window starts without it. So does the line under it that says why the
last answer did not go, or "May have been sent: check the transcript before sending again"; it goes with the next send
too, and once the Ticket asks another thing. An answer told lost only then is not said under the new question. The options picked in a question and its "Other"
stay too, and are the same in the chat of its Session ([Questions](sessions.md)). A question that comes while no Ask is
open and nothing has the focus takes it, so 1–4 and Enter work at once. One that opens in place of another Ask, because
that one was answered here or elsewhere, does not: the keys you press next answer no question you did not open.

**An answer to a Ticket.** A Ticket blocked with `Waits: owner` says what it asks of you in its header, and its Ask takes
one of three forms; its line starts with the form's word.

- **Question** — the Ticket's `Question:` and `Options:`. The Ask shows the question whole, wrapped and never cut, its
  options as buttons (the recommended one marked "(recommended)" and framed), and a field for your own answer. An option
  or Send writes to the Orchestrator: worfy's words first — the Ticket, its question, and the request to write the
  answer into the Ticket and set it back to open — then the option you chose, or your words unchanged. When your last
  check passed before this answer, nothing is left of the Ticket: worfy's words also ask to close it then, if it has no
  PR whose merge would.
- **Action** — the Ticket's `Action:`, one step. The Ask shows the step, **Done** and, when the step names a link or
  the Acceptance, Pull requests or Schedules view, **Open**, which goes there; there is no field. Done tells the
  Orchestrator the step is done and asks it to record that and set the Ticket back to open,
  or to close it, as above; worfy writes no status.
- **Answer** — an older Ticket with `Waits: owner` and neither line. The Ask shows "No question recorded", its
  `Blocked reason:` and a field; Send writes the Ticket, its `Blocked reason:` and your words as before.

A Question and an Action have **Details**, which opens the Ticket file's section "What happens" in the panel — in a
Ticket written in another language, its first section — with the link of its `Source:` line when it has one.
Open Ticket shows its card on the Canvas. The Harness writes these lines: `ticket block <epic> <NN> <reason> --waits
owner` is refused without `--question "…?"` (with an `--option` per option) or `--action "…"`.

- During an Autopilot run the message also asks not to start the Ticket in this Wave, and the line "Autopilot runs: your
  answer waits in its queue and changes the run" stands under the field. The answer waits in the Orchestrator's queue,
  and the run's journal gets a `human-input` line, as for a message typed into the conversation
  ([Autopilot](autopilot.md)). Pass and Fail of Acceptance stay inactive during a run; this answer does not.
- After Send the Ask reads "Sent" ("Sent. The Orchestrator records it in the Ticket.") and leaves the number until the
  Ticket's `Status:` or `Blocked reason:` changes, or the Ticket asks another question or another step.
- A day without such a change and it reads "Not recorded yet", with **Send again**, as Pass and Fail do in Acceptance.
- When the "Sent" mark cannot be kept, the reason stands under the field and the Ask does not read "Sent". When the
  Orchestrator is not running, the answer is refused: "The Orchestrator is not running: open it and send again".

**The Resume Asks** open in place. A run a restart cut off has Resume and Discard, as its line on the Canvas. A run that
ended in a failure gives the reason from its journal. Only a failure gives an Ask: never a run a person stopped,
cancelled, interrupted or discarded, or that quitting worfy ended, nor one that ended with every Ticket done, no ready
Wave, only blocked Tickets left, or the last Epic of a queue waiting for you. "Start again…" opens the Start Autopilot
window over its Epic; Dismiss takes the Ask away for good, also after a restart of worfy, and so does the next
run of the Project. A Session in error shows the error and a field. A Session a restart cut off has Continue, also when it was cut off before it got its id;
a Node the user hid asks too, an archived one does not. A Ticket
left over unknown side effects has "Checked, include". A paused Schedule's Resume opens the Schedules view on its card.

**A Product Session that waits** — its turn ended, none of its Subagents or background tasks is at work, and you have
written nothing since — is an Answer line that opens it. While it works there is no such line, also in the turn it begins
by itself with the report of a Subagent. The Ask goes with your message or when its Node is archived. A
turn that ended while no window listened for the Project's Asks gives no Answer until its next turn ends.

**A Session that waits with a round of questions** is an Answer line too, the Orchestrator among them. The line stands while the chat of
the Session shows an open poll, from the end of the turn that asked it. What the agent does meanwhile does not take it away:
later messages and turns, Subagents, background tasks, an interrupted turn, an error. A round the chat does not draw as a
poll, such as one copied from a file, gives no line. The Ask goes with the answers, with any other message of yours, also
from another Machine or one that waits in the queue, with `/clear`, and when the Session is closed or its Node archived. A
newer round takes its place, with a line of its own at the end of that turn. A click opens the Session and scrolls to the
poll, and reads the earlier messages up to it when the agent has written much since; when the poll is folded or gone, the
Session opens where it stood. The answers are given there, not in the panel. A round asked before worfy started is found
when the Session is resumed, unless the agent has written some megabytes since. For a Codex Session worfy asks Codex for the
conversation, in a short process of its own: when a message reads as a round, after Resume, and when the first window opens
again after all were closed. No conversation is read twice at a time, and no more than two are read at once; rounds asked meanwhile
share the next read. When Codex does not give the conversation, the round has no line; worfy asks once more by itself a minute
later, and after that with the next event of the Project, or at once when the agent asks a new round. The poll in the chat
does not need it. A Product Session keeps its own line, with
the round in words, and has no second one; a click on it goes to the poll as well.

**When an Ask goes.** An Ask goes once it is answered anywhere: in the panel, in the Session, in its view or in another
window. The [Assistant](assistant.md)'s Dismiss does not hide it. While the panel stands open on Work, whole or over the
conversation, a question of a Session of its Project gets no toast; folded into the strip it hides none, and a question
of another Project keeps its toast. The system notifications do not change.

**"N need you" in the sidebar.** The card of a Project in the sidebar shows "N busy · N need you". "N need you" is the
number of Asks in Needs you, the number the tab Work shows, without the answers that read "Sent". It replaced "N PR need
you" and "N waits", and it counts something else:

- the pull requests that need you are one Ask, not one per pull request;
- a Ticket counts only when it is blocked and waits for you (`Waits: owner`); a Ticket that waits for the team or for
  another Machine is no longer in the number, and the dot of the Pipeline button still shows it. Its question is one,
  and its checks count with those of Ready to check, which are one Ask together;
- the questions and permission requests of Sessions, the rounds of questions they wait with, the Resume Asks, a Product Session that waits, the Schedules that
  wait for you and Ready to check of Acceptance are in it.

The badges of the View buttons Pull requests, Acceptance and Schedules take their numbers from the same Asks: Pull
requests the pull requests of the open Project that need you, Acceptance the checks Ready to check of every Project,
Schedules those of every Project that wait for your Accept or are paused ([App shell](app-shell.md#view-buttons)).

#### In work

The Tickets on a Stage of the Pipeline other than Queued and Done that are neither blocked nor waiting for you, each a
row with the Ticket's title over three steps: **Working** (Implementing), **PR** (CI, Agent review, Human review, Check,
Release) and **Landing** (Gate & merge, Awaiting merge, Deploy, Closing), the step it is on marked.

- Rows stand under their Epic, "worfy-memory · 5 of 7 done", with the chip Autopilot on the Epic a run drives. No Wave
  number: a Ticket taken or done has none. The Epic's name opens its [Epic overview](epic-overview.md) over the whole
  main area; Esc or **Back** comes back to the panel.
- At most five rows, the most recently claimed first; the rest are "N more in Pipeline", which opens the Pipeline.
- A live Session of the Project that is bound to no Ticket shows under "Without a Ticket" only while its turn goes; a
  click opens it.
- A Project without Epics shows "Plan your first epic →", which opens the Orchestrator and sends it nothing. With Epics
  and nothing in work the section is not drawn.
- A row's details hold its step, its PR ("No PR yet"), who works on it ("No agent seen on it"), the Stage and for how
  long, and Open Ticket (its card on the Canvas). A Ticket a live Session of its own is bound to has "Open Session". A
  Ticket of a Wave, worked on by a Subagent of the Orchestrator, has "Open in the Orchestrator": the tab Session with
  that Subagent's row marked.
- A row whose Ticket has a screenshot or a clip in its Evidence shows the newest one left of its title.

#### Waiting

The Tickets blocked without a `Waits:` line: they wait for a release, a date or your later word and ask nothing now.
They are no Ask — not in Needs you and not in its number on the tab, the strip or the Project's card. The section is
folded, its heading "Waiting N"; open, it shows one line per Ticket: its title and its `Blocked reason:`. With no such
Ticket the section is not drawn.

#### Context and Session

**Context** holds two blocks. **Instructions** lists the files the agents of the Project read, those that are there:
the CLAUDE.md of each repository, the personal CLAUDE.md of the Claude home, the AGENTS.md of each repository, the
rules.md of the Profile and the rules of the Harness plugin Sessions load (its rules for every agent, its shell rules for Claude Code, its writing rules
for every agent but an implementer and a scout, its rules for the Orchestrator and the user's own Harness rules). Each row says where the file comes from and its size; Open opens it in
the app the system assigns to Markdown, and a file that turns out not to be Markdown, or is gone, is refused with the
reason under the list. **Claude memory** is the panel of [Settings → Claude memory](claude-memory.md) for this Project.

**Session** holds the rail's blocks as they were: Binding ([Workflow](workflow.md)) and Subagents ([Sessions](sessions.md)).

#### On a Linked machine

A window on a Project of a Linked machine shows the panel with the Asks of the Projects it has access to, their texts
masked ([Masking](masking.md)). With read-only
access every answer in Needs you is inactive, with the reason as its tooltip; a round of questions opens its poll, which says the reason. Instructions and Claude memory are the
files of the Machine worfy runs on: such a window shows neither, says why in each block, and asks nothing. Results
shows the pictures of that Machine, and the tab Pinned Card shows its Card, but Pin, Pin a Card and Unpin are inactive
at any access ([Results and Library](results.md)).

### How it works

- **One hub of Asks in main** for the app, whatever the number of windows and Projects. It keeps the list of every
  Project while a window is subscribed, built by one pure function over a snapshot of the primary sources: the Sessions'
  questions, permission requests and errors, the Tickets of the workflow model, Acceptance, the PR inbox as last read,
  the newest Autopilot run from its journal, the Schedules and the Session Nodes. Why one count and not one per place:
  [ADR-0119](../adr/0119-window-start-and-project-panel.md).
- **It polls nothing.** Each source tells the hub when a Project's part may have changed. A Project's list is built at
  most once a second; the same list is never sent twice; a new list gets a larger revision, and a window keeps the list
  with the larger revision. No model is asked. A window that asked while no list could be made is sent the first one there is.
- **One source that cannot be read hides nothing of the others.** Its own Asks are missing, or stay as they were for the
  Tickets, the log says why, and the next build reads it again. A run's journal the system refuses to read is left out of
  the runs of every Project, with one line in the log, so the newest run is the newest of those that can be read. While a
  journal newer than that run cannot be read, the run is shown but not kept, and the next build reads the journals again:
  one is asked for after 5 seconds, any later one comes with the next change of the Project. Autopilot alone does not go by
  such a list: with a journal it cannot read it continues no run by itself.
- **The command or action of a permission request shows its hidden characters** as `\uXXXX`, as its card does.
- **Its own records are two**: the answers to Tickets you sent ("Sent"), and the failed runs you dismissed. They live in
  `asks.json` in the Project's data folder, so they survive a restart; an answer is kept as the Ticket and its `Status:`,
  `Blocked reason:` and question or step at the time, never your words. Nothing is written into a repository
  ([ADR-0005](../adr/0005-worfy-own-state-inventory.md)).
- **One rule of who a Ticket waits for**: the owner, a Machine, the team, an agent, or no one, from its Stage, its
  `Status:` and its `Waits:` line. The Pipeline's dot, the notifications, Acceptance and Needs you read it, each with its
  own meaning: Needs you and Acceptance take only the owner, the notifications a person (the owner or a
  Machine), the Pipeline's dot everyone but an agent.
- **The answers go by the channels that exist**: the answer to a question and to a permission request, a message to a
  Session, Resume, Discard and include of Autopilot, the Start Autopilot window. The list itself is a read with the
  Project's read access; "Sent" and Dismiss are writes, refused to a read-only Linked machine.
- **The Assistant and the panel.** The Assistant reminds and offers over every Project; the panel shows what is open in
  one Project and takes the answer. Their lists are separate: the Assistant's Dismiss leaves the Ask in the panel.
- **Speed.** A hidden tab is not drawn. The hub is part of the main-thread budget scenario of
  [ADR-0116](../adr/0116-main-thread-budget.md).

### Implementation

| What | Where |
|---|---|
| The Ask, the list of Asks of a Project, their order and count | `src/shared/asks/asks.ts` |
| Who a Ticket waits for | `src/shared/asks/who-waits.ts` |
| Stage → step of In work | `src/shared/asks/stage-step.ts` |
| The hub of Asks, its sources in the app, its records | `src/main/asks/hub.ts`, `src/main/asks/sources.ts`, `src/main/asks/session-polls.ts` (the rounds of questions), `src/main/asks/history-reads.ts` (how many histories of Codex are read at a time), `src/main/asks/session-titles.ts` (the titles of the Sessions), `src/main/asks/app.ts`, `src/main/asks/store.ts` |
| The channels `asks.get`, `asks.changed`, `asks.answerSent`, `asks.dismissRun` | `src/shared/ipc/asks.ts`, `src/main/ipc/asks.ts` |
| The Asks in a window | `src/renderer/project-panel/asks-store.ts` |
| The panel, its tabs, its place, the strip | `src/renderer/project-panel/ProjectPanel.tsx`, `src/renderer/project-panel/place.ts`, `src/renderer/project-panel/tab.ts`, `src/renderer/project-panel/project-panel.css` |
| Needs you, the answer to a Ticket, the Resume Asks | `src/renderer/project-panel/NeedsYou.tsx`, `src/renderer/project-panel/needs-you.ts`, `src/shared/chat/ticket-answer.ts`, `src/renderer/project-panel/needs-you-actions.ts`, `src/renderer/project-panel/ask-drafts.ts`, `src/renderer/project-panel/ResumeAsk.tsx` |
| The toast held back while Work is open | `src/renderer/project-panel/work-shown.ts`, `src/renderer/session/question-toast.ts` |
| Waiting | `src/renderer/project-panel/Waiting.tsx` |
| In work | `src/renderer/project-panel/InWork.tsx`, `src/renderer/project-panel/in-work.ts`, `src/renderer/project-panel/in-work-sources.ts`, `src/renderer/project-panel/in-work-actions.ts` |
| Context: Instructions and Claude memory | `src/renderer/project-panel/ContextTab.tsx`, `src/main/projects/instructions.ts`, `src/main/ipc/project-instructions.ts`, `src/renderer/claude-memory/ClaudeMemoryPanel.tsx` |
| "N need you" on a card, the badges of the View buttons | `src/renderer/shell/sidebar/ProjectsSection.tsx`, `src/renderer/shell/views.tsx` |

Main tests: `test/unit/asks.test.ts` (every row of the table, the order, "Sent" and "Not recorded yet", the stops of a
run, a Product Session with and without a working Subagent, Stage → step, who a Ticket waits for);
`test/contract/asks-hub.test.ts` (a source's change reaches the window, the same list is never sent twice, a Linked
machine sees only its Projects, the records survive a restart, nothing goes into the repository);
`test/contract/asks-session-titles.test.ts` (the title of a Session worfy runs, on Claude Code and on Codex);
`test/unit/session-polls.test.ts` (which round a Session waits with, how far back it is looked for, that its text is not kept, and when a history that could not be read is read again);
`test/contract/main-thread-budget.test.ts` (the hub within the budget); `test/unit/project-panel.test.tsx` (tabs, width,
strip, a narrow window); `test/unit/project-panel-needs-you.test.tsx` and `test/unit/project-panel-resume.test.tsx`
(answers, one Ask open, the answer to a Ticket during a run, read-only); `test/unit/project-panel-in-work.test.tsx` and
`test/unit/project-panel-in-work-sources.test.tsx`; `test/unit/project-panel-context.test.tsx`,
`test/unit/project-instructions.test.ts`; `test/unit/project-pulse-line.test.tsx` ("N need you" on a card);
`test/e2e/orchestrator-start.spec.ts`.
