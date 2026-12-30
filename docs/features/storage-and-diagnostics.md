# Storage and diagnostics

Two Features. The **data folder** is where worfy keeps its own state on a Machine. **Diagnostics** are what worfy
records and shows about itself when something goes wrong: the error window of a failed start, the record of a process
that ended, the stack of an uncaught exception, the stacks of a hung app, the memory figure in the version popover, and
the logs of main-thread blocks and of a window's long frames with their counts in Settings → Diagnostics, and the CPU
profiles recorded from there. Terms are explained in [Concepts](concepts.md).

## Data folder

### Behaviour

worfy keeps its own state in one folder on the Machine: the list of Projects, the Settings, each Project's Layout,
Cards and trash, the sign-ins of Browser profiles, the Autopilot journals and the identity of the Machine. None of this
goes into a Project's repository. Tickets, HANDOFF, ADRs and transcripts are not here: worfy reads them where they are.

**Which folder.** A packaged build uses a folder named `worfy`, and a development build (`pnpm dev`, `electron .`) one
named `worfy-dev`. On macOS both are in Application Support of the user's Library. The variable `WORFY_DATA_DIR`
overrides the folder for either build. An empty value is ignored, and a relative one is resolved against the working
folder.

So a development build and the Stable copy can run at once and share no folder. Without the variable, all packaged
builds of one user share one folder, the Stable copy and a fresh build alike. All development builds share the other,
whichever worktree they start from.

**One process per folder.** A second start over a folder in use quits with exit code 0 and prints "another worfy already
runs over" and the folder on stderr. The running worfy restores its first window if it is minimized and focuses it. On
macOS, with every window closed, it opens one. A second start made before the first process has created its first window
changes nothing on the screen.

**A folder that cannot be used stops the start.** When the path is a file, lies under a file, or is a folder
that the system's write-access check refuses, worfy shows the error window of a failed start (see [Diagnostics](#diagnostics)) and exits with
code 1. A folder that does not exist yet is fine.

**Each Project has its own subfolder.** Its name is the Project's id: the name of the Project's folder, a dash and the
first 8 hex characters of the SHA-256 of its path. So the id follows the path. The same path added again finds the same
data and keeps its settings. A repository moved to another path and added again is a new Project with default settings,
and the old subfolder stays where it was.

Removing a Project from the list keeps its subfolder, except the pictures of its Cards (`card-pictures`) and what worfy read
of Jira (`jira`), and drops its saved camera, unless a `projects.json.unreadable-<time>` is there: then no camera is dropped, as
the Projects of the lost list may be added again. A `jira` that Windows holds open at that moment is deleted at the next start or
when the next Project is added or removed: `projects.json` remembers it in `jiraLeft`. Only the removal of the Demo project
deletes a Project's subfolder. When the app starts, entries older than 3 days are deleted from the trash of each Project
in the list. Three kinds of entries stay with their files, and once they are older than 3 days the log names them at each start.
The Trash could not show the first, because its `entry.json` is missing or cannot be read. The second was made before
`layout.json` was set aside, or `layout.json` is missing or cannot be read now: worfy cannot tell whether a crash cut the
deletion short. A crash cut the Restore of the third before its Node was on the Canvas: restore it once more.

**A state file that cannot be read.** A JSON state file that does not parse or does not match its schema is not
overwritten. It is renamed next to itself as `<name>.unreadable-<time>`, with a warning on the console, and that part of
worfy starts empty. The user keeps the data to look at or restore by hand, and the app still starts. When Getting started
decides whether a user is new, a set-aside Project list counts as an existing user. A Project whose choice of
Masking was lost with a set-aside `settings.json` sends no message until its Masking is saved again
([Masking](masking.md), "Settings that cannot be read"). When `masking/store.json` was set aside, a Project that hides own
words waits the same way for a Save of them.

