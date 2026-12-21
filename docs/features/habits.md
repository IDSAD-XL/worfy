# Habits

A **Habit** is one short phrase of the owner, an instruction such as "If the port you need is taken, kill the process
on it and go on without asking." The enabled Habits of a Session's Project go to the model with each of the owner's
messages, beside the owner's text and never inside it. This page covers how Habits are stored, what limits they have,
how they reach the model and where the owner manages them. New to the terms: start with [Concepts](concepts.md).

## Habit

### Behaviour

**Fields.** Each Habit has an id, its text, a switch (enabled or not), a scope, a source and the time it was created.

| Field | Values |
|---|---|
| Scope | `project`: the one Project it is saved in; `all`: every Project of the Machine |
| Source | `typed`: typed by the owner; `question`: saved from a question of the agent; `repeat`: from a phrase the owner repeated |

**The text.** One line of plain text, from 3 to 120 characters once the spaces at both ends are trimmed. A text with a
line break (one at either end too), a tab, another control character or an invisible format character (a bidi
override, a zero-width space, a byte order mark, a tag character) is refused, and so is an empty one. A refusal says why,
and nothing is saved.

**The limit.** A Session takes at most 10 enabled Habits: those of its Project and those of every Project together. A
Habit that would make an eleventh, added enabled or turned on, is refused with the reason, which names the Project by
its name: turn one off or remove it first. A Habit of every Project counts against each Project, so it is refused when
any Project already has 10, and the refusal names that Project, which may be another one than the Session's. A
disabled Habit is always accepted. A Project removed and added back keeps its Habits, and the check did not count it
while it was away: when it comes back with more than 10 enabled, the read for a message gives only the first 10 in the
order below, and the list shows them all.

**The order.** The Habits of every Project come first, then those of the Project, each group in the order they were
created.

**Who writes a Habit.** Only the owner, from worfy's window. No agent tool, Card API operation, MCP server or canvas
tool can add, change or remove one.

#### On a Linked machine

