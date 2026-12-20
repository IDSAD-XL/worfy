# Habits

A **Habit** is one short phrase of the owner, an instruction such as "If the port you need is taken, kill the process
on it and go on without asking." A Habit is meant to be appended to the owner's messages of a Session, so that the model
takes it as the owner's own words. This page covers how Habits are stored, what limits they have and where the owner
manages them; the store does not yet feed any message. New to the terms: start with [Concepts](concepts.md).

## Habit

### Behaviour

**Fields.** Each Habit has an id, its text, a switch (enabled or not), a scope, a source and the time it was created.

| Field | Values |
|---|---|
| Scope | `project`: the one Project it is saved in; `all`: every Project of the Machine |
| Source | `typed`: typed by the owner; `question`: saved from a question of the agent; `repeat`: from a phrase the owner repeated |

**The text.** One line of plain text, from 3 to 120 characters once the spaces at both ends are trimmed. A text with a
line break (one at either end too), a tab or another control character is refused, and so is an empty one. A refusal
says why, and nothing is saved.

**The limit.** A Session takes at most 10 enabled Habits: those of its Project and those of every Project together. A
Habit that would make an eleventh, added enabled or turned on, is refused with the reason: turn one off or remove it
first. A Habit of every Project counts against each Project, so it is refused when any Project already has 10. A
disabled Habit is always accepted. A Project removed and added back keeps its Habits, and the check did not count it
while it was away: when it comes back with more than 10 enabled, the read for a message gives only the first 10 in the
order below, and the list shows them all.

**The order.** The Habits of every Project come first, then those of the Project, each group in the order they were
created.

**Who writes a Habit.** Only the owner, from worfy's window. No agent tool, Card API operation, MCP server or canvas
tool can add, change or remove one.

#### On a Linked machine

A Linked machine reaches none of the Habit channels: a Habit is written and read only at the screen of the Machine
whose Sessions would use it.

### How it works

A Habit is worfy's own state ([ADR-0005](../adr/0005-worfy-own-state-inventory.md)), kept in worfy's data folder and
never in a repository. The Habits of a Project lie in `habits.json` of the Project's data folder, next to its settings;
the Habits of every Project lie in `habits.json` of worfy's data folder. A change of scope moves the Habit from one file
to the other and keeps its id, source and creation time. The new file is written first and the Habit leaves the old one
after, so a failed write leaves it in both files, never in neither; a Habit found in both is shown and appended once,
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
  and `habits.remove`, all of them local to the Machine.
- `src/main/storage/json-file.ts`: the atomic write and the set-aside of an unreadable file.
- Tests: `test/contract/habits-store.test.ts`, which also checks that no other channel, Card API operation or canvas
  tool names a Habit, that nothing outside the IPC handlers calls the store's writes and that no module outside the
  store names `habits.json`.

## The Habits chip

### Behaviour

**The chip.** Under the input field of a Session, at the end of the Model, Effort and Permissions pickers, a chip reads
«Habits · N»: N counts the enabled Habits the Session's Project sees, its own and those of every Project, and is at
most 10, the Habits a message gets. Where the line is too narrow for the pickers' captions, the chip's caption
«Habits ·» goes together with «Permissions», and the number stays; the tooltip and the button's name say what it
counts. The chip is not there while no Session runs, for a Session without a Project, in a Product Session, whose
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
character (counted in Unicode code points, so most emoji count as one). When the store refuses a change, such as a text that is too short or an eleventh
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
- Tests: `test/unit/habits-chip.test.tsx`.