A set-aside `live-sessions.json`, also one a newer build wrote with another `version` before a Roll back, takes the turns and
the queued messages of the run before with it: no Session of it goes on, and their texts are in the set-aside file. One record
that cannot be read does not cost the others. They go on, and the file with that record is kept in a copy named the same
way, which the warning names. While the system refuses to read the file, worfy does not write it and archives no Session Node
of the Project. It tries again after 0.1 seconds, then after pauses that grow to 4 seconds, and once more when it quits. What was queued
meanwhile is written with the first read that goes through.
Until that read a message counts as waiting for the Session of any scheduled run, so the worktree of the run stays
([Schedules](schedules.md#a-restart-of-worfy)). Read later in the same run, the records stay in the file for the next start; that
of a Node whose Session has worked meanwhile keeps only its queue.

Four files are not set aside. A window position or a First run mark that cannot be read counts as missing, and the next
write replaces it. The file with the Limits of the status line is not worfy's to move: worfy only reads it. Of the pause
of a Project (`pause.json`) worfy reads nothing but that the file is there.

A read that fails for another reason, such as a missing permission, throws and does not count as an empty state. The pause
of a Project does not throw: a `pause.json` that cannot be looked at counts as a pause, with a warning on the console.

The link secrets file (`link/secrets.json`) is set aside the same way, and its warning names only the file. Its tokens
are gone with it, so Health check also shows the "Linked machine" row with the name of the set-aside file and the step to
link again ([Link](link.md#reconnect-change-address-remove)).

**Messages of the features in Health check.** Some failures that a feature used to keep to its log now change a row of
Health check at once, without checking anything over the network:

| Where it fails | The row | What takes it back |
|---|---|---|
| A Codex Session starts without GH_TOKEN of the Project's GitHub account because its sign-in was refused or the Profile could not be read (not because gh is missing or gave no answer) | GitHub access of the Project, then checked again | The next check of the row |
| A Browser page lands on the profile's sign-in page or gets 401 | Browser profile of the Project | A page that works under that profile |
| A Linked machine answers with another certificate; the secrets file is set aside | Linked machine | A connection, linking again, or removing the Machine |

Each such row is non-critical except GitHub access and never opens First run by itself. Its text names a Project, a
profile, a Machine or a file, and passes through the same redaction as the Terminal AI context, so a token a tool let
slip does not reach it.

#### Windows

Both folders are in the user's roaming application data. worfy quits when its last window closes. The exception is
"Keep worfy running in the background while schedules are active" in Settings → General: while it is on and a Schedule is Active or a
scheduled run still goes, worfy stays with a tray icon ([Schedules](schedules.md)).

#### On a Linked machine

A Machine is tied to its data folder, and its identity is kept there. Two data folders on one computer, such as a
development build and the Stable copy, are two Machines. The Layout of a Project stays on the Machine of the Project. A
screen on a Linked machine keeps the camera of that Canvas in its own folder, and the camera stays there while the
Project is not in this Machine's list.

### How it works

- **State apart from the workflow.** What the workflow already records, worfy reads and does not copy
  ([ADR-0005](../adr/0005-worfy-own-state-inventory.md)).
- **Two folders and a lock.** Separate folders let a development build run beside the Stable copy, and the lock stops
  two packaged builds from overwriting each other's files
  ([ADR-0023](../adr/0023-separate-data-roots-packaged-and-dev.md)). The lock is Electron's single-instance lock, which
  belongs to the `userData` folder. So worfy checks the folder first, sets `userData` to it and only then takes the lock.
  Otherwise a path that names a file would end as "another worfy already runs" with exit code 0.
- **Electron's files live there too.** Setting `userData` puts Electron's caches and local storage in the data folder,
  and the `persist:` partition of each Browser profile with them. A test run with a temporary `WORFY_DATA_DIR` leaves
  none of them in the real folder.
- **A write is all or nothing.** A write goes to a temporary file in the same folder, which is then renamed over the
  target. A crash leaves the old file or the new one. A value outside its schema throws before anything is written.
- **A read gives the parsed value.** Keys the schema does not declare are dropped, unless the schema is loose. Roll back
  ([ADR-0089](../adr/0089-update-builds-main-in-own-clone.md)) runs the previous copy on the same data folder, so the files
  that a newer build may have written have loose schemas: `getting-started.json`, `limits.json`,
  `link/settings.json`, `schedules/schedules.json`, `schedules/runs/<id>.json` and those in the `jira` folder of a Project. An older build reads them with keys it does not know, is not set aside for them, and its next
  write keeps them. In `limits.json` a window the older build updates gets its own new value, without the old value's
  unknown keys, and a source of a window it does not know is kept as written. A `link/settings.json` of a version later
  than 2 is not set aside either. Its rules may narrow what the known fields say, so the older build leaves access off
  and uses the other defaults, and never writes that file. A change in Settings → Machines is refused there with "Link
  settings were written by a newer worfy build (file version N); update worfy to change them". Linking and unlinking a
  Machine still work. The newer build finds its file as it was. A file that does not parse as JSON is still set aside. The other state files drop keys
  they do not know.
- **The calls are synchronous.** The files are small, a window position has to be saved inside a `close` handler, and two
  synchronous read-modify-write cycles cannot interleave in one process.
- **The Layout and the camera wait for a quiet moment.** They are written 250 ms after the last change, the Layout at
  most 1 second after the first unsaved one, and both at once when the app quits. A write that fails is tried again by
  itself after 5 seconds, then after pauses that double up to 10 minutes, and with every further change. A failed write of
  the Layout is also said in a toast ([Canvas](canvas.md)); one of the camera only goes to the log. A Restore from the
  Trash, ⌘Z of a deletion included, does not wait: `layout.json` is written first, and only then the entry leaves `trash`.
  When it cannot be written, the Restore is refused with "The Canvas could not be saved, so nothing was changed" and the reason, and the
  entry stays. After a crash in between, the Node is on the Canvas or its entry can be restored, with its Card or image. When
  the crash left the entry of a Card or an image already restored, the next Restore says so and deletes that entry.
- **A deletion is written down before it moves a file.** `entry.json` is in the `trash` folder first, then the files of the Card
  or the image move there, then the Node leaves the Layout. When a crash cuts this short, the Node is still on the Canvas at
  the next start: worfy puts its files back and deletes the entry, whatever its age. It does the same with what a crash left
  of a Restore. Nothing is put back when a file has the place again, as after the Card was made anew. Then the entry stays.
- **`live-sessions.json` is written until it holds what it should.** A write that fails is tried again after 0.1 seconds, then
  after pauses that grow to 4 seconds, with every further change and when worfy quits. The log says each reason once.
- **A removal does not follow a link.** A link at the path or anywhere below is removed as the link it is, and what it
  leads to is not touched. This holds as long as nobody else changes the tree meanwhile. The one exception is on macOS:
  a path given with a separator at its end is read as the folder behind the link, and no caller writes one.

#### macOS

`fs.rmSync` with `recursive` would remove the files of a volume mounted in the tree. So before it runs, worfy looks
through the whole tree, without following a link. A folder on another volume than the folder it lies in ends the removal
with the code `EXDEV`, and nothing is removed. A part of the tree that cannot be looked at ends it the same way, with its
own error. A mount point with the same `dev` as the folder it lies in is not seen.

#### Windows

Measured under the Node of Electron, `fs.rmSync` with `recursive` goes through a junction and empties the folder behind
it. So on Windows a tree is removed by a walk of worfy's own. It lists a folder only after one `rmdir` has answered that
the folder is not empty, and it does not list a folder it knows to be on another volume than the folder it lies in. An
entry that cannot be removed does not stop the walk: the others go, and the first error is thrown at the end.

Another process, such as an antivirus or the indexer, can hold a file for a moment. So a removal waits up to 5 times, 100
ms each, half a second at most for the whole removal. A move into the trash and back, of a Card's folder, its data or an
image, waits in the same steps when it meets `EBUSY`, `EPERM` or `EACCES`, and so does the write of `layout.json` by a
Restore, by the first save that meets a busy file, and before the Project leaves the list. While the file stays busy,
the later tries are one call each. When the app quits, the write of each `layout.json` waits too, 1 second at most for all
Projects together, and so does the write before a quit or a restart asks whether changes may be lost ([Canvas](canvas.md)), with a
second of its own. A state file written through `json-file.ts` waits in the same steps, half a second at most for a write,
unless its store says otherwise, and so does the set-aside of an unreadable one. After that the write fails and the old
file stays. `viewports.json`, which is tried again by itself, the files of the `insights` folder, and a file with a writer
of its own, such as `window-state.json`, are renamed in one call. On macOS each of these moves is one call.

### Implementation

| Module | What it does |
|---|---|
| `src/main/storage/paths.ts` | `dataRoot`, with the build kind that `setBuildKind` sets; also the Claude home and the Harness home. The one module of the app that knows where the data folder is. |
| `src/main/storage/json-file.ts` | The read with a schema and the set-aside; the atomic write. Most state files go through it. |
| `src/main/storage/remove.ts` | `removeTree` and `removeFile`. The comment at its top records the measurements behind each rule. |
| `src/main/storage/move.ts` | `moveWhenFree`, the move of the trash and of a written state file, with its waits on Windows. |
| `src/main/startup-failure.ts` | `checkDataFolder`, which only reads. |
| `src/main/index.ts` | The order at the start: build kind, folder check, `userData`, lock, then the `second-instance` handler. |
| `src/main/projects/store.ts` | `projectId`, the Project list and `dataDir`, the subfolder of a Project. |

`test/unit/no-rmsync.test.ts` searches the text of `src/` and `scripts/` and allows `fs.rmSync` only in
`src/main/storage/remove.ts` and its copies. `rm` of `node:fs/promises` is not covered by that search:
`src/main/harness/install.ts` uses it.

Scripts that run without the app keep copies, and tests keep the copies in step:

- `scripts/statusline-bridge.mjs` writes the Limits of the status line into each default folder that exists, or only
  into `WORFY_DATA_DIR` when it is set (`test/contract/statusline-bridge.test.ts`).
- `scripts/hang-sample.mjs` knows the folder of a packaged build on macOS (`test/unit/hang-sample.test.ts`).
- `scripts/remove-tree.mjs`, `scripts/install-stable.mjs` and the restore script in
  `src/main/harness/migrate/restore.ts` copy the removal (`test/unit/remove-tree-copies.test.ts`,
  `test/unit/remove-tree-mounted.test.ts`).

#### The folder

On macOS the packaged build uses `~/Library/Application Support/worfy`, the development build
`~/Library/Application Support/worfy-dev`. On Windows they are `%APPDATA%\worfy` and `%APPDATA%\worfy-dev`. When `APPDATA`
is missing or is not an absolute path, they are in `AppData\Roaming` of the user's home folder. What lies directly in the
folder:

| Name | What it holds | Module |
|---|---|---|
| `projects.json` | The Project list and the active Project | `src/main/projects/store.ts` |
| `app-settings.json` | Settings of the Machine | `src/main/settings/store.ts` |
| `window-state.json` | The position and size of the window | `src/main/window.ts` |
| `viewports.json` | The camera of each Canvas, by Project id or `<machine id>/<project id>` | `src/main/layout/viewports.ts` |
| `limits.json` | The last known Limits | `src/main/agent/limits.ts` |
| `statusline-limits.json` | The Limits of the status line, written by the bridge script | `scripts/statusline-bridge.mjs` |
| `limits-<id>.json`, `statusline-limits-<id>.json` | The same two files for each Vendor account the user added | `src/main/agent/limits.ts` |
| `vendor-accounts.json` | The Vendor accounts of the Machine: label, folder and who is signed in; no secret | `src/main/vendors/accounts-store.ts` |
| `first-run.json` | When the First run screen was closed and which checks failed then | `src/main/ipc/first-run.ts` |
| `getting-started.json` | The state of Getting started and the record of the Demo project | `src/main/getting-started/state.ts` |
| `harness-claude.json` | The answers of the Harness checks on Claude Code, one per pair of a Claude Code version and a Harness version | `src/main/first-run/harness-claude.ts` |
| `harness-codex.json` | The record of the Harness install in Codex; another Codex account has a file of its own | `src/main/harness/codex-install.ts` |
| `harness-dependencies.json` | The plugin dependencies worfy installed for the Harness | `src/main/harness/dependency-cleanup.ts` |
| `habits.json` | The Habits of every Project | `src/main/habits/store.ts` |
| `terminal-ai.json` | Terminal AI settings | `src/main/terminal-ai/settings.ts` |
| `terminal-ai` (folder) | The empty folder where Terminal AI requests, the Limits refresh, the Project profile draft, the Code story request and a question about its lines run, and in its empty folder `jira` the requests of a Jira epic's Triage and Research, so none of them becomes a Session of a Project | `src/main/terminal-ai/options.ts` |
| `attachments` (folder) | `images/<sha256>.<ext>`, the copies of sent images and of images in a draft; `drafts/<sha256>.<ext>.<window storage>`, a mark per copy that only drafts have; `<id>/<name>`, copies of files attached outside every Project; and `masked/<id>/<name>`, the copies of attached files with their values masked, each deleted at a start once no Session that got it has a table left, or, when no table notes it, once it is 30 days old ([Masking](masking.md)) | `src/main/agent/attachments.ts`, `src/main/agent/draft-images.ts`, `src/main/masking/copies.ts` |
| `autopilot` (folder) | `<run>.jsonl`, the journal of each run | `src/main/autopilot/journal.ts` |
| `usage-index` (folder) | The transcript index of the Limits ledger and Work track: `files/<hash>.json`, one per transcript file of the Claude home, with where its read stopped and the cut-down records it gave (times, ids, token counts, no text); `set-aside/`, saved files that did not parse, did not load or were of another version, or whose last load was cut off (their part of the index is built again); `loading`, there only while the index is loaded, the name of the saved file being loaded. A transcript last written more than 35 days ago drops out, and what was set aside or a write left behind goes at a start once older than 3 days; deleting the folder only makes the next read slower | `src/main/usage/transcript-index/store.ts` |
| `guard-log` (folder) | `<id>.jsonl`, one file per Session worfy started: the lines the Harness's guard hook appends on each refusal (`WORFY_GUARD_LOG`); an Autopilot run copies the refusals of its Session into its journal. worfy makes the folder and never cleans it: the files stay until the user deletes them | `src/main/agent/guard-log.ts` |
| `session-states` (folder) | `<sessionId>.jsonl`, one file per Session of Claude Code or Codex that worfy runs: a line for each change of the Session's state, each wait for the person's answer (start and end, with the id of the tool call it is about), each `status` requesting or compacting, and each `result` (duration, tokens, the cost of that part of the turn and the running total). No text: no prompt, no tool argument or result, no answer of the model, no decision on a permission. A Session started under a temporary id moves its lines into the file of the id its Vendor gives it. `/clear` begins a file of its own: the one before keeps its lines and ends `closed`, and the running total goes on. It is read for an older turn of a Claude Code Session in the Sequence view ([Transcripts and usage](transcripts-and-usage.md)) and for the waits and errors of a Session on Work track ([Work track](work-track.md)), never sent to a window as it is; an older Codex turn does not read it. A file last written more than 35 days ago goes at a start; deleting the folder loses only these figures of past turns | `src/main/agent/session-states.ts` |
| `assistant` (folder) | `usage.json`, the Assistant's usage ledger: its automatic wakes, the tokens and cost of each of its calls, checks of sources and requests of Summary, and the cost of other Sessions' turns summed per hour; nothing older than 8 days; `items.json`, the attention core's items of the Machine itself, not of one Project (Limits, a Health check row), with the keys of the events already taken; an item with no event for 14 days is dropped; `wake.json`, what the decision to wake the Assistant has handed to it: each item with the number of its events, when each item not handed over yet began to wait, the items waiting for an urgent wake, the last wake, the day of the last morning wake and when it first ran; `memory.json`, the Assistant's memory: the duties as the user set them, their counters and pause, the rules drawn from dislikes, the open proposals, the Assistant's commitments and the user's answers — each new Session of the Assistant gets it in its first message; `journal.json`, the journal of the actions of the closed list: one line per action done, refused or escalated, with the item that caused it; nothing older than 14 days; `window.json`, the Assistant's section: the snoozed items, the likes and dislikes of the Assistant's messages, the conversation, at most 200 messages and 1,000 ratings, and the last text of Summary with its hidden values as placeholders; `chat.json`, the chat with the Assistant beside its messages: the id of its Claude Code Session, its running cost, the size of its context, when the user wrote last and whether it was compacted since, digests of the memory entries it was told, and the texts of the Assistant's wakes it was not told yet (at most 20), and whether its last answer was cut, no message of the user; `chat-steps/`, what the Assistant did for each answer of the chat, a file of events for each answer the conversation still holds, without secrets; `change-cards.json`, the last 40 cards of changes of the chat, each with the call of worfy's function that waits for Accept or ran, the user's message it answers, what became of it and what Undo puts back; `jira-sites.json`, the Jira sites of the claude.ai connectors: the address of each, whether it is on, when it was last read and how many times in a row it failed; `intro.json`, the introduction: what the user did with the one offer to turn the Assistant on, whether the message after an update was shown, and whether the introduction is owed or done; `home.json`, only while two Linked machines share the Assistant: on which of the two it works and whether it is on; `partner-items.json`, on the Machine where it works, the attention core's items of the other one as last read; `served.json`, on the other Machine, whose duties are in force there; `before-pair/`, on the Machine whose own Assistant was turned off for the shared one, what that Assistant had: its memory, section, wakes and settings of checks, which nothing deletes; `session`, the empty folder the Sessions of the Assistant run in, outside every Project; Claude Code keeps the transcript of the chat under its own config folder, and none of a wake | `src/main/assistant/budget/ledger.ts`, `src/main/assistant/core/store.ts`, `src/main/assistant/wake/loop.ts`, `src/main/assistant/duties/memory.ts`, `src/main/assistant/actions/journal.ts`, `src/main/assistant/window/store.ts`, `src/main/assistant/session/chat-store.ts`, `src/main/assistant/window/steps.ts`, `src/main/assistant/calls/cards.ts`, `src/main/assistant/intro/intro.ts`, `src/main/assistant/sources/jira-sites.ts`, `src/main/assistant/home/app.ts`, `src/main/assistant/home/joined-app.ts`, `src/main/vendors/claude/assistant-session.ts` |
| `assistant-check-marks.json` | For each kind of source check (Slack, Jira): when it last started, when it last succeeded and how many times in a row it failed; absent while no check is on | `src/main/assistant/schedule/app.ts` |
| `assistant-sources` (folder) | The empty folder each check of a source through a claude.ai connector runs in, outside every Project | `src/main/vendors/claude/connector-check.ts` |
| `narrator` (folder) | The empty folder the requests for the live summary of a Product Session run in, outside every Project | `src/main/vendors/claude/narrator.ts` |
| `integrations` (folder) | `integrations.json`, the Machine's Integrations, and `secrets.json`, their secrets | `src/main/integrations/store.ts` |
| `masking` (folder) | `store.json`, the values Masking hid, by placeholder and Session, the ids of the masked copies each Session got, and the own words of each Project; mode 0600 | `src/main/masking/store.ts` |
| `schedules` (folder) | `schedules.json`, every Schedule, and `runs/<id>.json`, the last 50 runs of one | `src/main/schedules/store.ts` |
| `schedule-tmp`, `autopilot-tmp` (folders) | The temporary files of a scheduled run and of an Autopilot run | `src/main/schedules/approval.ts`, `src/main/agent/auto-approve/run-approval.ts` |
| `update` (folder) | `state.json`, `restart.json`, `result.json`, `build.log` and `repo`, the clone an Update is built in | `src/main/update/state.ts` |
| `linked-prototypes` (folder) | The cache of a Linked machine's prototypes, cleared when worfy starts | `src/main/results/linked-prototypes.ts` |
| `link` (folder) | `machine.json`, `linked.json`, `settings.json`, `secrets.json` and `link.log` | `src/main/link/` ([Link](link.md)) |
| `logs` (folder) | `process-gone.jsonl` and `hang-<time>-<pid>.txt` | See [Diagnostics](#diagnostics) |
| `diagnostics` (folder) | `app.log`, `main-thread.log` and `renderer-frames.log` with their rotated files, and the `cpu-<time>-main.cpuprofile` and `cpu-<time>-renderer.cpuprofile` of each CPU profile recorded | See [Diagnostics](#diagnostics) |
| `insights` (folder) | Only while the address of a server is set: `day.json`, the count of worfy's own errors and of the use of its features today, `merged.json`, the merged pull requests that were counted, `outbox/<day>-<id>.json`, the daily Reports that wait to be sent, `sent/last.json`, the last one that went, `notice.json`, what the person was told of and whether they turned the reports off, `install.json`, the installation ID with the token of the server, `sending.json`, when to register or send again, `answers.json`, the last answer of the server, and `fixed.json`, how often each error came on this computer, for the toast about the fixed ones. Only on a computer the server asks to look for causes itself: `diagnose.json`, the errors it asked about and the times of the calls, `lines.jsonl` with `lines.jsonl.1`, the cleaned lines of the last errors, `outbox/<day>-<id>.diagnosis.json`, an answer that waits to be sent, `sent/diagnosis.json`, the last one that went, `source/<commit>/`, the public sources of this build, and `run/packet/`, what the model reads during a call; mode 0600 (not on Windows), no name, path or secret of the person. Only on the computer of the developer, with or without an address: `week/key.json`, the key of the weekly analytics, and `week/numbers.json`, the weeks read with it; both go with "Remove" | `src/main/insights/` (see [Diagnostics](#diagnostics)) |

`secrets.json` has its own read and write, also atomic and with the same set-aside, because its error messages must not
quote the file: it holds the private key and the outgoing tokens. Its mode is 0600, in a folder of mode 0700.

The subfolder of a Project:

| Name | What it holds | Module |
|---|---|---|
| `settings.json` | The action templates, for Windows the shell of the Terminals, and `prInbox: false` when the PR inbox is off | `src/main/projects/settings.ts` |
| `pr-inbox.json` | What the user has seen of each PR of the PR inbox: the time, the head commit and the id of the newest comment, never a text; and per GitHub account the `Last-Modified` of GitHub's notifications, which the next poll sends as `If-Modified-Since` | `src/main/projects/pr-inbox-state.ts` |
| `stories.json` | The Code stories made by the button, by PR or Epic; for a colleague's PR only the agent's text and links `path:line@commit`, never the PR's text, comments or title. The answers to questions about lines of any story shown, by what the story names (its file under the Tickets root, or `owner/name#N` and `epic:<name>` for one made by the button): the question, the agent's text, what it rests on, the lines asked about, links `path:line@commit` and a hash of the story's text it was asked about. Under the same name, the screens of a story read (a step by its Ticket and its number inside it) and the person's answers to its "Check yourself" (the question and their words, or "I don't know") | `src/main/stories/store.ts` |
| `layout.json` | The Layout | `src/main/layout/store.ts` |
| `bindings.json` | Manual Bindings | `src/main/layout/bindings.ts` |
| `live-sessions.json` | The Sessions of the Project that have a turn running or messages in their queue, one record per Node (the Orchestrator's or a Session Node's): the Vendor and its session or thread id, the Vendor account and the fingerprint of its sign-in, the state, the queued texts with the paths of attached files and the names of attached images, whether the queue is held, the Autopilot Run that owns the Session, the time of the last event, the automatic continuations of the last hour and the ids of the calls that wait for a permission; the file carries a `version`, and a build that does not know it sets the file aside. main rewrites it atomically on each change; a Session idle with an empty queue, or closed, has no record. A Session that waits for the lift of its Project's pause keeps its record, marked `paused`; of an Orchestrator the user worked in meanwhile its queue stays so. After a start the records the run before left are read before the first write, and each stays in the file until the continuation has decided on it; that of a Session Node with the chip **Interrupted by restart** stays until Continue has given what it holds or the user resumed the Session from History, and a start that finds the Node archived or removed drops it. The file is written only once a Session of the running app has a record, and a quit stops the writes before the Sessions close, so after a quit, an Update or a crash it still names the Sessions that were cut off. A call it names as waiting never started: a person's Allow goes to the agent only once the file no longer has the call. When the file cannot be written it is removed and written again; both are tried for ten seconds, and then the call is not started ([Sessions](sessions.md#session)). No Binding is kept there: Bindings are read again from the transcripts | `src/main/agent/live-sessions.ts`, format and reader `src/shared/agent/live-sessions.ts` |
| `pause.json` | When the user paused the Project; the Project is paused while the file exists, whatever it holds, so it is never set aside | `src/main/projects/pause.ts` |
| `session-settings.json` | Model, effort and permission mode by Session Node | `src/main/agent/session-settings.ts` |
| `assistant-items.json` | The attention core's items of this Project for the Assistant, with the keys of the events already taken; an item with no event for 14 days is dropped | `src/main/assistant/core/store.ts` |
| `hidden-subagents.json` | The Subagent entries the user hid, by Session | `src/main/claude-home/hidden-subagents.ts` |
| `browser-profiles.json` | The Browser profiles; their sign-ins are in the `persist:` partitions | `src/main/browser/profiles.ts` |
| `acceptance-sent.json` | The decisions sent from the Acceptance view that no Ticket records yet: ids, the verdict and the time, never the words | `src/main/acceptance/sent-store.ts` |
| `asks.json` | The answers to Tickets that the Ticket does not show yet, and the failed Runs whose request the user dismissed | `src/main/asks/store.ts` |
| `habits.json` | The Habits of this Project | `src/main/habits/store.ts` |
| `epic-edits.json` | The unsaved edits of the Epic overview, and the versions Undo puts back | `src/main/storage/epic-edits.ts` |
| `pinned-card.json` | The pinned Card | `src/main/projects/pinned-card.ts` |
| `pr-searches.json` | The saved searches of the Pull requests view | `src/main/github/pr-search.ts` |
| `card-pictures` (folder) | The pictures of the Cards | `src/main/results/card-pictures.ts` |
| `jira` (folder) | The Jira epics In work: `settings.json` (the Integration, the site, which Integrations were turned to Read only once, and the ids of the team's own fields that are off, by Jira project), and per epic `epics/<id of the issue>/link.json` (key, title, status, the reason of «Not now», the ids of the stories chosen of more than 100) and `snapshot.json` (the texts of the epic and its stories, all their comments, their own fields and the pages of Confluence they link to, as last read); after a Triage also `base.json` (the snapshot it was made of), `scoping.json` and `scoping.md` (what it found, with quotes, after Masking), which a Research replaces with its own once it has an answer; after the first answer to it `answers.json` (the answers, own words after Masking, the stories the person left out, and the number of the write; one that cannot be read is set aside beside it), `plans/<Epic>.json` (an accepted plan, its stories as Jira had them then; this version reads such files and writes none), and with Masking on `placeholders.json` (the real values behind the placeholders; 0600). Unlink deletes the folder of the epic. `watch.json` keeps the pause a failure of Jira started, over a restart: its cause, the tool, the names of worfy's own fields and times, no text of the team. A file of a version this worfy does not know is left as it is | `src/main/jira/store.ts`, `src/main/jira/pace.ts` |
| `cards` (folder) | `<id>/`, the files of each Card | `src/main/cards/store.ts` |
| `card-data` (folder) | `<id>.json`, the data of each Card | `src/main/cards/data.ts` |
| `images` (folder) | `<id>.<ext>`, the images on the Canvas | `src/main/layout/images.ts` |
| `attachments` (folder) | `<id>/<name>`, copies of attached files from outside the Project | `src/main/agent/attachments.ts` |
| `trash` (folder) | `<label>/`, one folder per deleted Node | `src/main/layout/trash.ts` |

#### Tests

- `test/unit/paths.test.ts`: the folder by build kind and system, and the override.
- `test/unit/json-file.test.ts`: the set-aside and the atomic write.
- `test/unit/remove-tree.test.ts`, `test/unit/remove-tree-walk.test.ts`, `test/unit/remove-tree-mounted.test.ts` and
  `test/unit/move-when-free.test.ts`: the removal and the move, with links, busy files and mounted volumes.
- `test/unit/live-sessions.test.ts`: a `live-sessions.json` that cannot be read (an unknown version, broken JSON, one bad
  record, a refusal of the system), a write that crashes halfway or is refused by a full disk, changes made during a write, a rename of a resumed Session, the records of the
  run before until they are decided on, the calls that wait for a permission, and the Allow that waits for the write, also while the file is held or the disk is full.
- `test/contract/continuity-order.test.ts`: the restore of two Projects while a person or an Autopilot run works in the
  second, and a crash in the middle of it.
- `test/contract/live-sessions.test.ts`: on the fake agent, a Session Node in a turn with a queue, Interrupt, a turn
  that ends with an empty queue, an Orchestrator under a Run, the temporary file and the rename, the quit, a crash before and right after an Allow, an Interrupt and a quit while an Allow waits for the file.
- `test/contract/trash.test.ts`: a crash at each step of a deletion of a Card and of an image and of a Restore, and the purge.
- `test/contract/projects.test.ts`: the name of a Project's subfolder, which stays after a removal from the list.
- `test/contract/claude-home-isolation.test.ts`: a contract test file gets a data folder of its own.
- `test/contract/startup-failure.test.ts`: the check of the folder, before the lock.
- `test/e2e/packaged.spec.ts`: the real folders of a packaged and a development build, and a second start.

## Diagnostics

### Behaviour

| What happened | Where it shows |
|---|---|
| Something in worfy went wrong: a warning or an error of main, an error of a window, a failed build of an Update | A record in `app.log` in the data folder |
| worfy could not start | An error window and stderr, then exit code 1 |
| A renderer or helper process ended | One line in a log file in the data folder |
| An uncaught exception in main | The stack on stderr and in `app.log`, then Electron's error box |
| worfy stopped answering (macOS) | Thread stacks in files, from a script run by hand |
| How much memory worfy uses | A figure in the popover of the version chip in the footer |
| The computer runs out of memory while Sessions work | A toast, and a system notification while no worfy window has the focus |
| The main process was busy for more than 200 ms | One line in a log file in the data folder; a count by day and the newest lines in Settings → Diagnostics |
| A window took 100 ms or more for one frame | One line in a second log file in the same folder; a count by day and the newest lines in Settings → Diagnostics |
| A freeze needs its cause | Two CPU profiles, of main and of the window, recorded from Settings → Diagnostics |

Console output goes to the stdout and stderr of the process, and what went wrong goes to `app.log` as well (see
[worfy's own log](#worfys-own-log)). Two Features keep files of their own: the [Autopilot](autopilot.md) journal, and the
`[link]` lines of [Link](link.md), which rotate at 1 MiB and take 4 MiB at most. `app.log`, the log of main-thread blocks
and the log of long frames rotate the same way.

#### worfy's own log

`diagnostics/app.log` in the data folder says what went wrong in worfy, when and in which build. "Open log folder" in
Settings → Diagnostics opens its folder, and the file can be sent to the developer by hand. worfy never sends the file itself; the [daily Report](#the-daily-report) has a few
cleaned lines of it.

```text
2026-12-28T09:15:02.113Z 3522 error [update] build failed: package, exit 1
  $ pnpm package
  pnpm exited with 1
```

A record holds the time, the build number (`-` for a build without one), the level and the text. The text begins with a
label in square brackets, and each further line of it with two spaces. The levels:

| Level | What it is |
|---|---|
| `warn`, `error` | A warning or an error main printed on its console, when its text begins with a label such as `[update]` |
| `uncaught` | An uncaught exception or an unhandled rejection in main, with its stack; the label is `main-uncaught` |
| `window` | An error of a window: `react` for a part that failed to render, with its component, `error` for one nothing caught, `rejection` for a promise nobody handled |

A line of the console without a label may hold another program's text, so it is only counted: once an hour and at the quit
comes `[app-log] unlabelled: <n>`, the number since the last such line. One window writes at most 20 errors a minute; the
rest become one line, `[window] <n> more errors`. The browser's "ResizeObserver loop" notice is no error and is not written.
A failed build of an Update is one record: the step, its exit code and the last 20 lines of its output. A build that the
quit stopped is none.

A record is at most 30 lines and 8,000 characters. Before it is written, secrets of known shapes become `[redacted]`: keys
and tokens, a credential after `Bearer`, the value of a variable or option whose name says it is a secret. In a `[link]`
line a pairing code and a device token are hidden too. An object is written only as `(object)`, since it may hold an
environment or a prompt, and an error only as its stack and causes. The piece of a text that a JSON error quotes is left out.
Of a command that failed only the program and its subcommand stay. What the command said stays when worfy has the error
itself; when it has only the text of the message, as with an unhandled rejection or an error of a window, that goes too, up
to the stack. A URL loses its user, password, query and fragment: `https://example.com/a?…`. Paths and names of Projects are
not hidden.

The file is created with the first record, for this user only (rights 0600, not on Windows). When it would grow past 1 MiB
it becomes `app.log.1`, the older files move up to `.3`, and the oldest goes. When the file cannot be written, worfy says so
once on the console and runs without it. While another program holds one of the files (Windows), the lines go on into
`app.log`, and at most the oldest file is lost. A native crash of main, `console.log` lines and what a second start prints before
it quits are not in it.

#### The daily Report

worfy can sum up its own errors of a day in one file, a Report, and send it to its developer. worfy has no address to send to
yet: until one is set it counts nothing, makes no file and sends nothing. Today it is set only with the variable
`WORFY_INSIGHTS_URL`, in the environment worfy starts from or in your login shell. The address is `https:`; `http:` works for the
same computer only. A dev run, a build with uncommitted changes and a build whose version names no commit take only an address of
the same computer.

**You are told first.** After the start a notice stands above the toasts, "worfy now reports its own errors", with what goes and
what does not. It stays until "Got it" or "Open Diagnostics", and one window of several shows it. First run has the same text
under its checks. You count as told once the text stood for 3 seconds in a window in front, or you pressed its button (in First
run, "Close"). A window that goes behind sooner gives the notice back, and the next one in front shows it. If the disk did not take
that you were told, the notice comes back when you return to worfy. Before that worfy counts nothing, sends nothing and does not even register at the server; what an earlier build
had counted is deleted. When a later build sends a new kind of data, the notice comes again, and until then nothing is counted or sent.

**Sending.** The files wait in `insights/outbox/` of the data folder, one per day by UTC, at most 30 and none older than 14
days. One minute after the start, and then every hour, worfy sends those that wait, the oldest first; nothing is sent while worfy
quits. With the first Report worfy registers at the server and gets a random installation ID and a token. The ID is not made of
anything on the computer, and the pairing with a Linked machine does not use it. A Report holds this ID, the build and the
version of worfy, the system with its major version, the kind of processor and which of Claude Code and Codex are on the computer,
without their versions. Just before a Report goes, its texts are cleaned once more by the names worfy knows by then.

It may not be able to read all the names: one Project whose git answers with an error is enough, for example with a broken
`.git/config`. Then a Report with texts from the log waits up to a day after it was written, and goes without them: `<not cleaned>` in
place of each template, no examples and no lines of the log. The fingerprint, the label, the functions of worfy and the numbers still
go. No text goes that was not cleaned by all the names. Settings says so under "Last report" as long as that one is the last, and
`app.log` has the reason. A Report without such texts does not wait.

| The server's answer | What worfy does |
|---|---|
| Taken | Deletes the file, keeps the exact text that went as `sent/last.json` and the answer as `answers.json` |
| No connection, an error of the server, no answer in 15 seconds, an answer worfy does not understand, a redirect | Tries again in an hour |
| The token is not known (401) | Registers again, once a day at most, also when the disk took none of it |
| The Report is refused (400, 413) | Deletes the file: a second try would not help. `app.log` gets a line with the code, and Settings says it until the next one is taken |
| Too many requests (429) | Waits until the next day by UTC |
| The developer asks this build to stop | Counts and sends nothing until the build has another number |

A field worfy does not know in an answer is passed over: a build stays with a newer server.

**An error you hit is fixed.** The server's answer names the errors of your Reports that are fixed, with the number of the first
build that has the fix and a short text. Once your build is that one or a later one, a toast says "Fixed: <text>. You hit this 3
times." (one time: "You hit this once."), with the button "Got it". It comes after the restart, under "worfy updated to …", or, when the
answer comes later, right after it. It does not come:

- for an error this computer never had, and for one that came again in the build with the fix or a later one;
- while the end of the last restart is a roll back or an Update that failed: then it waits for the next Update;
- in a build without a number.

One toast has at most three lines, the most frequent errors first; the fixes beyond those are never shown. It stays until you close it, and one
window of several shows it. A fix counts as shown once the toast stood for 3 seconds in a window in front, or you closed it: a
window closed sooner loses nothing, and the toast comes at the next start.

How often an error came lies in `fixed.json` and is never sent. It grows when a day closes, whether or not the Report of that day
goes, so the errors of today are not in the number yet. An error is dropped 90 days after its last case, and the file has at most 500, the older ones go first.

**Turning it off.** The switch "Send daily reports" is in [Settings → Diagnostics](#settings--diagnostics), on until you turn
it off. Off, worfy stops counting, breaks off a request that is on its way, and deletes the count of the day, the list of merged
pull requests, how often each error came and all that waits; the toast about fixed errors goes too. That you turned it off is kept beside the reports too, so it holds when `app-settings.json` is lost
or cannot be read; only this switch turns the reports on again, and the Assistant cannot. What the server took before stays there for its 90 days. Turned on again, worfy counts from that
moment: nothing from before it, neither an error nor a merged pull request, goes into a Report.

A Report counts the same error once, with its number of times, the first and last build and up to three examples of at most
300 characters. The errors are the records of `app.log`, the Autopilot stops that are an error (a stop by you, by the
Limits or because the Tickets are done is none), the processes that ended, and the tasks that blocked the main thread 10
times a day or once for more than 2 seconds. The 50 most frequent stay, and the file is at most 64 KB.

Two computers give the same error the same fingerprint, 16 hex digits made of what is the same everywhere: the reason, the
functions of worfy in the stack, or the text without what differs. For that, and before anything is written, each text is
cleaned: [Masking](masking.md) with every category looks at it, and worfy replaces

- the names of Projects and their ids, repositories, branches, Epics, your user name and the name in git, this computer and
  the Linked machines, and your own words of Masking; a name read once is hidden until worfy quits, also when the Project
  is taken off the list;
- every path but the places in worfy's own code, with all that stands behind it up to a colon or the end of the line;
- every URL, host, email and long id;
- the name of a claude.ai connector, by its kind: `jira`, `slack` or `other`. A connector Claude Code listed since worfy
  started, or whose Jira sites the Assistant keeps, is found by its name; any other goes up to the next words worfy itself
  writes behind one, or to the end of the text;
- quoted texts, words in another script than Latin, the names of documents.

For an error the server asks about, the Report has up to 40 lines of the log around its last case. worfy keeps them, cleaned, as they
are written, with the count of the day: it never reads `app.log` for them. A line of an earlier run goes only when it was kept so,
cleaned, with the count.

A text that could not be cleaned is left out, and so are the lines of a time when git did not name the branches. Some of your
words can still pass: English words that worfy printed without quotes and that are none of the names above. At most 100
different texts of one label are counted in a minute.

A Report has more sums of the day, all without a name of anything. One is the number of the records of `app.log` without a label
(`unlabelled`): another program may have written them, so nothing but their number goes. The others:

- **How often each feature was used.** Fifteen features, among them a message to a Session, a start of Autopilot, a Schedule, a
  review and a send in PR inbox, a story, a saved Epic, an owner check, a habit. What counts is a thing you began and worfy did:
  not a refusal, not an error, and not what a window does by itself when it opens. A Terminal, a Browser and the work from a
  Linked machine count once a day, a review once a day for each pull request.
- **How many lines of worfy's Sessions were merged.** Once a day worfy looks at the merged pull requests it already knows from
  GitHub; it asks GitHub nothing more and fetches nothing. One counts when a Session that worfy
  ran on this computer in the last 35 days, or a Subagent of it, worked on its branch or its Ticket, and it went into a branch
  where work is gathered: the main branch, which the Profile names or else the clone has from the server, any of `main`, `master`,
  `trunk`, `develop`, `development` and `dev`, or a release branch as `release/2.1` that is no Ticket's. A pull request from such a
  branch does not count, so what goes through `develop` to `main` counts once. A branch merged into another branch of work counts
  with that one, and a fix merged into two such branches as it was counts once. Added and deleted lines are summed apart for code, tests and
  documents. Blank lines, lines longer than 1,000 characters, lock files, snapshots, generated and binary files do not count.
  A Claude Code Session counts for each of the last 100 branches it was on; Codex records none, so its Session counts for the
  branch its folder is on that day.
- **How many branches these lines came from**, and how many of the branches were of a Ticket: two numbers, no name of a branch or a Ticket.

After a rebase merge only the last commit is counted, for GitHub names no other. A pull request whose commit is not on this
computer yet waits up to seven days, and at most 20 of one Project count in a day. The day waits
five minutes for GitHub's first answer, by the clock of the computer: when worfy quits earlier, it closes at the next start. The
merged lines of a Project worfy has not asked GitHub about by then are left for the next day.

The server that takes the Reports is in the folder `insights-server/` of the repository, not in the app: a Cloudflare Worker
with a database. It is not deployed yet. It takes at most 64 KB at a time and 50 requests a day
from one computer, keeps a Report for 90 days and the sums of a day for 400, and stores no IP address. What the developer does
once by hand to start it is a numbered list in [its README](../../insights-server/README.md).

An error that comes again becomes an issue in a private repository of the developer at GitHub: at once when it is an uncaught
exception of the main process, else when two computers had it or one had it on two days. Only computers the developer marked as
known count. The issue has the numbers (computers, times, builds, systems), the cleaned text of the error, the functions of worfy and one example, and
no installation ID. The server makes at most 5 issues a day, keeps one for each error and renews its numbers once a day. The
developer writes the build with the fix into the issue, and the server tells it to every worfy that sent this error in
the last 90 days. When the error comes from that build or a later one, the server opens the issue again.

The server can also look for the cause of an error with a model, with the developer's own key; nobody's Claude subscription is used
for it. It is off until the developer switches it on. It sends up to five files of worfy, which are public, at the commit of the
build, and the cleaned lines of the log that a known computer sent for this error, to Anthropic; the notice says so, and so does Settings → Diagnostics. Every line the answer quotes has to stand in
these files or in the log, else it counts as "not found". The cause stands in the issue as a hypothesis with its quotes. One error is asked about
once in a build; when nothing was found and it comes on another day, a smaller model tries once more, and its answer is marked as
weak. The server makes at most 20 such calls a day and spends at most 50 dollars a month. A computer with Codex alone is served in the same way. Why the server and
not the computer: [ADR-0132](../adr/0132-where-the-diagnosis-runs.md).

**The search on a computer itself.** The server can ask one installation to look for the causes of its own errors: the developer
switches it on for that installation alone, which is meant for their own computer. Then Claude Code looks there, on the Claude plan of
its first account. Without that word of the server worfy makes no call, downloads nothing, keeps no file for it and does not speak of
it. With the first such word the notice comes once more, with a paragraph about the search, and Settings → Diagnostics and First run
have that paragraph too. The search begins once you were told; until then the errors of that answer wait, and the count and the
reports go on.

- worfy asks at most 3 times in 24 hours, over a restart too, and never by itself while more than 80 % of the 5-hour limit is used
  or a limit warns, while Autopilot runs in any Project, or while more than one Session works. Then it tries once more after 30
  minutes, and after that on the next day by UTC. An error that waited three days, from the notice on, is dropped, and all of them are when nobody is signed in to Claude Code.
- The model reads two folders and nothing else: the error with up to 200 lines of worfy's log around it, cleaned twice, the tasks
  that blocked the main thread that day and the versions; and `src/`, `harness/` and `docs/features/` of worfy at the commit of this
  build, so it is asked only about errors that came in this build. The sources come from the clone of the Update, which is only read,
  or else from GitHub, at most 400 MB in 10 minutes. When they do not come, `app.log` says why, and nobody asks for them again before the next day.
- The call has 5 minutes and 40 reads, no shell, no network, no MCP server and none of your settings, so none of your hooks runs. It
  leaves no transcript. The question who is signed in, right before it, starts Claude Code in the same way, without a message to a model.
- Each quote of the answer has to stand where it says, else the cause counts as "not found". When nothing was found and the error
  comes again, a smaller model is asked once, and its answer is marked as weak.
- The answer goes to the developer like a Report: it waits in `insights/outbox/`, is cleaned once more before it goes, and "Show what
  was sent" has the last one. One the server does not take now holds no Report back.

The switch turned off, a server that asks no more and a build that is asked to stop end a call at once and delete all of it but the
times of the calls. The quit ends the call too; the next start asks again, and an Update forgets the errors that waited. The lines of
the log are kept from the moment the search began, so for an error of before the model gets what the Report had.

The developer can ask the server for the numbers of a week, with a key only the developer has: how many computers sent Reports, which errors
came, which features were used on two or more days, and how many lines were merged. They are sums over all known computers: no
Report and no installation ID is in them. A computer that is not marked as known is counted in one number and nowhere else. The server counts a week on
Monday and once more a week later, for the Reports that come late. When a new feature comes with a promise, how many computers will
use it or how rare an error will become, the numbers of its first 14 days stand beside it with a proposal: keep, rework or remove. The
developer decides; the server switches nothing off. worfy shows these numbers to the developer in a view of its own, the weekly analytics.

**The weekly analytics.** The view is for the developer of worfy alone, and nobody else meets it: without the key of the server there is
no View button, no row in the Command palette and nothing the Assistant would name. Typing the whole name of the command, `Show weekly
analytics`, opens Settings → Diagnostics at the field "Owner key". The key goes into `insights/week/key.json` of the data folder of this
computer; no window, log, Report or call of the Assistant gets it back. When the disk does not take it, the page says "Not kept: …" with the
reason. With a key there is a button "Analytics" on the rail, after the View buttons of the Sidebar zone, and with no rail at the end of the toolbar's group. It has a
fixed place: it is neither moved nor dragged. "Remove" deletes the key, the view and every number that was read. A window that shows a Project of
a Linked machine has no such view.

The view has six areas. Across the top stands the week: how many computers sent Reports, how that changed, how many have the newest build and how
many are in quarantine, a button for each of the last six weeks and a list of the older ones. Under it stand Errors beside Promises, and Usage
beside Totals: the lines and branches that were merged, the money spent on causes and how good the causes were. Across the bottom stand the Details of the row
chosen in any of them; ↑, ↓, Home and End go through the rows of an area. Each area scrolls by itself. Where the view is narrower than 640 pixels the areas stand
one under another, the page scrolls, and Details stay at its bottom.

- Usage tells three things apart: features used on two or more days, features "Used on one day at most", and those "Nobody used".
- The text of an error is shown as it came, as plain text. "Open issue #…" opens its issue in the browser; the server tells the name of the repository
  with the week.
- A promise whose 14 days are over has its proposal in words. worfy changes nothing by itself.
- A feature this worfy does not know yet has the name the server gives it.

worfy reads a week each time the view is shown, and with "Read again". The last answer about each week, 26 weeks at most, stays in
`insights/week/numbers.json`. When the server does not answer, the view shows the numbers read last with their date; for a key the server refuses it says "The
key does not fit", and the view stays. A worfy without an address of the server says that the server is not set up yet.

#### A failed start

The window is titled "worfy could not start". It has four parts: the step that failed and what that step was doing, the
error, what to try, and the path of the data folder. The advice depends on the step:

| Step | What to try |
|---|---|
| The check of the data folder | Make the path a folder you can write to, or point `WORFY_DATA_DIR` at one |
| Loading the window from the dev server | Make sure the dev server is running |
| Loading the window from the app bundle | The bundle may be incomplete: install or rebuild |
| Any other step | This looks like a bug in the build: install or rebuild, and report the error if it stays |

The same text goes to stderr, followed by the stack of the error. worfy then exits with code 1. Only the first failure
opens a window, and a later one goes to stderr only. `WORFY_STARTUP_DIALOG=off` skips the window, since an e2e test cannot
dismiss a native window.

The steps are the data folder check, the record of ended processes, the menu, the IPC handlers, the web policy, the Card
runtime, the image protocol, the Orchestrators, the notifications, the first window and the load of its page. An error
outside a named step that reaches the start still opens the window, which then says "An unexpected step of the start
failed."

Some parts of the start catch their own failures, and worfy runs without them: the link with other Machines, the
automatic archive, Getting started, the refresh of the Limits and the Dock icon of a development build. Their failure is
a line on the console.

A page that fails to load in a window opened later, from the Dock icon or by a second start, is only logged. A first
window closed while loading, or a load replaced by a newer navigation, is not a failure.

#### A process that ended

When a renderer process or a helper process (GPU, utility) ends, worfy appends one JSON line to `process-gone.jsonl` in
the `logs` folder of the data folder:

```json
{"time":"2026-10-10T12:00:00.000Z","build":"3522","process":"renderer","reason":"crashed","exitCode":11}
{"time":"2026-10-10T12:00:05.000Z","build":"3522","process":"Utility","reason":"oom","exitCode":-1,"service":"network.mojom.NetworkService"}
```

The line holds the time, the build number (`-` for a build without one; lines of older builds have no such field), the
kind of process, the reason, the exit code and, when Electron names one, the service. It holds no URL, no path and nothing of a Session. In a text value, each character other than a letter, a digit, a space,
`.`, `_` or `-` becomes `?`, and the value is cut to 80 characters. A value that is not text is `unknown`, and an exit
code that is not a whole number is `null`.

This is only a record: worfy shows nothing and does not reopen the window. The file appears with the first event.
When worfy starts and finds it over 256 KB, it keeps the last 500 lines. A line that cannot be written goes to `console.error`.

#### An uncaught exception

An uncaught exception in main writes `[worfy] uncaught exception in main (<origin>): <stack>` to stderr and, once the
log is open, a record to `app.log`. Electron's own error box then appears as usual and blocks the main thread until someone
clicks it. An unhandled rejection shows no box: it stays a warning on stderr and is a record in `app.log`.

#### Stacks of a hung app (macOS)

A script saves the thread stacks of a packaged worfy that stopped answering, without stopping it. Its arguments are the
pid of the main process and, optionally, the seconds to sample: 1 to 60, by default 3. The stacks are native, with no
JavaScript frames. They tell a wait for I/O or for a system window from a busy loop.

It samples the main process and those of its direct children whose real path is inside the same `.app`, all at once. It
prints one line per process:

```text
sampled: <pid> <kind> <file>
skipped: <pid> <path>
failed: <pid> <kind>: <why>
```

`kind` is `main`, the `--type=` of a helper, such as `renderer`, or the name of the executable. A child outside the
`.app`, such as a Terminal's shell, is skipped, and a child that already ended is `skipped: <pid> (ended)`. `failed` goes
to stderr. The arguments of a process can hold a token, so they are read only for `--type=` and never printed.

The exit code is 0 when each `sample` returned 0, otherwise the first non-zero code of a `sample`, and 1 when `sample`
could not run or the folder could not be created. Code 2, with no file written, means wrong arguments, a system other
than macOS, or a pid that is not the main process of a packaged worfy, such as a helper, a shell or a development build.

The files are `hang-<time>-<pid>.txt` in the `logs` folder of the packaged build's data folder. The script reads
`WORFY_DATA_DIR` from its own environment and not from the process it samples.

When the file of the main process holds `NSPersistentUIRestorer` and, under it, `NSAlert runModal`, macOS is asking
whether to restore the windows and waits for an answer ([lessons](../lessons/agents.md)).

#### The memory figure

The popover of the version chip in the footer shows how much memory worfy's own processes use, on its last row, under
the app version and the Harness. It reads "412 MB" below 1024 MB, "1.3 GB" from there, and "…" until the first sample. Its tooltip gives the
split:

```text
Memory used by worfy's own processes (not counting terminal sessions)
Main 180 MB · Windows 200 MB · GPU 20 MB · Other 12 MB
```

The figure is the sum of the working sets of Electron's processes, and a new sample comes every 5 seconds while a version
popover is open. A failed read
keeps the last value, with one warning until a read succeeds.

"Memory in the version popover" in Settings → General turns it off, in every open window at once and without a reload. It is on
by default, also with a settings file written before the setting existed. While it is off, nothing is sampled.

#### When the computer runs out of memory

Agents start type checks, lints and test runs, and many of them at once can take all the memory of the computer. While a
Session works — a turn runs, or a background task does — worfy reads the free memory every 5 seconds. When it is short, a
toast in every window says how much is free, which Session uses how much, and the three programs that take the most of it:

```text
Memory is running out: 4.1 GB of 48.0 GB free. The Orchestrator of demo uses 31.2 GB (tsc ×24, eslint ×12, claude).
```

- **Interrupt** ends the work of that Session: its turn and its background tasks, those of its agents too. While any of
  them works it asks first, as [every Interrupt](sessions.md) does, and says how many end. The conversation stays, its
  queue is held, and the next message goes on in it. An Autopilot run of that Session stops as interrupted and a scheduled
  run ends as Needs you, also when the agent does not answer: worfy waits 15 seconds and then starts its process again.
  When nothing ended, another toast says why. When something did, the warning goes in every window; a Session that goes on
  at once and still fills the memory brings a new one after the 5 minutes below.
- **Open** opens the Session, as a click on its notification does.

The toast stays after **Open** and after **Keep working**; it goes with a yes to Interrupt, with its cross, or when the
memory is enough again. A window that shows a Project of a Linked machine has **Open** alone: it loads the Project of this
computer, where the toast has both.

While no worfy window has the focus, a system notification "Memory is running out" says it too
([Notifications](notifications.md)).

The warning comes when less than 15 % of the memory is available in two reads in a row, and goes after three reads with
20 % or more; between the two nothing changes. It comes once: closed by hand, it stays closed until the next one. It names
the Session that uses the most, if that is a tenth of the memory or more, and goes over to another one only when the first
no longer does. When no Session uses that much, another program took the memory, and worfy says nothing. A Session whose
warning went is not named again for 5 minutes, unless less than 7.5 % is available by then.

"Available" is what a new program can get without another one being swapped out: on macOS the free pages, those of files
and the purgeable ones, on Linux `MemAvailable`, on Windows the available physical memory. macOS also judges its memory
itself (`kern.memorystatus_vm_pressure_level`): while it calls it normal, there is no warning, since a small Mac works for
days with a tenth available.

The read starts no process, and there is no timer while no Session works. Only while the memory is short worfy reads the
list of processes, at most once in 30 seconds (`ps`; on Windows PowerShell), and on macOS asks `sysctl` with each read
below 20 %. From a command line only the name of the program is kept, never an argument: the package or the script that
`node` or `python` runs, and `node` itself when the line does not say for sure; the code after `node -e` is not read. A path
to `claude` among the arguments of another program, as in `git clone …/claude`, is not the agent. A program whose path cannot
be told from its arguments is "another program". The programs of a Terminal are not counted. How the heavy checks of
agents take turns, so that it does not come to this, is on
[Skills, agents and hooks](skills-agents-and-hooks.md#the-queue-of-heavy-checks).

#### Blocks of the main thread

Each time worfy's main process runs JavaScript for more than 200 ms without a break, the window cannot get an answer
from it for that long. Each such block becomes one line of `diagnostics/main-thread.log` in the data folder:

```text
2026-12-01T10:00:00.150Z 250 claudeHome.subagents
```

The line holds the time the block began, its length in ms and the label of the task that held the thread. The label of
an IPC call is its channel. The timers and the file watcher that read the most also name themselves:
`timer:flightRecorder.recompute`, `timer:stages.refresh`, `timer:archive.tick`, `timer:registry.poll` and `watch:docs`.
The label follows the task across `await`, so a block that begins in a file callback the task waited for still carries
the task's label. A block that no labelled task held is `unknown`. When the file would grow past 1 MiB it becomes
`main-thread.log.1`, the older files move up to `.3`, and the oldest goes: 4 MiB at most. Nothing is written while there
are no blocks. The file itself is never sent; the [daily Report](#the-daily-report) has the label of a task that held the thread
often or for long, how many times, and the longest one.

The time main spends taking an answer of the transcript index's worker thread is labelled with the question:
`transcriptIndex.<method>`, for example `transcriptIndex.subagents` or `transcriptIndex.runTimeline`. The worker sends
each answer as bytes it serialized itself, so taking it is a step of JavaScript that a label reaches. An answer over
1 MiB comes in pieces of at most 1 MiB, cut along its lists and objects, and main takes one piece per turn of its event
loop. A cloned message would be taken in one piece, in native code before any callback, where no label reaches: the whole
Subagent tree of a generated Session of 2,400 Subagents held main 55–67 ms that way on a Mac, and holds it 4–10 ms at a
time in pieces.

The parse and check of the answer of the Harness script `epic-status`, which runs after each batch of changes the file
watcher sees, is labelled `epic-status.parse`. On a generated Project of 100 Epics and 2,000 Tickets (1.1 MB of JSON)
it takes about 2 ms, and 7 ms the first time.

#### Long frames of a window

Each frame of a window that takes 100 ms or more becomes one line of `diagnostics/renderer-frames.log`, in the same
format, rotation and size limit as `main-thread.log`. The window watches its frames with the browser's
`PerformanceObserver`: `long-animation-frame` entries, or `longtask` entries where those are not supported. The label
is the script that took most of the frame, as the browser attributes it: what called it and the name of its function,
for example `TimerHandler:setInterval>tick` or `BUTTON#send.onclick>onSend`. A frame with no script long enough to be
attributed is `render` (style, layout and paint); a long task has no attribution and is `unknown`. A label never holds a
URL or a path. The window sends its frames to main one second after the first long one, in one call; while no frame is
long, no timer runs.

#### Settings → Diagnostics

**Settings → Diagnostics** (group App) begins with the [daily Report](#the-daily-report):

- "Send daily reports", the switch, with what goes, that cleaned lines about an error may also go to Anthropic, and, only where the server asks this worfy to look for a cause itself, what happens then. While worfy has no address to send to, it is off, cannot be pressed and says so.
- "Last report": "Last sent: 2026-12-28" or "Nothing sent yet", whether it went without the texts of its errors, and the day of a Report the server refused since. "Show what was sent" opens the last Report with a line for each
  field, and above it the last cause of an error Claude looked for on this computer, if there is one; "Copy" there gives the very texts the server took.
- "Installation ID", with "Copy": by it the developer finds the Reports of this worfy when you send it to him.
- "Owner key": only with the key of the developer, or after the command that asks for it (see [the weekly analytics](#the-daily-report)).

Below that it reads both logs of slow moments each time it opens. It shows the days of the last 14 that had
blocks or long frames, the newest first. Each day shows its number of blocks and of long frames, with the three most
frequent labels of each, for example `Main: claudeHome.subagents × 3 · Window: render × 2`. Below the days it lists
the 10 newest lines of both logs: the time, `Main` or `Window`, the label and the length. That is enough to tell, right
after a freeze, whether main or the window held it. Only labels and lengths are shown, never a path, a file name or the
text of a Project. With nothing in either log from those 14 days it says "No blocks over 200 ms and no frames of 100 ms or more in the last 14
days"; older lines are still listed below. "Open log folder" opens the folder of the logs in Finder, and makes it first when nothing was written yet.

"Record CPU profile" records what main and this window run for 30 seconds. It writes two files into the same folder,
`cpu-<time>-main.cpuprofile` and `cpu-<time>-renderer.cpuprofile`, which Chrome DevTools opens (Performance panel, Load
profile). While it records, the button reads "Stop and save" and stops the recording early. When it is done, the
section says how many profiles it saved. A recording that fails says why, for example when another debugger is already
attached to the window. The files are never deleted by worfy.

#### Windows

The script for a hung app refuses with code 2, since it runs the `sample` program of macOS. The code of the other
diagnostics on this page has no branch by system, and their files go to the data folder of Windows.

#### On a Linked machine

The memory figure is always that of the screen's own Machine: its channels are `local`, and a Linked machine never
reaches them. Each Machine writes its own `app.log`, `process-gone.jsonl` and `link.log`, counts only its own errors for its Report, and no IPC channel reads any of it. The
`insights` channels are `local`: the notice and the switch are about the screen's own Machine, also in a window that shows a Project of a Linked machine. The
`diagnostics` channels are `local` too: Settings → Diagnostics shows the blocks and long frames of the screen's own
Machine, a window showing a Linked machine writes its long frames and its errors to its own Machine's logs, and a Linked machine can
neither write a line nor record a profile.

### How it works

- **Only what cannot leak goes to the record.** The line of an ended process is built field by field, so nothing Electron
  adds later can reach the file. The URL of a window stays out because in a packaged app it is a path under the user's
  home folder.
- **A monitor, not a handler.** Electron shows its box only while its own `uncaughtException` listener is the only one.
  So worfy listens to `uncaughtExceptionMonitor`, which changes nothing about what the app does next. It writes to file
  descriptor 2 synchronously, because output still queued in a pipe would never leave a process blocked by that box.
- **A failed start uses `app.exit(1)`.** `app.quit()` has no exit code, and its `before-quit` and `will-quit` handlers
  were written for an app that started. Before `ready` the exit is immediate. After `ready` it comes on a later turn of
  the event loop, because on Windows an exit from a callback of `ready` left a network utility process running.
- **Each step runs in `inStep`.** A throw or a rejection comes out as a `StartupError` that names the step, and a nested
  step keeps its own name.
- **The sampler runs only when someone looks.** The timer exists only while the setting is on and at least one window
  has the figure open. A window that opens the figure on a stopped sampler gets a sample at once. Each window's opens are
  counted. They are dropped when the window is destroyed or a new document commits in its main frame, because a page that
  reloads sends no close.
- **The label rides on `AsyncLocalStorage`.** `runLabelled` and `labelled` run a task in a store of Node's
  `AsyncLocalStorage`, which follows it into callbacks and promise continuations. An `async_hooks` hook with `before`
  and `after` times every callback and reads the store of the callback about to run. The synchronous part of a labelled
  task is timed as a frame of its own, because the callback it runs in may have begun without the label. A callback
  counts only its own time: the blocks of callbacks nested in it are not counted twice.
- **The watchdog writes only on its tick.** No file is touched inside a hook. A tick every second writes what the hook
  kept. It also reads `perf_hooks.monitorEventLoopDelay`: a delay over 200 ms that the hook did not see, such as
  JavaScript that Electron ran outside any callback, is written as one `unknown` block. When the hook kept a block in
  that second, the delay is taken as that block.
- **A suspended process is no block.** A delay only the histogram saw is written only when the process spent at least
  half of its length in CPU time and it is not over 10 s. Sleep, resume on Windows, App Nap throttling a hidden worfy, a
  debugger pause and SIGSTOP make the timer late with no CPU spent (a process stopped for 700 ms showed a 709 ms delay
  and 1.2 ms of CPU), so none of them adds to the count. The price: a block outside any callback that waited on a
  synchronous call, spending less than half its length in CPU, is not written.
- **Its own cost.** On an idle event loop the p99 delay is the same with the watchdog and without it. The hook does add
  to each `await`, since every promise continuation is timed too: 0.22–0.25 µs instead of 0.015 µs, measured on a Mac
  under load, and up to 0.75 µs on a busier one.
- **The window keeps no path out of a label by trust.** The invoker of a whole script, as the browser reports it, is the
  script's URL, which in a packaged app is a path under the user's home folder. Such a script is named by its kind
  (`classic-script`, `module-script`), and any word with a slash in it is dropped from a label. Main checks each line the
  window sends (a length of 100 ms or more, a label of at most 200 characters) and writes it to a file main chooses.
- **A CPU profile speaks the DevTools protocol on both sides.** Main profiles itself through a `node:inspector`
  Session; the window is profiled through its `webContents.debugger`. Every target opened is closed in `finally`: on
  success, on an error, and when a second click stops the recording early (the second call stops the first and answers
  its result). So no inspector Session stays connected and no debugger stays attached to the window.

### Implementation

| Module | What it does |
|---|---|
| `src/main/startup-failure.ts` | The steps with their advice, `inStep`, `reportStartupFailure` and the text of the window. |
| `src/main/index.ts` | The order of the start and which parts are steps. |
| `src/main/window.ts` | Reports a failed page load of the first window as step `loadURL` or `loadFile`. |
| `src/main/diagnostics/process-gone.ts` | `installProcessGone` subscribes to `render-process-gone` and `child-process-gone`, as the first step after `ready`. |
| `src/main/diagnostics/app-log.ts` | `openAppLog`, the first step of the start after the single-instance lock: the form of a record, what is left out of it, the counts, and `onAppLogRecord`. |
| `src/main/insights/index.ts` | `startInsights`: the count and the sending over the running app. |
| `src/main/insights/service.ts` | Whether worfy counts and sends: the address, the notice, the switch and the answer of the server; the hourly try. |
| `src/main/insights/fixed/store.ts`, `src/main/insights/fixed/pick.ts` | How often each error came on this computer, and which fixed ones the toast names. |
| `src/main/insights/address.ts` | The address, and which address which build takes. |
| `src/main/insights/send.ts` | The requests to the server and what each answer means. |
| `src/shared/insights/notice.ts` | The words of the notice: each field of a Report belongs to a group, each group has a phrase. |
| `src/shared/ipc/insights.ts`, `src/main/ipc/insights.ts` | The `insights` channels, and which window shows the notice. |
| `src/renderer/insights/` | The notice, its text in First run, and the rows of Settings → Diagnostics. |
| `src/main/insights/collect.ts`, `src/main/insights/outbox.ts` | The count of the day and its end; the files, their size, number and age. |
| `src/main/insights/clean.ts`, `src/main/insights/names.ts`, `src/main/insights/worfy-words.ts` | What is taken out of a text, where the names come from, and the words that are worfy's own. |
| `src/main/insights/usage/count.ts` | Which calls of a window are the use of a feature. |
| `src/main/insights/usage/merged.ts`, `src/main/insights/usage/kinds.ts`, `src/main/insights/usage/sessions.ts`, `src/main/insights/usage/app-merged.ts` | The merged lines: which pull requests, which lines, whose branches, and where the app has them from. |
| `src/shared/insights/schema.ts`, `src/shared/insights/fingerprint.ts` | The form of a Report, shared with the server, and how an error is recognized. |
| `insights-server/src/index.ts`, `insights-server/src/store.ts` | The server that takes the Reports: the checks of a request, and its database. |
| `insights-server/src/queue.ts`, `insights-server/src/issues.ts`, `insights-server/src/github.ts` | The issues of the errors that come again: one job in ten minutes, the text of an issue, the requests to GitHub. |
| `insights-server/src/diagnose.ts`, `insights-server/src/anthropic.ts`, `insights-server/src/spend.ts` | The search for a cause: one error in a run, the question to the model and its answer, the prices and limits. |
| `insights-server/src/sources.ts`, `insights-server/scripts/source-index.mjs` | Which files of worfy an error points at and what of them the model gets; the index they are found by, built before each deploy. |
| `insights-server/src/digest.ts`, `insights-server/src/promises.ts`, `src/shared/insights/week.ts` | The numbers of a week and when they are counted; the promises of new features; the form of the answer. |
| `src/main/insights/week/weeks.ts`, `src/main/insights/week/read.ts` | The key of the weekly analytics and the weeks kept; the one request for a week. |
| `src/shared/ipc/insights-week.ts`, `src/main/ipc/insights-week.ts` | The `insights.week` channels: whether there is a key, never which. |
| `src/renderer/insights/week/` | The view, its rows and words, and the field of the key in Settings → Diagnostics. |
| `src/shared/insights/quotes.ts` | Whether each quote of a cause stands where the model says. |
| `src/main/insights/diagnose/schedule.ts`, `src/main/insights/diagnose/app-causes.ts` | The search for a cause on this computer: when a model is asked and what stands against it; the same over the running app. |
| `src/main/insights/diagnose/packet.ts`, `src/main/insights/diagnose/source.ts` | What the model reads: the cleaned lines and the folder of a call; the sources of this build. |
| `src/main/insights/diagnose/prompt.ts`, `src/main/insights/diagnose/run.ts`, `src/main/insights/diagnose/cause.ts` | The question, the call and what of its answer is kept; the words of the cause as they may leave the computer. |
| `src/main/diagnostics/console-tee.ts`, `src/main/diagnostics/uncaught-log.ts` | Where its records come from: the copy of main's console, shared with the link journal, and what main did not catch. |
| `src/main/storage/rotating-file.ts` | The file that rotates by size, shared with the link journal. |
| `src/renderer/diagnostics/window-errors.ts` | The errors of a window and their send to main; installed once in `src/renderer/main.tsx`, called by `ErrorBoundary`. |
| `src/main/diagnostics/uncaught-stderr.ts` | `reportUncaughtToStderr`, the first statement of `src/main/index.ts` after its imports. |
| `src/main/diagnostics/memory.ts` | `MemorySampler` over `app.getAppMetrics()`, following the `memoryIndicator` setting. |
| `src/shared/memory.ts` | The sum by process kind, the format and the tooltip. Pure. |
| `src/shared/ipc/memory.ts`, `src/main/ipc/memory.ts` | The channels `memory.open`, `memory.close` and `memory.changed`, and the count of opens per window. |
| `src/renderer/memory/AppMemory.tsx`, `src/renderer/memory/useAppMemory.ts` | The figure and its subscription. |
| `src/main/diagnostics/memory-watch.ts` | The warning of low memory: when it comes and goes, which Session it names, the names of the programs. No Electron. |
| `src/main/diagnostics/memory-watch-app.ts` | The same over the app: the system's numbers, the list of processes, the Sessions, the notification, and what Interrupt ends. |
| `src/renderer/memory/MemoryPressure.tsx` | Its toast, over `memory.pressure`, `memory.pressureChanged` and `memory.interrupt`. |
| `scripts/hang-sample.mjs` | The stacks: `node scripts/hang-sample.mjs <pid> [seconds]`. |
| `src/main/perf/watchdog.ts` | The labels (`runLabelled`, `labelled`), the watchdog, the log with its rotation, and the count by day. |
| `src/main/ipc/index.ts` | Runs each IPC call labelled with its channel. |
| `src/shared/ipc/diagnostics.ts`, `src/main/ipc/diagnostics.ts` | The channels `diagnostics.blocks`, `diagnostics.openFolder`, `diagnostics.rendererLog`, `diagnostics.windowError` and `diagnostics.cpuProfile`. |
| `src/renderer/perf/long-frames.ts` | The window's observer of long frames, their labels and the send to main; installed once in `src/renderer/main.tsx`. |
| `src/main/perf/cpu-profile.ts` | The CPU profile of main and the window, and the closing of both targets. |
| `src/main/workflow/reader.ts` | Labels the parse of `epic-status` as `epic-status.parse`. |
| `src/renderer/settings/DiagnosticsSection.tsx` | Settings → Diagnostics. |

The kinds in the memory split come from Electron's process types: `Browser` is Main, `Tab` is Windows, `GPU` is GPU, and
every other type is Other.

#### e2e tests

This part is not in the app. When the first window of a start in an e2e test is not shown,
`test/e2e/start-diagnostics-run.ts` asks the app for the state of its window, the page's `readyState` and a capture of
the page. It keeps the last 256 KB of the app's output, copies the files of the `logs` folder and attaches all of it to
the test. Each step that asks the app gets at most 3 seconds. The pure parts are in `test/e2e/start-diagnosis.ts`.

#### Tests

- `test/contract/startup-failure.test.ts`: the window, the advice, the exit code and the steps, over a mocked Electron.
- `test/unit/app-log.test.ts`: which lines become records, their form read back, the limits of a record and of the file, a
  file that cannot be written or rotated, what stays out of it, and the log next to the link journal.
- `test/contract/uncaught-log.test.ts`: an unhandled rejection in a real Node, in Electron's mode for main.
- `test/contract/main-app-log-wiring.test.ts`: only the first worfy over a data folder writes the log.
- `test/unit/insights-clean.test.ts`, `test/unit/insights-collect.test.ts`: nothing of an invented person is left in a text or in
  the bytes of a file; the count over a restart and the end of a day; what could not be cleaned.
- `test/unit/insights-start.test.ts`: without an address no file and no subscription; the names read from real repositories.
- `test/contract/insights-send.test.ts`: the client over the server of `insights-server/` in one process: nothing before the person was
  told or while the switch is off, each answer of the server, the token in no file but its own, a switch turned off during a request.
- `test/contract/insights-issues.test.ts`: the server over a small GitHub on this computer: when an issue is made and that it is made once,
  foreign text in it, what a person wrote into it, the way of a fix back to the clients, a token that does not work.
- `test/contract/insights-diagnose.test.ts`: the server over a small Anthropic: which errors a model is asked about and how often, answers
  that are thrown away, the limits of money, a key that is refused, orders in a line of the log.
- `test/unit/insights-sources.test.ts`, `test/unit/insights-quotes.test.ts`: the files of an error, the form of the question and the answer; quotes that stand and that do not.
- `test/unit/insights-causes.test.ts`, `test/unit/insights-causes-app.test.ts`: the search for a cause on this computer: when a model is asked, what it reads, what of its answer is kept.
- `test/contract/insights-causes-service.test.ts`: the same from the answer of the server to the Diagnosis in its database; the person who is told first; the switch in the middle of a call.
- `test/contract/insights-causes-claude.test.ts`: the call and the question who is signed in over a stand-in of the Claude Code program: no hook and no MCP server of the person, no read outside the two folders, 40 reads.
- `test/contract/insights-causes-source.test.ts`: the sources from a real clone, which stays as it is, and from an archive that tries to write elsewhere.
- `test/contract/insights-notice.test.tsx`: the notice in several windows and in First run, over main's own code.
- `test/unit/daily-reports.test.tsx`: the rows of Settings → Diagnostics.
- `test/unit/insights-count.test.ts`, `test/contract/insights-window.test.tsx`: what counts as the use of a feature, and that the
  start of a whole window counts as none.
- `test/unit/insights-merged.test.ts`, `test/contract/insights-merged-git.test.ts`: each merged pull request once and on its day; the
  lines after a squash, a merge commit and a rebase in a real repository.
- `test/unit/insights-fingerprint.test.ts`, `test/unit/insights-schema.test.ts`: one error on several computers, under names that are
  words of worfy's own, and in two builds; the limits.
- `test/contract/insights-server.test.ts`: what the server takes, refuses, stores and deletes, over a stand-in for its database.
- `test/contract/insights-week-read.test.ts`: the key and the weeks over the server in one process: the key in no answer, log or Report, a key that is refused,
  no network, an answer of a newer server, Remove in the middle of a request.
- `test/unit/insights-week-view.test.tsx`: who has the view, what it shows of a week, and what it says without fresh numbers.
- `test/unit/window-errors.test.tsx`: each source of a window's errors sends once, and what it leaves out.
- `test/unit/process-gone.test.ts`: the record, what stays out of it, the cut to 500 lines, and that the start subscribes
  before the first window.
- `test/unit/uncaught-stderr.test.ts`: the text, and that only the monitor event is used.
- `test/unit/hang-sample.test.ts`: which processes are sampled, the exit codes and the folder, with `ps`, `pgrep` and
  `sample` faked.
- `test/unit/memory.test.ts`, `test/unit/app-memory.test.tsx`: the sum, the format and the figure.
- `test/unit/memory-watch.test.ts`, `test/unit/memory-pressure-toast.test.tsx`: the warning of low memory and its toast.
- `test/unit/main-watchdog.test.ts`: on a test clock, a 250 ms block is written with its label and a 150 ms one is not;
  200 ms against 201 ms on both paths; the label of an IPC call, of a timer, and of a block in an `fs.stat` callback
  after an `await`; `unknown`; a delay with no CPU behind it or over 10 s; the rotation at exactly 1 MiB; the rotated
  files read back; and that the log is the only file written.
- `test/unit/diagnostics-section.test.tsx`: the days of both logs with their labels, the newest lines, the empty logs,
  "Open log folder", and "Record CPU profile" with its stop and its failure.
- `test/unit/renderer-long-frames.test.tsx`: a 150 ms frame is sent and an 80 ms one is not, 100 ms against 99.4 ms, the
  `longtask` fallback, and labels without a URL or a path.
- `test/contract/diagnostics-ipc.test.ts`: the errors of a window with their limits, the long frames' log, the count and newest lines of both logs, and the CPU
  profile over a fake debugger and the real `node:inspector` Session, closed on success, on an error and on a second
  call.
- `test/contract/epic-status-parse.test.ts`: the parse is labelled `epic-status.parse` for one ref and for several, and
  its time on 100 Epics and 2,000 Tickets is printed.
- `test/contract/link-access.test.ts`: a Linked machine with full access cannot write a long frame, read the logs or
  record a profile.
- `test/contract/memory.test.ts`, `test/contract/memory-app.test.ts`: the sampler, the channels and the setting.
- `test/contract/memory-watch-list.test.ts`: the real list of processes of the system it runs on.
- `test/e2e/memory.spec.ts`: the figure and the switch in Settings, in real windows.
