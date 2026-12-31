# Transcripts and usage

Four Features around a [Session](sessions.md). A **Transcript** is the record of a Session on screen. **Claude home** is what
worfy reads from Claude Code's own folder. **Memory** is the memory figure of worfy's own processes, not Claude's memory.
**Limits** are the subscription windows of each [Vendor](vendors.md) in the toolbar. Terms are explained in [Concepts](concepts.md).

## Transcript

### Behaviour

**Rows.** With Detailed on (see "Compact and Detailed" below), a prompt, Claude's text as markdown (streaming while it arrives; its links stand out in the accent colour and
open in the default browser, as in [Projects](projects.md)), folded thinking, tool calls in one line with a tick
or an error, a Subagent, a hook that said something (and a Codex Stop hook while it runs), a notice, a result and an error. A row shows its time: `HH:MM`, a date for
another day (`Oct 4`), and a year for another year (`Dec 31 '25`). The full time is in the tooltip. The user's own messages (a
prompt and a slash command) stand at the right edge, with "you" and the time to their right and the box's right side in the
accent colour; every other row starts at the left.

**A long Transcript.** It opens on the last 4 MB of the file, and "Load earlier" adds older windows in front. Up to 150 rows,
as Detailed counts them, are all drawn. Past that, only the rows in sight and 1000 pixels around them are, at most 250. The renderer keeps the newest 5000
live events of a Session.

**Past and live.** A view of a Session with a transcript shows the file first and the live events after it, with no turn twice.
A message Claude Code took into a turn that was already running is in the file only as a queued command, not as a user
message. The file is read with it as the user's prompt, so the message stays on screen when the view reads that part from
the file: after a restart of worfy, or when Autopilot starts the Orchestrator again.

**While the history is read.** A chat that takes longer than 150 ms to read shows grey outlines of messages at the bottom,
where the last ones will stand. After 5 seconds words stand over them: "Still loading…", or "Still loading from Studio…"
in a window of a Linked machine named Studio. When the rows come, the end of the chat stays where it was. "No messages yet" means
that the history was read and is empty; when only the part read last has no message, "Load earlier" stands there. A history
that was not read says why, with "Retry", which reads it again. A chat
shown before opens on its last copy at once, with no outlines. While the history of a Session that runs already is read,
its new messages are there, and "Loading earlier…" stands over the top of the chat; "Load earlier" turns the same small
ring while it reads. The same holds in the chat of a Subagent and of a Product Session, and for the Assistant's section
until its screen comes. The outlines stand still in a hidden window and when the system asks for less motion. A screen
reader hears one message, "Loading the messages…".

**Compact and Detailed.** A Transcript opens Compact: what the agent did between two messages (thinking, tool calls, hooks,
"Added by Claude Code") is one line of icons, in order, with the time of its first step at the left and, at the right, the
number of steps and how long they took: `14 steps · 1 min 20 s`. There is an icon for reading, editing, the terminal, search, the web, a skill, MCP,
thinking, a hook, a text of Claude Code and any other tool; steps of one kind in a row share an icon with a number, `×5`.
An icon's tooltip names the step, its argument and how long it took. A click opens the step under the line as Detailed
draws it, and a second click closes it; the arrow at the start of the line opens all of them. When the icons do not fit, the
older ones become `+38` at the start, and a click on that opens every step too. With the keyboard the line is one Tab stop: the
arrows, Home and End go along it, Enter opens. Find (⌘F) and "Show in Transcript" open the step they go to; "Show in Transcript" opens and lights that one step alone, also where its icon stands for twenty.

**A call and its hooks.** The icon of a hook is a bolt. A tool call and the hooks that ran for it stand in one thin frame: the hooks
before the call, the call, the hooks after it, with the hooks quieter. Like calls in a row share one frame and its numbers. A call
without a hook of its own is never in a frame. It stands beside it, so the line may be an icon longer than without frames. Where
several hooks before and after their calls would take still more room, the frame has one icon for all of them, after the calls. A
transcript file names the call of a hook. A live hook names only its tool, so it goes to the open call of that tool, and to all
of them when the agent made several at once. A hook stands by itself when its call is not certain: it names no tool, the calls do not
stand together, or a Subagent is at work, whose own calls have hooks too (a housekeeping task, such as a live-update watcher, does not count). So do the hooks of no call, such as SessionStart and Stop,
and every hook of a Codex Session, whose name tells no tool. A failed step keeps its own icon and colour in a frame.

**Thinking.** A Session of Claude Code and the Assistant's chat ask for a summary of the thinking (`showThinkingSummaries`), since
the models from Opus 4.7 on send none by themselves. It turns thinking on for nobody. A block of thinking that came
without a text, as in older Transcripts, is not shown and not counted, in Compact and in Detailed.

A command that runs in the background keeps a pulsing icon until its task ends, also after the turn, and its tooltip says "running"
in place of a time; so does a call with no answer yet while its turn runs. A step that failed, and a hook that failed or blocked
(by its exit code or by its JSON answer), has an icon in the colour of an error and a line under the icons with its
name and the start of the error: the latest three, and "N more failed" for the others. Messages, permission requests,
questions, cards of Subagents, the end of a turn and a compaction keep rows of their own. Cards of Subagents
stand together: a hook that went well, or a text of Claude Code between two of them, goes into the line before the cards, or into
the one after when there is none before. While a turn runs, the last line says beside its last icon what the agent does now and for how
long, and "Move to background" stands there too.

A button in the header, "Detailed", draws a row for each step in place of the line. The choice is per Session, in the
window's local storage, and follows the Session to its new id. A Product Session's chat shows no steps, so it has no such button.

