# Sessions

Two Features. **Session** is one conversation with the agent of one Vendor, Claude Code or Codex. A **Subagent** is an agent that a Session started.
Transcript, Claude home, Memory and Limits are on the page [Transcripts and usage](transcripts-and-usage.md). Terms are
explained in [Concepts](concepts.md). Picking a Vendor, signing in to it and what a Codex Session offers are on [Vendors](vendors.md).

## Session

### Behaviour

worfy runs Sessions itself and shows the ones started elsewhere. Each Session has one Node on the Canvas.

| Node | How it appears | What the user can do |
| ---- | ------------- | -------------------- |
| Orchestrator | Created locked, one per Project | Everything below, plus "New Orchestrator Session". It can be moved, not removed |
| Live Session Node, 340 by 220 pixels | "New session", or Resume | Send messages from the Node or the Session view |
| Read-only Session Node, 300 by 120 pixels | A Session started in a terminal or Claude desktop | Read its transcript, Resume it once it has finished |

**The header of a Session Node.** The header holds the title, the status chip and the buttons: on a live Node the action
of its state (Interrupt and Close, Continue or Resume), then Keep, Hide and Remove; on a read-only Node Keep, Hide and
Remove. The title keeps at least 64 pixels, about nine characters. When the header is too narrow for that, its buttons go
into one **⋯** menu, one at a time from the end: Remove first, then Hide and Keep, and the action of the state last. How
many go depends on the fonts and the chip; a finished live Node at the narrowest, 240 pixels, has all four in the menu. The
header is measured in its own pixels, so the zoom of the Canvas changes nothing. The menu's items are the same actions, with the same names, tooltips and inactive states: Remove stays
inactive while the Session runs, and on a read-only screen every item is inactive with the reason. A button comes back
out of the menu only once the header is 8 pixels wider than it needs, so the buttons do not jump back and forth at the
edge. With every button in the menu, a very wide chip such as **Interrupted by restart** can still leave the title less.

A Session worfy runs belongs to the app, not to a window. Its events go to every window, closing a window does not stop
it, and it stops when worfy quits. The quit first lets the Sessions' external calls without a result finish, such as a
`git push` or `gh pr merge`, for 60 seconds at most. Meanwhile every window shows **Quitting worfy** with those calls and
**Quit now**, and a message sent to a Session waits in its queue. Then each turn is interrupted, and a process that does not
exit within 7.5 seconds is killed. Restart now of an Update quits the same way; a shutdown of the system does not wait.
With nothing to wait for, for example no live Session, worfy quits at once.
A call that waits for your permission has not started, so the quit does not wait for it, a Subagent's or Codex's
included. Allow it while the quit still waits for another one, and the quit waits for it too. Once the wait is over, an
Allow starts nothing. The call that started a Subagent has begun itself: the quit waits for it also while
the Subagent waits for a permission.

**An Allow that worfy could not save.** Before the agent gets your Allow, worfy takes the call out of its record of the
Session (`live-sessions.json`, below), so that a crash right after it cannot name a running command as one that never ran.
When another program holds that file or the disk is full, worfy tries for ten seconds; Interrupt, Clear, Close and a quit end the
wait at once. If it still fails, the command is not started and the turn goes on: a notice in the chat names the command and
says why, and the agent reads that nothing was run and that it can ask again. Codex takes no words, so it gets a decline.

