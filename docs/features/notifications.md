# Notifications

worfy tells the user things in two ways. A **system notification** is a banner of the operating system for when worfy is not
in front. A **toast** is a short message inside a window. This Feature is part of the [App shell](app-shell.md) and has a page
of its own because of its length. The [Assistant](assistant.md#notifications) has notifications of its own, apart from
both: a speech card next to its rail icon and a system notification titled "worfy Assistant". Terms are explained in
[Concepts](concepts.md).

## Behaviour

### System notifications

| Event | Title | Text | A click opens |
|---|---|---|---|
| A Session worfy runs finished its turn | Its folder name | What it said — a round of questions as "5 questions: Storage, Retries, …" — else "Finished its turn" | The Session |
| It waits for a permission answer | Its folder name | "Needs permission: `<tool>` `<input>`" | The Session |
| Its Autopilot run parked a permission request for the owner (Auto-approval On) | Its folder name | "Parked: `<tool>` in `<folder name>`", without the command | The Session |
| It asks a question | Its folder name | "Asks: `<first question>`" | The Session |
| A scheduled run failed, needs you or left review drafts ([Schedules](schedules.md)) | The Schedule's name | What happened, with the Project's name, never the prompt | The run's Session; the first pull request with a review draft when the run left some; without a Session nothing: it raises the window |
| A Session of a terminal or Claude Desktop went from busy to idle | Its name, else its folder name | "Finished its turn" | The Session |
| A Ticket came to wait for the owner or this Machine | `<epic> NN` is waiting for you | Its Blocked reason, else `<epic> NN — <title>` | The [Acceptance](acceptance.md) view on that Ticket when its queue holds it, else the Pipeline board of its Project |
| A PR with the cross-machine gate's label waited over an hour | The Project's name | The PR and what to do next | Nothing: it raises the window |
| The [PR inbox](pr-inbox.md) has a new review request for the user | The Project's name | "Review requested: `owner/name#N` `<PR title>`" | The Pull requests view on that PR |
| Someone else replied in an unresolved thread of the user's own PR | The Project's name | "New reply: `owner/name#N` `<PR title>`" | The Pull requests view on that PR |
| Too many pairing attempts failed within an hour | Link a machine is paused | How many, from which addresses, until when | Nothing: it raises the window |
| The computer runs out of memory and a Session uses much of it ([Storage and diagnostics](storage-and-diagnostics.md#when-the-computer-runs-out-of-memory)) | Memory is running out | Which Session uses how much, and with which programs | The Session |

While a scheduled run drives a Session, that Session's own turns, permission requests and questions give no notification: the run
tells of them itself. A turn the user interrupted gives no notification. The text of a Session's note is cut to 160 characters. For Bash the input is
the command, for a file change of Codex that moves a file it is the old and the new path, each cut at its start to 50
characters, with the number of the other files, and for another tool it is the input as JSON. A Codex request that is not to
run its command says what it asks for in place of the tool and the input: "Input to a running command: `<text>`" or "Network
access to `<host>` (`<protocol>`)"; parked, "Input to a running command" or
"Network access" alone. Hidden characters in the name of a tool and in its input are spelled out as `\uXXXX`, after Masking;
line breaks and tabs become spaces. A Session whose folder is not known yet is titled "Session".

The rules:

- **Nothing shows while a worfy window has focus.** The pairing pause is the exception: it is a warning about the network and
  shows whatever has focus.
- **One Session shows at most one notification in 10 seconds.** A note held back by focus does not count. A Ticket's note is
  counted the same way, by Project and Ticket.
- **A Ticket's wait notifies once**, and only for a wait worfy saw begin: what already waited at the first read of a Project
  gives nothing. `team` and `agent` waits give nothing, nor does a `Waits:` line left in a Ticket that is `open` or `done`. The three words are
  read without regard to case (`Owner` is `owner`); a Machine's name is compared whole. A new wait of the same Ticket notifies again.
- **A PR of the gate queue notifies once per last commit.** A new commit, a report or a merge ends that wait. The queue's read
  is looked at every minute, and while a window has focus the PR waits for the next read.
- **A PR inbox event notifies once per PR and event.** An event is a review request, or the last comment of an unresolved
  thread on the user's own PR when that comment is someone else's. The user's own reply gives nothing. Replies in several threads
  of one PR in one read give one note. Two Projects of this Machine that read the same repository notify an event once. What
  the first read of a Project holds gives nothing, and a Project whose inbox was switched off starts again from such a first
  read; a Project removed from worfy's list is forgotten, and holds back no event of another one. A first read that ended with an error — a GitHub rate-limit pause between pages of PRs — does not count as that
  first read: the next read without one does, so PRs the cut-short read did not reach give nothing either. An event that came while a window had focus or while the switch was off gives nothing either: it never comes later. A request asked again after the user's review notifies
  again. The text never carries a word of a comment, only the kind of event, `owner/name#N` and the PR's title, cut to 80
  characters.
- **Settings → Pull requests** has two switches of this Machine, both on by default: "Notify about new review requests and
  replies", and "Morning digest".
- **A Session from a terminal or Claude Desktop** is seen through the registry watchers, which run while a window or a connected
  Linked machine has its Project open. The first sight of a Session is not a change.
- Apart from the PR inbox switch, worfy has no switch for notifications. The system's own Focus mode applies to them as to any
  app.

A click raises the window and restores it if minimized. On macOS worfy lives on without windows, and then a click opens a new
one. The note waits for its window's page for up to 30 seconds, and after that a reload opens nothing.

A click that finds nothing to open says so in a toast. "The Session of this notification was not found. It may be closed or
deleted." comes when the window has not found the Session within 10 seconds: until then it may still be loading. "The Project of
this notification is no longer in worfy." comes for a Ticket's and a pull request's note at once, and for a Session of a terminal
or Claude Desktop after those 10 seconds. When the list of Projects did not load, or the Project refused to open, the toast
starts with "The notification could not be opened:" and gives the reason. A pull request the inbox no longer has is told by
the Pull requests view itself.

### Toasts

Toasts stand at the right edge of a window, above everything else in it, the Settings window included. While the window
shows the Orchestrator's Session view, outside focus mode, they stand at the right edge of its conversation instead,
left of the Project panel or of its strip, and of the panel opened over the conversation, but never so far that a toast
leaves the window: in a narrow window they then overlap that panel ([Sessions](sessions.md), "Project panel"). Each has
a Dismiss button.

| Kind | Stays | Buttons |
|---|---|---|
| `info`, `success` | 4 seconds | none |
| `error` | until closed; a refusal of the Limits also closes at their reset ([Terminal](terminal.md)) | none |
| `action` | until closed | 1 to 3; a press runs the action and closes the toast |

A toast without buttons is one row: the text, up to three lines, and Dismiss at its right. A toast with buttons puts them in
a second row under the text, at the right edge, so the text keeps the whole width of the first row.

- At most 3 toasts are on screen. A new one pushes out the oldest self-hiding toast. When all on screen stay until closed, the
  new one waits in a queue, and its time starts when it comes out.
- A toast with a key replaces the one with the same key, in place, and its time starts again.
- A toast of a Project shows only while that Project is active. An example is "Archived N finished sessions" with Undo.
- The pointer or the keyboard focus on a toast stops its time. When both have left, the time starts again in full; a refusal of the Limits whose reset has passed meanwhile closes then.
- A toast never takes the focus. Tab reaches its buttons, and Esc on a toast in focus closes it and gives the focus back.
- The stack moves out of the way. It goes into the first free band from the top of its column, clear of the toolbar, a view's
  header, the header of an Epic frame on the Canvas (its Run wave, Autopilot and Stop buttons), the minimap, an open dialog or menu, by a margin of 12 pixels. The place is measured again every 200 ms while a toast
  is shown. When no band holds the stack whole, it is cut to the tallest band of at least 40 pixels and scrolls. When no such band
  exists, it stays under the toolbar and covers the popup, so an error is still seen.
- Above the toasts, in the same place, stands the notice "worfy now reports its own errors" until it is closed. It is no toast: it
  has a heading and four paragraphs, and it is not one of the 3 ([Daily reports](insights.md#when-nothing-is-sent)).
- The area is a landmark "Notifications". `error` toasts are announced as alerts, the others politely.

### The morning digest

The first time a worfy window gets the focus in a calendar day, one `action` toast sums up the [PR inbox](pr-inbox.md) of
every Project of this Machine, for example "3 reviews wait for you (oldest 2 days) · 2 PRs have new comments · 1 ready to merge".
Its button **Open** opens the Pull requests view of the active Project when the digest counts it, else of the first Project it
counts.

- It counts the PRs of Needs my review with the age of the oldest, the PRs with comments newer than the user's last look, and
  the PRs of Ready. A PR two Projects both read counts once. An empty inbox shows nothing.
- Until every Project whose inbox is on has been read once since worfy started, the digest waits, and comes with the first
  read. A Project whose read failed does not hold it back.
- It also waits while the next search of a Project is due, for example after the computer slept through the night, so it
  counts the fresh read and not the inbox of the day before. It comes with that read when a worfy window has the focus,
  otherwise at the next focus.
- If that read fails, for example because the network is not back yet, the digest waits for a good read of that Project
  rather than count its old inbox. It waits at most half an hour after the first focus of the day; then it comes without
  that Project's PRs.
- The day is taken by the first decision, so an empty inbox in the morning shows no digest later that day. The notifications
  tell of what comes later.
- The day is kept in main's memory: a restart of worfy shows the digest again that day.
- No model and no gh call: the digest reads the inboxes as main last read them. "Morning digest" off in Settings → Pull
  requests shows nothing. Only a window on this Machine asks for it.

### Windows

- "Has focus" is checked against the system. Electron can call a window focused that Windows never let to the front, so when
  Electron says yes, worfy asks Windows which process owns the foreground window. The check is one call of Windows PowerShell and
  runs only when a notification is about to be decided. When it fails or takes more than 2 seconds, Electron's answer stands, and
  the first such failure goes to the log.
- The packaged app shows notifications under the AppUserModelId `dev.worfy.app`, set before the first window. A dev run uses the
  path of its `electron.exe` as the id.

### On a Linked machine

The Machine of a Project decides what to notify about and hands each note to two places: its own display and the Linked machines
([ADR-0053](../adr/0053-several-screens-on-one-project.md)). Its own focus does not hold a note back from them.

- A note goes to a Linked machine that is connected now and has access: "Linked machines can work with my Projects" on, and its
  own level `read` or `all`. Read-only access gets the notes. A Machine that is not connected misses the note, and nothing is
  kept for it.
- A note of a Session or a Ticket of the Demo project stays on its own Machine: for a Linked machine that Project does not exist
  ([Onboarding](onboarding.md#on-a-linked-machine-2), "Demo project").
- The note of a Session goes there with placeholders in place of the values Masking hides, and is shown here with the
  values ([Masking](masking.md), "Masking"). So does the reason in the note of a Ticket.
- Every Machine shows a note by its own rules: the focus of its own window, its own 10 seconds, its own system's Focus mode.
- A click acts on the Machine where it was made: that Machine's window rises and opens the Session among the Projects of the other
  Machine.
- A Ticket waiting for `owner` reaches this Machine and every Linked machine that has access and accepts the message. A wait for a
  Machine's name reaches only that Machine, by the whole name as Settings → Machines shows it. The Machine of the Project decides.
- A Linked machine drops a Ticket's note when its own list has a Project of the same repository, because it notified of it
  itself. It shows the others with the sender's name in the title, and a click opens the Acceptance view on that Ticket among
  the Projects of that Machine when that Machine's queue holds it, else the Pipeline board of that Project on that Machine,
  read-only.
- The pairing pause and the notes of the gate queue and of the PR inbox stay on their own Machine.
- The Assistant's notifications do not go this way. When two Machines share one Assistant, an urgent item comes as one
  notification, on the computer used last ([Assistant](assistant.md#notifications)).
- Toasts belong to their window and do not travel.

## How it works

- **Rules live apart from Electron.** `Notifier` and `NoteDisplay` take their Electron parts as dependencies, so tests pass their
  own. macOS takes the name and the icon of a notification from the bundle of the process, so a notification sets no icon of its
  own.
- **Waits are read from the Ticket files.** The Ticket notes follow the workflow model, which the workflow hub keeps by watching
  files, and not the Stage hub, which runs `bin/profile`, git and gh every minute. One wait has one key: its Status time when that
  has a time of day, else its Status word and Blocked reason.
- **A click does not depend on the page being ready.** The note always waits in main, and `notify.open` only tells a mounted
  overlay to take it now. An overlay that mounts later takes it then.
- **Tickets travel as their own message** that only a Machine naming it in `accepts` gets
  ([ADR-0079](../adr/0079-link-machines-announce-accepted-messages.md)). It names the Project by id, name and match key and never
  by a local path, and the wait goes as a hash. A Machine reads a Project's match key with git at most once a minute, and it
  remembers the last 10,000 waits it received, to show each once. A note is sooner shown twice than lost: a Project whose key
  cannot be read matches nothing.
- **The gate queue's notes** follow the roles of [ADR-0069](../adr/0069-cross-machine-gate-label-and-roles.md): the text says
  "Run Process gate queue" on the serving Machine and "No machine has taken it yet" on the requesting one.
- **e2e runs show no banner.** Quiet windows never have the focus, so every finished turn of a test would show one. The note is
  still decided on and still goes to the Linked machines.
- **Toasts are one store per renderer.** Any code of the renderer calls `showToast`, and one component draws them.

## Implementation

| What | Where |
|---|---|
| The rules, the display, the Tickets', the gate queue's and the PR inbox's notes, the click | `src/main/notify.ts` |
| The morning digest and its channel | `src/main/github/inbox-digest.ts`, `src/main/ipc/pr-inbox.ts`, `src/renderer/pr-inbox/digest.ts` |
| The switches | `src/shared/settings/app-settings.ts`, `src/renderer/settings/PullRequestsSection.tsx` |
| The note that waits for its page | `src/main/notify-pending.ts`, `src/main/ipc/notify.ts`, `src/shared/ipc/notify.ts` |
| Installing it at the start of the app | `src/main/index.ts` |
| A wait of a Ticket, and its key | `src/main/workflow/waits-notify.ts` |
| The foreground check of Windows | `src/main/foreground.ts` |
| The AppUserModelId | `src/main/app-id.ts` |
| Quiet windows | `src/main/quiet-windows.ts` |
| The messages between Machines | `src/main/link/notes.ts` |
| Opening what a click names, in the page | `src/renderer/canvas/overlays/NotificationTarget.tsx`, `src/renderer/session/notification-target.ts` |
| The store of toasts | `src/renderer/toast/toasts.ts` |
| Drawing them, and finding the free band | `src/renderer/toast/ToastRegion.tsx`, `src/renderer/toast/placement.ts`, `src/renderer/toast/toast.css` |

Main tests: `test/unit/notify.test.ts`, `test/unit/link-notify.test.ts`, `test/unit/foreground.test.ts`,
`test/unit/e2e-notifications.test.ts`, `test/contract/app-user-model-id.test.ts`, `test/e2e/linked-notify.spec.ts`,
`test/unit/toasts.test.ts`, `test/unit/toasts-view.test.tsx`, `test/unit/toast-placement.test.ts`,
`test/e2e/toast-placement.spec.ts`, `test/unit/pr-inbox-notices.test.ts`, `test/unit/pr-inbox-digest-toast.test.tsx`,
`test/e2e/pr-inbox-digest.spec.ts`.