**Sequence.** A switch `Transcript | Sequence` in the header of the Session view and of a read-only view, a Subagent's
too, shows one turn as a sequence diagram in place of the log; "Detailed" is hidden while it does. In the default window the
switch shows its icons, and its names only in a wider header. A turn runs from a message of the person to their next one.
`‹ Prompt 5 of 6 · 3 turns ›` picks it, the last one first, from the messages the Transcript holds; while the Transcript has
an earlier part not read yet, it says "of the last 6", and ‹ on the first reads that part. Inside, a section per turn of
Claude Code, `Turn 1 · you` or `Turn 2 · report from Explore`, folds to its header with its length and number of steps.
Lifelines: You, Agent, each Subagent of the turn and each tool called. A call is a solid arrow with the tool's name as a
coloured chip and its argument in monospace: a file's name bold and its folder dim, a command's program bold. A short
answer that went well stays on the call's line (`✓ 0.4 s`); an error and a call of 10 s or more answer with a dashed
arrow of their own. Calls whose times overlap stand in a frame `parallel ×N`, a failed call and its repeats in `retry ×N`,
and three or more calls of one tool in a row fold into one line (`Read ×14`) that opens on a click. A call stands once: a
repeated one in its `retry` frame, not in the `parallel` one too. A Subagent's lifeline
runs from its start to its end, its steps on it; what came after the person's next message stands after a line that says
so, with its report marked. When the agent's process stopped (an error, a closed Session, worfy down), what still ran
ends there: a call with no result answers `no result: the agent stopped first`, and a Subagent's lifeline ends. A compaction is a band across every lane. A click
on a step opens its panel: the tool, the argument, its start, its length and the first line of its result or error, and
"Show in Transcript", which goes back to the log and lights the call. The text is the text of the events the
Transcript shows, placeholders of Masking included. A Session that Claude Code has not named yet has no Sequence.

