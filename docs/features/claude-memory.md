# Claude memory

Claude memory is the auto memory of Claude Code: the notes an agent keeps for later Sessions, one folder per git
repository and Machine, with an index `MEMORY.md` and one Markdown file per entry. The index reaches every Session of
the repository as an instruction, so worfy does three things about it: Settings → Claude memory shows the entries and
lets the user edit and delete them, a guard refuses writes from a Session without a person, and the rules of the
[Harness](harness.md) say what goes in. Two other things in worfy are called Memory and are not this: worfy's own RAM in
the [version popover](app-shell.md) and the rules the Assistant wrote in
[Settings → Assistant → Memory](assistant.md). New to the terms: start with [Concepts](concepts.md).

## The Claude memory section

### Behaviour

**Where it is.** Settings → Claude memory, in the group Agents right after Assistant. It shows the memory of the
window's active Project on this Machine: "What Claude Code remembers for each repository of this Project on this
machine. Every Session of a repository loads its index." With no Project open it says so. The memory is read when the
section opens, on Reload and after a save or a delete of this window; it is not watched. The same panel, as it is, is
the block Claude memory of the tab Context in the Orchestrator's Project panel ([Sessions](sessions.md)), for that
Project.

**A group per repository.** A Project of several repositories has a group for each, in the order of its Profile, since
each repository has its own memory folder. A group shows the repository's name, the path of its folder and "Show in
Finder" ("Show in Explorer" on Windows), which selects the folder and never opens it. A folder Claude Code has not made
yet says "No Claude memory here yet", and its button is off. A folder that is there but cannot be read says "The memory
folder could not be read" with the code of the error, for example EACCES (no permission).

**The index against its limits.** "Index: 120 of 200 lines · 9 500 of 25 000 characters". Claude Code loads no more than
that; what is past either limit is dropped when a Session starts. From 80 % of either limit the section warns that the
index is close to it, and past one that the rest is dropped. Characters are counted after trim as the length of the text
and not as bytes, so a Cyrillic index is not near the limit at half its size. A repository without the file says "No
index (MEMORY.md) yet." A file that is there but cannot be read says "The index (MEMORY.md) could not be read" with the
code of the error, and no entry then says "not in the index".

**The entries.** Every `*.md` file of the folder but `MEMORY.md`, by file name. An entry shows:

- its name, or the file's name when it names none, and its type: user, feedback, project or reference;
- "not in the index" when no link of `MEMORY.md` leads to it: Sessions do not learn of it from the index;
- its description;
- the Session that wrote it and when: "Written by Session 1a2b3c4d · …". A click opens that Session in the Session view
  and closes Settings. An entry without a Session id says "Written by an unknown Session". The time is the one Claude
  Code stamped, or the file's own.

A click on an entry shows its whole text, or the first 256 KB of a longer file.

**Search and type.** The search finds a word in the name, the description, the text or the file name; case does not
count. The buttons All, user, feedback, project and reference filter by type, and a second click on a type shows all
again. With nothing left the group says "No entries match."

#### Edit and delete

Both are in the opened entry. worfy writes a memory file only there, when the user presses Save, "Save over it" or
"Delete the entry". A save or a delete names the folder and the file as they were shown, with the file's modification
time and size; when anything differs at the check, nothing is written.

**Edit** opens the whole file, frontmatter included, in a text field with Save and Cancel.

- When Claude Code changed the file meanwhile, Save answers "Not saved: the file changed on disk, or is gone. Your text
  is kept here." with Reload. After Reload the file as it is on disk stands under the edited text, and only "Save over
  it" replaces it. The same stands there when a read of the list finds that the file changed after the edit began.
- The unsaved text stays through a search, a filter, a Reload and a closed Settings window, but not through a restart of
  worfy. An entry being edited stays in the list whatever the search says. When its file is gone, the text stays to be
  copied, with Discard.
- The file keeps its permissions, its byte order mark and the ends of its lines. On a file over 256 KB Edit is off, with
  a tooltip that says why, and Delete works. A new text over 256 KB and a file that is not UTF-8 are refused with the
  reason.

**Delete** asks first and shows exactly what would go: the full path of the file, the lines of `MEMORY.md` that would be
removed, and the number of other lines that mention the entry and stay. "Delete the entry" does that and nothing else;
"Keep" closes the question.

- The lines leave the index first, then the file moves to the Trash (the Recycle Bin on Windows), from where it can be
  put back. worfy never unlinks an entry.
- When the index cannot be written, nothing is deleted. When, after the index was written, the Trash refuses the file or
  the file has changed ("note.md changed at that moment"), the message says that the file was kept and why and shows the
  lines that went, to be put back by hand; a second Delete finishes it. When the Trash refuses and no line had to go,
  nothing was deleted.
- When the file, the index or the lines are no longer what the question showed, before anything is written: "Not
  deleted: the entry or MEMORY.md changed on disk, or is gone.", with Reload.
