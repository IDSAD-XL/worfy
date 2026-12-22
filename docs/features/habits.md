# Habits

A **Habit** is one short phrase of the owner, an instruction such as "If the port you need is taken, kill the process
on it and go on without asking." The enabled Habits of a Session's Project go to the model beside the owner's messages,
never inside their text. This page covers how Habits are stored, what limits they have, how they reach the model, what
they do not lift and where the owner manages them. The decision behind them is
[ADR-0126](../adr/0126-habits-in-the-users-message.md). New to the terms: start with [Concepts](concepts.md).

## Habit

### Behaviour

**Fields.** Each Habit has an id, its text, a switch (enabled or not), a scope, a source and the time it was created.

| Field | Values |
|---|---|
| Scope | `project`: the one Project it is saved in; `all`: every Project of the Machine |
| Source | `typed`: typed by the owner; `question`: saved from a question of the agent; `repeat`: accepted by the store, but nothing in worfy saves one |

**The text.** One line of plain text, from 3 to 120 characters once the spaces at both ends are trimmed. A text with a
line break (one at either end too), a tab, another control character or an invisible format character (a bidi override,
a zero-width space, a byte order mark, a tag character) is refused, and so is an empty one. So is a text with a
placeholder of [Masking](masking.md) in it, such as `‹EMAIL_1›`: it stands for a value of one Session and means nothing
in another. A Habit saved with one before this check stays and is still sent. A refusal says why, and nothing is saved.

**The limit.** A Session takes at most 10 enabled Habits: those of its Project and those of every Project together. A
Habit that would make an eleventh, added enabled or turned on, is refused with the reason, which names the Project by
its name: turn one off or remove it first. A Habit of every Project counts against each Project, so it is refused when
any Project already has 10, and the refusal names that Project, which may be another one than the Session's. A disabled
Habit is always accepted. A Project removed and added back keeps its Habits, and the check did not count it while it was
away: when it comes back with more than 10 enabled, a message gets only the first 10 in the order below, and the list
shows them all. Only one more is refused then: a new text for an enabled Habit is saved, and which Habits a message gets
does not change with it. A new scope for an enabled Habit is refused only when it would make one more in a Project that
already has 10.

**The order.** The Habits of every Project come first, then those of the Project, each group in the order they were
created.