A Linked machine reaches none of the Habit channels: a Habit is written, listed and changed only at the screen of the
Machine whose Sessions would use it. A Claude Session's history that a Linked machine reopens shows the Habits a message
got all the same, in the folded hook row described in [In the chat](#habits-in-a-message).

### How it works

A Habit is worfy's own state ([ADR-0005](../adr/0005-worfy-own-state-inventory.md)), kept in worfy's data folder and
never in a repository. The Habits of a Project lie in `habits.json` of the Project's data folder, next to its settings;
the Habits of every Project lie in `habits.json` of worfy's data folder. A change of scope moves the Habit from one file
to the other and keeps its id, source and creation time. The new file is written first and the Habit leaves the old one
after, so a failed write leaves it in both files, never in neither; a Habit found in both is shown and sent once,
as the file of every Project has it, and its next change or removal clears the other copy.

Both files are written as the other settings files are: to a temporary file in the same folder, then renamed over the
old one, so a crash leaves the old file or the new one. A file that cannot be read, or does not match its form, is set
aside next to itself as `habits.json.unreadable-<time>`, a line goes to the log, and the store goes on with an empty
list.

### Implementation

- `src/shared/habits.ts`: the shape of a Habit, the rules of its text and the limit of 10 enabled.
- `src/main/habits/store.ts`: the store over both files; its read for a message gives the enabled texts in order, at
  most 10. Its writes are called only by the IPC handlers below, and no other module names the files.
- `src/shared/ipc/habits.ts` and `src/main/ipc/habits.ts`: the channels `habits.list`, `habits.add`, `habits.update`
  and `habits.remove`, and the event `habits.changed`, all of them local to the Machine. After each write that went
  through, main sends `habits.changed` to every window with the Project and the file it changed (`project` or `all`;
  a change of scope counts as `all`). The event carries no Habit and nothing answers it, so it writes nothing.
- `src/main/storage/json-file.ts`: the atomic write and the set-aside of an unreadable file.
- Tests: `test/contract/habits-store.test.ts`, which also checks the event after each write, that no other channel,
  Card API operation or canvas tool names a Habit, that nothing outside the IPC handlers calls the store's writes and that no module outside the
  store names `habits.json`.

## Habits in a message

### Behaviour

**What the model gets.** Each message the owner sends a Session, from the input field, a Card, Autopilot, the
Orchestrator or a Product Session, reaches the model with the enabled Habits of the Session's Project, one per line, at
most 10: those of every Project first, then the Project's own, as the chip counts them. They are read again for each
message, so a Habit turned on or off reaches the next message of a Session that already runs. The owner's text is never
changed: the message in the chat, the queue, the transcript, search and the Session's name hold it as it was typed.

**Masking.** The Habits are masked as the Session's messages are, by the Project's Masking and in the Session's table:
a value of a detected category or a word of the Project's own list in a Habit reaches the model as its placeholder.

**Who gets none.** A Session in no Project, a Session whose Project was removed from the list (its Habit file is not
read), a Subagent, a side question (`/btw`) and worfy's one-shot requests (the draft of a Habit or of a Project's
profile, a Code story, the terminal's AI, the narrator) get no Habits.

**A file edited by hand.** The Habit files lie in worfy's data folder, where a hand edit or an agent could write a text
the store's own checks would refuse. Before a message, a Habit whose text is not one line of 3 to 120 characters is
left out, and a line goes to the log with its id and the reason, never its text; more than 10 enabled give the first 10.

**In the chat.** A Claude Session's transcript keeps the Habits a message got as the context of a `UserPromptSubmit`
hook, next to the owner's message, not in it. Reopened, the chat shows it as a folded hook row, «UserPromptSubmit
hook», whose Habits show only when the row is opened, as it shows the context of the Harness's own hooks: the transcript
does not say which hook gave which context. A Codex Session's history shows nothing of them.

### How it works

**Claude.** The Agent SDK options of every Session's query carry a `UserPromptSubmit` callback hook next to the
PreToolUse and cache hooks. Claude Code runs it on each prompt of the main thread, before the model reads it, together
with the Harness's own `UserPromptSubmit` hooks; each hook's context reaches the model on its own. The hook answers with
the Habits as `additionalContext`; with no Habits, a prompt of a Subagent, or Habits that cannot be read, it answers
nothing and the prompt goes on as without it. Being a callback in worfy's own process, it needs no approval in Claude
Code's `/hooks`.

**Codex.** Codex has no field for context of one turn, and runs a hook only after the owner trusts it in its `/hooks`,
so the Habits go as developer context instead. The thread's start gets them in `developerInstructions`, next to the
instructions of worfy's MCP servers; a resumed thread gets the current list even when it is empty, and its first turn
tells the list again, as its history may hold an injected list later than its instructions. Before a turn starts, when the list changed since the thread was last told, worfy appends one
developer message with the new list (`thread/inject_items`); the message says that a later list replaces an earlier one,
and an empty list says that none apply any more. An unchanged list sends nothing. A message steered into a running turn
tells nothing. A compaction keeps the start's `developerInstructions` and drops the appended messages, so after it the
next turn tells the list again when it differs from the start's. When Codex refuses the appended message, a line goes
to the log, the turn starts all the same, and the next turn tells the list again. `/compact` and `/review` are not the
owner's messages and tell nothing. Codex keeps the appended message in the thread's history, and its `thread/read` does
not return developer messages, so the history shows none of it.

### Implementation

- `src/main/agent/app-registry.ts`: `sessionHabitsOf`, the one seam both Vendors read the Habits through: the Project
  by the Session's folder among the Projects the Machine lists now, the first 10 enabled, the text check and its log line.
- `src/main/agent/session.ts`: every process of a Session reads its Habits at each prompt (`SessionStart.habits` in
  `src/main/vendors/session.ts`).
- `src/main/vendors/claude/options.ts`: `habitHooks`, the `UserPromptSubmit` hook; one-shot requests
  (`draftSessionOptions`) never carry it. `src/main/vendors/claude/query.ts` and `src/main/agent/fake-query.ts` run it on
  the fake agent of tests and e2e runs.
- `src/main/vendors/codex/session.ts`: `codexHabitsText`, the start's `developerInstructions` and the
  `thread/inject_items` before a turn.
- `src/shared/transcript/parse.ts`: the hook row of a reopened Claude chat.
- Tests: `test/contract/habits-hook.test.ts` (Claude, on the fake agent), `test/contract/habits-codex.test.ts` (Codex,
  on the fake app-server), `test/unit/transcript-hooks.test.tsx` (the row in the chat).

## The Habits chip

### Behaviour

**The chip.** Under the input field of a Session, at the end of the Model, Effort and Permissions pickers, a chip reads
«Habits · N»: N counts the enabled Habits the Session's Project sees, its own and those of every Project, and is at
most 10, the Habits a message gets. Where the line is too narrow for the pickers' captions, the chip's caption
«Habits ·» goes together with «Permissions», and the number stays; the tooltip and the button's name say what it
counts. The count follows a change made elsewhere at once: in another chip of the same Project, through **Don't ask
this again**, or a Habit of every Project changed from a chip of another Project. The chip is not there while no Session runs, for a Session without a Project, in a Product Session, whose
field has no pickers, nor in a window of a Linked machine.

**The popover.** A press on the chip opens a popover over it with every Habit the Project sees, in the order above.
Each row has:

- a switch that turns the Habit on or off;
- its text in a one-line field: Enter saves the edit, and the field goes back to the saved text when it loses the
  focus; spaces at the ends alone are no edit, as the store trims the text;
- the scope, **This Project** or **All Projects**: a press moves the Habit;
- **Remove** (×);
- for an enabled Habit past the first 10 (a Project removed and added back, see the limit above), a muted row with the
  note «not sent: over 10»: the message does not get it.

The head of the popover shows how many Habits a message gets out of 10.

Below the list, the field **+ New habit** adds a Habit of this Project with Enter; an empty field adds nothing. A
counter beside it shows the characters typed out of 120, and neither this field nor a Habit's text takes a 121st
character (counted in Unicode code points, so most emoji count as one). A draft from a question (below) may be longer:
the field then takes only edits that shorten it. When the store refuses a change, such as a text that is too short or an eleventh
enabled Habit, its reason shows as text at the bottom of the popover and the field keeps what was typed. While a change
is on its way to the store, another press (a second Enter, a second click of a switch) sends nothing; after an added
Habit the field is cleared only if it still holds the text that was sent. Esc closes the popover.

**Add habit….** The Command palette command «Add habit…» shows the Session view and opens the same popover with the
focus in the **+ New habit** field. Without a running Session of the Project in the Session view, the command says so
instead. A window of a Linked machine has no such command.

### Implementation

- `src/renderer/session/HabitsChip.tsx`: the chip and its popover. `src/renderer/session/composer/Pickers.tsx` draws it
  after Permissions, inside the pickers: the bar counts the pickers as 420 px wherever it breaks into lines, so the chip
  takes no room from Modes and Send, and a narrow line cuts the model's value first. A Product Session shows no pickers,
  and so no chip. `src/renderer/session/habits-asks.ts`: `openAddHabit()`, what the palette calls. Styles:
  `src/renderer/session/habits-chip.css`.
- `src/renderer/palette/commands.ts`: the command «Add habit…».
- Tests: `test/unit/habits-chip.test.tsx`, which also checks that the chip reads its list again on `habits.changed`.

## Don't ask this again

### Behaviour

**Where.** When the agent stops with a question, the owner can turn that stop into a Habit with **Don't ask this
again**. The action is on:

- a question card (the agent's AskUserQuestion) of a running Session, while it is open, and once it is answered, then
  together with the answer; a declined or cancelled card has none;
- the agent's last message, when its last paragraph of prose ends with «?», its turn ended after it (not interrupted,
  not with an error) and the Session waits for the owner. It goes as soon as the owner sends a message. No other
  message has it. A fenced code block or a quote at the end of the message is skipped: a message that ends with a
  query whose last line is `WHERE id = ?`, or with a quoted `> Why does it crash?`, asks nothing, unless the paragraph
  of prose above it is a question. A fenced block inside a list item counts as one too. A quote takes the plain lines
  after it up to a blank line, but a list item or a heading right after a quote is prose again. A «?» inside inline
  code (`` `WHERE id = ?` ``) or inside the address of a link (`[text](address)`, `<address>`) does not count, and
  three backticks with another backtick later on the line («```npm test``` passes») are inline code, not a fence.

It is there only where the Habits chip of the same Project is on the page, so never in a window of a Linked machine,
nor for a Session without a Project. A Product Session's chat never shows it.

**The draft.** A press reads «Drafting…» while worfy asks the model for one phrase: one line in the imperative, at most
120 characters, that names the situation and the action, such as "If the port you need is busy, kill the process on it
and go on without asking." The situation comes from the question (and, for a message, the text above it), the action
from the owner's answer when there is one. A general permission ("local actions are safe") is what the request is told
not to write: the experiment behind Habits found it does not work. Nor a class of situations ("hung test processes"):
the request is told to name the very thing the agent stopped on (the port, the lock file, the folder, the process by its
role, as in "Kill the process that holds the test lock or blocks the test run yourself, and go on."), because in the
experiment the class did not reach the case in front of the agent and the named thing did. When the model's phrase is longer than 120
characters or more than one line, it is not cut: the draft is the question itself, on one line. So it is when the
request fails, takes more than a minute, or Claude Code is not there.

**Saving.** The Session view shows, and the chip's popover opens with the draft in its **+ New habit** field and the
focus in it. Nothing is saved until the owner presses Enter there; closing the popover saves nothing. Saved, the Habit
belongs to this Project and its source is `question`; a Habit typed after it is `typed` again.

### How it works

The request is one one-shot request of Claude Code on Haiku (the cheapest model), whatever the Vendor of the Session:
no tools, a structured answer, no transcript kept, in worfy's own folder outside every Project. It carries at most
2,000 characters of the question, 1,000 of the answer and the last 1,500 of the message above the question. Of a very
long message the window sends only the last 100,000 characters above the question, the most the channel takes, so a
long message still gets the model's phrase. Under the
fake agent of the e2e runs no request is made and the draft is the question.

### Implementation

- `src/main/habits/propose.ts`: the prompt, the request and the fallback to the question.
- `src/shared/ipc/habits.ts` and `src/main/ipc/habits.ts`: the channel `habits.propose`, local to the Machine; it saves
  nothing.
- `src/main/vendors/one-shot.ts`: the request's `model` option; the Claude driver (`src/main/vendors/claude/one-shot.ts`)
  runs it as the request's model.
- `src/renderer/session/DontAskAgain.tsx`: the action; `src/renderer/session/asking.ts`: which message asks;
  `src/renderer/session/QuestionCard.tsx` and `src/renderer/session/Transcript.tsx` draw it.
  `src/renderer/session/habits-asks.ts`: `openHabitDraft()`, which opens the chip of the Project with the draft.
- Tests: `test/contract/habits-propose.test.ts`, `test/unit/habits-dont-ask.test.tsx`.