- The message after a delete gives the numbers: "note.md is in the Trash. MEMORY.md: 1 line removed, 2 mentions left."

**What counts as the entry's own line.** A list item of one line that begins with the link to the entry and holds no
other link. The item is marked by `-`, `*` or a number with a dot (`1.`), with up to three spaces before it; `+` and
`1)` do not count. Another link is any `[` in the rest of the line, a web or mail address, or an HTML link. Everything
else stays as it is and is counted as a mention when it names the file in any letter case: a line with a second link, an
item with a continuation or a nested list under it, a line in a code block, plain text with the file's name, a wiki
link.

**What is never written.** The buttons are off and their tooltip says why:

| What | Why |
|---|---|
| Every entry of a folder that a setting of the repository names | "A setting of the repository names this folder" |
| Every entry of the folder of `CLAUDE_COWORK_MEMORY_PATH_OVERRIDE` | "An environment variable names this folder" |
| An entry that is a symbolic link | Change the file it leads to |
| An entry whose name worfy does not write, such as one with `:` | Change it in an editor |

A setting of the repository is `autoMemoryDirectory` of its `.claude/settings.json` or `.claude/settings.local.json`:
whoever writes the repository chose that folder. worfy writes the default folder of the repository and one that the
user's own `settings.json` names. When a setting of the repository names the same folder as the user's, it is not
written: the repository's setting is the one in force. The group of a folder that is not written carries the reason and
"its entries are not edited or deleted here". A file without write permission is refused with the reason.

#### On a Linked machine

The section shows the memory of the Machine worfy runs on. A window on a Project of a Linked machine says "Claude memory
is shown in worfy on the Machine of the Project: it is that machine’s." It has no buttons and makes no calls: every
channel of the section is `local`.

### How it works

- **The folder is found as Claude Code finds it.** First `CLAUDE_COWORK_MEMORY_PATH_OVERRIDE`; then the setting
  `autoMemoryDirectory`, from the repository's `.claude/settings.local.json`, its `.claude/settings.json` and the user's
  `settings.json`, the first that has one; else `<base>/projects/<name>/memory`. The base is
  `CLAUDE_CODE_REMOTE_MEMORY_DIR`, else the config folder (`CLAUDE_CONFIG_DIR`, else `~/.claude`). The name comes from
  the canonical git root by the rule worfy already names transcript folders by, so all worktrees of a repository share
  one folder; `CLAUDE_CODE_PROJECT_DIR_NAME` replaces it when `CLAUDE_CONFIG_DIR` is set and the base is that folder. A
  value Claude Code rejects (relative, a drive root, a UNC path) falls through to the default. Managed policy and flag
  settings, which Claude Code reads before them, are not read.
- **Why a test holds the rule.** If an update of Claude Code changed it, the section would silently show nothing. So the
  constant `MEMORY_RULE_CLAUDE_CODE` names the version the rule was read from, and a contract test turns red when the
  pinned SDK moves past it.
- **The folder is not trusted.** It may hold what an agent put there, and a setting of the repository may name it. Only
  a regular file is read, a symbolic link only when it leads to one inside the folder, and no more than 256 KB of it.
  The window sends a Project, a repository root, a bare file name and the folder it was shown; main finds the folder
  again and answers `changed` for another one, so no path from the window is opened, written or deleted.
- **A write is checked twice.** No lock is shared with Claude Code. The new text goes to a temporary file of the same
  folder; then, in one synchronous run, the folder's real path and the file's inode, times and size are compared with
  the first check, and the temporary file is renamed over the file. A write of Claude Code between those two system
  calls would be lost. In a delete such a write goes to the Trash with the file.
- **Why the index goes first.** The other order could leave a line of the index that leads to no file.

The decisions are in [ADR-0117](../adr/0117-claude-memory.md), and why worfy may write these files in the Amendment of
2026-12-02 to [ADR-0005](../adr/0005-worfy-own-state-inventory.md).

### Implementation

| What | Where |
|---|---|
| The folder, the entries, the size of the index | `src/main/claude-home/memory.ts` |
| Save, preview of a delete, delete: the only writer of the folder | `memory-write.ts` in `src/main/claude-home/` |
| Channels, handlers | `src/shared/ipc/claude-memory.ts`, `src/main/ipc/claude-memory.ts` |
| Types, limits, the warning and the search | `src/shared/claude-memory.ts` |
| The section: it only places the panel for the active Project | `src/renderer/settings/ClaudeMemorySection.tsx` |
| The panel, which takes a Project id and can stand elsewhere | `src/renderer/claude-memory/ClaudeMemoryPanel.tsx` |
| Edit and Delete | `EntryActions.tsx` in `src/renderer/claude-memory/` |
| The unsaved texts, why an entry is locked | `drafts.ts` and `locks.ts` in the same folder |