**Who writes a Habit.** Only the owner, from worfy's window. No agent tool, Card API operation, MCP server or canvas
tool can add, change or remove one. What holds for the files themselves is under
[A file edited by hand](#habits-in-a-message).

#### On a Linked machine

A Linked machine reaches none of the Habit channels: a Habit is written, listed and changed only at the screen of the
Machine whose Sessions would use it. A message sent from a window of a Linked machine gets the Habits of the Machine
that runs the Session. A Claude Session's history that a Linked machine reopens shows the Habits a message got all the
same, in the folded hook row described in [In the chat](#habits-in-a-message).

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
list, so its Habits reach no message until they are typed again or the file is put back. A file the system does not let
worfy read stays where it is: the list cannot be shown, and a message goes without Habits, with a line in the log.

### Implementation

- `src/shared/habits.ts`: the shape of a Habit, the rules of its text, the limit of 10 enabled, and `messageHabits`,
  which of the enabled ones a message gets: main and the chip both ask it.
- `src/main/habits/store.ts`: the store over both files, read again on each call, with the limit and its refusals. A
  Session reads its list through `sessionHabitsOf` ([below](#habits-in-a-message)). Its writes are called only by the IPC
  handlers below, and no other module names the files.
- `src/shared/ipc/habits.ts` and `src/main/ipc/habits.ts`: the channels `habits.list`, `habits.add`, `habits.update`
  and `habits.remove`, and the event `habits.changed`, all of them local to the Machine. After each write that went
  through, main sends `habits.changed` to every window with the Project and the file it changed (`project` or `all`;
  a change of scope counts as `all`). The event carries no Habit and nothing answers it, so it writes nothing.
- `src/main/storage/json-file.ts`: the atomic write and the set-aside of an unreadable file.
- Tests: `test/contract/habits-store.test.ts`, which also checks the event after each write, that no other channel,
  Card API operation or canvas tool names a Habit, that nothing outside the IPC handlers calls the store's writes and
  that no module outside the store names `habits.json`.

## Habits in a message

### Behaviour

**What the model gets.** The enabled Habits of the Session's Project, one per line, at most 10: those of every Project
first, then the Project's own. They go beside every message the owner sends a Session, from the input field or a Card,
and beside those of Autopilot, a Schedule, the Orchestrator and a Product Session. The owner's text is never changed: the
message in the chat, the queue, the transcript, search and the Session's name hold it as it was typed.

**When.** A Claude Session gets the list with each message. A Codex Session gets it when its thread starts or is resumed,
and again before the next turn once the list has changed. The files are read again each time, so a Habit turned on or
off reaches the next message of a Session that already runs. In a Claude Session, a Habit turned off stops coming with
new messages, but the earlier ones keep it in the conversation, and nothing tells the model that it no longer applies; a
Codex thread is told so.

**Masking.** The Habits are masked as the Session's messages are, by the Project's [Masking](masking.md) and in the
Session's table: a value of a detected category or a word of the Project's own list in a Habit reaches the model as its
placeholder. The chip shows the text as it is saved.

**Which Project.** The one whose root holds the Session's folder; for a folder outside every root, the one whose
repository it is a git worktree of, wherever that worktree lies. A separate clone of the repository is not the Project. A Session
that runs in such a worktree keeps its Project when the worktree is removed, until worfy is restarted or another
repository is made in that folder.

**Who gets none.**

- A Session in no Project, and a Session whose Project was removed from the list (its Habit file is not read).
- A Subagent of a Claude Session: it has its task from the Session's agent.
- A side question (`/btw`).
- worfy's one-shot requests: the draft of a Habit or of a Project's profile, a Code story, the terminal's AI, the narrator.
- The [Assistant](assistant.md), worfy's own agent over every Project.

**What a Habit does not lift.** A Habit is text for the model and nothing else: no permission, hook or check of worfy
reads it. With a Habit on, these work as without it:

- the hooks of the Harness: a command or a write the guard refuses stays refused, and a red Gate still holds the turn
  ([Hooks](skills-agents-and-hooks.md#hooks));
- the permission mode of the Session ([Sessions](sessions.md)) and the approval policy of a run
  ([Auto-approval](auto-approval.md)): a request that goes to the owner still goes there;
- the checks Claude Code and Codex have of their own, Codex's sandbox among them.

Nor does a Habit force the model: it may still stop and ask. The wording decides most: see
[Don't ask this again](#dont-ask-this-again) for the phrase that works.

**A file edited by hand.** The Habit files lie in worfy's data folder, where a hand edit or an agent could write a text
the store's own checks would refuse. Before a message, the first 10 enabled Habits are taken, and one whose text is not
one line of 3 to 120 characters is then left out, with a line in the log that has its id and the reason, never its text.
The chip does not count it, and its row in the popover says so. A valid text goes to the model whoever wrote it. The
guard of the Harness covers the data folder: an agent's write there is refused in a Session no person is at and in every
Codex Session, and asked of the person in a manual Claude Code Session. It reads a command by its words, so a script
that writes the file itself passes ([Hooks](skills-agents-and-hooks.md#hooks)). worfy does not watch the files: the next
message reads such an edit, and an open chip shows it once its popover is opened again.

**In the chat.** A Claude Session's transcript keeps the Habits a message got as the context of a `UserPromptSubmit`
hook, next to the owner's message, not in it. Reopened, the chat shows it as a folded hook row, «UserPromptSubmit
hook», whose Habits show only when the row is opened, as it shows the context of the Harness's own hooks: the transcript
does not say which hook gave which context. A Codex Session's history shows nothing of them.

### How it works

The Habits go beside the text and not in it, so whatever reads the owner's message reads the owner's words alone
([ADR-0126](../adr/0126-habits-in-the-users-message.md), the amendment of 2026-12-21).

**Claude.** The Agent SDK options of every Session's query carry a `UserPromptSubmit` callback hook next to the
PreToolUse and cache hooks. Claude Code runs it on each prompt of the main thread, before the model reads it, together
with the Harness's own `UserPromptSubmit` hooks; each hook's context reaches the model on its own. The hook answers with
the Habits as `additionalContext`; with no Habits, a prompt of a Subagent, or Habits that cannot be read, it answers
nothing and the prompt goes on as without it. Being a callback in worfy's own process, it needs no approval in Claude
Code's `/hooks`.

**Codex.** Codex has no field for context of one turn, and runs a hook only after the owner trusts it in its `/hooks`,
so the Habits go as developer context instead. The thread's start gets them in `developerInstructions`, next to the
instructions of worfy's MCP servers; a resumed thread gets the current list even when it is empty, and its first turn
tells the list again, as its history may hold an injected list later than its instructions. Before a turn starts, when
the list changed since the thread was last told, worfy appends one developer message with the new list
(`thread/inject_items`); the message says that a later list replaces an earlier one, and an empty list says that none
apply any more. An unchanged list sends nothing. Habits that cannot be read change nothing: the first turn that reads
them tells them. A message steered into a running turn tells nothing. A compaction keeps the start's
`developerInstructions` and drops the appended messages, so after it the next turn tells the list again when it differs
from the start's. When Codex refuses the appended message, a line goes to the log, the turn starts all the same, and the
next turn tells the list again. `/compact` and `/review` are not the owner's messages and tell nothing. Codex keeps the
appended message in the thread's history, and its `thread/read` does not return developer messages, so the history shows
none of it.

### Implementation

- `src/main/agent/app-registry.ts`: `sessionHabitsOf`, the one seam both Vendors read the Habits through: the Project
  by the Session's folder among the Projects the Machine lists now (`projectOfFolder` in
  `src/main/projects/project-of-folder.ts`, which `appSessionMasking` asks too, so a Habit is masked by the Project it
  came from; the worktree's own git files say which repository it is of), the Habits `messageHabits` picks, and the log line of one it refuses.
- `src/main/agent/session.ts`: every process of a Session reads its Habits at each prompt (`SessionStart.habits` in
  `src/main/vendors/session.ts`).
- `src/main/vendors/claude/options.ts`: `habitHooks`, the `UserPromptSubmit` hook; one-shot requests
  (`draftSessionOptions`) never carry it. `src/main/vendors/claude/query.ts` and `src/main/agent/fake-query.ts` run it on
  the fake agent of tests and e2e runs.
- `src/main/vendors/codex/session.ts`: `codexHabitsText`, the start's `developerInstructions` and the
  `thread/inject_items` before a turn.
- `src/shared/transcript/parse.ts`: the hook row of a reopened Claude chat.
- Tests: `test/contract/habits-hook.test.ts` (Claude, on the fake agent), `test/contract/habits-codex.test.ts` (Codex,
  on the fake app-server), `test/contract/app-registry-habits.test.ts` (the app's registry gives its Sessions the Habits),
  `test/unit/transcript-hooks.test.tsx` (the row in the chat).

## The Habits chip

### Behaviour

**The chip.** Under the input field of a Session, at the end of the Model, Effort and Permissions pickers, a chip reads
«Habits · N»: N is the number of Habits a message gets, those of the Session's Project and those of every Project: at
most 10, and without an enabled one whose text was made unfit in the file by hand. Until the list is read, and when it
cannot be, «—» stands for the number. Where the line is too narrow for the pickers' captions, the chip's caption «Habits
·» goes together with «Permissions», and the number stays; the tooltip says what a Habit is, and the button's name is
«Habits: N enabled». The count follows a change made elsewhere at once: in another window, through **Don't ask this
again**, or a Habit of every Project changed from a chip of another Project. The chip is not there while no Session
runs, for a Session without a Project, in a Product Session, whose field has no pickers, nor in a window of a Linked
machine.

**The popover.** A press on the chip opens a popover over it with every Habit the Project sees, in the order above.
Each row has:

- a switch that turns the Habit on or off;
- its text in a one-line field: Enter saves the edit, and the field goes back to the saved text when it loses the
  focus; spaces at the ends alone are no edit, as the store trims the text;
- the scope, **This Project** or **All Projects**: a press moves the Habit, and one moved from **All Projects** to **This
  Project** leaves the other Projects;
- **Remove** (×);
- for an enabled Habit the message does not get, a muted row with a note: «not sent: over 10» past the first 10 (a Project
  removed and added back, see the limit above), «not sent: bad text» for a text written into the file by hand that the
  store would refuse, with the reason in the row's tooltip.

The head of the popover shows how many Habits a message gets out of 10.

Below the list, the field **+ New habit** adds a Habit of this Project with Enter; an empty field adds nothing. A
counter beside it shows the characters typed out of 120, and neither this field nor a Habit's text takes a 121st
character (counted in Unicode code points, so most emoji count as one). A draft from a question (below), or a text
written into the file by hand, may be longer: the field then takes only edits that shorten it. When the store refuses a
change, such as a text that is too short or an eleventh enabled Habit, its reason shows as text at the bottom of the
popover and the field keeps what was typed. While a change is on its way to the store, another press (a second Enter, a
second click of a switch) sends nothing; after an added Habit the field is cleared only if it still holds the text that
was sent. Esc closes the popover; a text left in **+ New habit** is there when it opens again, until another Session is
shown.

**Add habit….** The Command palette command «Add habit…» shows the Session view and opens the same popover with the
focus in the **+ New habit** field. Without a running Session of the Project in the Session view, the command says so
instead. There is no such command in a window of a Linked machine, nor while no Project is open.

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
  together with the answer; a declined or cancelled card has none, nor has a card read back from the history. The same
  card in Needs you of the [Project panel](project-panel.md) has it too;
- the agent's last message, when its last paragraph of prose ends with «?», its turn ended after it (not interrupted,
  not with an error) and the Session waits for the owner. It goes as soon as the owner sends a message. No other
  message has it. A fenced code block or a quote at the end of the message is skipped: a message that ends with a
  query whose last line is `WHERE id = ?`, or with a quoted `> Why does it crash?`, asks nothing, unless the paragraph
  of prose above it is a question. A fenced block inside a list item counts as one too. A quote takes the plain lines
  after it up to a blank line, but a list item or a heading right after a quote is prose again. A «?» inside inline
  code (`` `WHERE id = ?` ``) or inside the address of a link (`[text](address)`, `<address>`) does not count, and
  three backticks with another backtick later on the line («```npm test``` passes») are inline code, not a fence.

It is there only where the Habits chip of the same Project is on the page, so never in a window of a Linked machine,
nor for a Session without a Project. The chip may be of another Session of the Project. A Product Session's chat never
shows it.

**The draft.** A press reads «Drafting…» while worfy asks the model for one phrase: one line in the imperative, at most
120 characters, that names the situation and the action, such as "If the port you need is busy, kill the process on it
and go on without asking." The situation comes from the question (and, for a message, the text above it), the action
from the owner's answer when there is one. A card with several questions gives one draft from all of them. A general
permission ("local actions are safe") is what the request is told not to write: the experiment behind Habits found it
does not work. Nor a class of situations ("hung test processes"): the request is told to name the very thing the agent
stopped on (the port, the lock file, the folder, the process by its role, as in "Kill the process that holds the test
lock or blocks the test run yourself, and go on."), because in the experiment the class did not reach the case in front
of the agent and the named thing did. What will not come back (a process id, a migration's number, a version, the name
of one branch) is left out for its role, and an answer wider than the question gives the wider rule. When the model's
phrase is not one line of 3 to 120 characters, it is not cut: the draft is the question itself, on one line, for the
owner to rewrite. So it is when the request fails, takes more than a minute, or Claude Code is not there, and for a
question or an answer longer than 20,000 characters.

**Saving.** The Session view shows, and the chip's popover opens with the draft in its **+ New habit** field and the
focus in it, whatever view the owner has gone to meanwhile. A draft never replaces a text the field holds: it then
stands under the field with **Use draft**, which puts it in the text's place, and **Discard**, until the owner presses
one of them, also after that text was saved. Nothing is saved until the owner presses Enter there; closing the popover
saves nothing. Saved, the Habit belongs to this Project and its source is `question`; a Habit typed after it, or after
the field was emptied, is `typed` again. When no chip of the Project is on the page any more as the draft arrives,
because a Session of another Project or a Product Session is shown, the draft waits: a toast that stays until it is
closed shows it and says that it is not saved, and the popover opens with it once a running Session of the Project is
shown in the Session view. **Discard draft** in the toast drops it; closing the toast does not. A waiting draft lives as
long as the window.

**Masked values.** The request has no [Masking](masking.md) of its own: it carries the question and the answer as the
agent of the Session has them, with placeholders such as `‹EMAIL_1›` in place of the hidden values. It goes to Claude
whatever the Vendor of the Session, so what a Codex Session asked, and what was answered there, goes to another Vendor.
What the owner typed into the answer comes back into the draft as the owner's own words, in the window: a Habit is kept on this computer. A
placeholder the agent wrote, in its question or in the option chosen, may come into the draft as it is: it means a value
of that Session only, so the store refuses the draft while one stands in it: the popover names it and says why, and the
owner writes what it stands for instead. A saved Habit goes to an agent through the Masking of the Project: its level,
its categories and its own words. A piece that only a Session's own table held, such as one hidden by hand, is not known
there: put it on the Project's own word list, or out of the Habit.

### How it works

The request is one one-shot request of Claude Code on Haiku (the cheapest model), whatever the Vendor of the Session: no
tools, a structured answer, no transcript kept, in worfy's own folder outside every Project. It carries at most 2,000
characters of the question, 1,000 of the answer and the last 1,500 of the message above the question. Of a very long
message the window sends only the last 100,000 characters above the question, the most the channel takes, so a long
message still gets the model's phrase. Under the fake agent of the e2e runs no request is made and the draft is the
question.

### Implementation

- `src/main/habits/propose.ts`: the prompt, the request and the fallback to the question.
- `src/shared/ipc/habits.ts` and `src/main/ipc/habits.ts`: the channel `habits.propose`, local to the Machine; it saves
  nothing.
- `src/main/vendors/one-shot.ts`: the request's `model` option; the Claude driver (`src/main/vendors/claude/one-shot.ts`)
  runs it as the request's model.
- `src/renderer/session/DontAskAgain.tsx`: the action; `src/renderer/session/asking.ts`: which message asks;
  `src/renderer/session/QuestionCard.tsx` and `src/renderer/session/Transcript.tsx` draw it.
  `src/renderer/session/habits-asks.ts`: `openHabitDraft()`, which keeps the draft until the chip of the Project takes it
  or the owner discards it.
- Tests: `test/contract/habits-propose.test.ts`, `test/unit/habits-dont-ask.test.tsx`.