Above the diagram, the strip **Where time went** splits the turn's time into Tools, Model, Subagents, Waiting for you
and Compaction, each with its length and share. Each moment goes to one part: a wait for you first, then a compaction,
then a call (the call that started a Subagent counts as Subagents), then the model while a section runs; a background
Subagent counts only while no section runs. A Claude Code Session's turn takes worfy's journal of its states (see
[Storage and diagnostics](storage-and-diagnostics.md)): a wait for your answer is a dashed arrow from Agent to You of
its own, so a `git push` that waited 25 minutes for a permission answers in its own 2 s, and its panel shows "Waited for
you"; a compaction starts at its `compacting` status; and each section's header shows its duration, tokens and cost
(the rise of the Vendor's running total). A turn from before the journal — or of a Session worfy did not run — says it
has no journal and shows no waits and no section numbers. A wait with no end in the journal ends by the rule of
[Work track](work-track.md#how-it-works): it goes on only while worfy runs the Session. A stretch in which the agent went quiet (no sign of life for
10 minutes) is a mark `quiet N min` on the Agent's lifeline; in a live turn the time the computer slept is no part of it. In a turn read from the files that is 10 minutes or more
inside a section with no record of the turn, no wait for you, no Subagent running and no compaction, and only in a turn
the journal covers.

**Open in Sequence** of Run history's Links (an Orchestrator turn, an agent) and of Work track's Span panel (a Session
turn, a Subagent) opens the Session view straight in Sequence, on the turn a moment falls in: the last message of the
person at or before it, read from the earlier part of the transcript when the Transcript has not read that far. The
section that holds the moment is scrolled to the top and lit. A button left of the picker, `← Run history` or
`← Work track`, goes back there once; the Session stays on that turn.

**A live turn.** The last turn of a Session worfy runs, when its message was sent while worfy held the Session, grows in
the Sequence as its events come: new calls, their answers, a new section, the report of a Subagent. Steps of a background
Subagent appear as it takes them, after the agent's answer too, and its report starts the next section. While the
Session waits for your permission or answer, the dashed arrow to You says `waiting for you · 12 s` and counts on; once
answered, it keeps the length of the wait. Below the diagram, while anything of the turn runs, a line says what the agent
and each working Subagent are doing now and for how long, as the line at the end of the Transcript does; it goes when all
of the turn has ended. While the view stays at the bottom, it follows the new rows; a section Open in Sequence scrolled
to stays in view until you scroll yourself. A call still running and a wait still open count up to now in the strip
Where time went and in the panel's "Waited for you". The live turn is built from the stream, not from the journal of
states: its waits are the stream's permission and question requests, a `quiet N min` mark comes from the stream's own
quiet signal, and its sections' headers show no tokens or cost. It does not say it has no journal.

**What the Sequence does not show.** An older turn of a Codex Session is read from Codex only when you open it, by a
short `codex app-server`; the last one is read again while it is open and the thread changed. Codex keeps no transcript of a Subagent, so each of its Subagents is one lifeline from its
start to its end with no steps on it. Such a turn has no journal of states and says nothing of one. A window on a
Project of a Linked machine reads no older turn of its Sessions: the channel of a turn is `local`, so the window asks
its own Machine, which has no transcript of that Session. The Sequence asks no model: there is no summary of a turn
and no diagram of a Session's states.

**Masked values.** A Session's events carry the placeholders Masking put in place of hidden values (`‹API_KEY_1›`), as the
model got them. The Transcript shows the real values instead, in prompts, the agent's text (prose and code alike) and
thinking, and on a question card with its answer, each with a dashed underline and its placeholder in the tooltip. The
name of an attached file shows them too, without the underline. Tool calls show what the agent ran, placeholders and
all, and so does a link: the address it shows is the one it opens. "As the model saw it" above the log, there while the
Transcript has masked values, shows the placeholders; Copy takes a message as it is shown. A comment on a quote keeps the
quote with the placeholders, in its draft too: a selection that starts or ends inside a shown value takes the whole value. The values come from the Session's table in worfy's data folder, so they are back after a restart of
worfy. A window on a Linked machine shows the placeholders: the table never leaves the Machine the Session runs on.
The history it reads from the agent's own transcript (the earlier part, "Load earlier", a Subagent's records, a Codex
thread) holds what the model got, a value opened by "Send as is" or a key in a tool's result included; for a Linked machine
main masks it on the way out. Each value of the Session's table becomes its placeholder, and the Project's Masking
detectors mask the rest, in Mask even in Detect only, into the same table, so the window on this Machine shows the real
value behind the new placeholder. Every text of an event is masked, a tool's whole input with the keys of its objects
included; only the fields that name an event's kind or link it to another (`type`, `kind`, `toolUseId`, …) stay as they
are. The Subagents of a Session (the Agent tool's result, a Subagent's last answer, a task's status, a Codex tree) and
its Binding signals (the `ticket claim` command, a skill's arguments), asked or pushed, the Project search's snippets and
titles, the Session titles of the history and the count of Find come masked to a Linked machine the same way: a piece of
a real value finds nothing there. These texts and the Session titles are read whole and cut to their length limits, or
reduced to the line a list shows, only after masking, never inside a placeholder: a value where a cut falls, or whose
spelling the line would change, is masked whole, and no piece of it goes out. A window gets them cut the same way. A placeholder that stands for a value of the file is not found by the search, nor by
Find in the part not loaded yet: the file holds the value, not the placeholder.

**Tables.** A table in an answer of the agent, of Claude Code or Codex, reads as data; the agent is told nothing of it. A column
in which each cell that is not empty holds one number, all with the same unit (`94 %`, `11 min`, `$0.12`, `1 234`), stands to the
right, unless the agent aligned the column itself. A time of two parts, a date, a version and a column of different units are text, and
so are numbers with a leading zero (`04`, `03.12`) and fractions of different lengths with a zero at the end of one (`1.9` beside
`1.10`). Dates such as `12.11` and `31.10` cannot be told from fractions and count as numbers. From three rows on, a header is a
button: the first press sorts down, the second up, the third gives the agent's order back; a press that selects words of a header
does not sort. Equal rows keep their order, and empty cells and dashes go last either way. "Bars", an icon over the
table's right corner while the pointer or the focus is in the table, draws a line under each number of the table, from zero, a
negative number the other way. While the answer is being written its table grows as plain text: no alignment, sort or bars until it is
done. While the find bar is open the rows stand in the agent's order, which find counts in, and the chosen order comes back when it
closes. A table wider than the chat scrolls inside itself. The order and Bars live in the memory of the window:
another Session and back keeps them, a restart does not. Tables in Tickets, ADRs and pull requests are as they are written.

**Find.** ⌘F opens a find bar over the Transcript. The query needs 2 characters, and case is ignored. It searches user messages,
Claude's text, thinking, a tool's name and one line about it, a Subagent's description, a hook's name and output, notices and
errors. It does not search a tool's whole input or result. It counts the text a row shows, so a hook's output and an added notice
count up to their first 20 000 characters. Matches count oldest first, as "1 of M". At most 5000 are painted. The part
of the file not loaded yet counts too. Masked values count as the Transcript shows them: the real value is found and the
placeholder behind it is not, and with "As the model saw it" the other way round. A link and a message with comments on quotes show
placeholders, so those are found there. The real values go nowhere for that: main takes them for the part not loaded yet from the
Session's own table, and a Linked machine finds placeholders only.

**Search across a Project.** "In transcripts" in the Command palette takes 3 to 200 characters. It covers only user messages and
the agent's replies, in Claude Code's transcripts and in the Project's Codex threads together, and answers up to 20 hits with a
120-character snippet, within 200 transcripts and 64 MB; a Codex thread counts as one transcript. Each hit ends with the logo of
its Vendor. Picking a hit opens the Session. The details are in [App shell](app-shell.md).

**Read-only view.** A Session started elsewhere opens in the same view, marked "Read-only: started in terminal" or "Read-only:
started in Claude desktop". A Subagent's opens as "Read-only: Subagent transcript". Without a file it says "No transcript of this
Session yet"; for a Codex thread Codex does not find in a folder other than `~/.codex`, where it looked and where older ones are, or that the login shell did not answer ([Vendors](vendors.md)). A Session worfy started, a Product Session and an earlier conversation of the Orchestrator too, opens here
while it does not run, for example after a restart of worfy or from "In transcripts". Its source reads "worfy" and its
line "Not running — Resume to continue", with Resume beside it. Resume continues the Session on its Node with the Node's
Vendor and kind, as the Node's own Resume does, or on a new Node when none names it, and the view becomes the live one. A
refusal of Resume shows next to the button. While worfy runs that Session, the line reads "Running in worfy", and Open
shows the live view. The Orchestrator's current conversation reads "The Orchestrator's conversation" while it does not
run, with Open to the Orchestrator. A Session of worfy that a process outside worfy runs reads "Still running in terminal"
or "Still running in Claude desktop" and has no Resume until that process ends. Where a Session was started goes by the
rule of the history ([Sessions](sessions.md)). Until the Canvas's Nodes and the live Sessions are read, the line is
"Read-only" with no button. A Codex thread worfy started has Resume while a Node names it, a read-only one too; without a
Node it reads "Read-only: started in worfy", and its Resume is in the history. A Codex thread started outside worfy opens there too: its transcript is read from Codex, whole, its answers
are labelled `codex`, and its chip says `unknown`, because Codex does not say whether the thread still runs. While a Subagent's transcript is open, the back arrow or ⌘[ goes to what started it.

#### Windows

The find bar opens with Ctrl+F, and back is Ctrl+[.

### How it works

- **One schema for live and file.** Parsed transcript lines and live events are the same `AgentEvent`s, so one fold and one set
  of rows draw both. An unknown record becomes an `unknown` event, and the parser never throws, because the format belongs to
  Claude Code.
- **The file is the record.** Nothing in the renderer store is saved ([ADR-0002](../adr/0002-worfy-is-a-view-over-the-workflow.md)).
- **Where live starts in the file.** Messages, tool calls and tasks carry ids that both sources have. The live part starts at the
  first shared id, and goes back over the prompts that open the live events.
- **Real values by a local channel.** The view reads a Session's table of Masking by `agent.maskingTable`, a `local` channel
  that the link never opens, once a text holds a placeholder and again when a new one comes. The events carry
  placeholders, and the `claudeHome` channels that give a Linked machine text read from a transcript — the transcripts,
  the Subagents and their push, the search, the titles, Find — mask it on the way out, as `bindings.signals` and its push
  do.
- **The Sequence draws a finished model.** A Session's turn comes from `claudeHome.agentTurn`, read from its files where
  the transcript index runs, not in the window ([ADR-0116](../adr/0116-main-thread-budget.md)). The window subscribes to
  it while it shows it, and main pushes it again as the files grow; a Codex Session's turn is asked when it opens, and the last
  one again when the Project's history gives the thread another time of change (`src/renderer/claude-home/reread.ts`). A Subagent's
  window builds its own turn from the events it read. Its rows are drawn as the Transcript's are, at most 250 around the
  visible part. Main hands the index the folder of the journals of states with the question; the index reads the
  Session's journal there next to its transcript, so the main thread parses neither.
- **A live turn comes from the stream.** The running turn is built in the window from the Session's events, with the
  waits from its permission and question requests. Its Subagents' steps are the lists the Session's store keeps per
  Subagent apart from the window of 5000 events. While a Sequence view is open, those lists keep every step of the
  turn — 10 000 events in all, then the oldest steps of the Subagent that stepped longest ago go first —, and the list
  of a finished Subagent stays; the store names it as ended, so it has no status line, also when only the Codex tree
  says it ended. Once the view closes, they go back to the latest 100 steps of each Subagent still running, 20 lists at most. Steps
  the list no longer held when the view opened come from the Subagent's file when the transcript index read one.
- **Budgets.** The read of a big turn stays off the main thread: for a turn of 5638 calls with 60 background
  Subagents, whose files hold about 72 MB, the ask and a push after one more step hold the main thread at most 50 ms
  each ([ADR-0116](../adr/0116-main-thread-budget.md)). `pnpm test:frames` measures the frames of the Sequence on that
  turn, scrolled to its end and back, and of a live turn with five background Subagents at work, by the same frame
  budget as its other parts.
- **A tail is safe to re-read.** The cursor moves only past complete lines and carries the file's identity, so a truncated or
  replaced file gives a `reset`.

### Implementation

| What | Where |
| ---- | ----- |
| Parsing records | `src/shared/transcript/parse.ts` |
| Reading a file from a cursor | `src/main/claude-home/tail.ts` |
| The outlines, the small ring, a read that failed; when and with which words | `src/renderer/theme/kit/Skeleton.tsx`, `src/renderer/theme/kit/Spinner.tsx`, `src/renderer/theme/kit/loading.ts`, `src/renderer/session/ChatRead.tsx` |
| Fold, rows, drawn window | `src/shared/chat/fold.ts`, `src/renderer/session/row-window.ts`, `src/renderer/session/Transcript.tsx`, `src/renderer/session/rows/` |
| Tables | `src/renderer/markdown/DataTable.tsx`, `src/renderer/markdown/data-tables.ts`, `src/renderer/markdown/data-table.css`, `src/shared/markdown/table-number.ts` |
| Find | `src/shared/transcript/find.ts`, `src/main/claude-home/transcript-find.ts`, `src/renderer/session/transcript-find.ts`, `src/renderer/session/SessionFind.tsx` |
| Compact and Detailed | `src/shared/chat/work-rows.ts`, `src/shared/agent/hook-calls.ts`, `src/renderer/work-strip/WorkStrip.tsx`, `src/shared/chat/steps.ts`, `src/renderer/session/transcript-view.ts`, `src/renderer/session/DetailedButton.tsx` |
| Sequence | `src/renderer/agent-turn/SequenceView.tsx`, `src/renderer/agent-turn/sequence.ts`, `src/renderer/agent-turn/live.ts`, `src/renderer/session/store.ts`, `src/renderer/agent-turn/turn-store.ts`, `src/renderer/agent-turn/ViewSwitch.tsx`, `src/renderer/agent-turn/session-mode.ts`, `src/shared/agent-turn/model.ts`, `src/shared/agent-turn/time.ts`, `src/main/usage/transcript-index/turns.ts` |
| Masked values | `src/renderer/session/transcript-view.ts`, `src/shared/masking/shown.ts`, `src/shared/ipc/agent.ts`, `src/main/ipc/agent.ts`, `src/main/masking/store.ts`, `src/main/ipc/claude-home.ts`, `src/main/ipc/bindings.ts`, `src/main/agent/session/masking.ts` |
| Project search | `src/main/claude-home/search.ts`, `src/renderer/palette/CommandPalette.tsx` |
| A Codex thread's transcript | `src/main/vendors/codex/history.ts`, `src/main/vendors/codex/sessions-on-canvas.ts`, `src/main/ipc/claude-home.ts` |
| Read-only view | `src/renderer/session/ExternalSessionPanel.tsx`, `src/renderer/session/read-only-line.ts`, `src/renderer/session/session-source.ts` |
| Loading and following a file | `src/renderer/claude-home/useClaudeHome.ts` |

**Data flow.** The renderer asks `claudeHome.transcript` for the last window. Main reads the lines, parses them and answers events
and a cursor. Later reads continue from the cursor, and "Load earlier" reads back from the start of what is loaded.
`joinPastAndLive` (`src/shared/chat/past-and-live.ts`) joins the file's events with the live ones, and `foldTranscript` turns them into rows.

**Main tests.** `test/contract/transcript-parse.test.ts`, `test/contract/transcript-find.test.ts`,
`test/unit/transcript-find.test.ts`, `test/unit/transcript-compact.test.tsx`, `test/unit/work-strip.test.tsx`, `test/unit/sequence-view.test.tsx`, `test/contract/agent-turn-run-history.test.ts`, `test/unit/sequence-live.test.tsx`, `test/unit/sequence-live-script.test.ts`, `test/contract/main-thread-budget.test.ts` (the big turn), `test/e2e/frame-budget.spec.ts` (the parts `sequence` and `live-turn`, report-only: printed, not judged), `test/unit/session-find.test.tsx`, `test/unit/data-table.test.tsx`, `test/unit/table-number.test.ts`, `test/unit/session-find-masked.test.tsx`, `test/unit/session-read-only-resume.test.tsx`,
`test/contract/session-history-tail.test.tsx`, `test/e2e/session-history-tail.spec.ts`, `test/e2e/external-session.spec.ts`,
`test/contract/codex-history.test.ts`, `test/e2e/codex-transcript-search.spec.ts`.

## Claude home

### Behaviour

Claude home is Claude Code's own folder, `~/.claude`, and the folder `CLAUDE_CONFIG_DIR` names when the environment of the
login shell sets it: the Sessions worfy starts get that environment, and a second Claude Code account kept through the
shell writes its transcripts and live Sessions there. worfy reads each folder of that list and writes nothing there from
this Feature; the one transcript worfy makes is the copy of "Fork from here" ([Sessions](sessions.md)). It gives worfy
three things for a Project: the live Sessions, the past Sessions and their transcripts, from every folder at once. The
same list serves the search, the rule of Resume, the Orchestrator's saved Session, the Masking's prune, Work track, the
Flight Recorder and the Limits ledger.

The folder is spelled as the environment gives it; one that names `~/.claude` itself is listed once — through a link, or
in another letter case on macOS and Windows. A Session whose transcript lies in two folders (one copied into the other)
is read once, from its newest file: the list, the conversation, its Subagents and turns, the search, Work track, the
Flight Recorder and the Limits ledger alike. An open view goes over to the other file, read from its start, once that one
becomes the newest. A folder that cannot be read does not keep a conversation from opening from another. With one folder
in the list nothing more is looked for: of a Session with files in two project folders of it, the conversation and the
search read the first by name. When the login shell did not answer and the Sessions got the minimal environment, the list
may miss a folder: then the Masking deletes no table, and the Orchestrator keeps its saved Session, on Claude Code and on
Codex, rather than take a missing transcript for gone. A message to it fails, and the chat and the Node say that the shell did
not answer and that worfy is to be started again. For Codex this holds until that start, also when a later read of the shell
succeeds: its folder is the first one ([Vendors](vendors.md)). A test or e2e run sets `WORFY_CLAUDE_HOME`: then that folder alone is read, and the
shell's folder never reaches a test.

The folder of each [Vendor account](vendors.md) of the Machine (Settings → Vendors) follows them in the list, spelled as the
account keeps it; for Codex likewise after `~/.codex` and `CODEX_HOME`. A folder already in the list is not read twice.
Every reader above finds the transcripts and live Sessions of an account's folder as it finds those of `~/.claude`, and
so do Work track, the Limits ledger and Run history; a folder that joins the list while worfy runs — an account added, a
login shell that answered late — is read from the next question on, with no restart. A
live or past Session found in an account's folder carries the id of that account, by which the interface can show the
account's label; a Session of `~/.claude` or of the shell's folder — the first account — carries none. The Canvas and the
rule of Resume read the list with the ids. The Codex threads of an account's folder are not on the Canvas yet: worfy asks
Codex for its history through one app-server, which reads the folder the first account runs in: `CODEX_HOME` of the login
shell, else that of worfy's own environment, else `~/.codex`, and the same one until worfy starts again. Threads begun in
another folder are not in the list ([Vendors](vendors.md)).

**A live Session** is an entry in Claude Code's registry of Sessions whose process runs and whose start time matches, so a reused
process id does not count. Its status is idle, busy or unknown. A Session started outside worfy gets a read-only Node when it starts, placed
next to its Ticket or Epic when its Binding is already known. The Node stays, finished, after the process is gone. A Node the user
removed does not come back during this run of the app. A Session worfy runs gets no such Node.

**A past Session** is a transcript file that Claude Code wrote, or the copy of one that "Fork from here" made; after the
copy only Claude Code writes it.

**Which Sessions belong to a Project.** A Session belongs when its working directory is the Project's root, one of its worktrees or
inside them. A folder's name alone proves nothing. A Session whose working directory cannot be read counts only for a local caller,
and only in the folder with the exact name.

**Following changes.** The list updates as files change, within a second: main sends the live Sessions when they changed. While a
Session is live, main also looks every 2 seconds whether its process runs, because a process can die without removing its file.
Every 30 seconds the list is read afresh, for a change whose event was lost. A Linked machine with a worfy that does not push is
asked every 5 seconds while it has a live Session.

#### On a Linked machine

A Linked machine's call is judged strictly: an unknown working directory does not count, and the root must be a Project or a worktree
of one.

#### Windows

- A path compares without case.
- A process's start time comes from a PowerShell script, asked in batches of 25 ms, and cached for 30 seconds.

### How it works

- **Read-only by decision.** These are Claude Code's files, and worfy's own state lives in its data folder
  ([ADR-0002](../adr/0002-worfy-is-a-view-over-the-workflow.md), [ADR-0005](../adr/0005-worfy-own-state-inventory.md)). The
  exception is the Amendment of ADR-0005 of 2026-12-03: when the person presses "Fork from here", worfy makes one new
  transcript next to the source, under a name that is not taken. It writes no transcript that exists.
- **Where things are.** A live Session is `sessions/<pid>.json`, a past one is `projects/<folder>/<id>.jsonl`. The folder name comes
  from the working directory: non-alphanumeric characters become `-`, and a name over 200 characters is cut with a hash added.
- **A file is read at both ends.** A history row needs the head and the tail: 64 KB each, the head growing to 1 MB when needed. At
  most 16 files are read at once, and the result is cached in memory by size and modification time. A working directory is looked
  for in up to 32 MB or 1000 lines.
- **Watching is debounced.** The folders are watched two levels deep, changes are reported after 150 ms, and the registry is also
  polled every 250 ms, by one timer for all windows and Projects. A new folder gets one more listing after 1 second, because a file
  written before the watch starts is otherwise missed.
- **A list starts few processes.** The worktrees of a Project are asked of git again when the files of its repository that name them
  changed, and after 30 seconds at most. A list that failed, or came back empty for a repository with linked worktrees, is asked
  again each time. On macOS and Linux the start of a live Session's process is read with `ps` once in 30
  seconds; that the process still runs is asked at every list, with no process started. A reused process id whose new owner has no
  registry file of its own is noticed at the next list when a list saw the id free, and within 30 seconds otherwise.
- **A list asks about few files.** The folders are listed every time, so a new and a removed transcript are in the next list. In a
  watched folder a transcript is asked for its size and time when the watch reported a change of it, when it was written in the 2
  seconds before the last ask, and after 30 seconds at most: that is how long a change whose file event was lost can stay out of the
  list. Without a watch, and under one that started before the Claude home existed, every transcript is asked each time.

### Implementation

| What | Where |
| ---- | ----- |
| Live and past Sessions, watching, process checks | `src/main/claude-home/registry.ts` |
| The kept lists of worktrees; the one poll of the registry folder | `src/main/claude-home/worktree-lists.ts`, `src/main/claude-home/registry-poll.ts` |
| The user's model and effort | `src/main/claude-home/user-model.ts` |
| The list of Claude Code and Codex folders of the Machine (ADR-0124) | `src/main/storage/vendor-homes.ts` |
| The folder's path, `WORFY_CLAUDE_HOME` in tests | `src/main/storage/paths.ts` |
| Handlers and subscriptions, one watcher per client and Project | `src/main/ipc/claude-home.ts` |
| Channels | `src/shared/ipc/claude-home.ts` |
| Renderer | `src/renderer/claude-home/useClaudeHome.ts` |
| Read-only Nodes | `src/renderer/claude-home/session-nodes.ts`, `src/renderer/canvas/overlays/SessionNodes.tsx` |
| Sidebar section, history popover | `src/renderer/shell/sidebar/SessionsSection.tsx`, `src/renderer/session/HistoryPopover.tsx` |

**Data flow.** `claudeHome.sessions` answers the lists and subscribes the client to `claudeHome.changed` for that Project. The watcher
also passes the live Sessions to `liveSessionListeners`, which is how `src/main/notify.ts` sees a Session go idle.

**Main tests.** `test/contract/claude-home-registry.test.ts`, `test/contract/claude-home-registry-missed-event.test.ts`,
`test/contract/claude-home-registry-processes.test.ts`, `test/contract/claude-home-registry-watch-cost.test.ts`,
`test/contract/claude-home-isolation.test.ts`, `test/contract/claude-home-process-starts.test.ts`,
`test/contract/claude-home-link-root.test.ts`, `test/contract/claude-home-search.test.ts`, `test/contract/claude-config-dir.test.ts`,
`test/contract/claude-home-two-copies.test.ts`,
`test/contract/vendor-account-homes.test.ts`, `test/unit/vendor-homes.test.ts`, `test/unit/vendor-homes-readers.test.ts`.

## Memory

### Behaviour

The popover of the version chip in the footer shows how much memory worfy's own processes use, on its last row. It
reads `412 MB` below 1024 MB and `1.3 GB` above, and `…` before the first sample. The tooltip names the Feature and splits the sum:
`Main … · Windows … · GPU … · Other …`. Terminal sessions are not counted. "Memory in the version popover" in Settings → General turns it off
in every window. It is on by default.

#### On a Linked machine

The figure is always of the Machine the window runs on.

### How it works

Nothing is read when no one looks: the timer runs only while a window has the figure open and the setting is on. A window that
opens a stopped sampler gets a sample at once. A reload drops the old page's opens, because that page sends no close.

### Implementation

| What | Where |
| ---- | ----- |
| The sampler, every 5 seconds over `app.getAppMetrics()` | `src/main/diagnostics/memory.ts` |
| Sum and formats | `src/shared/memory.ts` |
| Handlers, channels | `src/main/ipc/memory.ts`, `src/shared/ipc/memory.ts` |
| The figure | `src/renderer/memory/AppMemory.tsx`, `src/renderer/memory/useAppMemory.ts`, `src/renderer/shell/footer/VersionChip.tsx` |
| The setting | `src/renderer/settings/GeneralSection.tsx`, `src/shared/settings/app-settings.ts` |

**Main tests.** `test/unit/memory.test.ts`, `test/contract/memory.test.ts`, `test/contract/memory-app.test.ts`,
`test/unit/app-memory.test.tsx`, `test/e2e/memory.spec.ts`.

## Limits

### Behaviour

The toolbar shows "Limits" with a section per Vendor, the same for every Project. The Session view does not repeat them. Before
any data arrives it says "no data yet". A window without data says "no data". What took the 7-day window, by Ticket,
role, round and model, is the [Limits ledger](limits-ledger.md): an estimate from the tokens of each response, calibrated
by the window shown here.

- **Claude Code** comes first, with a bar per window of the plan: 5-hour and 7-day. A plan without the 5-hour window shows the
  7-day bar alone; a plan that has the window but no data for it yet shows its bar with "no data".
- **Codex** has a section only while the user is signed in to it. Its bars are the windows its plan reports, shortest first, each
  labelled by its length (`5h`, `weekly`). A plan that reports no windows shows "No limits reported".
- **Short labels.** The toolbar shows a window's label in its short form: `5h` for Claude Code's 5-hour window and `7d` for its
  7-day one; for Codex `5h` stays, `weekly` becomes `7d` and `daily` becomes `1d`. A label without an obvious short form (`monthly`,
  `annual`) stays as it is. The full label stays in the value's tooltip and in the bar's accessible name (`5-hour limit`).
- **Vendor logos.** Every section, Claude Code's too, starts with its Vendor's logo in the text colour and shows no Vendor
  name, to save the toolbar's width: the section's tooltip and its accessible name (`Codex limits`) name the Vendor. A section
  without bars shows its logo beside its line: `No limits reported`, `no data yet`.
- **One line per window.** A Vendor's windows stand one above the other, one compact line each: the label, the value and the
  reset time, with a thin bar under them; the labels, values and times line up between the lines. The text is 10 px, and the
  reset line is the time alone (`Thu 09:00`), with `resets …` as its tooltip. A Vendor that reports more than two windows gets
  a second column of two. This is the same with one Vendor and with several.
- **Rolling digits.** When a share changes, its digits roll to the new value. The first value shows at once, and so does
  every new one under Reduce motion. A screen reader gets the final value.
- **Several sections** make the panel compact, so it fits next to the rest of the toolbar in a 1280 px window and the Project
  title with its branch line stays whole: no "Limits" heading and a thin line between the sections.
- **A section per Vendor account.** A Vendor with two accounts or more ([Vendors](vendors.md)) gets a section per account,
  each with its own windows and the account's label beside the logo (the first account's is `Default` until renamed); the
  tooltip and the accessible name say `Claude Code · Work limits`. An e-mail never shows. With one account per Vendor the panel
  is as described above.

- **Value:** the used share, `62%`. Without a share it is the status in words: allowed, near limit, limit reached.
- **Reset:** `14:20` for the 5-hour window and `Thu 09:00` for the 7-day one, with `resets 14:20` and `resets Thu 09:00` as their
  tooltips; a Codex window longer than a day shows the weekday too.
- **Colour:** changes at 60% and 85%. A near-limit status also gives the first colour, and a rejected one the second; so does a used-up
  Codex window.
- **After the reset:** once the reset time has passed, the share and the status were those of the old window. Until the
  next numbers come the bar says `unknown`, with no colour and no reset time.
- **Old data:** older than an hour, the bar dims and its tooltip ends with `as of 13:05`.
- **Narrow window:** up to 1100 px wide, each bar shows its value alone, with no "Limits" heading, label or reset time. The
  value's tooltip names the rest: `5-hour: 62% · resets 14:20`, with `· as of 13:05` for old data.

#### The share of the week on the Canvas

The Limits ledger counts what the work of this Machine took of the 7-day window: the tokens of each model response,
weighed by the API's prices and turned into a share of the week by the current window's rate. Run history shows it in
full ([Flight Recorder](flight-recorder.md), "Where the Limits went"). On the Canvas it is a figure of the last 28 days:

- **The chip on a Ticket card and on a Session Node:** `≈3% · 91% cached`. It stands on a line of its own at the bottom of
  the card, and the card is one line taller, only while the ledger has tokens for that Ticket. The tooltip gives the
  share and the window it is counted at (`week at 30%`), the tokens and the share of the context read from the prompt
  cache, and the API dollars, marked `API-equivalent`. When the pointer comes to the chip, the tooltip adds the first
  pass and the rework, the roles, the models and the cache losses of that Ticket or Session. An Epic frame has no chip.
- **The Orchestrator Node** shows the same chip, `≈15% · 90% cached`, where its dollars were, with the Session's dollars
  in the tooltip and, on hover, the Session's rounds, roles, models and cache losses.
- **Without an estimate** — the window's share is unknown, or under 5 % just after a reset — the chip and the Node show
  the tokens (`42K tokens`) and the tooltip says why.
- **Codex work** has tokens and the cache-read share only: its responses weigh nothing in Claude's window, so it never
  shows a share of the week or dollars.

The figures are read again every two minutes while the window has focus, and on the Orchestrator at the end of a turn, no
sooner than 20 seconds after the read before.
The Session view's header shows the same share in its field **Week** ([Sessions](sessions.md)).

### How it works

- **Three sources.** The SDK's `rate_limit_event` from any Session, and from requests worfy makes itself: the Assistant's Sessions, its checks of Slack and Jira, the text of Summary and the live summary of a Product Session. The `rate_limits` that Claude Code passes to the status line
  command, copied to a file by a small script worfy puts in front of the user's own command. And a usage request of the SDK.
  Claude Code updates the status line up to about three times a second while it streams, so the script rewrites the file
  only when its content changed, and at most once in 5 seconds. A change that comes sooner waits for the next update of
  the status line, which may come only with the next turn.
  worfy watches that file's folder and also checks the file every second (on Windows only the check, see below).
- **Passive sources first.** The usage request goes every 30 minutes, and is skipped while the passive sources are fresh. It
  costs no tokens: its process keeps no session and has no settings, MCP servers, tools or API keys
  ([ADR-0058](../adr/0058-terminal-ai-assist-process.md)). It times out after 30 seconds. Autopilot can ask for a fresher value.
  A window that is refused never counts as fresh, so worfy asks about it every 30 minutes until the refusal ends. The answer
  counts as of the moment of the ask: a refusal that came while the answer was on its way is newer than it.
- **Another plan or account.** The window of the new one may reset earlier than the known one, and then its status line looks like
  that of an old terminal: worfy leaves it out, and asks the usage request at once. The answer decides, so the bar and the
  threshold of Autopilot show the new share within about a minute. This request goes at most once a minute, however many terminals
  draw, and a failed one is not repeated by itself: until an answer comes, the merge rule below holds. An old terminal may draw
  for days, so the pause grows with each such request: 1, 2, 5, 10, then 30 minutes. Only a reset worfy has not seen before, in a
  line or in an answer, starts it anew. So where two known windows take turns, as with a Session of the old account beside a
  terminal of the new one, the share of the other one may stand for up to 30 minutes, and longer while a Session of the old account works at the moment of each request. An answer that names another window counts over a status line that came while it was on
  its way. Once the answer, or an SDK event, has replaced a window by one that resets earlier, an old terminal does not bring the
  replaced one back: worfy remembers the last five such windows until their resets, and asks about their lines every 30
  minutes only. So a return to the plan of before may show up to 30 minutes late, unless a Session reports it. When that request
  fails, the line counts, as if the window had never been replaced, until the next request that is answered.
- **The status line needs consent.** The user's `statusLine` in `settings.json` changes only through the Harness migration
  ([ADR-0040](../adr/0040-harness-delivery-local-marketplace.md),
  [ADR-0047](../adr/0047-harness-lessons-by-pr-early-owner-switch.md)). The user's status line keeps its output and exit code.
- **The script lives in the Harness home.** worfy copies it from the app into `~/.claude/worfy-harness/` and points the
  status line there, so removing the app leaves the status line working: the script still runs the user's own command. A
  status line that runs the copy inside the app, as earlier builds wrote it, is repointed by the Harness migration form.
  Each start of the installed app replaces that copy with its own when they differ, so an Update brings a fixed script;
  it never creates the copy and never follows a status line command of the user's own.
- **One merge rule.** A newer update replaces the older one of the same window. An update without a reset time keeps a known reset
  still ahead, and one without a status keeps the known status within the same window: resets at most an hour apart. An
  update of a window whose reset had passed when it was received says nothing about now: it does not replace a window
  whose reset is still ahead. Neither does a status line whose reset is more than an hour before the known one:
  a terminal left open since the week before draws that week's numbers again.
- **What ends a refusal.** A window the Vendor refused stays refused until its reset, or for an hour when no reset time is
  known. Three things end it earlier: a share below 100 % from the SDK's event or from the usage request (the Limits were
  reset early, or the plan was raised), a status of that window that allows work, and a reset time more than an hour later,
  which is a new window. News without a share ends nothing, nor does news of another window. The status line ends nothing
  either: a terminal draws again the numbers of its own last answer, which may be older than the refusal. With terminals
  alone, worfy learns of an early reset from the usage request, within 30 minutes. Until the time the ended refusal would
  have lasted, the status line does not bring its share back either. Nor does it take back what the SDK or the usage request
  told of a window: `limits.json` keeps when they last told that it has room (`roomToldAt`) under the shares a terminal draws
  of the same window, so a wait that hears only of such a word hears of it whichever came last. A share of 100 % is the
  exception: from a terminal too it says the window is used up, and it takes that word back.
- **A clock that was ahead.** Data stamped in the future counts as received now, so newer data replaces it.
- **A window the plan does not have.** Only the usage request can say so: a window its answer gives as null is one the plan does
  not have, and `limits.json` keeps that in `absent`. A window the answer leaves out says nothing: when the usage endpoint fails,
  Claude Code answers from earlier data and leaves out a window whose reset has passed. The other two sources leave out a window
  they have no data for, so it stays "no data". The newer word wins: the answer removes a window known before it, and data received
  after it brings the window back. The usage request is skipped while the windows the plan has are fresh.
- **Codex's windows.** Two sources: a background poll at the start and every 30 minutes, a full list that replaces what was known
  (it asks the account first and forgets the windows once the user is signed out), and the `account/rateLimits/updated` notification
  during a Codex Session's turn, which is merged into the windows last read: a window it leaves out stays, and one with a `limitId`
  other than `codex`, the quota of one model, changes nothing. They are kept in memory only; `limits.json` keeps Claude's form.
- **A Codex turn refused by its Limits** gives a `limit_reached` event before the turn's result: the windows are read again on the
  Session's own app-server, and a used-up window with a reset time is the one to wait for; otherwise it is a quota with nothing to
  wait for.
- **One window per Vendor account.** Each account keeps its own Limits: the first account of a Vendor in `limits.json` and
  `statusline-limits.json` of the data folder, as before accounts, any other in `limits-<id>.json` and
  `statusline-limits-<id>.json`, named by the account's id, never its e-mail
  ([ADR-0005](../adr/0005-worfy-own-state-inventory.md), Amendment of 2026-12-09). A Session's `rate_limit_event` goes to the
  account it was started under, whatever its Project names by then. The status line of an account's folder names the account to the script
  (`--worfy-account <id>`); "Set up…" of "Limits from terminal" points the status line of every account folder that exists,
  after the same consent. The usage request and the Codex poll of an account other than the first run in that account's
  folder, only while a Project uses it.
- **A wait reads the account of its Session.** The Limits wait of an Autopilot run, the Auto-continue of an Orchestrator and the
  Limits wait of a Session on the Canvas go by the account the waiting Session runs under. The app never leaves a Session
  waiting under another account than its Project's: while an Autopilot run goes on the account does not change, and otherwise
  "Stop Sessions and change" stops the Project's Sessions first, which ends their waits ([Projects](projects.md)).
- **Everything else reads the Project's account.** The budget of a run before a Wave, the
  threshold of a Schedule ([ADR-0118](../adr/0118-schedules.md), Amendment of 2026-12-09), the forecast of a run and
  the Assistant's actions on an Orchestrator read the window of the account the Project names
  ([Projects](projects.md)); a Project on "Work" never waits for another account's reset. The Assistant's own wake and
  its budget check and Terminal AI still read the first account's window:
  they run on the Machine, not on a Project's account. The Plan preset in Settings reads the plan of the account the
  Session works in, and names it when the Vendor has two accounts. The Limits ledger counts, in an account's window, only
  the Sessions in that account's folders, the Project's own among them, and the Assistant's calls only in the first
  account's. The list of what a Project spent still shows its work on every account: for a Project that moved to another
  account inside the window, a row's share of the week is its weight at the rate of the account the Project names now, so
  the work done on the other account shows what it would have taken there, and the rows may add up to more than the
  account's percent.

#### Windows

On Windows the app opens no watch of the data folder: it only checks the status line file once a second. That folder is also
Chromium's profile, which Chromium writes all the time, and for each event of a folder watch Node's file-watch code (libuv) made the main
process wait; the page did not answer meanwhile (worfy-polish 47). A watch given to the tracker explicitly still closes at the first
event that says the data folder is gone: Windows would send such events without end, and the check every second goes on.

### Implementation

| What | Where |
| ---- | ----- |
| Reading sources, merge, bars (pure) | `src/shared/agent/limits.ts` |
| Tracker, `limits.json` in the data folder, following the status line file; a tracker per Vendor account (`LimitsByAccount`) | `src/main/agent/limits.ts` |
| The Limits of a Project: the window of its Vendor account, the accounts the probe asks | `src/main/agent/project-limits.ts` |
| The usage request, the poll of Codex | `src/main/agent/limits-usage.ts` |
| Codex's windows and events | `src/main/vendors/codex/limits.ts`, `src/main/vendors/codex/session.ts` |
| The script behind the status line | `scripts/statusline-bridge.sh`, `scripts/statusline-bridge.mjs` |
| Handlers, channels | `src/main/ipc/limits.ts`, `src/shared/ipc/limits.ts` |
| The bars | `src/renderer/shell/toolbar/LimitsMeter.tsx`, `src/renderer/limits/LimitBar.tsx`, `src/renderer/limits/useLimits.ts` |
| The share of the week on the Canvas: the snapshot of the ledger, its words, the chip and the room on the card | `src/renderer/canvas/badges/limits-share.ts`, `src/renderer/canvas/badges/LimitsShare.tsx`, `src/renderer/canvas/badges/limits-share.css`, `src/renderer/canvas/ticket-card.ts` |
| The ledger it reads | `src/main/usage/service.ts`, `src/shared/ipc/ledger.ts` |

**Data flow.** Each source gives per-window updates to `LimitsTracker`, which merges them, saves the state and tells subscribers.
Codex's windows go to the same tracker as a list per Vendor. A window opens `limits.open`, then receives `limits.changed` with the
whole new view: Claude's state and the windows of each other Vendor signed in to. It redraws every 60 seconds so that a bar goes
stale without a new value.

**Over the link.** Both channels are open to a [Linked machine](link.md) with Read only or Full access, and none lets it write the
Limits. Of an account they tell it the Vendor, a number and the windows; the number stands in place of the account's label and id
(`linkedLimitsView`), counts from 1 among the accounts of its Vendor and stays the same while worfy runs, also after another
account is removed. The fields that leave are named one by one. The toolbar of a window on a Linked machine shows the Limits of
its own Machine, with their labels.

**Main tests.** `test/unit/limits.test.ts`, `test/unit/limits-usage.test.ts`, `test/unit/limits-plan-change.test.ts`, `test/contract/limits.test.ts`,
`test/contract/limits-watch-root.test.ts`, `test/unit/limits-meter.test.tsx`, `test/contract/codex-session-limits.test.ts`,
`test/e2e/limits.spec.ts`, `test/e2e/limits-vendors.spec.ts`; the Vendor accounts: `test/contract/limits-accounts.test.ts`,
`test/unit/limits-accounts.test.ts`, `test/unit/limits-meter-accounts.test.tsx`; a Linked machine: `test/contract/limits-linked.test.ts`; the share of the week on the Canvas:
`test/unit/limits-share.test.tsx`, `test/unit/ticket-card.test.tsx`, `test/unit/orchestrator-node.test.tsx`,
`test/e2e/limits-share.spec.ts`.