**After a restart.** worfy records, as it works, which Sessions are in a turn or have queued messages (`live-sessions.json`
in the Project's data folder). When worfy starts again after a quit, an Update, a shutdown or a crash, each such Session
goes on by itself: the Orchestrator and Session Nodes alike, on Claude Code or Codex. It gets one message that worfy
restarted and cut off its turn, which Subagents became Interrupted and their Tickets, and a request to check what each
command already did before repeating it. The original message is not sent again. The queue comes back as it was, and a
held queue stays held. A message that was shown as sent while the agent's process was still starting, or that the process
had not begun a turn on, counts as the first of the queue. After a quit that found it before any process got it, it goes
like the rest of the queue. Otherwise nobody can tell whether the agent took it, so the queue comes back held, and nothing
goes until "Send queued". That holds for a person's messages. When worfy's own message ("continue" after a restart,
Auto-continue, an Update at a Wave boundary) had not begun its turn, the Session counts as cut off in a turn: the next
start sends "continue" again, within the hour and the cap below. The Session view shows the line `worfy: restarted at 14:05 (update), sent "continue"`; "(update)"
appears only after a restart into an Update that runs now, not after one that failed to install. The time is by the clock of the
computer that shows the chat, also for a Session on a Linked machine. A message you wrote in the Session of a scheduled run goes on with
that run, or waits at its Node, held (see [Schedules](schedules.md#a-restart-of-worfy)). A Session that an Autopilot run owns is left to the run. Its queue, without
what the run itself had put there, comes back, held, once no run owns the Orchestrator. So does the queue that **Start
now** put aside for the time of the run, before it, as those messages are older; worfy's own messages in that one do not
come back. In a message of any queue a value opened with "Send as is" comes back as its placeholder. A Session that a scheduled run drives is left to that run: it goes on under the first four rules below (calls without a result, the
hour, the cap, a previous process), unattended and under the run's own
approval policy, never as an attended Session, and only while the run's 2 hours, counted from its first start, are not
over; otherwise the run ends Interrupted, with a notification.

The Sessions go on one after another, Project by Project. Work that starts meanwhile, such as a message to another
Project's Orchestrator or an Autopilot run that goes on, takes nothing from the ones still waiting: worfy reads what the
restart left of each Project before it writes that Project's record. A Session worfy has not decided on yet stays recorded, so a second crash during the
restore leaves it to the next start. One that went on is not continued again for the same restart.

A Session does not go on by itself in these cases:

- its cut-off turn, or one of its Interrupted Subagents, has a call that may have acted outside and has no result, such
  as a `git push` or `gh pr merge`. A call that still waited for your permission does not count: it never ran. Codex
  keeps a command it was cut off in as still in progress: that is a call without a result, and in the chat it ends with
  "Cut off before it had a result: it may or may not have run.";
- it was cut off more than an hour before the start;
- worfy already continued it twice within the hour;
- its previous Claude Code process still runs under another program;
- its Session Node names another session than the one the restart cut off. Continue then resumes the Node's own
  session, sends no message, and brings the queue back held;
- its agent had not named its session yet, so there is nothing to resume. Continue then starts a new conversation, sends
  no message, and brings the queue back held;
- its start failed. The reason is the error of the start, and Continue tries again. A failed start does not count
  against the two continuations within the hour; one during which worfy itself went down does;
- it started but refused what it was given, for example because it closed at that moment. Continue then sends no message
  and brings the queue back held.

A previous Claude Code process that the dead worfy left behind is waited for, then killed, before the Session goes on. A
Session Node that does not go on shows the chip **Interrupted by restart**, with the reason in its tooltip, and
**Continue**. Continue resumes the Session and sends the same message; the Session view then shows `worfy: not
continued: …` with the reason, then the line above. Resuming the Session from History instead drops that message and
queue. The chip, with its message and queue, outlasts further restarts: until Continue or a Resume from History, each
start of worfy applies the rules above to the Session again. So a Session whose start failed is tried once more at a
start within the hour. A Node that worfy had not saved yet when it stopped resumes the cut-off session, never a new one.
While a cut-off turn or a queue waits, for worfy to decide on it or for Continue,
the [automatic archive](canvas.md#node-and-layout) leaves the Node on the Canvas, however long worfy was closed. The Node's own
Archive still takes it: the chip then no longer asks in "Needs you", and the next start of worfy, or the lift of the Project's
pause, drops it with its message and queue. Restore the Node before that to have them back. A start that fails to open
`layout.json` drops nothing: the next one decides. A Node the user hid keeps the chip,
its queue and its place in "Needs you". A Node removed during a pause has nothing left to go on with, and the other Sessions of the
Project go on without it.

A Session in which the user wrote after worfy came back, before worfy decided on it, is not told to continue: the
cut-off turn, with any command that has no result, is not its last one any more. It gets its queue alone, held, and the
line `worfy: not continued: it has worked since, started by hand`, or, in the Orchestrator, `worfy: restarted at 14:05;
the queue is back, held`. In a Session Node the line comes also when no queue waited, so that the user hears of the turn that was cut off. The same
holds for a Session the user went on with outside worfy, such as `claude --resume` in a terminal: its transcript has a message
of theirs more than 35 seconds newer than the last event worfy recorded. A message closer than that still counts as the one of the
cut-off turn, because worfy records the time of an event only every 30 seconds. While such a Node is closed, it shows the chip with that
reason; without a queue, only until worfy quits. A Session that the user started by hand and wrote nothing in goes by the rules above. A
Session Node they keep from going on then gets its queue alone, held. So does an Orchestrator in which the user, or an
Autopilot run, began another session meanwhile; with a run, once the run is over. An Orchestrator that does not go on is
only logged, and gets its queue back, held. One that did not open and had no queue is tried again at the next start of
worfy. While it cannot (it does not open, another program runs its session, an Autopilot run has it) the queue waits in
`live-sessions.json` for the lift of a pause, the end of the run or the next start of worfy. What happens when that file cannot be
read: [Storage and diagnostics](storage-and-diagnostics.md#behaviour). One whose agent had not
named its session yet gets its queue back, held, and no message. The same holds for an Orchestrator that opens on a new session because its
Project names another Vendor or [account](projects.md) than before the restart: the message and the queue belong to the
session before it, also when the pause of the Project is lifted.

In a Project that is [paused](projects.md#the-pause-of-a-project) no Session goes on by itself. Its previous Claude Code process is neither
waited for nor killed, and a Session Node shows the chip with the reason `the Project is paused`. Continue works: it is the
user's own click. When the pause is lifted, each Session that waited is judged once more by the rules above, except that
the hour is counted up to the start, not up to the lift. A Session the user has worked in meanwhile gets no message; an Orchestrator
among them gets the queue it had before the restart back, held — only once no Autopilot run goes on, waits or was cut off
by the restart there. While a cut-off run waits for Resume or Discard, the Orchestrator's turn and queue stay held, and
the app log says so. After Discard they go on as above. After Resume the run takes the Orchestrator: the turn is not
continued, which the log says too, and the queue comes back, held, when the run ends. The queue of an Orchestrator
that could not go on at the lift comes back the same way. What waits stays in `live-sessions.json`, so it also waits through a second restart during the pause. The Orchestrator's next Wave
after an Update at a Wave boundary waits for the lift, and for Discard, the same way, kept in the Update state; a run that
goes on takes its place. A start that was already under way when the pause was pressed goes on.

**Vendor.** Each Session runs on one Vendor's agent: Claude Code or Codex. A live Node keeps its Vendor next to its Session
id, and a Node saved before Vendors existed is Claude Code's. "New session" uses the Vendor it is given, else the Project's
default Vendor (`defaultVendor` in the Project's `settings.json`), else Claude Code. Start and Resume use the Node's
Vendor. "New session" refuses a Vendor this build does not run, or one nobody is signed in to, with the reason, before any
Node appears; the reason of one nobody is signed in to is `Sign in to Codex in Settings → Vendors`. Claude Code is not
asked again, because the first-run check already requires its sign-in. A sign-in check that fails or takes more than 15
seconds refuses nothing, and the Session then shows the Vendor's own error. A Node whose Vendor this build does not know
keeps it and refuses to start. The Orchestrator runs on the Project's default Vendor (see **Orchestrator** below). A Session that "Ship ticket" starts is always Claude Code, whatever the Project's default Vendor.

**Vendor account.** A new Session runs under the Vendor account its Project uses for its Vendor
([Projects](projects.md)); a Session has no account choice of its own. It records that account and the fingerprint of
its sign-in next to its Vendor: in the Node's data, in `live-sessions.json`, in the journal of an Autopilot run and in the
line of a scheduled run. A record without an account is the Vendor's first account; a Session found in an account's
folder has that account. Every process of the Session — after a crash, a Restart, or a move between attended and
unattended — goes on under the recorded account. Resume, Start, Continue and Fork from here check it against the
Project's account first: a Session started under another account, or under an earlier sign-in of the same account,
stays readable and is not continued; "New session" starts the conversation over under the Project's account
([ADR-0125](../adr/0125-session-keeps-its-vendor-account.md)).

**Picking the Vendor and signing in.** "New session" in the sidebar opens the list "New session on", Settings → Vendors holds
each Vendor's sign-in, and a badge shows each Session's Vendor: all three are on [Vendors](vendors.md).

**A new Session opens at once.** "New session" and "Product Session" of the sidebar, and their commands of the Command
palette, show the Session view of the new Session with the focus in its input field. Its Node stands on the Canvas as
before. A refusal says its reason where it was asked for, the section or the palette, and changes no view. If you went to
another Project before the Session was there, you stay where you are, and the Session waits on its Canvas. A dialog or the
Command palette you opened meanwhile keeps the focus. A Session that a Schedule, Autopilot or an agent starts changes no view.

**Product Session.** A Product Session is a Session of kind `product`: the Product owner's advisor, apart from the
development Sessions. It starts from the "Product Session" button of the sidebar's Sessions section, next to "New session"
under its header, and from the command "New Product Session" of the Command palette. It offers no Vendor: a Product Session runs on Claude Code only, and `sessions.new`
refuses any other Vendor with `Product Session runs on Claude Code only`. Its Node stays a Session Node on the Canvas, with the label "Product Session" under its header, and its name says
"Product Session" where a plain one says "Session" ("New Product Session" before its Session has an id).
Its screen, its limits, the Mind map, the critic and the share of accepted advice are on the page
[Product Session](product-session.md).

A Product Session in a Project also gets the MCP server `worfy-mind-map`; a plain Session and the Orchestrator never
do. Its tools `mind_map_read`, `mind_map_add`, `mind_map_update`, `mind_map_decide` and `mind_map_remove` read and
change `mind-map.json` of a topic folder in the Product Session folder (`docs/product/<topic>/`, in Silent mode
`<Workflow folder>/product/<topic>/`). main checks the whole file against its format before every write and writes it
atomically, one write at a time per file. A refused change is an error the agent reads, and the file stays as it was.
`mind_map_decide` keeps the earlier status and reason of a Decision in its history; `mind_map_remove` takes only a node
without children that is not a Decision; `mind_map_add` refuses a topic that has no folder yet. The Product Session
never runs git: its tool `product_save`, the Close of its Node and the user's archive of its Node (the automatic archive never takes it) check `git status` of the Project's `docs/product/<topic>` folders and, when files there differ from the Project's main branch, send the Project's Orchestrator a
message with those files and the request to save them with a docs PR. The same changes are asked for once. With
no changes, and in Silent mode, nothing is sent; `product_save` answers "nothing to save" or "Silent mode: nothing to
save". While Autopilot runs the Orchestrator, nothing is sent and `product_save` says so.

**States.** A Session is in one of six states, shown as a chip.

| State | Chip status | Meaning |
| ----- | ----------- | ------- |
| `starting` | working | The process started. It becomes `idle` when the agent answers its start check: Claude Code about the account, Codex with its thread |
| `idle` | ready | Waits for a message. A Subagent in the background may still work, or wait for an answer |
| `busy` | working | A turn runs |
| `needs_permission` | blocked | A turn runs, and a permission request or a question waits for an answer |
| `error` | blocked | The process died or failed. The tooltip shows the end of its stderr |
| `closed` | done | The Session is closed |

The chip's text is the state's name: `needs_permission` reads "needs permission". The exception is a Live Session Node whose Session is not running: it reads "finished", or "new" before the first start.

**Status line.** While a turn of a Session that worfy runs is `busy` or `needs_permission`, one line says what its agent
does now and how long this step has taken: `Reading notes.md · 12 s`, then `· 6 min`. It follows the rules of a Subagent's
line (Subagent, "Status line"): a tool is a verb with its main argument, a file by its name only, an argument cut to 48
characters; between steps and before the first one it reads `Thinking…`, while the answer comes `Writing the answer`, and
while a permission request or a question waits `Waiting for your permission` or `Waiting for your answer`, counted from the
request. A request the turn does not wait for, one of a Subagent in the background, stands after the work instead, and the
time stays that of the work: `Running pnpm test · Subagent needs permission`, or `· Subagent waits for answer` for a question.
worfy tells the two apart when the request is asked: a Subagent moved to the background later keeps the line
`Waiting for your permission` until the answer or the end of the turn. Claude Code and Codex Sessions get it alike, from their tool calls and from Codex's commands, file changes and MCP
calls. The line stands at the end of the Session view's transcript, beside the last icon of the turn's work or, with none there yet, after every row, and on the Session Node under the line
of its Vendor, where `Working…` stood; the Node's last answer, when it has one, stays under it. On the Node it is one line,
cut to the Node's width, with the whole line in the tooltip. A Node in a window opened while the Session waits has no event of
the request: it reads `Waiting for your permission` with no time, for a question too, until the request is answered or the Session view, once opened, loads it.
Once the turn ended there is no line. A Product Session's chat
keeps its own status line and Live summary ([Product Session](product-session.md)) and has no second one; its Node gets the
same line as any other. A Session started outside worfy has no line.

**A quiet turn.** A turn that has gone 10 minutes without a sign of life is quiet. The chip of the Session view's header
then reads `busy · quiet N min` (`needs permission · quiet N min` while a Subagent in the background waits for an answer), where N is the whole minutes since the last sign, and it goes on by the clock. A sign of life
is any event of the agent, including the hidden ones: a hook that starts, runs or ends, and thinking tokens. These do not
count as quiet either, though they send no event: an open permission request the turn waits for (below), a hook
that started and has not ended, an output file of a live background task that changed in the last 10 minutes, the output
of a gate running in the Session's folder, and a held e2e lock whose holder runs. main looks once a minute, so the mark comes
up to a minute late. The next sign of life, the end of the turn or a permission request the turn waits for clears the mark.

The time the computer sleeps is no quiet: a turn that was quiet for 20 minutes before the sleep has been quiet for 20
minutes after it, and several sleeps are all left out. main knows of a sleep by its own look: when more than 2 minutes
passed since the last look or sign of life, all that time was a sleep. A shorter pause, a main process busy for some
seconds, still counts. Between waking and the first look the chip may show the sleep in N.

The turn waits for a request of the main agent and of a Subagent it runs in the foreground: the count stops, and starts over
once the person answered. It does not wait for a request of a Subagent in the background, though the Session is
`needs_permission` meanwhile: the count goes on through the request and its answer, and Autopilot stops a hung turn at
its usual time. worfy counts as such a request one of a Subagent in Claude Code's list of background tasks, any of a Codex
Subagent unless the turn stands in a `wait` for its Subagents, and any that was open before the turn began. A
request worfy cannot match to a Subagent stops the count in the turn it was asked in.

While the mark is shown, a line over the input field says `No sign of life for N min: no events, no hook, no output.` with
two buttons. **Interrupt** is the same as the Session's own Interrupt. **Restart** interrupts the turn, waits for the old
process to exit and starts a new one that continues the same conversation in the same Session, under the same id. The new
process takes no message by itself, and what was in the queue stays held; a message sent while Restart waits goes to the
new process once it is up, or after the held ones. While background tasks of the Session live, both buttons ask first, as
every Interrupt does (see **Interrupt** below). When more of them live by then than the question named, Restart does
nothing, and the line shows the reason instead of its text: `2 background tasks of this Session are still running, and a
Restart would end them. Try again once they finish.` worfy refuses a Restart of an
unattended Session (an Autopilot run decides about it) and of one that Autopilot's Stop halted, so the line has no Restart there;
once you take the Session over, it is back within a minute. An older worfy on a Linked machine refuses it whenever a background
task lives, whatever you agreed to: from what its answers and events tell, the line has no Restart then either. Nothing restarts or
interrupts a quiet turn by itself. On a read-only screen both buttons show and do nothing.

**Sending.** Return sends, Shift+Return starts a new line. ↑ and ↓ in an empty field walk the history of sent messages,
those sent before a restart of worfy too, as far back as the chat is loaded. A value a message was sent with as it is comes back as its placeholder.
A command run in the terminal with `!`, its output and the agent's summary of a compaction are no messages to walk to. The walk starts once worfy has read the Session's Masking table.
The field grows to 200 pixels. An empty message without attachments is refused. A send that fails puts the text and the
attachment chips back into the field, before what was typed and attached there meanwhile: an empty line parts the two texts,
also in the field of a Session Node on the Canvas, which grows with its text as this one does. Two refused messages come back in the order they were sent,
while the first one stands in the field as it came; once it was edited, the second one comes before it. A message that may
have been sent (the link to the Linked machine lost the answer) does not join another text: that text stays alone, and a
line speaks of the previous message. Its files come back beside that text, and the field says "May have been sent: check
the transcript before sending again", also after another view or a restart, until they are sent or removed.
On a Session Node the reason stands above the field and gets its room first: on a small Node the field shrinks to one line,
and a longer reason scrolls and is whole in its tooltip. Where the files have no room either, "1 file" or "2 files" stands
beside Send, with their names in its tooltip; the chips show once the Node is larger.

A command goes alone. When a text that starts with "/" was typed meanwhile, or the refused message starts with it, the
message does not join the field: it waits under it, or on the Session Node, in a box with its text and the names of its
files, "Not sent" or "May have been sent…", and the button "Put back". The button puts it before what is in the field; it
is off, with the reason in its tooltip, while the field holds a text and one of the two is a command. Two messages that
wait stand in two boxes, each with its own button. A waiting message
is kept as a draft is: it is there after another view and a restart, and goes with its Node. Its files count against the 20 of the next message.

"/" at the start of the field or after a space or a line break opens the menu of
the slash commands and skills that the Session's Vendor reports. The menu opens and closes as the caret enters or
leaves such a word, and stays closed while text in the field is selected. The whole word filters the menu, and a picked
command replaces only that word: the text around it stays. Escape closes the menu until the caret leaves the word. A
message that starts with a skill's name calls that skill. A Codex Session's menu is on [Vendors](vendors.md).

**Side question.** `/btw <question>` in the Session view's input field asks Claude Code about the conversation without
adding to it. The question, "Answering…" and then the answer stand over the field, outside the transcript, until × takes
them off; a reload of the window drops them, and so does deleting or archiving the Node. They belong to the conversation they
were asked in: "New Orchestrator Session", or another Session on the same Node, shows none of them, nor an answer that comes later. Neither becomes a message, a row or a line worfy writes to the transcript file, and
comments on quotes wait for the next message. It works between turns and during one, which goes on, in a Product Session, and in the
Orchestrator under Autopilot, whose run is not told of it. "/" lists `/btw` when the running Claude Code takes side
questions. A command or skill of your own named `btw` cannot be called from worfy: `/btw` is always the side question. The refusals are in
words. The field keeps its text and files for no question after `/btw`, for files with it, and for `/btw` in the field of a
Session Node on the Canvas, which shows no answer and starts no Session for it. It gets its text back for a Session whose agent
does not run, a Codex Session, a closed Session, a Linked machine that cannot be reached and a question over 100,000 characters;
when the next message is in the field by then, that one stays there, and the question stays over the field with the reason. So
does a question to a Linked machine that did not answer in time: it may have arrived, and a late answer still takes its place.
The question is masked as a message is, by the level the shield has for it, and "Send as is" gives the agent the real value;
the line for the model about placeholders does not go with it. A refused question that comes back to the field has its
choice again.

**Draft.** Text typed and not sent stays in the field as its draft, with the files and images attached to it. It is still
there after another view, another Session picked and back, another Project, or a restart of worfy. Line breaks are kept; the caret position is not.
Every Session has one draft in the Session view, whatever its Vendor, the Orchestrator and a Product Session too. The
field of a Session Node on the Canvas keeps its own. Sending clears the draft. The Masking choices made for the message
stay and go with its draft ("Masking in the input field" below). A Node deleted or taken by the automatic
archive drops its drafts, and Undo does not bring them back. A file still being attached then, or a message refused after
it, goes nowhere. Drafts live in the window's storage inside worfy's data
folder, written a moment after the last keystroke and when the window goes. A draft over about 100 kB is cut to that
size there; the open window keeps it whole. When the storage refuses a draft, a toast says "The message being written could
not be saved: it stays in this window until it closes", once until a write goes through.

The storage holds no image bytes: worfy keeps a copy of an attached image in its data folder (`attachments/images`, by
the sha256 of its bytes), and the draft names it by that hash; a file is named by its path. The copy goes when no draft
has the image any more: the chip was removed, the draft went with its Node, or it was left by a crash. A copy added less
than a minute ago goes the next time, at the latest when the window loads. An image that was sent, or that a comment
has, stays. When the field comes back, worfy looks whether each file and image is still there. One that is not keeps its
chip, with a dashed border, and the reason stands under the field. Send then sends nothing and says so, until that chip
is removed or the file is there again.

**Queue.** A message sent during a turn waits in a queue in main. The hint beside the send button says "Return to queue"
then. Messages go one per turn, each after the `result` of the previous turn. The chip "N queued" opens the list, where ×
removes a message; Esc or a click elsewhere closes the list. An Interrupt or a crash holds the queue, and nothing
goes until "Send queued". The list title is "Held after Interrupt" then, or "Held" when nobody interrupted: after a crash, a
restart of worfy, or while a scheduled run gives you its Session. Two queues put together, for example yours after an Autopilot run and the
one from before it, say "Held after Interrupt" when an Interrupt held one of them. A queue an older worfy left says "Held". One message goes all the same: yours to a run you took over, when it waits for the report of a
background task (see [Schedules](schedules.md)). When worfy cannot send the queue or remove a message, a toast says why; it goes once the queue is sent, or that message removed, after all. An empty queue is never held. A queue ends with its Session, but your messages in it do not:

- **"New Orchestrator Session"** gives them to the new Session, in their order, with their files, what Masking hides in them and
  "Send as is". They are held there, as they were written for the conversation before: "Send queued" sends them. When
  the new Session does not start, the next one gets them, also after a restart of worfy. Comments on messages that wait with
  them go along.
- **Close** gives them back to the Node's field, in their order, before what is typed there, each with its files. A command, and a
  message whose text or files the field has no room for (100,000 characters, 20 files), wait beside it: "Put back" takes one
  into the field once there is room. A value Masking hides stays a placeholder there, also one
  that would have gone as is. When the link to the Linked machine lost the answer, the field says "May have been sent"; when the window
  did not know the queue yet, it says "Messages that waited in the queue may be lost: check the transcript" until the next
  send. The line stays also when the Session answers again or another Close brings its messages: the window cannot tell
  whether that Session was closed and resumed since. The Orchestrator's field says it the same way. A second Close then puts in only what is not in the field yet, in the order of the queue, also after a restart: the
  order of what came back is kept with the draft. A file that comes with it replaces its "Attached files" line in the text.
  A message that came back with a send whose answer was lost stays there once, and so does its file; the same words with
  other files, or with none, are a message of their own (two pasted pictures are told apart only once the Close is answered). On a Linked
  machine Masking may hide a part of a file's path; worfy still knows the file by the rest of its name, and when it cannot be sure the text stands twice. When you took the file away, the text still does not come twice, and the
  file stays away; only a message of files alone brings it again, as a line of text or a file. You may edit what came
  back: a message of the queue that reads like a part of it still comes, after the ones sent before it that you left as they were.
- **A change of the Project's Vendor account** stops its Sessions and gives the messages back the same way: those of the
  Orchestrator to the field of its Session view, those of a Session Node to its field ([Projects](projects.md)).
- **Autopilot** hands the Orchestrator's queue to the new process when it gives the Orchestrator back.
- **A restart of worfy** brings a queue back with its Session (see "After a restart" above): its texts and files, but not the
  images, which a notice line counts. A message that held only images is not sent. "Run wave" and "Process gate queue" that
  wait there are still known as such, so a second one is refused.

What worfy itself put into the queue goes with the Session in the first two cases and in a change of the account: it spoke of the
old conversation.

**Move to background.** A foreground command (Bash) or Subagent holds the turn, and with it every message that waits. Once it
has run for 5 seconds, "Move to background" stands on its row in the Session view (in Compact, on the line of icons), in the line "Waiting to send" and at the
first message of the queue, in the "N queued" list and in a Product Session's chat. The row's icon moves that call, the other
places move every call that runs, one by one; what the agent did not move is offered again. The command is not cut off: its
call answers at once, the turn goes on, the row says "running" until the end comes as that of any background task, and the
waiting message goes by the queue, when the turn ends. A call that has not begun has no such action: one that waits for a
permission answer, or stands behind an earlier call with no result (its 5 seconds begin after that). Nor has a held queue, at
"Waiting to send" too. A refusal of the agent (`CLAUDE_CODE_DISABLE_BACKGROUND_TASKS`, nothing left to move) is a toast, when
none was moved. Only a Session that worfy runs on Claude Code has
it: no Codex Session, and no Session of a terminal or of another app. It needs the same access from a Linked machine as
Interrupt: on a read-only screen it shows inactive and says why.

**Interrupt.** The buttons in the Session view's header and in its input field work in `busy` and `needs_permission`. No
key interrupts a turn; from the keyboard, Tab reaches the button. Esc in the field closes what is open over it, such as the
slash menu, the "N queued" list or an ADR beside the chat, and otherwise does nothing: the turn goes on, and the text and
the focus stay. Interrupt holds the queue, cancels open permission requests and questions, and asks Claude Code to stop the turn. While worfy
has not started the agent's process yet, for example as it waits for the one before to exit, the message has reached no
agent: it goes back to the queue, held, and the chat says that the turn was interrupted. A press that finds no turn to
stop, because it ended at that moment, says `Nothing to interrupt: no turn runs any more`.

**Interrupt while agents work in the background.** Claude Code ends the Session's background agents and commands with the turn it
interrupts, so Interrupt asks first while any of them works, and only then: "2 agents and 1 command work in the background.
Interrupt stops them too:", with up to five names, then "and N more". **Keep working** has the focus; it and Esc
change nothing, and a click outside the window does nothing. **Interrupt** stops the turn and them. The title names what stops: "Interrupt
the turn and the background tasks?", "Interrupt the background tasks?" for a Session that uses up the memory between two turns
([When the computer runs out of memory](storage-and-diagnostics.md#when-the-computer-runs-out-of-memory)), or "Interrupt the
turn?". The list is current while the window is open: when the last of them ends, it says "Nothing works in the background now.
Interrupt stops only the turn.", and when the turn ends by itself, the window closes.

worfy asks the Session's Machine at each press what works now. When no answer comes in 2 seconds, a Linked machine that hangs say,
the window opens all the same, with what it knows from the events before: "The Linked machine does not answer. As far as this window knows,
2 agents work in the background. Interrupt stops them too:", or, when it knows of none, "what works in the background is not
known". An answer that comes later brings the numbers of now into the open window and does nothing else; one of an older worfy, which
does not say what works, changes nothing.

The
rule is the same for the buttons of the header and the input field, in the Orchestrator's chat and a Product Session too, for the Interrupt of a Session
Node, and for both buttons of a quiet turn. Force stop of Autopilot has a window of its own. In a Codex Session
worfy asks by its running Subagents, as their tree shows them, with those that work on after an earlier turn, each once. It says that Interrupt
"may stop" them, because what Codex does with them is not known; worfy itself counts them as stopped once the turn is interrupted.
It says the same of a Session whose Project this window has not opened, as the warning of low memory may name one: which agent runs it is not known there. From a Linked machine the names come with placeholders for the hidden values. An older worfy there
does not say which tasks live; worfy then goes by the events that came since the window opened, and with none of them Interrupt acts at once.
An Interrupt that the chat of the Assistant proposes says the number on its card ([Assistant](assistant.md)); on a Linked machine with an older worfy, which does not know that
question, it goes through without it.

**A crash.** The Session goes to `error`. The queue is held, open requests are cancelled and the background tasks are
forgotten. The next message starts a new process that continues the same conversation. If the old process still runs,
the new one starts only after it exits, or after the SIGKILL that worfy sends it 7.5 seconds after the message; the
message waits for the new process. If that process does not start, or dies before it begins the turn, the message goes back
to the front of the queue, held, although the chat shows it as sent; Restart does the same with a message whose turn never
began before the Restart. worfy does not send it again by itself. The same holds for a person's message to an Orchestrator
at Start now, at Force stop and in an Autopilot run: it stands, held, in the Session the person gets back after the run.
worfy's own message ("continue", the Wave command of an Autopilot run, its continuation after a wait) that the process had
taken does not go back to the queue: a notice line says that it was not sent again. What a run still has in the queue leaves it as the run stops ([Stopping](autopilot-faults.md#stopping)).
An Orchestrator relaunched meanwhile hands a waiting message to its new Session with the queue, but not one of a run. An
Orchestrator whose saved conversation the agent does not find any more starts a new one, and its new Session gets the waiting messages in their
order, held: they were written for the old conversation, so the person decides whether to send them. When Codex runs in another
folder than `~/.codex`, a notice in the new Session names the old conversation and where older ones are. When the login shell had
not answered as the agent started, the agent may have looked in the wrong folder: then the Orchestrator keeps the conversation, and the message fails
with that reason. For Codex this holds until worfy is started again. For Claude Code a later read of the shell that succeeds is enough:
"Check again" in Settings → Health reads it.

**Closing.** The user cannot close a Session whose turn works: "The Session is in a turn: Interrupt it before closing". That
is a Session in `busy`, and one in `needs_permission` whose turn works on beside the question of a background Subagent; a
turn that only waits for the user's answer ends with the Session. The Node has Interrupt in both states. Live background
tasks end with the agent's process, so Close asks first: "2 background tasks of this Session are still running, and closing
it would end them." **Close anyway** closes, so a task that hangs keeps no Session open; when more tasks live by then than the
question named, it is refused with the new number. "New Orchestrator Session" follows the same rule. With your messages in the
queue the question says what becomes of them too: "2 running background tasks would end. 2 queued messages go back to the field of this Node", or "… go to the new Session, held".
It fills the Node, its text scrolls and its two buttons stay in view on the smallest Node too; while the Session
closes, neither takes another press. A close that would lose the messages, from a caller that does not take them back, is refused: "2 messages wait
in the queue: send or remove them before closing the Session". worfy's own closes
do not ask: Autopilot, a scheduled run, Remove project, a change of the Vendor account (it names the Sessions and their queued
messages itself) and Quit. A Subagent of Codex that works on after the turn is such a task too ([Vendors](vendors.md)).

**An Orchestrator Session that did not start.** Its view says why, "The Session did not start: …", with **Retry**. A Retry that
fails too leaves the line there with its own reason.

Closing a live Session Node's Session keeps the Node, and the Node then offers Resume. A message sent to such a Node, or in
its Session view, resumes it first, and so does a file dropped on the Node. The process of a closed Session may live on for some
seconds: the new one starts once it has exited, and the message waits for it.

**Resume.** Only a finished Session continues, because two processes must not write one transcript. It continues in the
folder its transcript records, or in the Project root when none is recorded. A Node removed while worfy still reads the
history gets no Session: the Resume ends with "… was removed from the Canvas before its Session resumed", and a Resume from
the history makes a new Node. The refusals have these labels:

| Reason | Label |
| ------ | ----- |
| worfy runs it now | Already open in worfy |
| A live process in a terminal | Still running in terminal |
| A live process in Claude desktop | Still running in Claude desktop |
| No transcript found | No transcript of this Session; for Codex, also where it looked and where older conversations are, when it runs in another folder than `~/.codex`, or that the login shell did not answer ([Vendors](vendors.md)) |
| Started under another Vendor account than the Project's | Started under another account |
| Its folder is gone | Folder no longer exists |

A Session resumed in a folder of no Project, such as one left behind by a removed worktree after a restart of worfy, is
masked by the default of a new Project when values were masked in it before, and not masked otherwise
([Masking](masking.md)).

A read-only Node turns live in place, keeping its id and position, and grows to the minimum live size. An archived Node
comes back to the Canvas first. A locked Node is refused. Without a Node, a new Node appears.

**Icons under a message.** A message of the person or of the agent in the transcript has a row of icons under it: Copy
and, where the Session can be forked, Fork from here. The row shows under the pointer or the keyboard focus, always on a
screen without hover, and its room is always there, so nothing moves. Copy puts the message into the clipboard as its
Markdown source; a prompt, as it was typed, without the lines worfy adds for its attachments, and one with no words of its
own has no Copy. The icon is a check for 1.5 seconds and a screen reader hears "Copied". An answer still streaming is
copied as it stands. Where Fork from here is not offered (below), Copy stands alone; a queued message has no icons.

**Copy on a code block.** A code block has a Copy icon of its own ("Copy code") in its top right corner: in the chats of a
Session, the Orchestrator, a Product Session and the Assistant, in an answer to `/btw` or about lines of a Code story, in
the preview of a question card, and wherever else worfy draws Markdown (an ADR, a Ticket, a comment of a pull request). It
shows as the icons under a message do, with the same check and "Copied", and moves nothing; a long line scrolls under it.
It copies the text as written — blank lines, indentation, Windows line breaks — without the last line break. An empty
block, a `suggestion` block of a pull request's comment and the code of a Code story have none.

**Run on a command block.** Beside Copy, a code block that is a command has Run ("Run in a terminal"): a block marked
`bash`, `sh`, `zsh`, `shell`, `console` or `shellsession`, on Windows also `powershell`, `pwsh` or `cmd`, and a block of
at most five lines with no mark that begins with a known command (`git`, `pnpm`, `sudo` and others). A click starts it at
once in a Snippet terminal under the block. It is in the chats of a Session, the Orchestrator and a Product Session of
this Machine and in the panel of a Session started outside worfy, once the message is complete; not in a Subagent's
transcript, an answer to `/btw`, a question card, a document, a comment of a pull request or a window on a Linked machine.

What runs is the text as shown, whole, in the folder of the Session (its worktree, or the root of the Project). Of a
`console` or `shellsession` block it is the lines after `$ `, without it; such a block whose command goes on in the next
line has no Run. A block with a control, bidi or invisible character, or over 8000 characters, has none either,
nor one with a gap of 16 or more columns of spaces and tabs inside a line, where the rest of the command would be out of
sight; a tab counts up to the next eighth column, and neither an indent nor the spaces at the end of a line count.

The line over the terminal has the command, `running` or the exit code, Stop (Ctrl+C; pressed again, it ends the shell) or
Run again, Collapse and Close. Collapse hides the output and stops nothing. The terminal takes keys, a `sudo` password for
example, and its output reaches neither the transcript nor the model. What the command left in the background ends with it.
For half a second after the end Run and Run again do nothing, so a double click does not run the command twice. It stays until Close or the end of worfy, also when
the chat is left and opened again. A Session has at most five, the ended ones included; the sixth is refused until one is
closed ([Terminal](terminal.md)).

After `/clear` the terminals of the Session go on, `pnpm dev` with its port for example, and stay with it: they stand
between the transcript and the input field under "Terminals from before /clear", collapsed, with the same line, Stop and
Close, also while the new conversation has no transcript yet. They count among the five. The conversation before, opened
from the list of Sessions, shows them no more.

**Fork from here.** The icon is under a message of the person or of the agent in the transcript of a Claude Code Session
of worfy. It makes a new Session Node, in the same folder, whose Session remembers the conversation up to that message,
the message included, and shows it. The source Session keeps its Node, transcript, draft and queue, and may be running,
closed or archived. The new Session starts with the model, effort and permission mode of the source and without the MCP
servers turned off for it; the answers "Always allow" covers are not copied. The Orchestrator's fork is a plain Session;
an Orchestrator under Autopilot runs in Autopilot's permission mode, and its fork starts with the picks saved for its Node
instead. The new Session gets a copy of the source's table of masked values, so the chat shows them and a placeholder of
the history keeps its meaning ([Masking](masking.md), "Fork from here"); when that table cannot be copied, the fork is
refused. A transcript is copied outside the main process, so a long one does not hold the window; a refused fork leaves no
Node and no file. A Session of another Vendor account than the Project's is refused with `A Session of another account
cannot be forked`. A tool call, a Subagent's message, a Codex Session, a Product Session, a Session started in a terminal
or Claude desktop and a read-only Linked machine have no such icon. The latest message of a running Session gets it once
Claude Code has written it to the transcript file; a prompt, once the agent has answered it.

**Sidebar and history.** The sidebar's Sessions section lists the live Sessions of the active Project, with "New session"
and the history. Under "All Projects" of the sidebar's Project switcher, the live Sessions of every other Project of the
Machine follow, each Project under its name. A click on one opens its Project first, then the Session (see
[App shell](app-shell.md)). When the hidden or archived Node of a Session you click cannot be brought back, a toast says why. Its rail icon counts the busy Sessions of the Projects the switcher shows. The history popover lists up to 100 past Sessions, newest first, each with Show and Resume, and its source: worfy,
desktop or terminal. Show puts a read-only Node on the Canvas, or goes to the Node the Session has.
When main refuses it, the popover stays open with the reason under the row. The title is the last
custom title, then the AI title, then the first prompt.

**Finished Sessions in the sidebar.** Under the live Sessions of the open Project stands the group "Finished": its
Sessions that have a Node on the Canvas and no running process, without the Orchestrator, the one that wrote last first.
A row shows the name and when the Session last wrote, such as "3 days ago"; a click opens it as a live row does. The first
five show, "Show N more" the rest. As a Session ends, the window reads the history again, so its row comes first with the
time of its last record; a Codex Session's time follows within about half a minute. The group is not there with nothing finished, "N live" and the badge do not count it,
and the other Projects under "All Projects" have none. A Codex thread that changed within the last 10 minutes is not in
it: it may still run in its terminal.

The box icon beside a row is Archive: the Session leaves the Canvas and nothing is deleted, as with Archive on its Node
([Canvas](canvas.md#node-and-layout), Archive). It is one step of ⌘Z, and the focus goes on to the next row. "Archive all"
in the group's heading takes every one that can go, the rows not shown too, whatever its age, as one step of ⌘Z, with the
toast "Archived N finished sessions" and Undo. A Session the automatic archive leaves says why: "kept", "pinned",
"Product Session", or "interrupted" when a restart cut it off. The first two cannot be archived until you take Keep or the
pin away, so their icon is inactive and says so; the icon takes the other two. "Archive all" leaves a Session with a
message that waits since a restart, and says so when none could go. When an Undo is refused, ⌘Z still has the step. On a
read-only screen of a Linked machine every Archive is inactive with the usual
reason.

**Where a Session was started.** The history and the read-only view of a Session ([Transcripts](transcripts-and-usage.md))
go by one rule. A Session worfy runs or has a Node of is worfy's. So is a finished one the Agent SDK wrote that no Node
names, such as an earlier conversation of the Orchestrator. Any other is of Claude desktop or a terminal, as its
transcript records. Where the transcript names no place, or only the Agent SDK, the read-only Node says it, else the
live process. In the read-only view the Orchestrator's current conversation has
Open, which leads to the Orchestrator; another Session of worfy that does not run has Resume. A Session of worfy that a
process outside worfy runs now, such as `claude --resume` in a terminal, says "Still running in terminal" or "Still
running in Claude desktop", and Resume comes back when that process ends.

**Codex Sessions of the Project.** The Codex threads whose folder is the Project root, one of its worktrees or a folder inside
one of them are in the history too, as `terminal · Codex` or `worfy · Codex`. On Windows the folder is compared with either
separator and in any case. Codex keeps no list of its running Sessions, so while the Project is open worfy asks Codex again
every 30 seconds, and not at all without a Codex home folder; a Codex that does not answer stops the asking without an
error. The list of Sessions never waits for Codex: its threads come with a later answer, which the window asks for every
2 seconds while Codex gives its first list. A thread started outside worfy that changed in the last 10 minutes gets a read-only Node by itself, with the Codex
badge and the chip `unknown`; an older one gets its Node through Show. Its transcript is read from Codex and its answers are
labelled `codex`. Resume of such a Node, or of its history row, continues the same Codex thread on a live Node in its place;
for a thread worfy did not start it first asks "This Session may be open in a terminal", with Cancel and "Resume anyway".

An open transcript of a Codex Session follows it: worfy reads the thread again when Codex's list first names the Session, as
just after a start, and when the list gives it another time of change, so what a terminal adds shows within about a minute.
The reader's place stays, and a call that ended since gets its result in its own row. A Session that rests is not read
again. When Codex does not answer, the text on screen stays and the next list tries once more. The open Sequence follows
its last turn the same way. When the Session goes live in the open view, its thread is read once more, and from then on the
chat goes by the live events. A turn that failed or was interrupted says so at its end, with Codex's reason, also after a
restart. The last turn of a thread may have no recorded end: Codex says the same of a turn that works in a terminal and of
one that was killed. worfy shows such a turn as one that works, its open call as running, until the next turn of the thread.
In a thread worfy started, a turn with no sign since this worfy started is over: its Codex went with the worfy before. Its open
call was cut off, and its open Subagents were stopped.

**Model, effort and permission mode.** Three pickers sit under the input field; the header does not repeat them. A
picker's tooltip has what the Session told of itself: the whole name of the model it runs on (`claude-opus-5-6`), and the level
a Codex Session runs at while none is picked. The permission mode picker shows the mode the Session runs in: Claude Code may
leave the picked one by itself, as when it goes to a plan, and the tooltip then names the picked one too. A mode worfy does not
offer stands under its own name. The mode picked before can be picked again, and goes to the Session at once.
Until worfy has read them from the Session the pickers are off and the queue does not show; a read that failed goes again
after a second, and the pause between two tries doubles, up to a minute.
The lists below are Claude Code's; a Codex Session's, and its permission requests, are on [Vendors](vendors.md). At their end, the chip «Habits · N» manages the
owner's Habits of the Session's Project ([Habits](habits.md#the-habits-chip)).

- Model: the rows come from Claude Code. Haiku is never offered. A saved Haiku falls back to the default model and effort.
  The picked alias's row (`opus`, `sonnet[1m]`) is named by the model the Session reports it runs on — its last
  `system/init`, else the model its view names: Claude Code may label `opus` "Opus 5.5" while it
  runs `claude-opus-5-6`, and the row then reads "Opus 5.6"; only the family and version change ("Opus (1M context)"
  reads "Opus 5.6 (1M context)"). Before the Session names a model, while a just picked model waits for the next
  `system/init`, for a model of another family and for an id of another form, the row keeps Claude Code's label.
  "Default" means the `model` and `effortLevel` of the user's `settings.json`, read at each process start. When the user's
  own model is a Haiku, the Session asks for Sonnet. After a pick the tooltip says that the
  Session will name the model on its next turn.
- Effort: low, medium, high, xhigh, max, as far as the model supports them. A slider sends the choice after 600 ms of rest
  or when its popover closes.
- Permission mode: Bypass permissions (the default), Accept edits, Ask before tools, Plan only.

The choice is saved per Node. A damaged saved field falls back to its default.

**Permissions.** Outside Bypass permissions, Claude Code asks before a tool and a card appears in the transcript. In Bypass
permissions a few calls still ask, such as one the Harness's guard asks about. With the Project's Auto-approval at All no
card appears: worfy says yes to the request, and its call has the mark `auto-approved`
([Auto-approval](auto-approval.md#all)). Questions, plans and proposed Profile changes still come to you.

- Allow: this one call.
- Always allow: this operation, for the rest of this Session. The button says what it remembers:
  - Bash, PowerShell and Monitor with a command: "Always allow this command", that tool with the exact command string;
    another command asks again. A call with `dangerouslyDisableSandbox` is another operation than the same command in the
    sandbox: its button says "Always allow this command without sandbox", and neither covers the other. So is a call with
    another list of `allowed_domains`.
  - WebFetch and Monitor of a WebSocket (`ws`): "Always allow host <host>", that tool on that host and port. The button names
    the host the URL leads to: for `https://github.com@evil.example.org/x` it is `evil.example.org`. A long host is shown by its
    end. A URL with no host, or one that does not parse, is remembered by itself: "Always allow URL <URL>".
  - Edit, MultiEdit, Write and NotebookEdit: "Always allow edits of this file", that tool on that file path.
  - Skill: "Always allow skill <name>", that skill with exactly these arguments, or with none. SendMessage: "Always allow
    messages to <agent>", text messages to that agent.
  - MCP tools and Claude Code's tools that run no code of their own (Read, Glob, Grep, WebSearch, the task list and the like):
    "Always allow this tool", the tool by its name, since its input names no one stable target. Agent and Task too: the tools
    a Subagent on this machine calls are asked about themselves. An MCP tool is remembered with the server its name leads
    to: when an [Integration](integrations.md) and a server of Claude Code change places under one name after a Restart,
    worfy forgets what was allowed under it, asks, and says why in one line. Two servers of Claude Code itself under one
    name (one in `.claude.json`, one added to a `.mcp.json` later) are one to worfy: what was allowed goes over to the other.

  Everything else offers no Always allow and asks each time: a tool worfy does not know, a tool that runs or schedules code
  of its own (REPL, Workflow, CronCreate, RemoteTrigger), a plan to approve (ExitPlanMode), an Agent or Task that runs
  remotely (`isolation: "remote"`), a message that approves a plan or a shutdown, a call with no command, path, URL, skill or
  agent, and a Bash, PowerShell, Monitor or Skill call whose input has a field or a form worfy does not know. So does a
  request on which Claude Code says Always allow must not be offered, even when the same operation was always allowed before.

  The folder the shell stands in is not part of a remembered command: Always allow of `rm -rf build` also covers the same
  text after a `cd` to another folder. `cd x` and `cd x && rm -rf build` are commands of their own and ask.

  Always allow also settles other open requests of the same operation, not those of another command or file. It survives a
  crash of the process, but not a restart of worfy or Resume. worfy never writes a rule to the user's settings. A
  remembered answer cannot be taken back during the Session.
- Deny: refuses this call.

The card shows the command of Bash, PowerShell and Monitor whole, and the whole input of any other tool of Claude Code or of
an MCP server as JSON, also when that input has a field named `command` or `changes`. Under a command stands what else the
call asks for: "Asks to run outside the sandbox" for one with `dangerouslyDisableSandbox`, "Asks the sandbox to open:
<domains>" with every entry of its `allowed_domains`, "Runs in the background" for one with `run_in_background`, and
`<field>: <value>` for each field worfy does not know. A call without them has no such line. The card leaves out the time
limit of the call (`timeout`, `timeout_ms`), which allows nothing more. A Monitor of a WebSocket has no command, so its
input shows as JSON. Hidden characters — control,
format (bidi) and line-separator ones — are spelled out as `\uXXXX` in the command, the input, the paths, the domains and
the buttons, and in the description of the call; a tab and a line break inside a command stay as they are. The description is
the agent's own, in its words.

Below that the line "Why it asks: <reason>" says why Claude Code did not let the call through by itself. Claude Code
gives a reason for some of its requests only; one without a reason has no such line. worfy puts the reasons it knows into plain
words:

| Claude Code says | The card says |
| --- | --- |
| `This command requires approval` | No permission rule allows this command |
| `Path is outside allowed working directories` | The path is outside the folders this Session works in |
| `This shell -c script runs rm and could not be checked` | The script in this command deletes files with rm, and Claude Code could not check which ones |
| `Dangerous rm operation on statically-unresolvable target: <target>` (`rmdir` too) | Claude Code cannot tell before the command runs what its rm would delete: <target> (its rmdir, for `rmdir`) |

Any other reason, that of a hook among them, is shown as it came but for its terminal colour codes, which are left out: on one
line, its hidden characters as `\uXXXX`, cut after 300 characters as shown. The tooltip of one that is cut has up to 2000. On a Linked machine the reason is [masked](masking.md) like the rest of the
request. The card of a request that Auto-approval parked says why it waits instead ([Auto-approval](auto-approval.md)).

A request is cancelled by an Interrupt, by closing the Session, by a crash and when Claude Code aborts it. The card then
shows Allowed, Always allowed in this Session, Denied or Cancelled.

When a click on a button fails, the card says why under the buttons, until the request is resolved. When the link to a Linked
machine lost what came of the click, the card, that of a question too, and the toast of a question say that the answer may
have gone through.

The call of the canvas tool `profile_propose` asks nothing on its own. The proposal it makes is a request with Accept and
Decline instead, in every permission mode ([Cards](cards.md)).

**A proposed Profile change.** That request has a card of its own, "Profile change proposed", in the transcript and in
Needs you. It shows four rows: Field, Now, Proposed and Reason. Now is the value worfy read from the Profile, not the
agent's word. Now and Proposed are shown as JSON, so `""` and `null` differ. Control, format (bidi) and line-separator
characters in Field, Now and Proposed are spelled out as `\uXXXX`, so the card shows every character Accept writes. The
reason is the agent's text, shown as plain text with no formatting or links. A long reason folds to four lines with "Show all". The buttons are Accept and
Decline; once answered the card says Accepted or Declined. On a read-only screen they are inactive, as on any request.
The card shows no result of its own: what the write gave is the answer in the tool call's row. A request of that tool
whose input has another shape is drawn as any request, its input as JSON.

**Questions.** Claude Code's AskUserQuestion becomes a question card, in every permission mode. It shows one question at a
time with Back and Next, and keeps the line breaks of its text. The options are buttons with descriptions, or switches when several may be picked. "Other" takes
the user's own words. 1–4 pick an option and Enter goes on. "Submit" works once every question has an answer. "Decline"
refuses the call. The card has no "Always allow". What is picked and typed in the card stays until the question is answered
or cancelled: it is there after a Subagent's window, another view or another Session, and the chat and Needs you show the
same. A window that reloads starts the card empty. When Masking could not check what was typed, the answer does not go, and
the card shows why with «Send as is» ([Masking](masking.md), "Settings that cannot be read").

**Polls.** A round of questions of `/grill-me`, `/grill-with-docs` or `/wayfinder`, and one the agent asks in the same format by itself, is drawn as a poll in the chat of a
Session, of Claude Code and of Codex alike, and of a Product Session. Every question of the round is on screen with its number, its text and the
agent's advice. Options stand one under another as lines of text, and only the chosen one has a frame. The option the
advice names carries the mark "Advice", with the reason under it, without the option's letter. Advice
that names no option, or belongs to a question without options, stands on a line of its own.

A press on an option answers the question. Where there are no options, "Yes" takes the advice and "No" turns it down; the
agent reads "yes, as you advise" or "no, not as you advise". A question without advice has neither. "Answer in
your own words" opens a field. The last action replaces the one before it. Words typed before a button was pressed stay in
the field, struck through: they are not in the answer, as the tooltip of the field says under the pointer and at the focus of
the keyboard, and an edit of them makes them the answer again. "Clear answer" takes a pressed answer back. In a narrow chat the two links read "Own words" and "Clear". An option is a
button only where the message shows where each option begins and ends; otherwise the options stay in the text: a list with
points of its own under a point, a code block, facts the question does not choose among. The skill `grilling` tells the agent
to write each option of a real choice on a line of its own, `(a) …`, `(b) …`, a short name first, and to ask for a yes or a no
where there is no alternative. Where every option begins a line of its own, a letter that names the answer to another question, as in
"needed if Q1 is (a)", "Q1 = (a)" or "Q1 (a)", is no option, and the options stay buttons. With one more letter inside a line, "only if Q1 is (a); with (c)
there is none", or with the options in one paragraph, "Q1 is (a)" or "Q1 = (a)" in the question leaves it without buttons. Advice that takes
one option and adds another one later, "(a), and add (b) later", marks the first; "(a) and (b)" or "(a), then (b)" marks none. The text of a question
that begins with an ordinary word gets a capital letter in the poll; `package.json`, iOS or npm stays, and so does the name of every option.
Nothing is chosen in advance.

An answered question stays as it was, with all its options and the chosen one marked, and another option is one press away.
A click, Space, Enter, the arrows, Home and End choose; a press on the chosen option changes nothing. The focus stays where
the answer was given, and an answer does not move the chat: neither a question nor the line with "Send answers" gets taller
or lower by it, at any width. A screen reader hears which answer was taken and how many
questions have one; words are read once, when the person leaves the field.

"Yes to all advice" fills the questions that have no answer and sends nothing. "Send answers" (⌘↩, Ctrl+Enter) sends one
ordinary message with every question, the ones left out as "no answer"; Enter held down sends once, and does not open the poll that has folded meanwhile. The input field and its comments stay as they are.
An answer typed in the input field works as before.

| After that | The poll |
|---|---|
| Answered | Folds to its questions and the answers |
| The agent has not taken the message yet | "Waiting to send"; taken out of the queue in this window, the message opens the poll with the same answers. In a Session that runs and whose queue does not hold it any more (resumed after Close, or taken out in another window), "Back to the answers" does. A Session that does not run has no such button, as Continue may still send the message, and says why it waits: "Resume this Session to answer" |
| The person wrote something else | "Answered in the chat", with "Open again" |
| The agent asked a newer round | Folds and cannot be opened again; what was filled in stays under "Filled in and not sent" |
| A Session that does not run, an archived Node, a read-only screen | The questions with inactive buttons and the reason: "Resume this Session to answer" |

A Session that waits with a poll stands in Needs you of the [Project panel](project-panel.md): "Answer · 5 questions:
Storage, Retries, …", and a click there opens the Session and scrolls to the poll. A system notification and the Session's
Node on the Canvas say the round in the same words.

A click on the line of a folded poll shows the message as the agent wrote it. Where a narrow chat cuts the names of the
questions in that line, their tooltip has them whole. The history alone tells the state, so another
window and another Machine show the same. Before an answer goes, the poll looks once more whether one has come from
elsewhere; then it folds and sends nothing. Two answers sent in the same second both go, and the chat shows both.

What is filled in and not sent is kept in this window's storage on this Machine: the buttons and the words. It is there
after another Session, another Project, Resume and a restart of worfy, and it does not go to another Machine. Resume of an older conversation makes a new Node, and the answers move to it; where both Nodes had one for a
question, the later counts.
It holds what was typed, as the comments on quotes do, not the placeholders of Masking. It goes
when the history has the answer, and when the Node is removed; an archived Node keeps it. A Node keeps the polls of the three Sessions filled in last;
what an older one held goes, unless its message still waits to be sent. An answer that came from elsewhere takes away only what it says too: the rest stays under
"Filled in and not sent", also after a restart. After `/clear` the answers go on with the chat, and the Session before it keeps a
copy that is not sent; the last three such copies stay, beside the three Sessions. When the storage does not take them, a line under
the poll says that a restart loses them.

Known limitations of a poll:

- When the window crashes at the moment main takes the answer, the poll opens again with the same answers although the message may
  be in the queue: look at the queue before sending once more.
- A comment not sent yet that was put inside a round while the round was text keeps its old place: text after the poll can answer
  "Overlaps a comment · Open it", or its highlight can stand at the wrong words.

A round before a compaction stays a poll, and so does a round asked in the terminal; an answer typed there folds it. Find (⌘F)
counts the agent's texts in a poll, not its buttons or the answers on it, and opens the folded poll the match is
in. Copy gives the agent's message as it was written. A selection inside a poll gets no comment; the text before and after
it does, and the comment keeps its place when the poll folds.

When worfy is not sure that a message is a round, the message stays text. It stays text when a question of it stands word
for word in what the Session read before (a file, the output of a command, a message of the person), when the skill
`grilling` was never called in the Session, and in a Subagent's transcript. The skill counts as called when the agent calls
it with its Skill tool, and when the person types `/grilling`, `/grill-me`, `/grill-with-docs` or `/wayfinder`. Codex has no
such tool: there the agent reads the skill's `SKILL.md` with a command, and that read counts as the call. So a Codex Session
that read the file `skills/grilling/SKILL.md` for another reason and then writes questions in that format shows them as a
poll. While the beginning of a long history is not loaded, worfy
cannot tell whether the skill was called or the file was read there, and draws the poll; "Load earlier" can turn it into
text. A poll is an answer in words, not a permission: a command still asks for its own. Why worfy reads the format of the skill:
[ADR-0131](../adr/0131-a-round-of-questions-is-read-from-the-format-of-the-skill.md).

**A window that missed the request.** A window that opened or reloaded after a request or a question went out asks main
for the open ones and draws their cards, so a Session at "needs permission" always has its card. It asks once each time it
shows a Session that is not closed, in any other state too, since a background task can wait for an answer while the
Session itself is idle; and also when it holds a request of the Session, since it may have missed an earlier one. The Node's badge then
tells a question ("Waits for answer") from a permission request ("Needs permission") as before. Should main have no open
request either, the chat says the Session waits for an answer this window cannot show; Interrupt refuses it. When main
does not answer at all, as when a Linked machine is away, the chat and the row in Needs you say that worfy could not read
what the Session asks, and the window asks again after 1, 2 and 5 seconds, then every 10, until it is told.

**A request of a Subagent in the background.** The end of a turn cancels the requests of that turn only. A permission
request or a question of a Subagent that works on in the background keeps its card, and the answer goes to that
Subagent. The Session is `idle` meanwhile and takes messages; its Node shows "Needs permission" or "Waits for answer"
(the Orchestrator's Node in a row under its header), "Needs you" lists the request, and "Restart when idle" waits. A
turn that starts meanwhile is at `needs_permission` until the answer, but works on, and worfy still notices when it hangs
("A quiet turn" above). The request goes without an answer when its Subagent ends or is stopped, when the last Subagent in the
background ends and no turn runs, on Interrupt of a later turn, on `/clear`, and when the Session closes, restarts or
crashes. A request worfy cannot match to a Subagent waits as long as any of them lives; a proposed Profile change is
always such a request, since the tool is not told who calls it. A request of a Codex Subagent waits until its own turn or
thread ends, until worfy counts it as stopped, or until Codex withdraws it.

**Attachments.** "+", a drop anywhere on the chat and a pasted image all add an attachment to the field. A message
takes 20 attachments. In the field of the Session view and of a Session Node, an image shows as a 48-pixel square
thumbnail of itself, cropped to fill the square. Its name and size show on hover, and × in its corner removes it. Any
other file is a chip with its icon, name, size and ×. The thumbnail is drawn from the image's bytes already in the window,
or from worfy's copy after a restart. Attachments not sent stay with the draft (**Draft** above). A click on a thumbnail opens the image at full size over the
window. ← and → go to the previous and the next image of the message, and so do the Previous and Next buttons at the
sides. From the last image → goes on to the first, and ← from the first to the last. Escape, Close or a click on the
picture closes it, and the focus goes back to the thumbnail. A sent message shows its images as thumbnails up to 160
pixels on the longer side, and they open the same way, with the same arrows.

A message does not go while a file is still being read or checked: Send leaves the text in the field and says "Wait for
the images to be read." The line goes once the file is there or was refused, and the next Send takes it along. A pasted
text that main still masks holds Send the same way: "Wait for the pasted text to be masked." So does a selection after
"Mask", until its placeholder is in the field: "Wait for the selected text to be masked."

A picture on the clipboard beside a text, as cells copied from a spreadsheet have it, is left out, and the text is
pasted. It is attached when the text only names it: the name, the path or the `file:` address of a copied file, an image
copied from a page, whose HTML is a picture with no words, or one address and nothing else when the clipboard has no
HTML. The comments on quotes and on lines take a paste by the same rule.

Lines copied in Windows come in with the line ends of the field, so the caret and the next paste stand where they should; the
same holds for every other text that gets into the field. ⌘Z (Ctrl+Z on Windows) takes a paste out, except one over 20 000 characters and one
from the review sheet.

- Images: PNG, JPEG, GIF and WebP, up to 3.75 MB each.
- Files picked with "+" inside the Project go by their path, at any size.
- Files picked outside the Project, and every dropped file, are copied into the Project's data folder, up to 20 MB each.

**Masking in the input field.** In a window on this Machine, a pasted text is masked before it reaches the field: main
replaces each value the Masking finds with its placeholder (`‹API_KEY_1›`) in the Session's table, so the field and its
draft hold placeholders, never the value. What the person types while main masks a paste stays, after the pasted text.
A refused message that comes back meanwhile, or while the review sheet is open, moves the place of the paste along, also
in a field made again since the send; an empty line parts the paste from a message that came back right before it.
A shield sits on the Send button, a badge over its corner that takes no room of the send group, with the count of
masked values in the field, a value once, and no number while nothing is masked. Its menu holds the level slider, the
categories with their counts, Detect only and Preview for the model, and ends with two lines: «Masking does not cover
what the agent reads itself» and «Masking can miss things». The level, categories and mode chosen there apply
to this message only — its pastes, its send and the line for the model — and never change the Project's settings; from
the send on, the field goes by the Project's settings again, and a level chosen while the message is on its way is the
next message's. A send that fails brings the choices back with the text or the files that come back, and none when neither
does. When a text or a file stands in the field already, or a level was chosen in it meanwhile, the level after it
hides what either of the two hides; a file still being attached counts, also from a field that is gone. Send as is of the
message comes back only with a text that finds none typed there. A level the person chose for either of the two stays
chosen, also when the Project hides as much at that time: the Project's settings changed later do not weaken it. A message
that waits beside a command keeps its choices there, and "Put back" joins them the same way. The shield
reads the Project's settings again when they are saved with the field open. The level and the
placeholders sent as is live with the draft: they are there again after another view, another Project or a restart of
worfy, and go when the draft does; the storage holds a level and placeholders, never a value. The level goes with the
draft, or with a file in the field, to whichever Session the Node has next: after "New Orchestrator Session", and after a
restart in a Session that had no turn yet, which gets another id. A placeholder sent as is stays with the Session it was
chosen in, also once that one gets another id; in another Session it goes to the agent as a placeholder. A field with
nothing in it goes by the Project's settings in the next Session. Preview for the model shows over the field the text exactly as
the driver would get it, the line for the model included. A click inside a placeholder opens its menu: "Send as is"
gives the model the real value of that placeholder in this message, in every spelling the message has of it; the others stay masked. Only the driver gets the
value: worfy's `prompt` event, queue and draft keep the placeholder. The agent's own transcript holds what the model
got, the value included, and the chat reads earlier rows from that transcript as they are. A queued message handed to
the next Session of the Node opens the same value there: that Session took the table over ([Masking](masking.md), "The next
Session of a Node"). Where the placeholder stands for another value, or for none, it opens nothing. "Always mask" puts the value on the
Project's own word list; the menu names its category. A selection offers "Mask": the selected text becomes a
placeholder of its own (`‹SECRET_n›`) wherever it stands in the field outside a placeholder; a selection that starts or
ends inside a placeholder offers nothing. All of it goes through `local` channels: a window of a Linked machine has no
shield and pastes as before, neither reads nor sends a choice kept with a draft, and `agent.send` and
`agent.sideQuestion` refuse its Masking choices. Session.send still masks the whole message,
typed text too, by the Project's settings or the shield's choice for it. While the message's Masking turns a category
on, a line under the attachments says what it does not check: «Images are not checked» for an attached image, and «The
agent reads @… itself, without Masking» for the files the text names with `@` (a word with a `/` or a file extension
after `@`). What Masking hides and what it leaves: [Masking](masking.md).

**Review sheet of a long paste.** A pasted text of 300 characters or more — a dump, a report — does not go into the
field at once while the message's Masking turns a category on: a review sheet opens, a modal window. On the left
stands the original with every value Masking finds marked, of every category, the Project's own words included; on the
right, the text the model gets; at the side, the categories found with their counts. A category turned off or on there
counts for this paste only, and the right side follows it. "Insert masked" puts the paste in masked by the sheet's
categories; a value the send would mask but the sheet left open goes in as a placeholder sent as is, so the model gets
the value and the field still holds no real value. "Insert as is" is the same with every category off: the model gets
the original. One message sends 2000 hidden values as they are at most: a paste that would pass that stays in the sheet,
which says so and still inserts it masked. Only the values whose placeholders stand in the field count. The focus and Enter go to "Insert masked" in Mask and to "Insert as is" in
Detect only. While the sheet
is open the field takes no typing, and the paste goes in place of the selection it was pasted over. "Cancel", Esc or
a click outside the window puts nothing in, also while main is still masking the paste. A shorter paste goes into the field masked at once, with no sheet.

**Comments on quotes.** In the Session view, text selected inside one agent answer, of Claude Code or Codex, can be
commented on. A button next to the selection says "Comment ⇧⌘M"; a right click (a two-finger click on a trackpad) opens
"Comment" and "Copy"; ⇧⌘M (Ctrl+Shift+M) does the same. A selection across two messages says "Select inside one message
to comment". In a table the person sorted, a selection inside one row can be commented on; one over rows that do not follow each other in the
agent's order says "Select inside one row to comment: the table is sorted", and a quote over such rows shows its light again in that order. The popover shows the quote, takes a text and up to 3 images (a file from "Add image", ⌘V, or a drop), and
saves with ⌘↵; Cancel discards it. An Esc, in it or outside it, or a click outside closes a popover left unchanged; with
a text or an image added it stays, shakes and asks to save or cancel first. A comment may be images alone. The images of one message's comments are 10
at most, and an image's long side is scaled down to 1568 pixels before main checks it. The popover belongs to the Session
it was opened in: another Session shown does not have it, and it is open again on the way back, with its text and images,
until the window closes. When the comment of an edit was sent or deleted meanwhile, Save says so, and the next Save adds
the text as a new comment.

- The quote gets a light green ground and a green underline: the accent in the dark theme, the ready dot's green in the
  light one. Hovering it shows the comment with Edit and Delete; Delete offers Undo. Esc closes that card.
- A new selection may not overlap a comment not sent yet: the button says "Overlaps a comment · Open it". Right next to
  one, or over a sent quote, it may.
- The tray above the input field says "N comments on M messages", with a chip per comment in text order and Clear. A
  chip's click scrolls to its quote and flashes it; its × removes the comment.
- Send sends one message, and the field may be empty then. The comments come first, in the order they stand in the
  agent's text: a numbered quote, the time of its message, the comment indented under it and an `[image N]` mark per
  image, then "General:" and the field's text. The comments' images are the message's first attachments, in that order.
  A quote over 200 characters is cut in the middle for the agent. A message that starts with `/` (a command) is refused
  while there are comments: send it alone, or clear the comments first. More than 10 images of comments are refused at
  Send too, however they came into the tray (Undo of a deletion as well).
- While the agent works, the message waits in the queue, and its comments wait with it: out of the tray and lit dimly.
  They become sent quotes when the message goes to the agent. A message the user removes from the queue (the × in the
  "N queued" list, or on the queued message in a Product Session's chat) puts its comments back in the tray, and a
  notice says so. A queue that empties otherwise (Autopilot's "Start now" keeps it for the person's Session) leaves them
  waiting for the message to go. A line above the input field says "Waiting to send · N comments" while they wait; its
  "Back to drafts" puts them back in the tray, and a prompt of that message that comes later counts nothing twice. The
  message is known by the text main gave the agent, so a value Masking hid in a comment leaves nothing waiting. A Linked
  machine with an older worfy does not say that text: there, comments with a hidden value still wait.
  In the window of a Linked machine the message is known by one more message with that text than the transcript had when
  it was sent, whatever that Machine's clock says.
- The user's message draws a block per quote: a green bar, the quote folded to three lines with "Show all", the comment
  and its images. The window that sent it shows the whole quote, and the block's source line leads back to the quote. The
  block is read from the message's own text, so it is the same after a restart.
- A sent quote stays lit, dimly, in that Session; a click on it scrolls to its block. It leaves the tray and can no
  longer be edited. ↑ in the input field brings back the text typed after the comments, not the comments.
- The comments not sent yet survive another Session, another Project and a restart, as the field's draft does, and go
  with their Node when it leaves the Canvas or is archived. A Node keeps the sent quotes of its three Sessions changed
  last, and a Session its 500 newest; comments not sent stay for every Session of the Node. After `/clear`, the comments
  of a message still in the queue go on with the queue, and removing that message puts them back in the tray. A read-only screen, with no input field, offers no comments.
- An image of a comment is kept in worfy's data folder when it is added (`attachments/images`, by the sha256 of its
  bytes); the comment names it, and no image bytes go into the window's storage. A round after a restart reads the image
  back from there; one that is gone is refused with "attach it again". When the window's storage refuses to save the
  comments, a notice says they stay in this window until it closes; worfy tries again with the next change of any comment,
  when a Session is opened, and when the window goes.
- A comment may be on lines of a file of a diff instead, made in Changes. It names its file, side (old or new), lines
  and commit (or "uncommitted"), keeps the text of those lines, and takes images within the same limits. It stands in
  the same tray, after the comments on messages: the tray then says "N comments · M on code", and its chip shows
  `path:lines`. Send sends it in the same message, in a second section after the comments on messages: "Comments on
  lines of the diff (N), worktree …, branch …:", then per comment `path:lines (new side, commit 9f8e7d6)`, the lines as
  `> ` lines, the comment and its `[image N]` marks; the images are numbered across both sections. Code over 6 lines is
  cut in the middle with "…" for the agent. The user's message draws a block per comment on code: its file and lines,
  the code folded to three lines with "Show all", the comment and its images, read from the message's text. A sent
  comment on code leaves no dim light in the transcript. Comments kept before comments on code read as they were. A kept
  comment that no longer reads back is dropped alone: the other comments of the tray and of a waiting round stay. When
  another Session takes the place of one on its Node ("New Orchestrator Session"), the comments on code not sent yet go to
  the new one; the comments on messages stay with the Session whose messages they are on, except those sent with a message
  that waits in its queue: they go with the message. So they do after `/clear`, also
  when it is the first message after a restart: another conversation began.

**Session view.** The second view of the window, beside the Canvas. Its header holds the title ("Orchestrator" or "Session"
and the Project), the Vendor badge of a Session Node, the state chip, Week,
the switch `Transcript | Sequence`, "Detailed" (over the Transcript only) and Interrupt; Sequence is on
[Transcripts and usage](transcripts-and-usage.md). A Product Session's header has neither the switch nor "Detailed". In a header
under 1200 px wide the switch shows its icons only and Week drops its trailing words «this session», so the title keeps its
room; a header still short of room shortens the title, and under 700 px it hides the Vendor and shows the state as its icon.
Week is the share
of the 7-day Limits window this Session took, for every Session: `≈1.6%`, an
estimate of the Limits ledger ([Transcripts and usage](transcripts-and-usage.md), "The share of the week on the Canvas").
Without an estimate it shows the Session's tokens (`42K tokens`), and a dash before the ledger has counted a response of
it. Its tooltip names the API dollars, `$0.0125 API-equivalent`: the Orchestrator's own cost, another Session's by the
ledger. A Codex Session shows tokens only, with no share and no dollars. The chip «MCP
n/m» stands in the bar under the input field, just left of the context meter (it left the header, which had grown too
crowded); a Product Session has none. It counts the Session's MCP servers, n connected of m, and opens a popover above it
with their status and actions: Reconnect, Sign in, Turn off for this Session, Allow and Allow all. The whole Feature, with taking in a server added while the Session runs and
the servers the Project does not allow, is on [MCP servers of a Session](mcp-servers.md). A Product
Session's header also shows the share of accepted advice of its Project: "Advice accepted 3 of 5 · 60%", or "No advice
decided yet" while nothing is decided. It counts the Mind map nodes with `advice: true` of every topic, a Decision by its
status, and the objections of every critic's review in `critic/` by their `Owner decision:` lines; advice still waiting
is not in the share. A critic's objection is counted once, by its review: a Mind map node whose source is a file of
`critic/` is not counted, whatever its `advice`. The tooltip gives how many wait for a decision, in the Mind map and in
the critic's reviews, names the files it could not read, says that a decision written in a critic's review shows after
the next change of a topic, and says that the share counts the owner's decisions and is no measure of how good the
advice is. main counts it from the files on `product.share` and the header asks again on every `product.changed` of the
Project, so a `mind_map_decide` shows at once; a change of a critic's review alone shows with the next change of a topic
or the next open of the Session. Nothing of it is stored. The view shows
the Session opened last in this Project, and the Orchestrator before one is opened. When the Node of that Session leaves
the Canvas, the Session of the tab beside it shows. The memory of that choice lives as long as the window.

**Tabs of the open Sessions.** Over the header stands a row of tabs, as the open files of an IDE: the Orchestrator first,
then the Sessions of this Project you have open, in the order you opened them. Whatever shows a Session in the Session view
(its Node, the sidebar, the palette, a link, a new Session, the window of a Subagent) gives it a tab, or selects the one it
has. The first time, the row holds the Orchestrator, the Sessions that run and the one shown.

- **A tab** shows the state's dot, in the colours of the Node's chip, and the Session's name, cut with "…" when it is long;
  its tooltip gives the whole name and the state's word. A Session that waits for you has a ring around its dot, so you
  see it on a tab that is not selected. A press on the selected tab, over a transcript of its Session opened read-only
  ("Open in Sequence", the palette), brings the Session itself back.
- **✕ closes the tab, never the Session**: its process, its Node and its chat stay. So do the middle mouse button on the tab
  and Delete or ⌫ on the tab in focus. The tab right of the closed one shows next, or else the one left of it. The
  Orchestrator's tab has no ✕.
- **All Sessions**, the button after the last tab, lists every Session on the Canvas with its state: the Orchestrator, the
  running Sessions, then the rest. A choice opens it on its tab. Subagents are not in the list.
- **Many tabs** scroll sideways with the wheel or the trackpad. An edge with tabs behind it is faded, and the selected tab
  comes into sight by itself.
- **Keys.** Tab enters the row at the selected tab. ←, →, Home and End move the focus alone; Enter or Space shows the
  Session. ⌃Tab and ⌃⇧Tab (Ctrl+Tab and Ctrl+Shift+Tab on Windows) go to the next and the previous tab, round the ends,
  from anywhere in the Session view, the message field too. Inside a terminal of a Snippet they stay with the shell.

A Session whose Node you remove, archive or hide loses its tab, and when it was the one shown, its neighbour
shows; if you were writing in its message field, the focus goes on in the neighbour's field. After
Restore or ⌘Z it is in All Sessions again, not in the row. A tab whose transcript is gone from the disk closes by itself
after a restart. The row and its order survive a restart; the window then starts on the Orchestrator, as before. On a
Project of a Linked machine the row is kept on this Machine, and nothing is written on the other one.

**Project panel.** The whole Feature, with a table of every kind of Ask, is on its own page,
[Project panel](project-panel.md). Right of a Session's transcript stands the rail: Binding and Subagents. The Orchestrator has the
Project panel in its place, and no other Session has it; it shows once the Layout names the Node the Orchestrator. Its tabs
are Work, Context and Session, and Pinned Card while the Project pins a Card, walked with ← and → once a tab has the focus; only the open tab is drawn. It opens on Work; back
from a Subagent's window it shows the tab it was left on, until the window is reloaded. Session holds the rail's
blocks as they were. Context holds two blocks. Instructions lists the files the agents of the Project read, those that
are there: the CLAUDE.md of each repository, the personal CLAUDE.md of the Claude home, the AGENTS.md of each repository,
the rules.md of the Profile and the rules of the Harness plugin Sessions load — the copy this build carries, with the
plugin installed or no Harness at all: its rules for every agent, its shell rules for Claude Code, its writing rules for every agent but an implementer
and a scout, its rules for the Orchestrator and the user's own
Harness rules; with the old Harness Sessions load no plugin, and these rows are not there. Each row says where the file comes from and its size; Open opens it in the app the system
assigns to Markdown, and a file that turns out not to be Markdown, or is gone, is refused with the reason under the
list. Claude memory is the panel of [Settings → Claude memory](claude-memory.md) for this Project. Both are the files of
the Machine worfy runs on: a window on a Project of a Linked machine shows neither, says why in each block, and asks
nothing. Work holds the sections of the Project's work, and a section opens the details of a row in place of
the sections, with "← Work" back. Its first section is **Needs you**: what waits for you in the Project, one Ask per
line with its verb, and no section at all when nothing waits. The tab Work and the folded strip carry the number of Asks.
Of the Asks answered in the panel one stands open, and a line of another opens it in place of the one open; the other
lines lead to their view or Session. A Session's
question and its permission request open as the Session's own card (Answer: the options and "Other", one question at a
time; Allow: the command whole, Allow, Deny and the other options) and are answered the same way as in that Session.
A Ticket that waits for your answer shows its `Blocked reason:`, a field and Open Ticket. Send writes to the Orchestrator:
worfy's words first (the Ticket, its `Blocked reason:`, write the answer into the Ticket and set it back to open; during
an Autopilot run also not to start it in this Wave), then your words unchanged. During a run the line "Autopilot runs:
your answer waits in its queue and changes the run" stands under the field. The Ask then reads "Sent" and leaves the
number until the Ticket's `Status:` or `Blocked reason:` changes, or the Ticket asks another question or another step; a
day without such a change and it reads "Not recorded yet"
with Send again. When the "Sent" mark cannot be kept, the reason stands under the field and the Ask does not read
"Sent". The Resume Asks open in place too. An Autopilot run a restart cut off says what cut it off and when, with
Resume and Discard, as its line on the Canvas. A run that ended in a failure gives the reason from its journal, with
"Start again…" (the Start Autopilot window over its Epic) and Dismiss, which stays dismissed after a restart of worfy; a
run you stopped yourself gives no Ask. A Session in error shows the error and a field: your message continues the
conversation. A Session a restart cut off says why worfy did not continue it, with Continue. A Ticket a run left to you
over unknown side effects names the calls without a result, with "Checked, include", which gives it back to the run. A
Schedule paused after three failed runs shows its last error, and Resume opens the Schedules view on its card. A Schedule that
needs Accept is a Review line that opens the Schedules view on its card. A Product Session that ended its turn and waits for you
(it does not work, nor does any of its Subagents or background tasks, and no message of yours came since) is an Answer line with its topic and
the first lines of its last message (a round of questions in words: "5 questions: Storage, Retries, …") that opens it; the Ask goes with your message or when its Node is archived. A turn
that ended while no window listened for the Project's Asks gives no Answer until its next turn ends.
"N PRs need you" opens Pull requests, "N checks are ready" opens Acceptance on the first of them. An Ask of the Orchestrator
itself is one line, and a click scrolls the conversation to its card; its Ask without a card (its Session in error)
opens the Orchestrator, which is started again if it is down. An Ask goes once it is answered anywhere; the
Assistant's Dismiss does not hide it. While the panel stands open on Work, whole or over the conversation, a question of a Session of
its Project gets no toast; folded into the strip it hides none, and a question of another Project keeps its toast; the system notifications do not change. A window on a Project of a Linked machine with read-only access shows
the Asks, and every answer in them is inactive with the reason as its tooltip. The next section is **Results**: what
the work of the Project made, as tiles, with the Library of every Result behind "View all" ([Results and Library](results.md)). The last section is **In work**: the Tickets on a Stage of the Pipeline other than Queued and
Done that are neither blocked nor waiting for the owner, each a row with the Ticket's title over the three steps Working
(Implementing), PR (CI to Release) and Landing (Gate and merge to Closing), the step it is on marked. Rows stand under
their Epic, "worfy-memory · 5 of 7 done", with the chip Autopilot on the Epic a Run of Autopilot drives; no Wave number.
The Epic's name opens its [Epic overview](epic-overview.md) over the whole main area; Esc or **Back** comes back to the panel.
At most five rows, the most recently claimed first; the rest are "N more in Pipeline", which opens the Pipeline. A live
Session of the Project that is bound to no Ticket shows under "Without a Ticket" only while its turn goes; a click opens
it. A Project without Epics shows "Plan your first epic →", which opens the Orchestrator and sends it nothing; with
Epics and nothing in work the section is not drawn. A row whose Ticket has a screenshot or a clip in its Evidence shows
the newest one left of its title. A row's details hold its step, its PR, who works on it, the Stage and
for how long, and Open Ticket (its card on the Canvas). A Ticket a live Session of its own is bound to has "Open
Session". Any other — a Ticket of a Wave, worked on by a Subagent of the Orchestrator bound to it — has "Open in the
Orchestrator": the tab
Session with that Subagent's row marked; a mark in the "Done (N)" group opens it once, and it stays as the person leaves it. The panel is 320 pixels wide. Its left
edge drags it from 320 to 640 pixels, and so do ← and → on that edge; a double click puts back 320. The width is kept in
the app settings of the Machine, as the sidebar's. The conversation keeps at least 360 pixels: short of room the panel
narrows to 320 pixels, then folds into a strip of 40 pixels at the window's right edge. A click on the strip opens the
panel over the conversation, and Esc closes it again. With the sidebar at its default width, a window 1280 pixels wide
shows the whole panel and one 800 pixels wide the strip. The chevron right of the tabs, "Collapse the Project panel",
folds it into the strip by choice, kept on the Machine too; a click on the strip in a window with room unfolds it.
"+" left of the chevron, "Add to the Project panel", opens the Schedules view or pins a Card as a fourth tab, **Pinned
Card** ([Results and Library](results.md)). Toasts
and Getting started stand at the right edge of the conversation, left of the panel, of the strip and of the panel opened
over it, as far as a whole toast still fits in the window; on any other view and in focus mode, at the window's edge.
Every other Session but a Product Session, a read-only
one too, has "← Orchestrator" at the start of its header, in place of the Session's icon; it opens the Orchestrator's
conversation, as the palette's "Go to Orchestrator" does. A header under 1200 pixels wide shows its arrow alone, so the
header loses no room to it; the button's name and tooltip still say where it goes. A Subagent's window keeps its arrow back to its parent instead.

The transcript follows new messages while the reader is at its bottom. Once they scroll up, a round arrow button at its
bottom right, "Jump to latest", goes down to the newest message (at once with Reduce motion) and follows again; it is
not shown at the bottom. A dot on it says that new rows came below since the reader left the bottom. The transcript of a
read-only Session and the chat of a Product Session have the same button.

**Context meter.** A ring under the input field. 100% is the autocompact threshold and the figure stops there. With
autocompact off, or with no threshold known, it shows Claude Code's own percentage, which may pass 100. It changes colour
at 60% and 85%. Before the first report it says "no data". The tooltip reads
`84.2K / 200K tokens · autocompact at 167K`, or ends in `autocompact off`. A new figure rolls its digits into place, as
the Limits in the toolbar do. The first figure shows at once, and so does every new one
under Reduce motion.

**Context Map.** Once the meter has a figure, the ring is a button: a click, Enter or Space opens the Context Map, a
popover over it. On top it says what is used, what is left before autocompact, the ring's figure and the window. Under
that a thin bar spans the window: the parts of the context in their colours, the free space, the room autocompact keeps
(hatched) and a mark at the threshold. The list below gives each part with its colour, name, tokens and share of what
is used, in a fixed order: Messages, System tools, Memory files, MCP tools, System prompt, Skills, Custom agents. A
part's colour stays the same whatever its size. A row with items opens into its five largest: kinds of messages, system
tools, memory files, MCP servers with their tools, sections of the system prompt, skills or agent types. The last row is the free space. The numbers are those of the
last answer and of the last compaction, not of a running turn. A Session whose agent reports only the total, as Codex
does, gets the line "No breakdown: this Session’s agent reports only the total." under the total and the window.

**Lines before a cache loss.** Three lines say what the next request reads again when the prompt cache is lost. None of
them asks anything or holds the action back.

- In the model list, each model other than the Session's own has the tokens on its right, and the tooltip
  `Switching to Sonnet re-reads ≈180K tokens of this conversation (≈0.7% of the week)`. "Default model" has no line:
  the window does not know which model it is.
- Over the input field, once the last response is older than its cache lives (5 minutes, or an hour when the last write
  went to the 1-hour cache): `Not cached any more: the next message re-reads ≈210K tokens (≈1.6% of the week)`. After a
  model switch, until the next response: `New model, nothing cached yet: …`. The Orchestrator's line has the button
  "New Orchestrator Session · starts with ≈30K": the first response of the Orchestrator's latest Session, else of the
  Project's latest Session. While background tasks of the Orchestrator live, such as the agents of a Wave, the line says
  `2 background tasks run: no new Session now` in place of the button. A start that main refuses leaves its reason in the line.
  No line while a turn runs. An Interrupt before the agent has started is no response: the line
  comes back as it was.
- On the Auto-continue countdown, when the cache is gone by the time the continuation goes:
  `the continuation re-reads ≈210K tokens (≈1.6% of the week)`.

The tokens are the context of the last context reading. The share of the week is these tokens at the cache-write
weight of the model, times the 7-day window's share per API dollar that the [Limits ledger](limits-ledger.md) calibrates
by the current window. Without that estimate a line shows the tokens only. Claude Code's own hooks refine
it: SessionStart of a resumed Session tells whether its cache likely ran out, and PostModelSwitch the new model's
context and cache lifetime. Their dollar estimate is not shown.

The cache lifetime comes from PostModelSwitch, kept past the next response, or from the Session's last write in the
ledger, which is read again after each response. While the lifetime is not known, no line says the cache ran out, and
the model list shows the tokens only. The model the Session runs on has no line, also when its setting is the default.
A Codex Session has none of these lines: the weights, the cache lifetimes and the share of the week are Claude's.

**Autocompact window.** Settings → Sessions has three rows. The first two are the autocompact windows: Orchestrator,
whose window its Subagents use too, and Other Sessions. The third, "Live summary while the advisor works", is the switch of
a Product Session's live summary ([Product Session](product-session.md)). Each is "Claude Code default" or Custom, from 100K to 1M in steps of 10K. worfy's defaults are 400K and 500K. A
window the user has not chosen gives way to `autoCompactWindow` in `settings.json`. `CLAUDE_CODE_AUTO_COMPACT_WINDOW` in the
login shell overrides both rows, and the section says so. A running Session keeps its window until it starts again.

**Context compacted.** When the agent compacts its context, the transcript shows a line in its place among the turn's
events: `Context compacted (auto) · 812K → 41K`. The word in brackets is the trigger, `auto` or `manual` (`/compact`); the
numbers are the tokens before and after, written as the Context meter writes them. Claude Code does not always say the
tokens after, and then the line ends with the first number. A Codex Session shows only `Context compacted`: Codex names
neither the trigger nor the tokens. Claude Code's summary itself is a folded row "Added by Claude Code", in a chat read from the
file as in a live one: it is not a message of the person, starts no turn and gives no title. What the summary keeps is the Harness's affair: its compaction rules go to Claude Code
through a hook, and to Codex as the thread's `compact_prompt`, which replaces a `compact_prompt` of the user's own Codex
config for the threads worfy starts.

**Orchestrator.** The Project's main Session. The Node shows its state, model, its share of the week (`≈15%`, the summed
cost in its tooltip as `API-equivalent`) and its status block.

- worfy builds the Orchestrator's status block itself, on Claude Code and on Codex alike, and builds it again after each
  event of the Session and whenever a Ticket's Stage moves, without waiting for an answer of the model:
  - `Stage` — the Epic of the Autopilot run that holds the Orchestrator, else the one Epic whose Tickets are in work: its
    name, how many of its Tickets are done of all, and the Stage of each Ticket in work (`ep 1/4 · 02 Implementing, 03 CI`),
    as the [Pipeline](workflow.md#pipeline) shows them. worfy takes them from the Stages a window of the Project
    counts; while no window counts them, the line names only the Epic of the run, or reads `no epic in play`. With no
    run and Tickets of several Epics in work, `no epic in play` too.
  - `Now` — the Subagents and background tasks at work by name, else since when the Session works or idles.
  - `Next` — the first Ticket of that Epic that is ready to be taken, as Autopilot picks a Wave
    (`ticket 04: Cache cleanup`). No line while no Ticket of the Epic is ready, or no Epic is named.
  - `Waiting` — the oldest open question or permission request of the Orchestrator's Session (one of Codex for input to a
    running command or for network access as its card says it: [Vendors](vendors.md)), else the first Ticket of
    the Epic that waits for the owner (`owner: Ticket 03`), else `nothing`.
  The Orchestrator's process starts with `WORFY_STATUS_BY_APP=1`, so the Harness knows worfy builds this block. The
  first block is built as the Session starts, so a resumed Orchestrator does not show the block of its transcript.
- A regular Session, a scheduled run, a Session outside worfy and an old transcript keep the block the model writes at the
  end of its answer: worfy builds none for them, and their processes start without `WORFY_STATUS_BY_APP`.

- "New Orchestrator Session" replaces the Orchestrator's Session with a new one. Its tooltip: "The current Session goes to
  the history; the Orchestrator starts again with a clean context." It is refused while a turn works and while Autopilot runs, and
  asks first while background tasks live, such as the agents of a Wave: **Start anyway** ends them (see Closing). Your
  messages in the queue go to the new Session, held (see Queue). The old Session stays in the history, and the cost starts from
  zero.
- When the Orchestrator opens, its saved Session is resumed. With the transcript gone, a new Session starts. The start
  waits while worfy looks for the model and the last status block in the transcript, so it reads no further back than the
  last 4 MB of it: further back there is no model name and no block until the Session gives them.
- It runs on the Project's "Default vendor" ([Project settings](projects.md)), Claude Code while none is chosen. A change
  of it applies from the Orchestrator's next start: "New Orchestrator Session", or the next start of worfy. A saved Session of
  the other Vendor is not resumed then: a new one starts on the new Vendor, with that Vendor's default model and effort,
  and the old one stays in the history. The permission mode moves to its equivalent on the new Vendor: Bypass
  permissions and Full access, Accept edits and Auto, Ask before tools and Read only (Plan only becomes Read only). The
  Node keeps the old Session until the new one has started: when that start fails, a change back to the old Vendor
  and the next start of worfy resume the old Session, while "New Orchestrator Session" starts a new one there, as its name
  says, and leaves the old one in the history. A change of the Project's Vendor account works the same way: a saved Session of another
  account is not resumed, a new one starts under the Project's account, and the Node keeps the old one until then. A
  Codex Orchestrator shows its model from its first answer after a start, not from its transcript; its status block is
  the one worfy builds from the start.
- The Orchestrator modes — Eco mode, Auto-approval and Auto-continue — sit in one button under the Orchestrator's input
  field, "Modes". With Auto-continue on, worfy continues a turn of the Orchestrator that ended with a temporary API error
  or a refusal by the Limits, and a line over the input field counts down to the continuation. Both are on the
  [Orchestrator modes](orchestrator-modes.md) page. A regular Session has neither.
- Autopilot runs this Session unattended. On Codex a run is refused, with the reason, while the Harness's hooks are not
  approved in Codex's `/hooks`; see [Autopilot, During a run](autopilot.md#during-a-run). While it does, the permission
  mode is forced to Bypass permissions (Full access on Codex) and not saved, a mode change is refused, and permission
  requests and questions are refused at once.
- An Orchestrator Autopilot starts — at the run's start and for the new session before each later Wave — gets the run's
  Epic: `WORFY_EPIC` in its agent's environment, and on Claude Code a line of the system prompt that names the Epic and
  says to run `wave-brief <epic>` after a compaction. After a compaction the Harness gives that Epic's state back. The line
  names the Epic only: the Session starts before the run reads the Wave's Tickets. An Orchestrator a person opened, or a
  "Run wave" sent into it by hand, has no Epic of its own: a process's environment is fixed when it starts, and worfy does
  not restart a running Orchestrator for it. There the Harness takes the Epic of the checkout's branch.
  Known limitation: in a queue of Epics, the first Wave of the next Epic can go to the Session that ran the previous Epic,
  when the Orchestrator is not free for a new session (a turn, a background task or a queued message). That Session keeps
  `WORFY_EPIC` and the system prompt line of the previous Epic, so after a compaction the Harness gives back the previous
  Epic's state, until the run starts a new session for a later Wave.

**Notifications.** A system notification goes out when a Session finishes a turn, asks a permission or asks a question while
no worfy window has focus. A Session a scheduled run drives is the exception: the run sends its own notification
([Schedules](schedules.md)). A Session from a terminal or Claude desktop notifies when its status goes from busy to idle. One
Session sends at most one notification in 10 seconds. A click opens that Session. A Session of another Project
switches the window to that Project first; so does "Open" on the toast of a question from a Session that is not on screen.
When that Project cannot be opened, an error toast says why.

#### On a Linked machine

- A Session in a Project local to one Machine is not visible to the other. A Linked machine starts Claude Code and reads
  files by path only inside the Projects of the Machine it connects to.
- "+" uses a hidden file input there, and the file travels as bytes.
- With read-only access, the input field, the pickers and the answers on the cards are inactive, with a tooltip that says
  why. The Session view does not open an Orchestrator there: it shows "No Orchestrator yet" when there is none.
- A notification also goes to the connected Linked machines. Each Machine applies its own focus rule and its own 10 seconds.

#### Windows

- Claude Code is `claude.exe`. Its environment is built from the variables of the Windows session and the registry, because
  Windows has no login shell. Git Bash is passed for the Bash tool.
- The key hints read Enter and Shift+Enter. The hint beside the send button still says Return.

### How it works

- **One Session is one long-running SDK query.** Its input is an async queue, so a message to a running Session does not
  start a new process. Interrupt and a model change also go to the running query.
- **A Session's Project comes from its folder.** It is the Project whose root holds the folder, of nested ones the
  deepest; for a folder outside every root, the one whose repository it is a git worktree of, wherever that worktree
  lies. A separate clone of the repository is not the Project. The Habits, Masking, the Limits of the Project's Vendor
  account and a change of that account, the Integrations, the folder of the attachments, an Autopilot command typed in
  the chat, the Assistant's items and "Needs you" all go by it. The worktree's own files say which repository it is of, so no git process runs. A Session
  whose worktree is removed keeps its Project until worfy restarts, or until another repository is made in that folder.
- **worfy is a view.** A Session runs with the user's own settings, `CLAUDE.md` and hooks, and worfy keeps its own state only
  in its data folder ([ADR-0002](../adr/0002-worfy-is-a-view-over-the-workflow.md),
  [ADR-0005](../adr/0005-worfy-own-state-inventory.md)).
- **The row of tabs belongs to the window's Machine.** It is saved per Project in the window's `localStorage`, inside worfy's
  data folder, under `worfy.session.tabs:<project>`, with the Machine's id before a Project of a Linked machine. An entry
  names the Node, and the Session or the Subagent when the tab shows a transcript worfy does not run. A saved row that does
  not read is no row, and an entry that does not read is left out. Only the row follows the states of the Sessions, so a
  change of a state does not draw the chat again.
- **A status line is worked out from the events, not asked for.** One module, `src/shared/chat/agent-status.ts`,
  takes each new event of a Session and moves the line of its main thread and of each of its Subagents one step
  (`statusTracker`); it does not walk the list of events again. The window has one clock for every line on screen
  (`src/renderer/session/window-clock.ts`): it ticks once a second while a line is shown and stops with the last one. No
  model is asked, so the lines cost no limits.
- **The Context Map reads the same answer as the meter.** After each answer and each compaction the Claude driver asks
  Claude Code for `getContextUsage({ detail: 'summary' })` (`src/main/vendors/claude/session.ts`), and
  `contextBreakdownOf` (`src/shared/vendors/claude/events.ts`) adds the parts of the window to the `context` event: each
  part by Claude Code's id for it, with its five largest items, and the free space. A colour belongs to a part, not to
  its place by size (`--context-messages` … `--context-custom-agents` in `src/renderer/theme/tokens.css`). Codex reports
  the total only, so its `context` event has no parts.
- **An id arrives late.** A new Session passes its own uuid to Claude Code. A resumed one keeps a temporary `pending-` id until
  `system/init`, and then a `renamed` event moves everything to the real id. Channels accept both. When the real id
  already has live events — a Session started again with `resume`, such as the Orchestrator Autopilot gives back — those
  stay first, and what came under the `pending-` id follows them.
- **The Orchestrator's Node keeps only the Session id, its Vendor and Vendor account, and the cost.** Everything else
  comes from the transcript and the live events ([ADR-0010](../adr/0010-orchestrator-state-session-id-and-cost-only.md)).
  A Node without the Vendor is a Claude Code session; one without the account, the Vendor's first account.
- **Tools and skills are limited by the Profile.** A Session in a Project gets only the MCP servers on its Profile's list, or
  the default list when it has none. The list goes to Claude Code as a policy tier, so a Subagent gets the same set
  ([ADR-0021](../adr/0021-mcp-servers-allowlist-in-profile.md)). `worfy-canvas` is passed only when the list names it, and
  `worfy-browser` when the list names it or `worfy-canvas`. Plugins and skills follow the same idea through flag settings, to save the tokens of their descriptions
  ([ADR-0084](../adr/0084-session-skills-and-plugins-by-profile-list.md)). How a running Session shows its servers,
  takes in a new one and lets a person allow one the list keeps out is on [MCP servers of a Session](mcp-servers.md).
- **The Harness goes inline** unless the old Harness is on the machine
  ([ADR-0040](../adr/0040-harness-delivery-local-marketplace.md),
  [ADR-0049](../adr/0049-worfy-sessions-without-inline-plugin-on-legacy-harness.md)).
- **A process is waited for.** Two processes must not continue one conversation, so a relaunch starts only after the old
  process exits ([ADR-0064](../adr/0064-orchestrator-relaunch-waits-for-old-process-exit.md)). worfy waits 7.5 seconds after
  closing, sends SIGKILL, and waits 2 more seconds. An interrupted turn gets 15 seconds before an Autopilot Stop closes the
  process, and before the Restart of a quiet turn closes it. That Restart is the one the MCP actions use
  ([MCP servers of a Session](mcp-servers.md)), with no server changed.
- **An unattended Session has no one to ask.** Hence the forced mode and the refused dialogs
  ([ADR-0022](../adr/0022-unattended-session-refuses-permission-mode-change.md)). Going unattended is refused during a turn,
  with live background tasks or with queued messages, because a restart would lose them
  ([ADR-0024](../adr/0024-autopilot-wave-end-and-keep-awake.md),
  [ADR-0029](../adr/0029-autopilot-waits-for-background-tasks.md)). Giving the Session back waits for the turn and the tasks,
  plus 30 seconds after the last task for its notification turn. Autopilot's Stop does not wait
  ([ADR-0050](../adr/0050-autopilot-user-stop-interrupts-orchestrator.md)).
- **The continuation after a restart reads before it resumes.** Only the cut-off turn is checked for calls without a
  result: the turn from the person's last message on. The transcript is read before the resume, because Claude Code's
  resume writes an "interrupted" result for such a call itself. A previous process counts as left behind when its parent is
  gone: macOS gives it to launchd, and on Windows its parent's pid is gone or belongs to a later process. The Claude home
  names the process of a session; worfy only reads it. The cap of two continuations an hour stops a loop of crashes.
- **The packaged binary** is named explicitly, because nothing can be spawned from inside `app.asar`
  ([ADR-0008](../adr/0008-claude-code-native-binary-path.md)).

#### Windows

The environment is rebuilt as a new sign-in builds it, so nothing of whoever started worfy reaches Claude Code. `bash.exe`
from the Path may be the WSL launcher, so Git Bash is found and passed in `CLAUDE_CODE_GIT_BASH_PATH`
([ADR-0057](../adr/0057-agent-environment-on-windows.md)). Node's `exit` event can come seconds late on Windows, so the wait
for a process also asks the system.

### Implementation

| What | Where |
| ---- | ----- |
| One Session: states, send, Interrupt, crash | `src/main/agent/session.ts`, `src/main/agent/session/` |
| The question before an Interrupt while agents or commands work in the background | `src/renderer/session/useInterruptQuestion.tsx`, `src/renderer/session/InterruptQuestion.tsx`, `src/renderer/session/interrupt.ts` |
| A quiet turn: the rule, the signs main reads, the chip and the line with Interrupt and Restart | `src/shared/agent/quiet.ts`, `src/main/agent/session/quiet-signs.ts`, `src/renderer/session/SessionStateChip.tsx`, `src/renderer/session/composer/QuietTurn.tsx` |
| The status line of a running turn: the Session view and the Session Node | `src/shared/chat/agent-status.ts`, `src/renderer/session/advisor-status.ts` (`advisorLine`), `src/renderer/session/SubagentStatusLine.tsx`, `src/renderer/session/Transcript.tsx`, `src/renderer/canvas/nodes/SessionNode.tsx` |
| The window's one clock of the status lines, and the form of their time | `src/renderer/session/window-clock.ts`, `src/renderer/session/format.ts` (`stepTime`) |
| The context meter and the Context Map: the parts in the `context` event, the figures, the popover and the colours of the parts | `src/shared/agent/events.ts` (`contextBreakdownSchema`), `src/shared/vendors/claude/events.ts` (`contextBreakdownOf`), `src/renderer/session/composer/ContextMeter.tsx`, `src/renderer/session/context-map.ts`, `src/renderer/session/ContextMap.tsx`, `src/renderer/session/context-map.css`, `src/renderer/theme/tokens.css` |
| The registry of live Sessions, the test agent | `src/main/agent/session/registry.ts`, `src/main/agent/app-registry.ts`, `src/main/agent/fake-query.ts` |
| The Project of a Session's folder | `src/main/projects/project-of-folder.ts` |
| Query options, MCP and skills lists, autocompact | `src/main/vendors/claude/options.ts`, `src/main/vendors/claude/query.ts` |
| A side question (`/btw`) | `src/shared/agent/side-question.ts`, `src/main/vendors/claude/side-question.ts`, `src/renderer/session/side-questions.ts`, `src/renderer/session/SideQuestions.tsx` |
| Codex slash menu: skills, `/compact`, `/review` | `src/main/vendors/codex/commands.ts`, `src/main/vendors/codex/session.ts` |
| The "Context compacted" line; the Epic of a Wave (`WORFY_EPIC`), Codex `compact_prompt` | `src/shared/vendors/claude/events.ts`, `src/main/vendors/codex/items.ts`, `src/main/agent/orchestrator.ts`, `src/main/vendors/codex/session.ts` |
| Codex Sessions of the Project in the history and on the Canvas | `src/main/vendors/codex/sessions-on-canvas.ts`, `src/main/ipc/claude-home.ts`, `src/renderer/claude-home/session-nodes.ts` |
| Process environment | `src/main/agent/env.ts` |
| Queue, permissions, saved settings | `src/main/agent/queue.ts`, `src/main/agent/permissions.ts`, `src/main/agent/session-settings.ts` |
| Rules of Resume and closing | `src/main/agent/resume.ts`; the question: `src/renderer/session/EndTasksQuestion.tsx`; the wait for a closed process: `src/main/agent/session/registry.ts` |
| Fork from here: the copy of the transcript in a worker thread, the new Node, the item | `src/main/vendors/claude/fork.ts`, `src/main/vendors/claude/fork-worker.ts`, `src/main/vendors/claude/fork-copy.ts`, `src/main/agent/node-sessions.ts` (`fork`), `src/renderer/session/fork.ts`, `src/renderer/session/Transcript.tsx` |
| Move to background: the calls that can be moved, the buttons, the call to the agent | `src/renderer/session/move-to-background.ts`, `src/renderer/session/MoveToBackground.tsx`, `src/main/agent/session.ts` (`moveToBackground`), `src/main/vendors/claude/session.ts` |
| Icons under a message: Copy, Fork from here | `src/renderer/session/Transcript.tsx`, `src/shared/chat/fold.ts` (`copyText`), `src/renderer/session/session.css` (`.w-tr__actions`) |
| Copy on a code block; the icons, the check and "Copied" | `src/renderer/markdown/CodeBlock.tsx`, `src/renderer/markdown/copy-action.ts`, `src/renderer/markdown/markdown.css` (`.w-md__code`, `.w-icon-action`) |
| Run on a command block, the Snippet terminal under it | `src/shared/terminal/snippet.ts` (which block, what runs), `src/renderer/markdown/CodeBlock.tsx`, `src/renderer/session/SnippetTerminal.tsx`, `src/renderer/session/snippet-terminals.ts`, `src/main/terminal/snippets.ts` |
| Live Session Nodes, Orchestrator | `src/main/agent/node-sessions.ts`, `src/main/agent/orchestrator.ts` |
| Continuation after a restart: the record, the calls that wait for a permission, the rules, the message, the chip | `src/main/agent/live-sessions.ts`, `src/main/agent/waiting-calls.ts`, `src/main/agent/continuity.ts`, `src/shared/agent/continue-plan.ts` (`restartText`), `src/renderer/canvas/nodes/SessionNode.tsx` |
| Mind map tools and the save signal of a Product Session | `src/shared/product/tools.ts`, `src/main/mcp/mind-map-server.ts`, `src/main/product/save-signal.ts` |
| The share of accepted advice | `src/shared/product/share.ts`, `src/main/ipc/product.ts`, `src/renderer/session/ProductSessionPanel.tsx` |
| Attachments, the copies of a draft's images | `src/main/agent/attachments.ts`, `src/main/agent/draft-images.ts`, `src/shared/agent/attachments.ts` |
| Events, settings and channels | `src/shared/agent/events.ts`, `src/shared/agent/settings.ts`, `src/shared/ipc/agent.ts`, `src/shared/ipc/sessions.ts`, `src/shared/ipc/orchestrator.ts` |
| Handlers | `src/main/ipc/agent.ts`, `src/main/ipc/sessions.ts`, `src/main/ipc/orchestrator.ts`, `src/main/ipc/session-autocompact.ts` |
| Session view | `src/renderer/session/SessionView.tsx`, `src/renderer/session/MessageInput.tsx`, `src/renderer/session/navigation.ts` |
| A new Session opened at once, the focus in its field | `src/renderer/session/new-session.ts`, `src/renderer/session/field-focus.ts` |
| The group "Finished" of the sidebar | `src/renderer/session/finished-sessions.ts`, `src/renderer/session/FinishedSessions.tsx`, `src/renderer/canvas/archive-now.ts` |
| The row of tabs: the store and what is saved, what a tab draws, the row and "All Sessions" | `src/renderer/session/session-tabs.ts`, `src/renderer/session/session-tab-items.ts`, `src/renderer/session/session-picker.ts`, `src/renderer/session/SessionTabs.tsx`, `src/renderer/session/session-tabs.css`, `src/renderer/theme/kit/Tabs.tsx` (`focusOnly`) |
| Project panel and «← Orchestrator» | `src/renderer/project-panel/ProjectPanel.tsx`, `src/renderer/project-panel/place.ts`, `src/renderer/project-panel/ToOrchestrator.tsx`, `src/renderer/project-panel/tab.ts`, `test/unit/project-panel.test.tsx` |
| Needs you of the Project panel: the Asks, the answers, «Sent», the toast it holds back | `src/renderer/project-panel/NeedsYou.tsx`, `src/renderer/project-panel/ResumeAsk.tsx`, `src/renderer/project-panel/needs-you.ts`, `src/shared/chat/ticket-answer.ts`, `src/renderer/project-panel/needs-you-actions.ts`, `src/renderer/project-panel/asks-store.ts`, `src/renderer/project-panel/work-shown.ts`, `src/renderer/session/question-toast.ts`, `src/shared/ipc/asks.ts`, `src/main/ipc/asks.ts`, `src/main/asks/sources.ts`, `test/unit/project-panel-needs-you.test.tsx`, `test/unit/project-panel-resume.test.tsx`, `test/contract/asks-hub.test.ts` |
| In work of the Project panel | `src/renderer/project-panel/InWork.tsx`, `src/renderer/project-panel/in-work.ts`, `src/renderer/project-panel/in-work-sources.ts`, `src/renderer/project-panel/in-work-actions.ts`, `src/renderer/session/rail/marked-subagent.ts`, `test/unit/project-panel-in-work.test.tsx`, `test/unit/project-panel-in-work-sources.test.tsx` |
| The tab Context: the Instructions main lists and opens, the Claude memory | `src/renderer/project-panel/ContextTab.tsx`, `src/main/projects/instructions.ts`, `src/shared/ipc/project-instructions.ts`, `src/main/ipc/project-instructions.ts`, `test/unit/project-instructions.test.ts`, `test/unit/project-instructions-app.test.ts`, `test/unit/project-panel-context.test.tsx` |
| Drafts of the input fields, their attachments, the height of a field | `src/renderer/session/drafts.ts`, `src/renderer/session/draft-attachments.ts`, `src/renderer/session/growing-field.ts`, `src/shared/chat/line-ends.ts`, `src/renderer/session/type-into.ts` |
| A message not sent that waits beside its field | `src/renderer/session/ApartMessage.tsx` |
| Lines before a cache loss: the rules, the line over the field, the cache hooks, what the ledger gives | `src/renderer/session/cache-lines.ts`, `src/renderer/session/CacheLine.tsx`, `src/main/vendors/claude/options.ts` (`cacheHooks`), `src/main/usage/service.ts` (`cache`), `src/shared/ipc/ledger.ts` (`ledger.cache`) |
| Comments on quotes: the model and the agent's text, the store, the layer and the bubble | `src/shared/chat/quote-comments.ts`, `src/renderer/session/quote-store.ts`, `src/renderer/session/QuoteComments.tsx`, `src/renderer/session/QuoteCommentParts.tsx`, `src/renderer/session/QuotedPrompt.tsx`, `src/renderer/session/comment-image.ts` |
| Renderer store: the live events of each Session, the timers, the steps a Sequence view holds | `src/renderer/session/store.ts` |
| What an event makes of the state of a chat; the join of past and live events | `src/shared/chat/session-log.ts`, `src/shared/chat/past-and-live.ts` |
| A chat of a client that was away: the events heard since `agent.follow` and the reads of the file, each event once | `src/shared/chat/followed-chat.ts` (tests: `test/unit/followed-chat.test.ts`) |
| Cards; why Claude Code asks, in plain words | `src/renderer/session/PermissionCard.tsx`, `src/renderer/session/QuestionCard.tsx`, `src/shared/agent/permission-view.ts`; `src/main/vendors/claude/ask-reason.ts` |
| Polls: the round, the answer's text and its reading back; which messages are polls and their state; the poll in the chat; the skill a Codex Session called | `src/shared/polls/round.ts`, `src/shared/polls/answer.ts`, `src/shared/polls/text.ts`, `src/shared/polls/draft.ts` (what is filled in, shared with the iPhone); `src/shared/polls/read-polls.ts`, `src/renderer/polls/polls.ts`, `src/renderer/polls/poll-store.ts`; `src/renderer/polls/Poll.tsx`; for find `src/renderer/polls/poll-find.ts`, for a click in Needs you `src/renderer/polls/poll-jump.ts`; for the skill `src/main/vendors/codex/items.ts`, `src/main/vendors/codex/history.ts` |
| Items under the input field, found by glob | `src/renderer/session/composer/` |
| Masking in the input field: the shield, its menu, a masked piece's menu, the preview, the review sheet of a long paste; Send as is opened for the driver only | `src/renderer/session/composer/Masking.tsx`, `src/renderer/session/MaskingSheet.tsx`, `src/renderer/session/composer/masking-input.ts`, `src/main/agent/session/masking.ts`, `src/main/agent/session.ts`, `src/main/ipc/agent.ts` |
| Nodes | `src/renderer/canvas/nodes/SessionNode.tsx`, `src/renderer/canvas/nodes/OrchestratorNode.tsx`, `src/renderer/canvas/overlays/SessionNodes.tsx` |
| Autocompact settings | `src/renderer/settings/SessionsSection.tsx`, `src/shared/settings/app-settings.ts` |
| Notifications | `src/main/notify.ts`, `src/renderer/session/notification-target.ts` |

The modules of the Modes menu, of Auto-continue and of the countdown are on the
[Orchestrator modes](orchestrator-modes.md#modules) page.

**Data flow.** A window calls `agent.send`. The handler tells the input observers, checks the attachments and passes the
message to the Session, keeping the order of one Session's messages. The Session passes it to its Vendor's SessionHandle, or to
the queue during a turn. The driver of the Vendor turns its agent's messages into `AgentEvent`s, the shared schema that
transcript files are parsed into ([Vendors](vendors.md)). The
events go to every client on `agent.event` (a Linked machine may ask for [some Sessions only](link.md)), and the renderer store keeps the newest 5000 per Session. A Subagent's events
(its calls, their answers, its text) are not among them: each Subagent keeps its own newest 100, so Subagents push none of
the 5000 out. A list goes when the Subagent's task finishes or its tree says it ended (a live Codex Session sends no end of
a Subagent's own Subagent); an end in the tree older than the Subagent's last start is of a task before, and the list stays. Every list goes when the Session closes or stops with an error; the lists of 20 Subagents are kept at most, the
one that stepped longest ago going first. Its own Agent and Workflow calls and their answers are in both, for
the Subagent tree. An approval of Auto-approval All is not among the 5000 either: the store keeps the ids of the approved
calls beside them, for the marks. `queue`, `settings`,
`context` and `cache` events are not transcript rows: the store keeps only the latest of each, and a `cache` event only until
the next `result`. Streamed `delta` events wait for the next animation frame and are one update of the store per frame, or
after 100 ms in a window that draws no frame (a hidden one, which may run that timer up to a second late). The delta that opens
a Session's log is taken at once, and so is any other event of the Session, together with the deltas before it. A change of one Session's log wakes only the views that read that Session.

A Session that closed or stopped with an error keeps its log in the window while a view reads it. Of those no view reads, the
10 that ended last keep theirs (`KEEP_ENDED_LOGS`). One opened after that shows its transcript, as in a window that reloaded.
A log with what no transcript has stays, and takes no place of those 10: messages that wait in the queue, a last message no
turn of the agent began with (a new Session whose agent did not start), or only the reason a Session ended. An open Canvas
reads the logs of the Sessions on it for their Subagent trees, so theirs stay while it is open.

A side question goes by `agent.sideQuestion`, beside the messages: it takes no turn among them and is not told to the input
observers. The Claude driver sends the SDK's control request `side_question` (`askSideQuestion()` of the query, which the SDK
ships without a type), and its answer reaches the windows on `agent.sideAnswer`. It is no `AgentEvent`. It carries the
field's Masking choices, as `agent.send` does, and `Session.askAside` masks it by them.

**Main tests.**

- `test/contract/agent-session.test.ts`, `test/contract/agent-controls.test.ts`, `test/contract/agent-attachments.test.ts`: a
  Session over the fake agent.
- `test/contract/orchestrator.test.ts`, `test/contract/orchestrator-relaunch.test.ts`, `test/contract/node-sessions.test.ts`,
  `test/contract/permissions.test.ts`, `test/contract/permissions-background.test.ts` (the requests of background Subagents).
- `test/contract/project-of-folder.test.ts`, `test/contract/project-of-folder-places.test.ts`: the Project of a worktree
  outside the root, removed or replaced by another repository, and each place that asks for it.
- `test/unit/claude-permission-options.test.ts`: what Always allow remembers of each kind of tool, and what still asks; why
  Claude Code asks, in plain words or as it said it. `test/unit/permission-card.test.tsx`: the card, its line "Why it asks" too.
- `test/contract/sessions-vendor.test.ts`: the Vendor of a Node and of a Project, Claude Code on the fake agent and Codex on
  the fake app-server, and what the Vendor list of "New session" offers.
- `test/contract/codex-sessions-on-canvas.test.ts`: the Codex threads of a Project's root and worktrees on the fake
  app-server, the Windows path rule, the 30-second limit and the `claudeHome` answers; `test/e2e/codex-sessions-on-canvas.spec.ts`:
  a Codex Session from a terminal, its transcript and Resume with the question. `test/unit/codex-chat-follows.test.tsx`: its
  open transcript and Sequence, read again when the thread changed and only then.
- `test/unit/agent-queue.test.ts`, `test/unit/agent-options.test.ts`, `test/unit/resume-rule.test.ts`,
  `test/unit/session-process-exit.test.ts`.
- `test/contract/session-fork.test.ts`, `test/unit/session-fork.test.tsx`: Fork from here; `test/contract/session-fork-worker.test.ts`:
  its worker thread, one that dies or hangs, and the copy made from app.asar; `test/contract/session-fork-app.test.ts`: what the
  app's Node Sessions fork with; `test/contract/session-fork-masking.test.ts`: the masked values of
  the copy; `test/contract/main-thread-budget.test.ts` (`session-fork`): a transcript of 120 000 records.
- `test/unit/transcript-actions.test.tsx`: the icons under a message.
- `test/unit/move-to-background.test.tsx`, `test/contract/agent-move-to-background.test.ts`,
  `test/contract/move-to-background-sdk.test.ts`: Move to background; the last over the real SDK and a stand-in process.
- `test/unit/session-store.test.tsx`: the renderer store, its updates per frame and its readers per Session.
- `test/unit/agent-status.test.tsx`: the status line module and the window's clock; `test/unit/session-status-line.test.tsx`
  and `test/unit/session-node-product.test.tsx`: the line at the end of the Session view and on the Session Node.
- `test/unit/claude-events.test.ts`, `test/contract/agent-context-usage.test.ts`: the parts of the `context` event;
  `test/unit/context-meter.test.tsx`, `test/unit/context-map.test.tsx`: the meter and the Context Map.
- `test/e2e/session-view.spec.ts`, `test/e2e/session-controls.spec.ts`, `test/e2e/permissions.spec.ts`,
  `test/e2e/session-question.spec.ts`, `test/e2e/session-resume.spec.ts`, `test/e2e/own-sessions.spec.ts`,
  `test/e2e/orchestrator.spec.ts`, `test/e2e/chat-attachments.spec.ts`, `test/e2e/context-meter.spec.ts`.
- `test/contract/agent-side-question.test.ts`, `test/contract/side-question-sdk.test.ts`, `test/unit/side-question.test.ts`,
  `test/unit/session-side-question.test.tsx`: side questions; the second over the real SDK and a stand-in process.
- `test/unit/poll-round.test.ts`, `test/unit/poll-answer.test.ts`, `test/unit/poll-read.test.ts`, `test/unit/poll.test.tsx`,
  `test/unit/poll-store.test.tsx`, `test/unit/poll-in-transcript.test.tsx`, `test/unit/session-find.test.tsx`,
  `test/contract/polls-codex.test.ts`, `test/e2e/poll.spec.ts`, `test/e2e/linked-poll.spec.ts`, `test/e2e/codex-session.spec.ts` (a round of Codex): polls.
- `test/unit/quote-comments.test.ts`, `test/unit/quote-store.test.tsx`, `test/unit/quote-comments-ui.test.tsx`,
  `test/contract/agent-quote-comments.test.ts`, `test/e2e/quote-comments.spec.ts`: comments on quotes;
  `test/unit/session-comment-paths.test.tsx`: every way out of a Session and back with a comment not sent.
- `test/unit/finished-sessions.test.tsx`: the group "Finished" of the sidebar, and a new Session that opens at once.
- `test/unit/session-tabs.test.tsx`, `test/unit/session-picker.test.tsx`, `test/e2e/session-picker.spec.ts`: the row of tabs,
  what is saved of it, its keys, and "All Sessions".
- `test/unit/message-paste.test.tsx`: the line ends of a paste and of a draft, a paste put in as typed, ↑ and the values of Masking.
- `test/unit/message-drafts.test.tsx`, `test/unit/draft-attachments.test.tsx`, `test/contract/agent-draft-images.test.ts`:
  the draft of a field, its attachments and the copies of its images; the messages that came back into it and their order.
- `test/unit/interrupt-question.test.tsx`: the question before an Interrupt while agents or commands work in the background.
- `test/contract/session-close.test.ts`, `test/unit/session-node-drop.test.tsx`, `test/unit/orchestrator-node.test.tsx`: Close and
  "New Orchestrator Session" during a turn, with live background tasks and with messages in the queue, and the start that
  waits for a closed process. `test/contract/app-orchestrators-set-aside.test.ts`: that queue over a restart of worfy;
  `test/contract/masking-next-session.test.ts`: what Masking hides in it.
- `test/unit/claude-cache-hooks.test.ts`, `test/unit/message-input-cache-line.test.tsx`, `test/unit/pickers-captions.test.tsx`,
  `test/unit/continue-countdown.test.tsx`, `test/contract/sdk-compat.test.ts`, `test/contract/usage-service.test.ts`: the
  lines before a cache loss and the hooks they read.

## Subagent

### Behaviour

A Subagent is an agent a Session started with the Agent tool, or one agent of a workflow script. worfy finds them for any
Session, wherever it was started, and shows them in two places. The Subagents of a Codex Session come from Codex's own
threads, with no transcript to open. They show the same way, but their statuses are read from Codex, as
[Vendors](vendors.md) describes; the table of statuses and How it works below are Claude Code's.

**On the Canvas.** Each Subagent is a Node of 260 by 84 pixels to the right of its parent, and the Subagents it started are to
the right of it. It shows the name, type, model, status with the time it has run, and the first line of its final answer. A
reviewer's verdict shows as a chip: the first line of its answer that starts with VERIFIED or REJECTED, bold, a heading mark or a
backtick in front of the word included, a fenced code block left out. A sentence above that line is skipped, in the chip and in the first line shown; a word inside a
sentence or behind a label is no verdict. A parent's done and interrupted Subagents fold into one "N done" row under
the running ones. A click opens the row, and that choice is not saved. These Nodes are not saved in the Layout and cannot be
moved by hand. They move with the Session's Node. A Subagent's Node dragged onto a Ticket or an Epic frame binds it, and the
Node goes back to its place.

**In the Session view.** The rail (the tab Session of the Orchestrator's Project panel) lists them newest first, with a "Done (N)" group that adds " · N interrupted". The group's
open state is kept per Session in the window's memory. With none there, the block says "No Subagents yet". A click opens the
Subagent's transcript, read-only. Its header has the switch `Transcript | Sequence` too, and the window opens on the
Transcript; its Sequence is built from the Subagent's own records ([Transcripts and usage](transcripts-and-usage.md)).

**Status line.** While a Subagent of a Session that worfy runs is working, it says what it does now and how long this step has
taken: `Reading notes.md · 12 s`, then `· 6 min`. A tool is a verb with its main argument, a file by its name only, an
argument cut to 48 characters; between steps it reads `Thinking…`. The line takes the last line of its Node, in place of what
the Subagent was asked; a line of its own under its name in the rail; and the place of `running` on its row of the transcript.
Each is cut to its width, with the whole line in the tooltip. The Subagent's own steps make it: for Claude Code its tool calls in
the Session's stream, a background Subagent's too, after the turn ended; for Codex the commands, file changes and MCP calls
of its thread. When the Subagent ends, the line goes and everything looks as before. A Subagent of a Session worfy does not
hold (a terminal, Claude desktop) has no line. A Bash call of a Subagent that Claude Code reports as a task of its own is no
Subagent: it gets no line and no Subagent row of its own in the transcript.

**Steps.** While a Subagent of a Session that worfy runs is working, its row of the transcript opens by a click or by Enter and
Space into its latest steps, up to 10, live: each call with the time it began (`10:00:03`), what it does in the words of the
status line, and a mark of how it ended — a spinner while it runs, a check when done, a cross on an error, each named for a
screen reader. With none yet the row says "No steps yet". The row of an Agent call shows the call's input under the steps.
When the Subagent ends, the row is closed and looks and opens as before. A Session worfy does not hold has no steps to open:
its Subagent's own transcript, opened from the rail, shows them. A Codex Subagent has a
row of its own, with the same line and steps; the call that started it, when Codex shows one, stays a plain tool row.

**Status.**

| Status | When |
| ------ | ---- |
| `running` | No end is known and the Session runs |
| `done` | A task-notification or its workflow journal reports completion, a synchronous call returned, or the file's last answer ended the turn |
| `error` | A failed end or call, stopped by the user, or cut off when the Session's process or its workflow run ended |
| `interrupted` | No end is known, and the Session's running process started after its last record |

A Subagent without an end stays `running` however long its file has not changed, while its Session runs. Once its
`agent-<agentId>.jsonl` has not changed for 10 minutes, it gets the mark `quiet 21 min` next to `running 52m 00s`: on its
Node the mark starts the last line, before what the Subagent was asked; in the rail it takes a line of its own under the
name. The status chip keeps only the status and the time, so the name stays readable. The quiet time counts from the later of the file's modification time and its last record's
time, and the mark goes when the file changes or the Subagent ends. A Subagent of a Codex Session has no file and gets no
mark, nor does one known only by its call. The tooltip of
`interrupted` says that the process restarted after the agent's last record: "it was stopped from outside, not by a failure".
Elapsed time reads `45s`, `6m 05s`, `1h 02m`.

**Workflow scripts.** A run of a workflow script is an entry of type `workflow`, named by the script, with its agents under
it. A run resumed under the same id is shown once, by its latest call.

**Hide.** "Hide" on an entry hides it, whatever its status. Its children take its place. "Hide finished" hides everything that
has ended, and "Show hidden Subagents (N)" brings a Session's entries back. When worfy cannot do either, a toast says why, until the same is done after all. The rail says "Every Subagent is hidden" when
nothing is left. Hidden entries survive a restart, up to the latest 20 000 per Session.

#### On a Linked machine

The answer has to fit one link message. When it does not, the texts of results and answers are cut, first to 1000 characters,
then to 200, then to the summary line, and the answer says that it was truncated. With read-only access, Hide does not show.
The status lines are not in that answer: the Linked machine gets the Session's events, masked ([Masking](masking.md)), and
draws the same lines from them, from the next step after it connected.

### How it works

- **Several sources, one tree.** The Session's events and the files of its `subagents/` folder may each lack what the other has.
  So one record gathers both, joined by agent id or tool call id. A background Bash task also sends notifications, so only
  records with an Agent call, files or a Subagent type stay.
- **A closed Session ends its Subagents.** Its process is gone, so a Subagent without an end was cut off
  ([ADR-0031](../adr/0031-closed-session-ends-its-subagents.md)).
- **`interrupted` tells a restart from a failure.** The start time of the running process is compared with the Subagent's last
  record ([ADR-0085](../adr/0085-interrupted-subagents.md)). When whether a process runs cannot be told, the Session does not
  count as closed.
- **Workflow agents** take their label and their end from the run's `journal.jsonl`
  ([ADR-0035](../adr/0035-workflow-script-subagents-in-tree.md)).
- **Quiet is a mark, not a status.** A file that stands still says nothing certain about the Subagent, so it stays `running`
  and only gets `quiet N min`. The threshold is the 10 minutes after which a Session's turn counts as quiet
  (`QUIET_MARK_MS` in `src/shared/agent/quiet.ts`).
- **A tree keeps clear of the Nodes.** On the Canvas it shifts, right and down only, to the nearest place 24 px off the
  Layout's Nodes and off the trees of the Sessions before its own. A change too far off to matter to a tree leaves it where it
  is without a search, so moving one Node does not place every tree again.
- **The status line comes from the live events, not the files.** A Claude Code Subagent's steps carry the id of its Agent call
  (`parentToolUseId`), in the foreground and the background alike; a file is read every few seconds and would lag. A Codex
  Subagent's items come on the Session's own connection with its thread's id, and the Codex driver gives its commands, file
  changes and MCP calls out as calls under that id. One module (`src/shared/chat/agent-status.ts`) turns the events into
  lines, one event at a time, and the window's one clock moves their time. The line shows only while the tree says the
  Subagent runs, so a step that never got its answer does not outlive it.

### Implementation

| What | Where |
| ---- | ----- |
| Signals, the tree and the quiet mark (pure) | `src/shared/transcript/subagents.ts` |
| Reading files, incrementally, in the worker thread of the transcript index | `src/main/usage/transcript-index/agents.ts` |
| Asking for them, whether the Session runs | `src/main/claude-home/subagents.ts` |
| Hidden entries, `hidden-subagents.json` in the Project's data folder | `src/main/claude-home/hidden-subagents.ts` |
| The answer for a Linked machine | `src/main/ipc/claude-home.ts` |
| When it is read again and sent | `src/main/push/scheduler.ts`, `src/main/push/transcripts.ts`, `src/main/usage/transcript-index/changes.ts` |
| The renderer's subscriptions | `src/renderer/push.ts` |
| Renderer state, fold, labels | `src/renderer/claude-home/subagents.ts` |
| The status line of a working Subagent | `src/shared/chat/agent-status.ts`, `src/renderer/session/SubagentStatusLine.tsx`, `src/renderer/claude-home/subagents.ts` (`useSubagentLine`), `src/main/vendors/codex/items.ts` (`follow`) |
| The steps of a working Subagent | `src/shared/chat/session-log.ts` (`steps`), `src/renderer/session/store.ts` (`holdSubagentSteps`), `src/shared/chat/fold.ts` (`subagentSteps`), `src/renderer/session/Transcript.tsx` |
| The calls Auto-approval All let through | `src/shared/chat/approved-calls.ts`, `src/shared/chat/session-log.ts` (`approved`) |
| Rail | `src/renderer/session/rail/SubagentsRail.tsx` |
| Canvas | `src/renderer/canvas/sources/subagents.ts`, `src/renderer/canvas/nodes/SubagentNode.tsx` |

**Data flow.** A view of the Session on screen subscribes by `claudeHome.watchSubagents` and asks for nothing more: main's push
scheduler (`src/main/push/scheduler.ts`) reads the answer again when the transcript index tells of a changed file of the Session
or of its Subagents, at most once a second per Session, and sends `claudeHome.subagentsPushed` only when the answer changed. A
change shows within 1 second; one that came while the answer was being read or had just been sent shows 1 second after that.
Because an event of the file system may be lost, the answer is also read afresh 30 seconds after the last such read, 5 minutes
for a Session at rest (nothing written for 10 minutes, or no transcript found three times; no process of it known). Windows that
show one Session share the reads. A Linked machine is sent one answer at a time: the next one leaves when the last is out of the
connection, and it is the latest, so a slow connection skips answers and keeps no queue of them. An answer over the 16 MB a connection
carries is an error of that Session alone. Before a Linked machine is given an answer read earlier its access is checked again. A
Linked machine with a worfy that does not push is asked every 5 seconds while a Subagent runs; one that cannot be reached, after 5,
10, 20 and 40 seconds and then every minute. `SubagentReader` asks the worker
thread of the transcript index, which keeps a cursor in each file and reads only what was appended since, and only for a file
the file system's events say changed; it notes when each Subagent file last changed. An answer with nothing changed comes back
as the one the main process already has, so the main process lists, states and reads no Subagent file. An answer nobody asked
about for 15 minutes is let go, and the next question reads it whole. `SubagentReader` adds
`session-closed` when the Session's process is gone, and `buildSubagentTree` makes the tree. For a Linked machine, a computer or a
phone, the texts are masked first ([Masking](masking.md)), a few milliseconds of work at a time, so the windows of this Machine go on
while a Session of thousands of Subagents is masked. The answer leaves when all of it is masked.

**Main tests.** `test/unit/subagents.test.ts`, `test/contract/claude-home-subagents.test.ts`,
`test/contract/claude-home-subagents-link.test.ts`, `test/unit/subagent-trees.test.tsx`, `test/unit/subagent-nodes.test.tsx`,
`test/unit/subagent-tree-places.test.tsx` (their places on the Canvas), `test/unit/push-scheduler.test.ts`,
`test/unit/pushed-channel.test.tsx`, `test/contract/push-channels.test.ts`, `test/contract/main-thread-budget.test.ts` (a long
Session for a window and for a Linked machine), `test/e2e/subagent-tree.spec.ts`. The status
line and the steps of a working Subagent: `test/unit/subagent-nodes.test.tsx`
(its Node, the rail, its row of the transcript), `test/unit/subagent-steps.test.tsx`, `test/unit/codex-items.test.ts` and
`test/contract/codex-session.test.ts` (the steps of a Codex Subagent's thread).