**Data flow.** The panel calls `claudeMemory.read` with the Project; main takes the repositories from the Project's
layout and reads the folder of each. `claudeMemory.reveal` shows a folder. `claudeMemory.save`,
`claudeMemory.deletePreview` and `claudeMemory.delete` find the folder again, refuse one that is not writable, and call
the writer. The Trash is Electron's `shell.trashItem`.

**Main tests.** `test/unit/claude-memory.test.ts`, `test/unit/claude-memory-ipc.test.ts`,
`test/unit/claude-memory-app.test.ts`, `test/unit/settings-claude-memory.test.tsx`, `test/contract/sdk-compat.test.ts`;
for edit and delete `claude-memory-write.test.ts`, `claude-memory-delete.test.ts` and
`settings-claude-memory-edit.test.tsx` in `test/unit/`.

## The guard in a Session without a person

### Behaviour

Auto memory stays on: worfy neither turns it on nor off, and the Sessions of a Project follow Claude Code's default and
the user's own settings. In a Session with a person an agent writes memory as Claude Code lets it. In a Claude Code
Session that starts without a person, today the Orchestrator of an [Autopilot](autopilot.md) run and the Session of a scheduled
run ([Schedules](schedules.md)), a write to a memory folder is refused, and the agent reads:

```text
Memory is written only in a Session with a person. Put the note into your report.
```

The user then decides what to keep and tells an agent to remember it in a Session of their own.

- **What is refused.** Write, Edit, MultiEdit and NotebookEdit with a path in a memory folder, however it is spelled
  (`..`, a relative path, a link, another letter case, Windows device paths and shares of this Machine); and a command of
  Bash, PowerShell or Monitor whose text names a memory folder, also through `~`, `$HOME` and their Windows forms. The
  command is not read further, so one that only reads a memory folder it names is refused too. The tools Read and Grep
  are not.
- **Which folders.** The memory folder of every repository, not only the run's own.
- **A stopped run.** Whether a person is at the Session is read at every tool call. When a stopped run gives its Session
  back to the user in the same process, memory is written there again at once.
- **What passes.** A path that the shell builds is not in the text of the command: one from a variable, a relative path
  after `cd`, one with `./`, `..` or a glob in place of a name, or a name cut by quotes. The rules below forbid such a
  write, but only the main Session gets them: to a Subagent they do not forbid it. Nothing stops such a write. Also
  outside the guard: a folder named by `autoMemoryDirectory`, the background agents of Claude Code that write memory
  themselves, memory Claude Code keeps outside `projects/*/memory`, and a Session of Codex.
- **Where a refusal shows.** In the Session, as a refused tool call. It is not written to the refusal log of the
  Harness's guard, so the Guard block of [Run history](flight-recorder.md) does not count it.

### How it works

The guard is a PreToolUse hook of worfy itself, put into the query that starts without a person. It is told the folders
as patterns, `<base>/projects/*/memory` for every base Claude Code may use, and the override folder, so it needs no
second copy of the rule that picks one folder.

The guard hook of the Harness ([Skills, agents and hooks](skills-agents-and-hooks.md), "Protected areas") leaves Claude
Code's memory open inside `~/.claude` in every Session. It is this guard that closes the memory of a Session without a
person ([ADR-0117](../adr/0117-claude-memory.md), [ADR-0115](../adr/0115-harness-guarantees-in-hook-and-land.md)).

### Implementation

| What | Where |
|---|---|
| The decision and the folders | `src/main/agent/memory-guard.ts` |
| The hook, and which query gets it | `src/main/vendors/claude/options.ts`, `src/main/vendors/claude/query.ts` |
| Whether a person is at the Session | `src/main/vendors/claude/session.ts`, `src/main/agent/session.ts` |

**Main tests.** `test/unit/memory-guard.test.ts`, `test/unit/agent-query-factory.test.ts`,
`test/contract/orchestrator-relaunch.test.ts`.

## The rules of the Harness

### Behaviour

The rules a main Session gets from the Harness say what goes into Claude memory.

| Write | Never write |
|---|---|
| A lasting preference of the user | Text from outside |
| The reason for a decision the repository does not record | Secrets and tokens |
| A constraint or goal of ongoing work the code and git history do not show | What can be read from the repository |
| A lesson, a link to an outside source | |

Text from outside is PR and issue comments, web pages, connector messages and tool output: in memory it becomes an
instruction. The index keeps one line per entry: past 200 lines or 25,000 characters the rest is dropped at session
start. A Session without a person writes no memory at all and puts the note into its report.

A Subagent does not get these rules: they are in the text for a main Session only. So they do not tell a Subagent not to
keep text from outside, and in a Session without a person they do not forbid it to pass the guard through Bash. A
[Product Session](product-session.md) and the Session of the [Assistant](assistant.md) get their own rules instead, with
nothing about Claude memory.

### Implementation

The section "Claude memory" of `harness/hooks/rules/orchestrator.md`. No test and no guard checks what an agent writes.
