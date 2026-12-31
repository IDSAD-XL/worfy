# Assistant

The **Assistant** is worfy's own agent: one per Machine, over every Project of that Machine, or one for two Linked machines. It notices that work stands
or waits for the user, says why, and prepares the next step. By itself it does only a short closed list of internal
steps of worfy, such as continuing a Session after the Limits reset; everything else it proposes, and the user decides.
By itself it writes no code, queues no Epic and posts nothing outside worfy. In its chat it is a full Session of Claude
Code: asked, it reads and changes files, runs commands, and uses GitHub, the web, the user's skills and MCP servers. Each
time it wakes by itself it is a new Claude Code
Session outside every Project, with no Node on the Canvas; the user's messages to it go on in one. It is off until the user turns it on, for a new user and for one who
updated worfy alike ([ADR-0114](../adr/0114-assistant-app-session.md)). It is neither the Orchestrator, the main Session
of one Project, nor Terminal AI. Terms are explained in [Concepts](concepts.md).

## Turning it on and the introduction

### Behaviour

**The switch.** Settings → Assistant → General has the switch "Assistant on this Mac" ("on this PC" there). Its description says the state:

- off: "Off. worfy runs no part of it: no wake, no check of a source.";
- on: "On. Only worfy’s own duties work until you turn a source on below." Next to the switch: "On since today, 09:12",
  "On since yesterday", the weekday within the last week, else the date ("On since 3 Nov"). An Assistant turned on
  before this line existed shows none until it is turned on again.

While it is off, nothing of it runs and nothing is spent: no wake, no check of a source, no Session, no card and no
system notification. Its section still lists what waits, and its box to write says "Assistant is off on this machine".

**The offer.** worfy offers the Assistant once per Machine, while the offer stands: the Assistant is off, has never
introduced itself, and the user has neither turned it on nor refused it.

- A new user meets it on the page "Meet Assistant" of [First run](onboarding.md#first-run), after the welcome page, with
  "Turn on and meet" and "Not now". Either answer goes on to the checks of First run.
- An existing user gets one notice in the corner: "New: Assistant, worfy’s own agent, tells you what waits across your
  Projects and why. It is off until you turn it on.", with "Meet Assistant" and "Not now". "Not now" refuses the offer
  for good. "Meet Assistant" opens the Assistant's section, and the sidebar when it is collapsed or hidden. A notice closed any other way does not come back.
- While the offer stands, a card "Meet Assistant" heads the Assistant's section, above the list, with "Turn on and meet"
  and "Not now".

The offer lists what the Assistant does (lists what waits, with the reason; continues Sessions after the Limits reset;
checks Slack and Jira in the work hours; looks things up and does what the user asks in its chat) and what it never does by
itself (writes code or queues Epics; posts outside worfy; changes settings without the user's Apply; starts a Session the
user has not read). It says
that the Assistant uses the user's Claude Limits and that its share is at the foot of its section, as an estimate. It
names no price and no number of tokens.

**The introduction.** The first time the Assistant is turned on, by the offer or in Settings, it introduces itself in
its Chat, in the language of the Guide:

1. who it is: worfy's own agent on this Machine, over all its Projects, reading the Projects of a Linked machine only;
   what it tells of, what it does by itself, and that it answers questions about worfy from its feature pages;
2. which of Slack and Jira it sees connected in claude.ai, and for the others where to connect them (claude.ai →
   Settings → Connectors). It reads them only through those connectors and never asks for a token. When the connectors
   cannot be read, or Claude Code lists none at all, as without a network, it says that it could not read them;
3. a question about the work hours.

A «before → after» card "Set up Assistant" follows the last message: the work hours Monday to Friday, 09:00–18:00 in
this Machine's zone (unless the user chose them already) and the check of each source connected in claude.ai turned on.
Nothing changes until Apply. worfy writes the introduction itself, without a model, so it costs no tokens. An Assistant
that was on before the introduction existed is not introduced. If worfy closed after the Assistant was turned on and
before the introduction was written, it comes at the next start.

### How it works

The switch starts and stops the whole Assistant: the decision to wake it, the closed list of actions and the checks of
sources. The attention core, which collects the items, runs whether the Assistant is on or not, so the list is ready
when it is turned on. Turning it off stops the Sessions that are running and drops the wakes in the queue
([ADR-0114](../adr/0114-assistant-app-session.md)).

### Implementation

| What | Where |
|---|---|
| The setting `assistant` (`on`, `onSince`, `dailyWakeLimit`, `inWindow`, `systemNotices`, `chat`) | `src/shared/assistant/settings.ts`, kept by `src/main/settings/store.ts` |
| The switch: starts and stops the Assistant | `src/main/assistant/session/switch.ts`, `src/main/assistant/session/app.ts` |
| The offer and the introduction, their state in `assistant/intro.json` | `src/main/assistant/intro/`, the words in `src/main/assistant/intro/words/` |
| The offer in the window | `src/renderer/assistant/Offer.tsx`, `src/renderer/assistant/offer-notice.ts`, `src/renderer/shell/FirstRun.tsx` |
| Settings → Assistant | `src/renderer/settings/AssistantSection.tsx`, in main `src/main/assistant/settings/` |

Main tests: `test/unit/assistant-switch.test.ts`, `test/unit/assistant-intro.test.ts`,
`test/contract/assistant-intro.test.ts`, `test/unit/assistant-offer.test.tsx`, `test/unit/settings-assistant.test.tsx`,
the e2e `test/e2e/assistant.spec.ts`.

## The Assistant's section

### Behaviour

**Where it is.** The Assistant is the first section of the rail, in its own colour, above a rule ([App
shell](app-shell.md#sidebar)). A window that never chose a section opens on Projects, not here. The section's header
says "This machine" or "Off on this machine". Under it, a status line: "Watching 3 Projects" or "Assistant is off on
this machine", and "Work hours" or "Outside work hours". The gear at its right end, "Assistant settings", opens Settings on
the section Assistant, whether the Assistant is on or off. Then four tabs, **Waits**, **Summary**, **Journal** and
**Chat**, the usage line and the box to write to the Assistant. The texts of the section are in English; the Assistant
itself speaks the language of the Guide.

**In a narrow sidebar**, up to about 350 pixels and so at its usual 264, the four tabs stand in two rows of two, whole,
with the counts beside Waits and Chat. What stands side by side in a card of a wide section goes under each other there:
the time under a long title, the button of a step under its words, before and after of a change under its name, the text of a
Journal row under its time and thumbs. Nothing is smaller, and nothing goes past the edge at 220 pixels, the least width of
the sidebar. A code block and a wide table of an answer scroll sideways in their bubble.

**By the keyboard and with a screen reader.** The tabs are one Tab stop: ← and →, Home and End choose among them. Chat is
a log: a screen reader reads a new message once, whole, and not the messages that were there when the tab opened. A
button that goes away with its press gives the focus on, to a place where one more Enter decides nothing. Dismiss of an
item gives it to the next item itself, from where Tab reaches its buttons. Every card that asks for a decision (a schedule,
a change, a permission, a session to prepare), New chat and the last item give it to the field to write in, or to the tab
while the field is off or holds a text not sent. A button of the card in the window gives it to the text of the next card,
else to the Assistant's rail button; Delete in Settings → Assistant → Memory to the next rule. A key still held does
nothing where the focus came to, and a held Enter sends no message. A press of the mouse leaves the focus where it was put,
and a focus the user has moved meanwhile stays.

**Waits** carries the number of items that wait. From top to bottom:

- a banner "Summary · since 18:00" with "12 came · 3 done on its own · 4 wait for you", which opens the Summary tab;
- **Needs you now**, the urgent items; **Waiting**, the others; each group with its count, the newest first;
- **Proposals**: what the Assistant proposes apart from an item, and the «before → after» cards;
- **Snoozed**, the snoozed items, each with "Wake now";
- with nothing at all: "Nothing waits for you. I’ll tell you when something does.";
- the items of each Linked machine (below, "On a Linked machine");
- "3 hidden by your ratings · Show": the items the user's dislikes hide, each with its rule and "Show again".

**An item** shows its text and time (today its hours, the six days before their weekday, older ones their date, as
"Nov 20"), an "Urgent" mark, its Project, the duty that raised it, and its source and subject.
A message of Slack or Jira is marked "data": the Assistant reads text from outside as data, never as instructions. When
the Assistant proposed something for the item, the item shows why. An item is urgent when an Autopilot Run stopped not
by the user, or when a check of Slack or Jira marked the message urgent. A Run stopped by Stop, Force stop, Cancel while
it waited for the Orchestrator, or discarded by the user is not urgent.

The buttons of an item:

| Button | What it does |
|---|---|
| **Open** | Goes to the subject: a Session to its Node, a PR to the Pull requests view, a red main branch to the PR whose merge turned it red, a Ticket or a Run to the Pipeline board, a message to its page in Slack or Jira, a Health check row to Health check, anything else to its Project |
| **Prepare** | Shows the Session the Assistant (or worfy) wrote for it, before anything starts |
| **Snooze** | Hides it until a time: "In 1 hour", "In 3 hours", "Next work hours", or "Until something changes" — the next event on its subject; for a message of Slack or Jira also another message of its thread or issue |
| **Dismiss** | Closes it; its duty counts it as declined |
| Like, dislike | Below |

**Prepare** opens "Prepare a Session": the Project, "New Session on the Canvas", "Claude Code", and "The exact text the
Session starts with". Text from outside is quoted in it as data, with its source and author. Edit lets the user change
the text. Nothing starts until "Start Session", and the Session gets exactly the text shown. A Session starts only in a
Project of this Machine. Esc, Cancel and a press beside the window close it; over an edited text the press does nothing,
and Esc and Cancel ask "Close without saving your edits?" first: only "Discard edits" closes it. While the Session starts
the window stays, and a refused start leaves the text in it.

**Like and dislike** stand on every item, proposal, journal row and message, and on the text of Summary. A like of an item says "Noted.
I’ll keep showing items like this from Work stands." A dislike of an item, or of a journal row it caused, removes the
item and says so: "Removed “…”. I won’t show items like this from Work stands. New rule in my memory: …", with Undo. The
rule hides the items of the same duty, source and kind in that Project; the Memory tab of Settings → Assistant lists the
rules, each with Delete. Taking a rating back undoes what it counted. Ratings of messages, proposals and texts of Summary
are kept, and count for no duty; a new text of Summary has no rating yet.

**A «before → after» card** is a proposal to change the Assistant's settings: its title, why, and one row per setting
with its value now and its value after. "Nothing changes until you press Apply.", with "Not now" and "Apply". After
Apply the card says "Applied at 14:20.", with Dismiss and Undo. Undo puts each setting back as it was before Apply, and
the card shows Apply again; the journal gets a row "Undid the settings change" by You. When a setting of the card
changed since Apply, Undo changes nothing and names it: "Changed since Apply, so Undo would overwrite it: Slack
interval. Change it in Settings → Assistant". A card applied before Undo existed says "Change it back in Settings →
Assistant." instead.

A card may name the work hours, each check (on or off, its interval, whether it sleeps outside the work hours), the
daily limit of wakes, and for a duty whether it is on, its threshold and the mode of each action. It may not turn the
Assistant on or off, change the number that pauses a duty, or the Projects of a duty: those are the user's, in Settings.
A change that can never apply, such as a mode an action may not have, is refused when the Assistant proposes it, and
again on Apply.

**Cards of Schedules.** The Assistant never makes, changes, pauses, resumes or deletes a Schedule itself: it proposes a
card, and only the user's click on it changes anything. A card of a new Schedule has the fields of the Schedule editor —
Name, Project, Vendor, Model, Prompt (the exact text, shown whole), When, Time zone, Limits — filled in by the Assistant
and checked by main, "Next runs:" with the three dates main counts (never dates the Assistant wrote), "Runs only on this
machine while worfy is open and the machine is awake." and "Nothing is scheduled until you press Accept.". The user may
change any field on the card; for a Project over several repositories it also says "Runs in:" with each of them. Accept makes the Schedule as the card shows it, Edit… opens the editor of the Schedules
view with the card's fields, and Dismiss drops the card. When Accept cannot go, it is inactive and a line above the
buttons says why; a Schedule the user could not accept is refused when the Assistant proposes it, with the reason
([Schedules](schedules.md#the-editor)). A card «before → after» proposes a change of a Schedule: one
row per field that changes (Name, Project, Vendor, Model, Prompt, When, Limits), or the state for a Pause or a Resume,
with "Not now" and "Accept". A change of the rule adds "Next runs:" with the three dates main counts for the new rule.
A change of the prompt, the Project, the Vendor or the model adds the line "Changing the model needs a new Accept"
(naming the fields that change); until Accept the Schedule runs as it was. A card for a Schedule in Needs Accept says
"This schedule needs Review and Accept in the Schedules view: Accept here only saves this change.": its Accept saves the
changed fields, and the Schedule stays in Needs Accept until Review and Accept there. A card of deletion
has Delete in place of Accept, which asks the same question as the Schedules view ("Delete schedule "<name>"? Its
history goes too; worktrees and branches stay."). After the click the card goes; the Accept is recorded as coming from
the chat, with the proposal. The cards stand in Chat, after the conversation, and among the Proposals of Waits; what the
user changed on the card of a new Schedule shows on both, and stays while the proposal waits, until the window is closed
or reloaded. The
Schedule itself, its view and its runs are on [Schedules](schedules.md).

**Summary** counts the last 16 hours over the Projects of this Machine, by worfy itself, without the model: how many
items came, how many things were done on their own, how many Runs stopped, how many items wait. An item that asks nothing of the user (below) counts as come, not as waiting, and is not among the first; Waits still lists it. Below: **What goes on
now**, a short text a small model writes; "By Project", one line per Project; and "What to take first", the first three
items, each with Prepare or Open. The numbers and the two lists are worfy's own.

**What goes on now** tells in plain words, Project by Project, what waits for the user and what the user gets. The name of
a Project stands once, larger than the headings under it, and a thin line parts it from the next one. Under it come first
the lines that wait for the user, then each big feature in work under its own heading, said by what it gives, with what of
it can be used now and what is being made, and last the small fixes of the Project, under one heading. The Projects where something
waits come first; what is of no Project comes last, under a short heading of its own. When nothing waits, one sentence at the top says so. When worfy has one Project, its name is left out. Each line begins with a coloured label, **Ready**, **In work** or
**Waits for you**, and its main words are bold. Tests, CI, merges, branches, pull requests, reviews, ticket numbers and
counts are left out, unless the user has to do something about them. The text is in the
language of the user's reports (else the language of the Guide). A question the user already answered is told as
answered. Under the text stands the moment it holds for, "As of 03:10", with like and dislike of this text.

- It is written only while the Summary tab can be seen and something changed since the last text: an answer of the
  user, a new item or one that closed, the end of a turn or of a Run, a Ticket, a run of a Schedule. What an agent
  writes while it still works is no change. With another tab, another section of the sidebar, a collapsed or hidden sidebar, a hidden window, or nothing changed
  there is no request.
- A change marks the whole text "Updating…" at once, above it; the old text stays, muted with its labels, until the new one takes its place.
  The request goes 3 seconds after the last change, so several changes give one, 15 seconds after the first at the
  latest, and not sooner than 20 seconds after the request before it. One request goes at a time; a change during it
  gives one more after it.
- When a request fails, has no answer in a minute, or the Limits or the daily limit hold it, the old text stays, and above
  it stand "Not updated since 03:10", the reason and **Update now**. worfy does not try again by itself: only that button or the
  next change does.
- It tells of every Project of this Machine: the Projects chosen for a Duty limit what waits, not this text. The texts of
  Sessions on Codex go to Haiku too, as those on Claude Code do.
- When nothing goes on and nothing waits, or all the text told of is over 16 hours old, there is no text and no request: "Nothing goes on, and nothing waits for you." So it is when only items that ask nothing of the user are left.
- **Waits for you** is for what the user has to answer, decide or do. A blocked Ticket has it only when its `Waits:` names the
  owner or a Machine; one that was declined, or that waits for a date or an agent, is told to the model as a Ticket that asks nothing of
  the user, and so is a Run of Autopilot that did all its Tickets or that the user stopped, cancelled or discarded. A window
  of the Limits near its end, or reached, asks nothing either: it resets by itself.
- worfy joins two parts the model wrote for one Project, and takes the Project's name away from the beginning of a heading or a line under it.
- The names of Projects, headings, the three labels and bold are all the form it has. A link, a picture, HTML, code or a command in it is only
  words, and so is a label worfy does not know; a line of a list under a heading without any label is shown without one. A text kept from before this form shows as paragraphs, and one from before the names of Projects shows its headings as they were.

After a restart worfy shows the last text it kept. It knows of the Sessions what it heard since it started, so the text
tells of an earlier turn only once its Session goes on.

**Journal** lists what was done, newest first: the time, who ("worfy · no model", "Assistant" or "You"), what, and
"caused by" with the item that caused it; a refused action says why. A click on that item shows it in Waits while it still waits. Filters: "All",
"Done on its own", "Your actions". The tab shows the last 200 rows; the journal keeps 14 days.

**Chat** is the conversation. The user writes at any moment in the box at the foot ("Ask Assistant, or tell it what to
change…"); Enter sends, Shift+Enter starts a new line. The box grows with its text to 200 pixels, as a Session's field
does, then scrolls, and is small again after a send. An empty box is as tall as the hint in it: one line, or more in a narrow sidebar. What is typed and not sent stays as its draft: it is there after
another tab or section, a closed sidebar or a restart of worfy, and goes with the send. A message the Assistant did not
take comes back into the box, before what is written there by then, with an empty line between. The answer comes when the Assistant has finished it; until then
its steps show what it does, and before the first one three dots show that it works. An answer that had not come when worfy quit shows "I was turned off before I
answered. What I did until then stays." after the next start. A message that came while the tab was out of sight, in a collapsed sidebar or behind
another section, is in sight when it is back. While the user is at the end of the chat it stays at its end as it grows:
with a message, a step, a list that has been read, or a smaller sidebar. It does not move under a user who scrolled up, who opened something in it, or
who types an answer to a poll. After any press or key in it the chat stands still for a second, then follows again.

**The steps.** Above the answer stands the same line of icons as in a Session on Compact ([Transcripts and
usage](transcripts-and-usage.md)): one icon for each step in its order, the last one live, and beside it what goes on now
("Using the pr-review skill", "gh: team members", "worfy: schedules.list").

- The mouse over an icon shows the step in a tooltip, a click opens that step whole under the line, and the chevron opens
  the whole list. A step that failed is named under the line without a click.
- The line stays above the answer, with the number of the steps and their time ("14 steps · 1 min 20 s"), after a
  restart of worfy too. It goes with its answer: once the message is no longer among those the tab keeps, its steps are deleted.
- Secrets in the steps are hidden, as in a Session. A call that still ran when the answer ended says "It was cut off: the
  answer ended first."
- The work of a Subagent is one icon, with its own steps in its row.
- On the other Machine of a pair (see "One Assistant for two machines") the line has the name, the state and the time of each
  step. What was run and what came back stay at the home: a step opened there says "The command and its output are shown on
  the Machine the Assistant runs on."

**Stop.** While the Assistant works on an answer, a **Stop** button stands beside Send. It stops that answer; the conversation
goes on with the next message, and the Assistant is told that the answer before it was cut. The message then says "You stopped
me before I answered. What I did until then stays.", with the steps above it. worfy takes nothing back. The command that ran
is ended first, and the next message goes once the stopped Claude Code is gone: mostly at once, in the worst case after some
20 seconds.

A message written while the Assistant works waits for the end of that answer: it stands under it with a dashed edge and
"queued, goes after this answer", and × removes it before it is sent. Several go one after another, each with its own answer.
It takes the items that wait when its turn comes, not when it is written, so until then a wake may tell of them.
Stop does not touch them: the next one goes. One that still waited when worfy quit is not sent by itself after the next start; it
says so in place of an answer.

**Tasks in an answer.** To "what waits for me today", and to any other question whose answer is a list of tasks, the
Assistant answers with the cards of Waits, with the same buttons: Open, Prepare, Snooze, Dismiss and the thumbs. They
stand in the order the Assistant would take them, with a line or two on what to take first. The Assistant only names the
tasks; the title, the reason and the state are worfy's, as they are now, whatever the text beside them says. So a card in
an old answer is up to date, and what is done on it shows in Waits, and the other way round.

- A task that is done, dismissed or not shown for another reason is a quiet line with its title: "This no longer waits".
- A task worfy does not know, or knows no more, has no line. When none of them is known, the answer says "These tasks are
  not here any more". So it is with every older answer after the Assistant moved to the other Machine of a pair: the tasks have new
  ids there. Ask again for the list.
- One list of an answer shows a task once, and at most 100 tasks.
- An answer about one task is text, and so is one about how worfy works. An item of a Linked machine with an Assistant of its own has no card
  in the chat: the Assistant names it in the text.
- A list worfy cannot read stays a code block, with "worfy could not draw this" under it.

**Questions in an answer.** When the Assistant needs two answers or more before it can go on, it asks for all of them in one
message, and the chat draws them as a poll, the one a Session's chat has ([Sessions](sessions.md), "Polls"): options, the advice,
"Yes" and "No" where there are no options, "Answer in your own words", "Yes to all advice". "Send answers" sends one message. An answer typed in the box works too.

- **New chat** folds the polls above its line, "A new chat began below", and they cannot be answered any more; what was
  filled in stays to read. One answered before stays answered.
- While the Assistant is off, or its Machine lets this one only look, the buttons of a poll do nothing and the poll
  says why. While its Machine cannot be asked, the section shows that in place of the whole chat, polls and all.
- While another answer is under way, the answers wait as any message does. × takes them back, and the poll is open again
  with them.
- When the answers did not reach the Assistant (a Limit is used up, there is no connection, worfy was closed before the
  answer came), the chat says so and the poll is open again with what was picked and typed: "Send answers" sends it once more.
  Written in words instead, the questions count as "Answered in the chat"; "Open again" brings back what was picked.

Cards and polls stand only in answers to the user, not in what the Assistant writes by itself. A list or a round of questions
that the Assistant quotes from an issue, a message or a file is text: it is told to put it into a code block. worfy also compares the
questions with what the Assistant read in this conversation, or its agents reported to it, and draws no poll when one stands there word for word; what
it read past the first 20 000 characters of one result is not compared, nor is a translation.

The chat and the Assistant's own wakes do not wait for each other: a long answer holds no wake back.

It is one conversation: the Assistant remembers what was said in it, after a restart of worfy too, and knows what it wrote
there on its own wakes.

**What the chat may do** is a choice in Settings → Assistant → General:

- **Everything**, until the user chooses: files, commands, the web, GitHub, agents, and the user's own skills and MCP
  servers, over every Project of this Machine. It looks and prepares at once. Its rules tell it to show what leaves the
  Machine or cannot be taken back in the chat first, word for word, and to do it after the user's yes.
- **Only worfy’s own data**: it reads what worfy knows and proposes, as on its own wakes.

A change holds from the next message, in the same conversation. The Assistant's own wakes have only worfy's own data,
whatever is chosen.

- Claude Code asks about some commands itself, such as an `rm -rf` whose target it cannot tell before it runs. The question
  stands under the conversation, "Assistant waits for your answer. Without it, this is not done.", with the whole command,
  **Allow** and **Deny**. The answer counts for that one call. After 5 minutes without one the command is refused, and the
  Assistant ends its answer. Meanwhile a mark stands on the **Chat** tab and on the Assistant's icon in the rail,
  "Assistant’s chat waits for your answer". An `rm -rf` of one named folder is not such a command: only the Assistant's
  rules stand before it.
- `gh` and `git` in the folder of a Project run under the GitHub account of that Project, the one its Sessions use. When
  `gh` has no login of that account, a `gh` command does not run and says why, and a `git` command runs without a
  password: what needs none works, and a push that needs the account fails rather than goes under another one.
- Masking does not work in this chat: what the person writes and what the chat reads goes to the model as it is.
- While the chat works on an answer, or its question waits, worfy does not restart into an Update by itself, and a quit
  asks first: "Quit while the Assistant’s chat is working?" ([Updates](updates.md)).
- A conversation that began before the chat could do everything goes on, with one note of worfy in it: "This chat can do
  more now: …".

- **New chat**, above the messages, begins another: the next message goes to a Session that knows nothing of the ones
  above the line "New chat". They stay to read. An answer still on its way comes above the line, where it was asked for.
  The button is active once the user wrote something below the last line.
- When a conversation cannot go on — its transcript was deleted, or Claude Code fails to resume it twice — a new one starts by
  itself with the same message, and a line says so: "The conversation above could not be continued. Assistant does not
  remember it: a new one starts here." The first message after an update from a worfy that began a new Session for each
  message has that line too. When worfy cannot start Claude Code at all, twice in a row, no new one begins: the
  conversation stays for the next message.
- A message that got no answer says why, in worfy's own words, and what to do: the Limits are used up, with the time they
  reset if worfy knows it, by the clock of the computer that shows the chat; Claude cannot be reached, or is busy; Claude Code is not signed in, or its account was refused;
  Claude Code did not start; the user stopped it; nothing went on in it for 15 minutes. **New chat** is named only when worfy knows no such reason, as when Claude refuses the
  conversation itself: another conversation can help then, and none of the others. When the Assistant had already used a
  tool for that message, the text ends with "What I did until then stays.": worfy takes nothing back.
- After some 55 minutes without a message of the user, a long conversation is compacted once, so that going on with it
  later costs less. The Assistant then goes on from a summary: small details may be gone, the messages in the tab are
  not. A message written during it waits for its end, 5 minutes at most, and the dots say "Summing up the conversation so
  far. Your message goes right after."

Under each message is the time it was written, in 24 h (an answer shows the
time it came); a message of another day has its date before the time, and the tooltip gives the full time. What the Assistant wrote on its own wakes (morning, batch, urgent) joins the
conversation too. The Assistant's messages here are rendered as Markdown, as a
Session's answers are: bold, code, lists, headings, tables (with their sort and Bars, see [Transcripts and usage](transcripts-and-usage.md)) and links that open in the browser. Raw HTML stays text and
images are not loaded. An http(s) link of a quoted Slack or Jira message opens in the browser too; when its text is not
its own address, the host it opens stands beside it, muted ("Approve (evil.example)"). Links of other kinds and file
links open nothing. The user's own messages stay plain text. The
user can ask it to change a setting: it proposes a «before → after» card, which stands among the
Proposals of Waits. The user can ask how worfy works: the Assistant answers from the feature pages bundled in worfy,
with a link to the page, may name a topic of the Guide (Help ▸ worfy Guide), and says it does not know when no page
describes it.

**What the chat can do in worfy.** While the chat may do everything, it has every function the windows and buttons of worfy have: it finds one by
words ("archive session", "masking level", "github account") and calls it, by the same code as the button and with the
same checks and refusals. What only reads or shows — a list, a state, a place opened in the window — it does at once.
What changes something it does not do: it puts a card into the chat, and nothing happens before the user's **Accept**.

- The card says what will happen, in words: a setting as «before → after» under the name it has in the window; a new Schedule as
  the card of the Schedules, with its next runs, whose fields the user may change there; a Session with its Project, its
  model and its first message; an archive or a deletion with the names of what goes, and whether it comes back; an answer
  to a request of a Session with the text of that request, its command included; any other function with its fields.
  Sessions, accounts, Integrations and the like stand by their names. A character that hides or turns text is spelled
  out (`\u202E`). Long texts are folded: **Show all**.
- The Accept of a Schedule in Needs Accept shows all of it — the Prompt, the Project, the model, the time, the Limits —
  since the runs start by it without asking. A change that ends that consent says that the Schedule stops until it is
  accepted in the Schedules view.
- worfy itself reads these words from the call that will run and from the state of the moment, not from what the Assistant
  says of it. When the state changed before Accept, nothing runs: the card shows how it is now and says "This changed
  since the card was made. Here is how it is now: press Accept again if it is still right."
- Several changes of one request stand on one card with one Accept and run in their order; two changes of the settings of
  one Project become one. A refusal stops the rest: its reason stands on the card, and **Try again** runs what has not
  run. When the function asks something back, as the dialog of the window does ("Projects use this account: …", the
  background tasks that end with a Session or with an Interrupt, a Canvas that cannot be saved), nothing of it has run: the card shows the
  question and waits for a second Accept. Only that Accept says yes; the Assistant cannot say it in the call. It is a yes to
  the question shown: worfy asks the function again first, and when more is at stake by then, the new question is shown.
- What goes to a model past Masking stands on the card as "goes as it is, unmasked": an answer to a question, a message or
  some of its values. Another Masking for one message stands beside the Masking of its Project.
- A card that turns on Auto-approval All says the same as the question of the Modes menu: what the agents may then do
  without asking, in which Sessions, and that worfy cannot undo it. Its Undo brings back the mode only. Full access of a
  Linked machine, a permission mode of a Session and all the tools of an Integration stand with what they allow. Read only and
  Full access of a Linked machine also say that they apply only while "Linked machines can work with my Projects" is on. A message
  that is a command of Autopilot, such as `/worfy:epic-wave tickets 05, 06 of epic demo`, says that it starts Autopilot
  and does not reach the agent.
- **Dismiss** drops the card. **What should be different?**, a field inside every card, takes the user's words: they go to
  the chat as a message, and the card is dropped.
- After Accept the card says "Done" — only when the function says so — leads to the place, and offers **Undo** where worfy can
  take all of the change back; what stayed as it was, such as a Session that runs and was not archived, stands under it.
  An answer worfy does not know is shown as it is: "worfy answered: …". Undo is refused when the same thing was changed
  again since; Undo of a Project setting leaves the texts of the action buttons as they are now. The Assistant learns what became of the card with the user's next message, and with it the answer of a
  function it was called for, such as a side question to a Session.
- The cards stay after a restart of worfy; **New chat** takes away those that wait, but not one of which a part ran. A
  change that ran when worfy quit is shown as interrupted: whether it was done, the user checks.
- A Terminal opened from the chat belongs to the open window. With no window open, what needs one is refused in words.
- A Terminal in which a command runs, or may run, it cannot close, delete or take off the Canvas: the call is refused with
  the reason.
- Each change, and each refusal, is a row of Journal with the message that asked for it.
- With a Linked machine named, the function runs there, by the access that machine gives: with Read only a change is
  refused, and no card is made. A side question to a Session there is refused too: its answer would not come back to the
  chat.

Closed to the chat, whatever is asked: what shows or takes a key, a token, a password or the code of "Link a machine";
the real values and the words of Masking; the chat's own buttons — its messages, Stop, New chat, the answers to its questions, Accept —
and what only the window or two linked machines use between themselves. The chat names the place where the user does it.
Wakes, and a chat that may use only worfy's own data, have none of these functions.

**The usage line** at the foot: "Today 25.8K tokens", the Assistant's share of the 5-hour window and of the week, and
the mark "estimate" (see "Wakes, the daily limit and usage").

#### On a Linked machine

A window that shows a Linked machine's Projects shows in this section only "Assistant works with the Projects of its own
machine. Open it there.", unless the two machines share one Assistant (see the next section).

Waits of this Machine shows, for each Linked machine, a group "On PC · read-only": what its own Assistant shows now,
each item with its text, time, Urgent mark, Project, duty and source, and the mark "Read-only". The items have no
buttons: that Machine's Assistant keeps them. When the Machine gives nothing, a line says why: it is offline, its access
is off, or its build does not offer it to Linked machines. These items count nowhere else: not in Needs you now, the
summary, the tab's number, the cards or the system notifications. A Linked machine reads the items with the Read only
access level as well as with Full access, and not with Off ([Link](link.md)). It never gets the items of a local-only
Project such as the Demo project, or the items of no Project, such as the Limits. The texts there show placeholders in
place of the values Masking hides ([Masking](masking.md)).

#### One Assistant for two machines

Two Linked machines can share one Assistant ([ADR-0129](../adr/0129-one-assistant-for-a-pair-of-machines.md)). It works
on one Machine of the two, its home, for the Projects of both, and can move to the other one. While a computer is linked,
the top of Settings → Assistant says how things stand:

| State | What is shown |
|---|---|
| No linked computer | nothing new |
| No pair | for each linked computer "PC has its own Assistant" and **Use one for both…** |
| No pair, and the Assistant here was turned off for one that was not made | also "Assistant is off on this PC", why, and **Turn on** |
| A pair, the Assistant here | "Assistant runs on this Mac, for this Mac and PC", **Move to PC** and **Separate…** |
| A pair, the Assistant there | "Assistant runs on PC, for this Mac and PC", **Run here** and **Separate…** |
| It is on its way | "Moving to PC" on this Mac and "Moving to this PC" there, no button; under it "It takes a moment", while the two are not connected "It continues when PC is connected", and after a try that failed "Last try: …" with the reason |
| A third machine | "This Mac already shares its Assistant with PC", no button: a pair is two machines |

On a PC the texts say "this PC".

**Which machine to choose.** Take the computer that does not sleep: while it sleeps or is off, the Assistant works on neither.
Its Claude login pays for the Assistant, and Slack and Jira are read through the connectors of that login, so the ones you
need have to be connected there in claude.ai. You see the same list and the same chat on both computers.

Both machines have to be connected for each of these clicks, with a worfy that knows them. A button that cannot work now is inactive,
and the reason stands beside it: "PC is offline", "Update worfy on PC", "PC gives this Mac read-only access: Settings →
Machines there". What a click needs:

| Click | What PC gives this Mac | What this Mac gives PC |
|---|---|---|
| Use one for both… | Full access | Read only or Full access |
| Move to PC | Read only or Full access | Read only or Full access |
| Run here | Full access | Read only or Full access |
| Separate… | Full access | any |

Every click asks first, and its window closes when the pair changes meanwhile: a yes counts only for what it told of. A
notice says so then: "The question was closed: where the Assistant works has changed".
**Use one for both…**: the Assistant of the machine you click on takes over, on or off as it is, with its Claude login and
connectors. While it is off the window says so: none works then until you turn it on. The other one's own turns off. Its rules, memory,
daily limit of wakes, check settings and messages of Slack and Jira go to `assistant/before-pair` in the data folder there, and nothing
deletes them. The messages leave its list only once both machines have the pair: when the click comes to nothing, they are
where they were, snoozed ones too. When both machines are clicked at once, one pair comes of it.

**The click came to nothing.** The connection can break off after PC agreed and before this Mac heard of it. There is no
pair then, but PC has already turned its Assistant off, and it does not turn it on again by itself. The window on this Mac
says so beside the reason: "The Assistant of PC may be off now: turn it on there, or try again here". On PC, if its
Assistant was on before, Settings → Assistant and the Assistant's section say "Mac was to share its Assistant, so this one
was turned off, but the two were not joined", with **Turn on**. That stays, also after a restart, until you turn the
Assistant on there or make a pair. PC learns that there is no pair when the two connect again; until then it shows the pair.

**Moving it.** The Assistant stops on the one machine before it starts on the other. It then uses the Claude login and
the claude.ai connectors of the other machine. The chat stays on screen; the Assistant remembers its notes, not every
word, and starts a new conversation. When the two machines differ in what the chat may do, or in the switch of a Jira
site, the dialog says so, for these stay with each machine: a narrow chat may become a full one. When the connection
breaks off halfway, no Assistant works until the two are connected, and the move then goes on by itself. Two clicks, one
on each machine, make one move.

**A move that cannot finish.** worfy tries again by itself, after a few seconds at first and after five minutes at most, and
at once when the two connect. Until a try succeeds both machines show the reason of the last one, with the machine where
something has to be done:

| Reason | What to do |
|---|---|
| "Update worfy on PC" | The Assistant keeps something the worfy of PC does not know. It would be lost there, so nothing is taken |
| "Mac gives PC no access: Settings → Machines on Mac" | Give access there; the move goes on at once |
| "PC could not write what moves with the Assistant: check its disk", "Mac could not read what its Assistant keeps: check its disk" | See to the disk of that machine; its log has the details |
| "Mac did not send what moves in time", "The Assistant has not stopped on Mac yet" | Nothing: the next try comes by itself |

There is no button to take a move back. **Remove** in Settings → Machines ends the pair instead.

**What the other machine does not see.** The rules, proposals, snoozed items and Project duties of a local-only Project, and of a
Project removed from worfy, stay on their machine and are out of use while the Assistant is away. That machine notes which
they are when the Assistant leaves, and puts exactly those back when it returns: also when you have added the Project again
meanwhile. What you deleted on the other machine stays deleted. The proposals that stay are on no screen until then, so the
dialog of the move counts those the section shows now: "2 cards stay on this Mac, on no screen until the Assistant is back:
PC does not see their Projects".

You may also remove a Project from worfy after its rules, proposals and snoozed items went along. They come back with the
Assistant as they are on the other machine by then, and wait out of sight for the Project: add it again, and they are in use
again.

| Moves with the Assistant | Stays with each machine |
|---|---|
| Whether it is on, the work hours, the checks with their intervals, the daily limit of wakes | What the chat may do; "In the window" and "System notifications" |
| The duties with their modes, Projects, counters and pauses, the rules | The Projects, items and permissions of the machine |
| The proposals, commitments and answers | The Journal and the usage of the Assistant |
| Snoozed items: each comes back at its time; ratings | The cards of changes of the chat, with their Undo |
| The conversation on screen, the text of Summary, what the card and the notifications told of, the Sessions started by a proposal | The steps of the chat's answers: on the other machine an old answer has its text alone; what Claude Code itself keeps of the conversation |
| What it was woken for, and what it still has to be woken for | What is of a local-only Project, or of one removed from worfy |
| The messages of Slack and Jira of no Project | The Limits and the rows of the Health check |
| How far Slack, Jira and each Jira site were read, so nothing is read twice | The switch of a Jira site both machines know; the claude.ai connectors; how far the CI of the main branches was read |

What the home last knew of the other machine's items is read anew after a move. The introduction is not shown again.

- **A message of Slack or Jira of no Project** is the Assistant's: the new home shows it, and brings a snoozed one back at
  its time, without the old one being connected. The old one keeps no copy.
- **What is of a local-only Project**, such as the Demo project, does not leave its machine: its rules, cards, Snoozes and duties of
  its own lie there, out of use, until the Assistant is back or the pair ends. A duty chosen for such Projects alone arrives
  turned off; one chosen for others too goes on for those. A card of the settings or of a Schedule that was proposed from an
  item of such a Project stays too, and so does a card about a duty chosen for such Projects alone. A Project you removed
  from worfy counts as local-only, for nobody can say any more that it was not.
- **A token** in a text that moves (the chat, a rule, a card and what it changed, the text of Summary) shows as "[redacted]" from then on. What
  Masking hides stays readable: a rule or a card says the same on both machines ([Masking](masking.md)).
- **How far a Jira site was read** never goes back: the later time of the two machines counts, also for a site that is
  turned off on either.

**Settings on the other Machine.** Below its row the section shows the settings of the home, inactive, with "Change these
on PC". Only "In the window" and "System notifications" are the machine's own there. When PC cannot be asked, the section
says why and shows these two alone. It asks anew after each change it hears of, so a counter may lag.

**The end of the pair.** After **Separate…** the Assistant stays where it works, without the rules, counters, cards, Snoozes and
ratings of the other machine's Projects and items; a duty chosen for those Projects alone is turned off. The conversation, the text of
Summary and the note of what it was woken for stay as they are, and may name them. The other machine's own Assistant is off, and you can turn it on at
once: it works by the last duties it had from the home. **Remove** in Settings → Machines ends the pair too, on each of the
two as soon as it knows.

**When a computer is gone for good**, broken or given away, and the Assistant worked there: press **Remove** for it in Settings →
Machines on the computer you still have, then turn the Assistant on in Settings → Assistant. It works by the last duties and rules it
had from the other one. The chat, the proposals and the snoozed items that were only there are gone with it.

The list at the home holds the items of both Machines, each under its own Project; a Project both have under the
same folder path stays two. An item and a line of the Journal of the other Machine have its name in a chip, and the
Journal holds what was done on both, by time. The other Machine then has no "read-only" group, and the rules of its
Projects are duties too.

**On the other Machine** the section is the same screen as at the home, with "Works on Mac" under the status: Waits,
Summary, Journal and Chat, up to date within about a second. A click there is done at the home and shows on both. The
speech card and the number on the icon follow the same screen. What the other Machine sees goes by its access level at
the home (Settings → Machines there):

| State | What the other Machine shows |
|---|---|
| Full access | everything works |
| Read only | everything is shown; only Open works, and the tooltip of every other button says why |
| Off | "Assistant is on Mac", and to turn on access there |
| No connection | "Assistant is on Mac, offline", and what to do when Mac is gone for good |
| The Assistant is on its way | "Moving to Mac" on the machine it leaves, "Moving to this machine" on the one it comes to, and under it the same as in Settings → Assistant |
| The two builds of worfy do not understand each other | "Update worfy on …": the older one of the two, or both when their versions are the same |

In place of the home's screen the last four show the items of this Machine alone, each with Open and nothing else.
The box to write goes with that screen, but not from under the person who is writing in it: it keeps the focus and the text, takes
more text, and sends nothing, "Mac cannot be asked now", until the screen is back. It goes when the focus leaves it.

What the chat may do, it does at the home: with the files, the logins and the choice under "What the chat may do" of that
Machine. A question of Claude Code is answered only there, or on [an iPhone](#the-assistant-on-an-iphone). The other Machine shows a card without buttons, "Assistant waits
for your answer on Mac", and the same marks; the command itself does not go to it.

The settings of the Assistant are the home's: a duty turned on or off, a pause, a check now is refused on the other
Machine with "Change this on Mac". A proposed Schedule is looked at and accepted at the home, in a window that shows the
home's own Projects; elsewhere its card says so. The items, the lines of the Journal and the proposals of a local-only
Project such as the Demo project do not go to the other Machine, nor does the card of a Schedule that is gone, nor a card that changes
a rule of a local-only Project, with the line of its Undo. A change of a Schedule or a Habit is a line of its Project: of a
local-only one it stays too, also when the Schedule moves out of that Project or into it.

**Masking.** The texts of items, the Journal and cards show placeholders there in place of the values Masking hides in
their Project. The chat, the text of Summary and the rules are of no Project: a value that looks like a secret shows as
"[redacted]" ([Masking](masking.md)).

Open of an item of the other Machine opens its Project there; in a window of this Machine the view changes to that
Machine's Projects, and the Session or the pull request is then one click further. Snooze, Wake now and Dismiss work on it
as on an own one. The other Machine makes the change, so it may not come through. The click then says why, and the item, its Snooze and the counts of its duty stay as they were:

- the other Machine is offline, or its access is Read only or Off;
- the item changed there meanwhile: "This item changed meanwhile: look at it again";
- the connection broke before the answer: the change may have been made all the same. worfy reads the items again and
  keeps the Snooze only if the item is snoozed there.

A Snooze that ends while the other Machine is offline stays, and the item waits again once the two are connected. While
that Machine cannot be asked, its last known items stay in the list, dimmed, each with the time they are of and the reason.
An item of a Project that Machine answers it could not read says that instead.
An item whose Snooze cannot end because the other Machine gives only Read only says so. They wake nobody and give no system
notification, and those already told of are not told of again after the connection is back.

While a click waits for its answer, its buttons are inactive. When the connection breaks before the answer to a message of
the chat, worfy says that it may have been sent, and the text stays in the box: look at the chat before you send it again.
worfy never sends a click twice by itself.

**Prepare** works for a Project of either Machine. Start makes the Session on the Machine of the Project, with exactly the
text shown; for a Project of the other Machine this needs its Full access, else the item has no Prepare. The proposal and
the dialog name that Machine: "Starts in shop, on the Canvas of Mac". When the answer
is lost, "May have been started: check the Canvas"; look there first, for Start can be pressed again. When the Session was made but the text did not reach it, the dialog
says so, keeps the text and starts no second Session. A text with a placeholder, "[redacted]" or "Not shown here" starts no Session when
the click or the Project is of the other Machine: a new Session does not know the hidden value. Take it out of the text, or start the Session by hand.

One proposal starts one Session, whichever Machine Start is pressed on. The second press says why: a Session of it is being
started, was made already, or the proposal is no longer there. The same holds for the text worfy itself prepares for an
item, the red CI of the main branch: one Session for each red run, also when that Session was started with the Assistant's
own text. worfy remembers it after a restart. When the Assistant gives another text, that text may start its own Session.
When a file cannot be written after the Session was made, Start still answers that it started.

The card says "A Session was started already, on the Canvas of Mac" and has **Open Session**, in place of Prepare while no
other can start. This holds while the Session Node is there: a closed or archived Session counts, a deleted one lets you
start another. Only the Machine with that Canvas knows whether the Node is still there, so for a Session on the other
Machine Prepare stays, and Start asks that Machine first. When it does not answer, nothing starts, and Start says so.
The screen of the Machine the Assistant does not run on drops the words as soon as the Session is deleted from its own Canvas.

A Session on a Machine that is in the pair no more, or of a Project that Machine has no more, counts as gone: the item is an
ordinary one again, with the text worfy itself prepares for it. A text of the Assistant for such a Project has no Prepare any
more; on the home its why stays on the item.

The duties, their Action modes and the checks are those of the home, on both Machines. They go to the other Machine only
while it gives the home Full access, when the two connect and after each change. The other Machine keeps its own proposals
and commitments. From then on that Machine does the closed list of actions in its own Projects by itself, also while the
home sleeps: a Session refused by the Limits goes on after their reset, an idle Orchestrator is woken. With Full access the
Assistant itself may act there too, by the same modes: that Machine checks everything again, writes the text and keeps the
journal row. What its closed list did not help with wakes the Assistant at the home once the two are connected. An item
the Assistant closes there closes with its why, as an own one.

While the two are not connected, the other Machine goes on by the duties it took last. So a mode lowered at the home, or
the Assistant turned off there, reaches it only once they are connected again. After the Assistant was turned off and on,
that Machine does nothing until it has taken the duties anew.

Lowered to Read only or Off, that Machine stops acting at once; Full access again, and it goes on. It never acts for a
third Linked machine. Start Autopilot and Schedules are confirmed on the Machine of the Project, so the Assistant proposes
neither there and names the Machine to start them on.

Asked why a Session of the other Machine stands, the Assistant reads its last messages, on Claude Code and on Codex. It
reads the workflow, the PR threads and the Autopilot Runs of the Projects there too. Read only access is enough. What
Masking hides on that Machine comes as placeholders, and when Masking cannot tell there what to hide, "Not shown here:
worfy could not mask this text" comes in place of each text. When the Machine is offline, or its access is Off, the
Assistant says so and does not guess. Projects local to that Machine, Sessions outside its Projects and its Schedules stay there.

#### The Assistant on an iPhone

[An iPhone](link.md#an-iphone) linked to this computer can be a screen of its Assistant: the same list of what waits, the
same Summary, Journal and chat, with one Assistant for two machines or without. It needs Full access in Settings →
Machines. With Read only or Off it gets nothing of the Assistant, not even the list, for the chat may hold texts of Slack
and Jira.

- **It can** do on the list and the proposals what the window can: Snooze, rate, Start, Dismiss, Apply and Undo of a «before →
  after» card. It can write in the chat, stop an answer and start a new chat. What it does shows on the computer too.
- **It can answer a question of the chat**, such as whether a command may run. It gets the whole question: the command, the
  reason and the choices. Secrets go as [placeholders](masking.md) such as `‹API_KEY_1›`, as in a request of a Session, and what
  such a request shows is shown here too: a command inside a value, `API_TOKEN="$(…)"`, and a value that reads as a plain word or
  a name of code. One answer counts, the first one, wherever it was given. A later one gets "Already answered", and nothing runs by it.
- **With one Assistant for two machines it sees and does things of the other computer too**: its items are in the list and
  its Projects can get a Start, whatever access the iPhone has there, also Off or no link at all. What counts is Full access here, on
  the computer where the Assistant works, and the access this computer has to the other one.
- **It cannot** run the Assistant itself, share it, move it or open its settings. Of the steps of an answer it gets the name, the state
  and the time, and it does not get the cards of what the chat changed in worfy.
- **The Assistant works on the other computer of the two**: this one answers "The Assistant works on PC". The iPhone needs its own
  link with that computer, and Full access there. While the Assistant is still on its way, the answer is "The Assistant is moving to PC", with
  the reason when the last try failed. Known limit: the computer it goes to may not know of the move yet, or no more after a restart of
  worfy, and names the old one until the two are connected.
- **Full access taken away, or Remove**: the iPhone hears nothing more from that moment.

### How it works

**Items.** The attention core in main turns events into Attention items: Sessions (a question, a permission, an error,
silence), Tickets that wait for a person or are blocked, PRs that need the user, the journal of Autopilot Runs, Health
check rows, the Limits, the CI of the main branch, the rules of Projects, the checks of Slack and Jira, and the
scheduled runs of Schedules (the source `schedule`, shown by Waits for you, see [Schedules](schedules.md)). A repeated
event does not add an item, and the events of one subject on one day are glued into one item; each scheduled run that
needs you is a subject of its own. "Nothing happened" is an
item too: a Session that ended its turn and stays silent 15 minutes. An item closes when its cause is gone (the user
answered the Session, the Ticket no longer waits, the PR left the groups that need the user, the Health check row passes,
the Limits window allows work). A cause that was gone and comes back opens the item again, also when it reads the same as
before: a PR whose checks ran again and failed again, a Health check row that fails once more. An item the user dismissed
that day stays dismissed. While GitHub answers `UNKNOWN` for whether a PR can be merged, worfy waits for its answer: a PR
that needed a fix neither closes nor returns. worfy checks whether a cause is gone on reads it makes anyway, with no timer
and no call of its own:

- a PR merged or closed: after a read of the PR inbox that went well and whose search was whole (each of its two
  searches found fewer than 100 PRs), the item of a PR the search no longer found closes. A failed read, a search that
  filled its page, or a PR that only left the cache of details closes nothing; a PR a later search finds again opens
  its item again;
- the Harness replaced or updated: the Health check row "Harness plugin" is checked again after each Install, Update or
  Replace, and on the focus of a window when it is not `ok` and was checked over 5 minutes ago (a Replace made in a
  terminal). It reads only the installer's local state; once `ok`, its item closes.

A question or a permission request of a Subagent in the background may wait on after the turn that started it. While the
Session keeps such a request open, its item stays: the end of the turn, an error and "The turn has gone quiet" get an
item of their own beside it, and a message of the user or the answer to another request does not close it. The requests of
one Session on one day are one item: it names the latest one still open and closes with the last. worfy asks the Session itself
which requests are open, on Claude Code and on Codex alike. A request withdrawn without an answer (its turn, its
Subagent or the agent ended) closes only its own item. "The turn has gone quiet" closes when the turn shows a sign of life
or ends, not when a request is answered. A quiet turn is told once,
also when the Session dates its quiet anew after the Mac slept. An item the user dismissed or snoozed stays so when
another request is answered, and a new request does not go into a dismissed or snoozed item about the turn: it gets its
own. A request open when worfy quit ends with that process: its item closes once the agent of the resumed Session begins
a turn.

What worfy cannot check itself — the items of Slack, Jira and Autopilot, and the Assistant's proposals of no item — the
Assistant checks again on the wakes that come anyway (morning, batch, urgent; never for a message of the user, and no
wake is planned for it). Its first message lists the ten oldest such items, with the number of the others. When what it
reads shows one is done, it closes it with `item_close`, or the proposal with `proposal_remove` and a why; the closed
item or proposal keeps that one-line why and is kept 14 days. Everything else only the user dismisses. None of these
closes writes a line of the Journal: the trace is the item's state `closed`. A new event of the same subject opens the
item again. Items survive a restart of worfy and are deleted 14 days after their last event. Each item belongs to the duty that shows it; an item no duty shows
is not in the list.

**The view.** main builds the whole view from the core, the duties, the proposals, the journal and the usage ledger; the
window only draws it and sends every click back to main. An item counts as shown to its duty only when the window really
shows it: in the open section on Waits, or on the speech card, and only while the Assistant is on. Snoozes, ratings,
the conversation (its last 200 messages) and what the speech card told of when it was last closed are in the section's
own file. Nothing here runs a model or sends anything out
of worfy, but for the pair of machines below. Every channel `assistant.*` is local to this Machine, except
`assistant.waiting`, which a Linked machine reads ([ADR-0066](../adr/0066-read-only-access-for-a-linked-machine.md)).

**The items of the other Machine of a pair.** The home reads them over `assistantHome.items` when the two connect and
each time `assistantHome.itemsChanged` says that something changed (an item, the list of Projects, a new line of its
journal), at most once a second, and keeps the last answer in
`assistant/partner-items.json` in worfy's data folder. The section, the decision to wake, the first message of a Session
and the duties all read one joined list. A foreign Project is named `<machine>/<its id there>`, and an item goes by the digest of
its id. The other Machine answers only the Machine of its pair: a third Linked machine is refused with Full access too. It
leaves out its local-only Projects and the items of no Project, and masks every text as `assistant.waiting` does. A
Project whose items it cannot read costs only its own: the answer names it in `notRead`. The home then keeps the items last known of
that Project, dimmed, treats them as those of a Machine it cannot ask, names the Project in `items_list`, and reads again once a minute.

- A click goes there as `assistantHome.mark` with the state the home knew. An item in another state stays as it is, so
  the same mark sent twice does no harm. The Assistant's `item_close` goes there too, as the state `closed` with its why;
  that Machine refuses it for an item worfy checks again itself, and unless the Assistant is on, works at the home and has
  Full access there.
- A Snooze is written first and marked unconfirmed, and it goes only once the item is known to be snoozed no longer. An
  item that is snoozed and has no Snooze waits again. Only the home looks for the ends of Snoozes, once a minute and at each change.
- What the home keeps by an item's id (what woke the Assistant, what the card and the notifications told of) is not
  cleaned while the other Machine cannot be asked: a missing item then says nothing.

**The screen on the other Machine of a pair.** The window there asks its own main over `assistant.*`, as everywhere. Main
goes by one table, `HOME_ROUTES`: a click goes to the home as `assistantHome.do`, the screen comes over
`assistantHome.open` and `assistantHome.changed`, the steps of the chat's answers over `assistantHome.steps`, of each only its name, state and time (`bareStrip`), `assistant.settings`, `assistant.waiting` and the way a system notification opens the section stay
here, and the settings of the home are refused, and so is an answer to a question of the chat: of these only the number goes over, `asks`. `do` holds its input and its answer to the schemas of the channel it stands for, and runs that channel's handler
at the home. A third Linked machine is refused with Full access too, unless it is a phone (see below).
Stop and the × of a waiting message go by `do`, so they need Full access; the steps are seen with Read only too. A home with
an older worfy has none of the three: the section says to update worfy there.

- The home sends the whole screen after a change, at most once a second and one at a time, the last one always: over a slow
  connection the screens between are left out. The chat goes only when it
  changed, for a full one is the largest part of the screen. A screen equal to the last one does not go.
- Every Project, item and line of the Journal goes under the name the other Machine turns into its own; an item's own id,
  which may hold a text of its source, does not go.
- The receiver holds the screen to its own schema. One it does not know is not shown, and the versions both Machines said
  when they connected tell which worfy is older. After one it did not know it asks for the whole screen again, for the chat
  that went with it.
- `assistant/home.json` marks a move the other Machine has not confirmed; until then the section says "Moving to …". It
  marks a new pair the home has not confirmed as well: the Machine keeps its own messages of no Project that long, unseen.

**The screen on a phone.** A phone with Full access calls the same `assistantHome.open`, `.steps` and `.do` and hears
`assistantHome.changed`, with a pair or without one. `screenCaller()` lets it through; every other handler of `assistantHome.*` asks `pairCaller()`,
which refuses a phone always, and `assistantHome.join` refuses it too. The mark `read` of these channels is the pair's:
a phone with Read only is refused.

- `do` takes the operations of `SCREEN_OPS` from a phone, a list written out: all of the window's but `cardClosed`, and `answer`.
  From the other Machine of the pair `answer` is refused.
- The screen has `questions` in place of `asks`: every field of each question, masked by `requestOfNoSession` as a request of a
  Session with the level Secrets is, its placeholders counted from 1 in each question. An `answer` to a question that is gone is the
  error `Already answered`. The chat, the Summary and the errors go through `redactSecrets`, as to the other Machine of a pair.
- Where the Assistant does not work, `open`, `steps` and `do` are the error `The Assistant works on <name>`, or `The Assistant is moving
  to <name>` with `Last try: <reason>`. A phone that follows then gets one `assistantHome.changed` with `screen: null`, that name in
  `elsewhere` and, during a move, `moving: { reason? }`; another when one of these changes; and the whole screen when the Assistant is
  back. Its open tab Summary is forgotten with the first: it sends `summary` again after the return.
- The errors of `do`, the `problem` of a Start and the reason of a move name no path of this computer to a phone: `[path]` stands in its
  place. The other Machine of a pair gets them as before.
- A lower access or Remove destroys the client of that Machine, and its subscription goes in the same turn.

**What is done on the other Machine of a pair.** Two channels, both open only at Full access, and both checked again in main
of the Machine that acts: the caller is the Machine of the pair, its record has the same version, and the Assistant is on,
works there and still has Full access.

- `assistantHome.serve` takes the duties, their counters and rules, and the work hours and checks in force. Of the counted
  items only those of the other Machine go, and nothing of a local-only Project of either; a token in a rule goes as "[redacted]". What
  that Machine has for its own local-only Projects stays in force there. They go once that Machine has said that it holds the record of the pair in
  force. A call that fails is made again a minute later; a worfy too old for the call is asked again only over another
  connection. A duty narrowed to Projects of the home alone covers none on the other Machine. `assistant/served.json`
  there names the home whose settings are in force and the version of the record they came under. The closed list runs
  only while both are those of the record, also after a restart of worfy without the home.
- `assistantHome.act` takes an action of the closed list and an item, and no text. The answer is the journal row, without
  the item's text. When the answer is lost, the Assistant is told that the action may have been done.
  A Project whose items cannot be read there stops neither call for the others. An item that is not found while there is such a
  Project is refused with "The items of a Project there cannot be read now: try again in a minute", not as gone.
- The other Machine runs one closed list at a time. When the Assistant moves there, its own takes the place of the one for the
  pair, and the Sessions that waited for the Limits then are not continued, as after a restart of worfy.
- The other Machine has no model of its own then: its closed list writes a row "escalated" into its journal, which the
  home reads with the items. The home keeps which rows it dealt with, so each wakes the Assistant once; rows from before the
  pair wake nobody. A row of a Project the other Machine could not read waits while the home does not know its item.

**What is read on the other Machine of a pair.** `assistantHome.read` takes one of four tools of `worfy-app`
(`workflow_read`, `pr_threads_read`, `session_tail_read`, `autopilot_runs_read`) with its arguments, and goes with Read only
too. Both Machines answer with the same code, so the answer is the one that Machine would give its own Assistant, but for
what is hidden and the name of the Machine.

- Main there checks that the caller is the Machine of the pair, that its access is not Off, that the Assistant is on, works
  there and is not on its way, and that Linked machines see the Project. The Project of a Session is the one its folder is in. A
  local-only Project, one that is not there and a Session of neither get one answer, which does not say which it is. All this
  is checked again once the read is over: a Session closed meanwhile is not sent, and nothing is once the access is Off.
- Reads go there one at a time, in the order they came, for a transcript may be large. Four may wait; the next one is told to
  try again in a moment. One that does not end holds the others for 30 seconds, as long as the home waits for an answer. A
  read the home waits for no longer, or whose connection is gone, is skipped when its turn comes.
- Texts are masked there, before they leave: those of a Session by its own table, the others by the rules of the Project. A
  Session is known by every id it has or had: the temporary one before its agent said its own, and the one before `/clear`. The
  texts of Runs go by the tables of all the Sessions their journals name, joined into one for the answer: two values have
  two names in it, and one value one. The names of the first Session are those of its chat; another Session's may differ.
  A placeholder that stands for no value, as when a person wrote it, is the name of no value in the answer either. In a text of the
  first Session it stays as written; in one of another Session it may get another number.
  A temporary id no live Session has goes by the rules of the Project. Logins and links are masked as well. Then tokens are cut out, at Masking Off too. The names of Epics
  and repositories, numbers, ids and times go as they are, for the next question needs them.
- At the home each text stands in a data block whose source names the Machine ("session on PC"). What that Machine gives as the
  reason of a refusal is data too.
- `session_tail_read` has only the id of a Session: this Machine looks among its own first, then asks the other one. A
  Session that is closed is not read.
- A worfy there too old for the channel gets "Update worfy on" with the name of the Machine.

**The pair, the move and its end.** Six channels between the two mains: `join`, `yield` and `separate` of `assistantHome` need Full access,
`set`, `stuck` and `settings` go with Read only too. All but `join` answer the Machine of the pair alone. The window asks its own
main over `assistant.pair`, `assistant.pairNotes` and `assistant.pairChange`; the chat cannot call the last one. Main
holds a click to the same reasons that make a button inactive, and a click names the pair its window told of (the other
Machine, where the Assistant works, the version of the record): one about another pair is refused.

- `join`: the called Machine copies what it has to `assistant/before-pair` (the date in the name when the folder is
  there), writes the record of the pair, turns its Assistant off and answers; then the caller writes its record. When the
  answer is lost, the caller says that it has no pair, and the record there goes; so it does when the other Machine agrees only
  after the caller gave up. The called Machine drops its messages of no Project once the caller has said the record back. A record left from an earlier pair of the two is
  answered with its version, and the caller asks once more with the next one.
- A move: the home writes the record with the other Machine as the home, marked as under way, stops the Assistant and
  tells the other Machine. That one asks for `set`, turns the names of Projects and items to its own point of view, writes the files, reads anew what the process holds of
  them, and only then turns the Assistant on and writes the record. worfy may end after any of these writes: the step is
  made again. `set` is given only to the home of the record in force, of the same version, and once the Assistant
  has stopped; it is waited for 60 s.
- The receiving Machine compares the `set` with what its own schema kept of it, at every depth, before the first write. Anything
  dropped is something its worfy does not know, and the move stops there.
- What is of a local-only Project is left out of `set`, and the receiving Machine puts its own of that kind beside what came.
- After a failed try the new home tells the old one why over `stuck`, with the version of the record: a reason of an earlier
  move shows nowhere. After a restart of the new home the move shows there once the two are connected.
- The old home clears its side of the chat Session as soon as it has given the Assistant away, so a move back starts a new one. Its
  messages of no Project go once the other Machine said that it has the record; their keys stay, so none is taken twice.
- Everything in the process that holds something of the section's file reads it anew after a move: the section, the
  system notifications and the teller of Summary, whose request that is under way is dropped.
- `assistant/partner-items.json` and `assistant/served.json` are dropped with the change of the home.
  `assistant/before-pair` is nobody's to delete but yours.
- `settings` goes with the texts of the Projects closed by Masking, and without what is of a local-only Project.

### Implementation

| What | Where |
|---|---|
| The functions of worfy for the chat: the search, the call, what reads and what changes, what is closed | `src/main/assistant/calls/` (`catalog.ts`, `calls.ts`, `effects.ts`, `closed.ts`, and `yes.ts`: the fields only the user's Accept sets), the tools in `src/main/mcp/calls-server.ts` |
| The cards of changes: what they show, what an answer means, Accept, Undo | `src/main/assistant/calls/present.ts`, `src/main/assistant/calls/outcomes.ts`, `src/main/assistant/calls/cards.ts`, `src/shared/assistant/change-cards.ts`, `src/renderer/assistant/ChangeCards.tsx` |
| The attention core: items, gluing, "nothing happened", states, storage | `src/main/assistant/core/`, the types in `src/shared/assistant/attention.ts` |
| The view and every click | `src/main/assistant/window/view.ts`, `src/main/assistant/window/app.ts`, the section's file `src/main/assistant/window/store.ts` |
| The proposals | `src/main/assistant/proposals/book.ts`, `src/shared/assistant/proposals.ts` |
| The «before → after» change, its rows, Apply and Undo | `src/shared/assistant/settings-change.ts`, `src/main/assistant/settings/panel.ts` |
| The cards of Schedules, their rows and clicks | `src/shared/assistant/schedule-proposal.ts`, `src/renderer/assistant/ScheduleProposalCard.tsx`, the fields of `src/renderer/schedules/ScheduleEditor.tsx` |
| What waits on a Linked machine | `src/main/assistant/window/linked.ts`, `src/shared/assistant/linked.ts` |
| The items of the other Machine of a pair: the snapshot, the joined list, the names of Projects and items | `src/main/assistant/home/partner-items.ts`, `src/main/assistant/home/joined-core.ts`, `src/main/assistant/home/joined-app.ts`, `src/main/assistant/home/ids.ts` |
| What a Machine gives the home of its pair, and who may ask | `src/main/ipc/assistant-home.ts`, `src/shared/ipc/assistant-home.ts`, `src/main/assistant/home/caller.ts` |
| The screen on the other Machine of a pair: what goes, the names, the clicks, the states | `src/shared/ipc/assistant-home-view.ts`, `src/main/ipc/assistant-home-view.ts`, `src/main/assistant/home/screen.ts`, `src/main/assistant/home/forward.ts`, `src/main/assistant/home/forward-app.ts`, `src/renderer/assistant/home.ts` |
| Start in a Project of the other Machine | `src/main/assistant/home/start-there.ts` |
| What the Assistant may do on the other Machine of a pair | `src/main/assistant/home/access.ts` |
| The duties and the actions on the other Machine of a pair | `src/main/assistant/home/serve.ts`, `src/main/assistant/home/serve-app.ts`, `src/main/ipc/assistant-home-acts.ts`, `src/shared/ipc/assistant-home-acts.ts` |
| What the Assistant reads on the other Machine of a pair, and the same reads on its own | `src/main/mcp/app-reads.ts`, `src/shared/assistant/app-reads.ts`, `src/main/assistant/home/read-there.ts`, `src/main/ipc/assistant-home-acts.ts`, `src/shared/ipc/assistant-home-acts.ts` |
| The pair, the move of the Assistant and its end: the clicks and their reasons, what moves, the settings of the home | `src/main/assistant/home/move.ts`, `src/main/assistant/home/move-app.ts`, `src/main/assistant/home/set.ts`, `src/main/assistant/home/portion.ts`, `src/main/assistant/home/redacted.ts`, `src/main/assistant/home/settings-there.ts`, `src/main/ipc/assistant-home-move.ts`, `src/shared/ipc/assistant-home-move.ts`, `src/shared/assistant/pair.ts`, `src/renderer/settings/AssistantHomeRow.tsx` |
| Channels | `src/shared/ipc/assistant.ts`, `src/main/ipc/assistant.ts` |
| The section in the window | `src/renderer/shell/sidebar/AssistantSection.tsx`, `src/renderer/assistant/` |
| Answers about worfy from the feature pages | `src/main/assistant/help/feature-pages.ts` |

Main tests: `test/unit/assistant-attention-core.test.ts`, `test/unit/assistant-attention-sources.test.ts`,
`test/unit/assistant-window.test.ts`, `test/unit/assistant-window-app.test.ts`, `test/unit/assistant-panel.test.tsx`,
`test/unit/assistant-linked-waits.test.ts`, `test/contract/assistant-two-machines.test.ts`,
`test/contract/assistant-home-items.test.ts`, `test/contract/assistant-joined-app.test.ts`, `test/contract/assistant-home-wire.test.ts`,
`test/unit/assistant-home-ids.test.ts`, `test/unit/assistant-partner-items.test.ts`,
`test/contract/assistant-home-view.test.ts`, `test/contract/assistant-home-phone.test.ts`, `test/unit/assistant-home-screen.test.ts`,
`test/unit/assistant-home-routes.test.ts`, `test/unit/assistant-pair.test.tsx`,
`test/contract/assistant-home-acts.test.ts`, `test/contract/assistant-home-serve-app.test.ts`, `test/contract/assistant-home-serve-link.test.ts`,
`test/unit/assistant-home-serve.test.ts`, `test/contract/assistant-home-read.test.ts`,
`test/contract/assistant-home-move.test.ts`, `test/contract/assistant-home-move-app.test.ts`, `test/unit/assistant-home-row.test.tsx`,
`test/e2e/linked-assistant.spec.ts`,
`test/contract/feature-pages-in-build.test.ts`, `test/unit/assistant-schedule-tools.test.ts`,
`test/unit/assistant-schedule-card.test.tsx`, `test/e2e/schedules-assistant.spec.ts`,
`test/contract/assistant-calls.test.ts`, `test/unit/assistant-calls-catalog.test.ts`, `test/unit/assistant-change-cards.test.tsx`,
`test/unit/assistant-change-labels.test.ts`.

## Duties and Action modes

### Behaviour

A **Duty** decides what the Assistant shows and what it may do about it. The built-in duties:

| Duty | Its items | Threshold | Actions, mode by default |
|---|---|---|---|
| **Work stands** | A Session that is silent, waits or failed; an Autopilot Run that stopped, finished, set a Ticket aside, or hit an error or the Limits; a blocked Ticket; the Limits | 15 min | Open the item (Leave to me); Wake the Orchestrator, Continue the Session, Start Autopilot again (Ask me) |
| **CI of the main branch is red** | The main branch of a repository of the Project is red | 30 min | Prepare a Session that fixes the CI (Ask me); Open the item (Leave to me) |
| **Waits for you** | A question or a permission request of a Session, a Ticket that waits for a person, a PR that needs the user, a Health check row, an item of a Schedule | 15 min | Open the item (Leave to me); Fix checks, Resolve conflicts or Address comments (Ask me) |
| **Slack**, **Jira** | The messages their checks bring | — | Open the item (Leave to me) |

The threshold is how long a Session stays silent or waits for an answer, or the main branch stays red, before the item
is shown. The process of one Project is not a duty of the code but a rule in that Project's settings: after a background
task whose description holds a given text ended, or after an item of a given source, kind or text, nothing on the same
subject for a number of minutes raises an item ("land finished, and the Orchestrator sleeps"). No screen edits these
rules yet.

**Action modes.** Each action of a duty has one mode:

| Mode | In Settings | What happens |
|---|---|---|
| `self` | On its own | worfy does it by itself and writes a journal row |
| `pre-approved` | Pre-approved | The same: choosing this mode is the user's "yes" given in advance |
| `ask` | Ask me | Nothing by itself: the item waits for the user, and the Assistant may propose the step |
| `hand-over` | Leave to me | The item is the user's; nothing is done or proposed |

Fix checks, Resolve conflicts and Address comments start a Session that works on the user's PR ([Pull
requests](pr-inbox.md)). They have only Ask me and Leave to me: the user always starts them. Every other action has all
four modes.

**What the actions of the closed list do.**

- **Continue the Session.** While the Assistant is on, a Session on the Canvas whose turn the Limits refused — not an
  Orchestrator and not a Session an Autopilot Run owns — waits for their reset, and its chat says "worfy: waiting for
  the Limits, they reset at 06:02", by the clock of the computer that shows the chat. A message from the user ends the wait, and so do Limits reset before their time. With On its own or Pre-approved, worfy sends
  the Session a fixed text once the reset has passed ("Continue from where you stopped: the Limits refused your previous
  turn, and they have reset."). After a passing 429 of the API ([A passing 429](autopilot-faults.md#waiting-for-the-limits))
  it tries again in 30 minutes, and both the chat and the text speak of the API, not of the Limits. An Orchestrator is continued by Auto-continue instead ([Orchestrator
  modes](orchestrator-modes.md)).
- **Wake the Orchestrator.** With On its own or Pre-approved, an Orchestrator that is idle, has no background task
  alive, is not owned by a Run, is not waited for by Auto-continue, and whose Limits (those of the account it runs under) allow work gets a fixed text from
  worfy: the Limits allow work now; check the Subagents that stopped and continue each by SendMessage to the same agent.
  Only the windows it works by count: those of its own Vendor, so a used-up window of Claude does not hold an Orchestrator
  on Codex; and for Claude not the week of a model other than its own. While worfy does not know the model, before the first
  turn on the default one, and after a restart of worfy too, every window counts. Limits worfy does not know hold nothing. A window of Codex that is used up
  holds until its reset, or for an hour after worfy read it when Codex names no reset. It holds also when Codex could go on by
  bought credits: worfy does not take them into account here, and neither does the user's own click.
  One Orchestrator is woken at most 6 times in 24 hours this way. When it stands again without starting a Subagent and
  without anyone writing to it, the closed list did not help, and the item wakes the Assistant at once, one time per
  item. When the Limits refused it work in between, it is woken again first; not once the Assistant has the item.
  - *When the week of another Claude model is used up,* the Orchestrator can work, but its Subagents on that model cannot. It is woken once,
    and the text names the model and the time of its reset, and says not to continue its Subagents on that model before then. Until that
    reset neither worfy nor the Assistant wakes it again, after a restart of worfy too; the user's click does. After the reset it
    is woken once more, and of the two only that wake counts among the 6. When several models wait, there is one wake at the reset
    of each, also of one used up only after the last wake, and at once when a model is free before its time. When the Limits tell of
    room and then refuse with the same reset again, that costs one wake more, and the one at the reset still goes; free
    before that reset after all, the model gets no third wake, and the Orchestrator waits for the named time. A model used up
    after the last wake and free again while worfy is closed gets no wake of its own. When the Limits name no time of the reset, there is nothing to wait for, and the ordinary rules apply.
- **In a paused Project** ([the pause of a Project](projects.md#the-pause-of-a-project)) neither of the two above starts by itself, whoever
  asks, worfy or the Assistant: it is refused with "the Project is paused". The user's own click goes. Once the pause is
  lifted both start again as before.
- **Start Autopilot again** only opens the Start Autopilot dialog, the one an agent's ask opens ([Starting Autopilot from a
  chat](autopilot-chat.md#asking-the-agent)); the user confirms or cancels it, and no mode starts a run without that. While
  a run of the Project goes on, or another ask of the Project waits, it is refused. When the Orchestrator is busy, the
  confirmed run waits for it. The window stays when the Assistant is turned off or its Session ends: the user may still
  start the run there, and a refusal after the click is told in that window. Should a run that waits be refused later,
  the Assistant's Session gets no notice, since it has ended by then: the run's stop is an item of its own.
- **Prepare a Session that fixes the CI** gives the item a Prepare with a text worfy wrote. It starts only on Start.

**Settings → Assistant → Duties.** Each duty has its switch, its sources, its threshold ("After 15 min"), its counters
(Shown, Accepted, Dismissed, Ignored, Liked, Disliked) and the mode of each action, offering only the modes the action
may have. Work stands, CI of the main branch is red and Waits for you have "Projects": "All Projects", or a button per
Project of this Machine and, in a pair, of the other one; two of one name have the Machine beside it, "shop on PC". A duty narrowed to some Projects does not show the items of other Projects, or of no Project;
when every Project it named is gone from worfy, it covers all Projects again. Unpicking the last Project goes back to
"All Projects".

**The pause.** After 5 ignored proposals or dislikes in a row a duty pauses ("Pause a duty after": the screen offers 3,
5, 10 or 20 in a row), and its items are not shown: "Paused at 14:20: its suggestions were ignored too many times in a
row. Its items are not shown.", with Resume. Only the user resumes it. An item no duty shows now — its duty is off, paused or
narrowed to other Projects, or a dislike hides its kind — does not wake the Assistant either ([Wakes](#wakes-the-daily-limit-and-usage)). A proposal is ignored when its item is still open
a day after it was first shown, with no reaction. A like, an Open, a Start or a Dismiss breaks the run. Dismiss counts
as declined.

**Memory.** Settings → Assistant → Memory lists the rules the Assistant wrote from dislikes: "It follows them; delete
one and its items show again."

### How it works

The closed list is code of main with no model. Every request, from main's own pass, from the Assistant or from the user,
goes through one door that checks, in order: the action is in the list; the item's duty shows it and proposes the
action; the mode lets this asker do it (On its own and Pre-approved anyone, Ask me only the user, Leave to me nobody);
the Session is alive; its Project is not paused (worfy and the Assistant; the user may); the Session is idle and not owned by a Run; the Limits do not refuse; the limit of wakes. It sends only its own
text, never one the Assistant wrote. Each call that does something, and each refusal the Assistant or the user asked
for, is a journal row with its item. main's own pass looks after every change of the items, the Limits, the waits, the Projects
(a pause is one) and the Mac's wake, and once a minute. Mode rules are checked where a mode is chosen, where the memory file is read, where a
change is proposed and applied, and where an action is run ([ADR-0114](../adr/0114-assistant-app-session.md), point 4).

### Implementation

| What | Where |
|---|---|
| The duties, their actions, modes and allowed modes | `src/shared/assistant/duties.ts` |
| Duties in main: what each shows and proposes, counters, pause, ratings, memory file `assistant/memory.json` | `src/main/assistant/duties/` |
| The rules of a Project (`assistantRules` of its settings) | `src/main/assistant/duties/rules.ts`, `src/main/projects/settings.ts` |
| The closed list, its texts, its journal `assistant/journal.json` | `src/shared/assistant/actions.ts`, `src/main/assistant/actions/` |
| The wait for the Limits of a Session on the Canvas | `src/main/assistant/actions/limits-waits.ts` |

Main tests: `test/unit/assistant-duties.test.ts`, `test/unit/assistant-closed-list.test.ts`,
`test/unit/assistant-settings-panel.test.ts`, `test/contract/assistant-settings.test.ts`.

## Checks of sources

### Behaviour

A **Check** reads a source on a schedule; what it finds becomes items. Settings → Assistant → General → Checks has one
row per source: its interval (5 minutes to a day), "Sleeps outside work hours" or "Keeps checking", and its switch.
"Each source is off until you turn it on. Slack and Jira are read through your claude.ai connectors." An Assistant that
is off checks nothing.

| Check | Interval by default | Outside work hours |
|---|---|---|
| Slack | 10 min | sleeps |
| Jira | 1 hour | sleeps |
| CI of the main branch | 10 min | keeps checking |

- **Slack**, through the claude.ai connector "claude.ai Slack": the messages since the last check that concern the user
  — a direct or group direct message, a mention of the user or their group, a reply in a thread the user started or
  wrote in, a message that names their Project. The user's own messages do not count. Urgent: a request for today, a
  deadline within the day, an outage, a red deploy, a blocker.
- **Jira**, through a claude.ai connector whose name holds "Atlassian" or "Jira": the changes since the last check in
  issues where the user is the assignee, the reporter or a watcher, and comments that mention the user. One item per
  change: a new issue, a comment, a change of status, assignee, priority, due date or another field. The user's own
  changes are not reported. Urgent: the issue blocks others or has the highest priority, or the change asks the user for
  something today. Open goes to the issue. Every Jira site of every such connector is checked, each apart from the
  others ([Several Jira sites](#several-jira-sites)).

  The checks of Slack and Jira cost tokens, so each runs only while its switch and its duty ("Slack", "Jira") are both
  on.
- **CI of the main branch**, of every repository of each Project on github.com, read with the GitHub account the Project
  reads its PRs with. It runs only while its switch and the duty "CI of the main branch is red" are both on. The branch
  is red from the commit where a check failed until every check that failed has passed in a later commit. A commit that
  skipped the failed check, or does not have it, changes nothing: a push of documents only, whose tests are skipped,
  does not make a red branch green. A check that was renamed or removed stops counting with the first commit where the
  same GitHub Actions workflow ran to its end without it, unless that run skipped a job the red commit did not have: a
  matrix skipped as a whole goes by another name. When the workflow itself is gone, the check counts until its commit is
  no longer among the last 20. When a commit has two runs of a workflow, a cancelled one that a newer one replaced
  does not count at all, and of one check in both the later one counts: a failure that passed when it was run again is
  not red. In both cases the newer run must have started no earlier than the cancelled or failed check ended; a run that
  went beside it changes nothing. A later check that was skipped or cancelled changes nothing. Cancelled runs and the marks of agents (`review`, `check/*`, `deploy`) do not count. Once
  the branch has been red for the duty's threshold, an item comes; it closes when a check reads the branch green. A
  red branch shows since when it is red only when each check that failed in the first red commit passed in an earlier one of
  the last 20, or was not in CI there yet, or when the branch has fewer commits. A push of documents that skipped the
  failed check does not show it. Without a start seen, the item worfy has stays as it is, also a dismissed one, until
  a check reads the branch green; when worfy has none, the new item names no PR.

#### Several Jira sites

A person with two jobs has two Jiras: two connectors in claude.ai, or one that reaches several sites. The Assistant
checks them all, one after another.

- **The list.** Under the row Jira in Settings → Assistant → General → Checks stands each site by its address, such as
  `example.atlassian.net`, with a switch. The list comes with the first check, and every site is on. A connector that
  waits for a sign-in, or whose sites could not be read, is named there with the reason.
- **A new site** comes on by itself, is checked from the day before it was found, and the Assistant says so once in its
  Chat; it says nothing when the person has one site only.
- **Off**: worfy asks that site nothing, the Chat may not either, and no tokens go for it. Turned on again, it is checked from the last day at
  most: what came during the pause is not told. When every site of a connector is off the connector is not asked at all,
  so a site added to it later is not found until one of them is on.
- **Each site has its own mark** of what was read. When one fails, the others are checked, the row under the switch has
  the reason, and the next check of that site covers the time it missed. A site counts as read only when the search
  for your issues succeeded and its sign-in still gives it: an empty answer without that is a failure. When another
  connector gives the site too, that one is asked at once. A site that no connector gives any more stays in the list with
  its switch and the reason. After 3 failures in a row that site alone waits longer. The check of Jira counts
  as failed when no site could be read. Check now asks each site that is on.
- **The time and the tokens.** A site is one call with its own limits; the sites share the 9 minutes of one check, the
  one not read for longest first. What is not reached goes first the next time. The daily limit is one for all.
- **The names.** The same issue key on two sites is two items. Once worfy knows more than one site, on or off, or while
  the item's own site is off, the item says its site in the section, in the Chat and in Summary: "Jira ·
  example.atlassian.net". With one site nothing is added. In the request for Summary, on a Linked machine and on the second
  machine of a pair, Masking hides in that name what it hides in the item's text. Items from before worfy knew sites stay as
  they are and are not told again.
- **In the Chat** a question that names no site is about every site that is on, and the answer names the site of each
  issue. Before it creates or changes an issue the Assistant asks which site is meant, unless the user's words say it. While a site is off, worfy refuses a call of a Jira connector
  that names it, and one that does not name a site that is on; the Assistant is told which those are. The same holds for an
  MCP server of your own with `jira` or `atlassian` in its name: when its tools take no site, all of them wait until every
  site is on again. worfy does not look at a server with another name, even when it reaches a Jira. Slack, Confluence and
  worfy's own Jira view are not held by these switches.

The switches belong to the Machine: when one Assistant serves two Machines and moves to the other one, that Machine finds
its own sites, all on. A Project works with one Jira site of its own
([Which Jira site a Project works with](app-shell.md#which-jira-site-a-project-works-with)); these switches do not change it.

**Work hours.** General has "Work days", "Work hours" from and to, in half hours, and "Time zone" ("This Mac's zone", on a PC "This PC's zone", or
any zone). By default: Monday to Friday, 09:00–18:00 in the Machine's zone. Up to four windows are kept; the screen
edits the first and shows the others as text. A window that ends before it starts runs past midnight and belongs to the
day it starts. "Checks that sleep wait outside work hours. Urgent items still reach you."

**Timing.** A newly turned-on check runs at once, or at the start of the work hours when it sleeps. Each run is ±10 %
off its interval. While the Mac sleeps or worfy is closed nothing runs; afterwards one run covers the whole time since
the last success. The first check of Slack or Jira looks one day back. One run may take 10 minutes; a run still going
then counts as failed.

**What a check of Slack or Jira reads twice.** Each check looks 5 minutes further back than the last success: a source may
show a message late, and this computer's clock may be up to 5 minutes ahead of the source's. When the last success lies
in the future, because the clock was set back, the check looks one day back. A message read again gives nothing new,
whatever Project the check names for it this time, and stays dismissed or closed; one changed since stays in the Project
it is in. A Slack message is known by its id alone, which holds its time. The search in Jira itself goes 10 minutes further
back, since Jira counts from the moment of the search by its own clock; the check leaves out what is older than the time
above. An answer holds up to 30 entries; when more came, the next check goes on from the newest of them. When 30 or
more are of one moment, it goes on after that moment: more of that moment may be missed, and the log says so.

**Failures.** A check of Slack or Jira fails when the connector is not there or waits for a sign-in to claude.ai, the
call is refused or has no answer, the answer is out of form, every entry of it fails the form, a found message could not
be written to the disk, or it takes too long. With several connectors for Slack it fails while one of them is not
connected, and names that one; one turned off in Claude Code does not count. Jira goes by its sites, as above. The next run covers the same time again. From the first failure the row in Settings says so, "Slack: 1 failure in a row,
next check at 14:20", with "Check now", and under it "Last failure: " with the reason of the last failed run. The reason
holds nothing Slack or Jira wrote and names no other connector. When the connector is not connected, it says where to
connect it: claude.ai → Settings → Connectors; when Claude Code lists none for the source, it names the network too. An error on the way is told by its stage — listing the claude.ai
connectors, starting Claude Code, reading the context of the call, recording the items — and by its code or name, as in
"starting Claude Code failed (exit code 1)", never by its text. After 3 failures in a row the check waits longer: twice
its interval, then four times, and so on up to a day (Slack: 20 minutes, 40, 80…; Jira: 2 hours, 4…). A success ends the count, and so does
turning the check off and on or changing its interval; a restart of worfy keeps it. Check now does not start a check
while the Assistant is off, the check or its duty is off (with the check off the button is disabled), the Limits refuse the
call, or it is running already, also when its duty was turned off and on meanwhile; a toast names the reason.

**The Limits.** A check of Slack or Jira asks the Limits before it starts, as an automatic wake does: it waits while they
refuse work, the 5-hour window is used above 80 % or a window warns. The checks ask Haiku, so the week of another model does
not count. A check that waits is no failure: it goes when the hold
ends, and the row in Settings says "Slack waits for the Limits, next check at 13:00", with the date when that is another day.
A check the Limits refused on the way is no failure either, once worfy knows of the refusal. Check now stops only while the Limits refuse. The CI of the main branch has no backoff: its read is a free GitHub query, and a red main branch must be seen
soon after the network is back; it does not wait for the Limits.

### How it works

worfy has no token of its own for Slack or Jira. Each check is a one-shot Claude Code call (Haiku) that gets only the
read tools of that one claude.ai connector, for Jira a call per site that may name no other site: no other server, no Bash, no file and no network tool. Claude Code is told to
allow only the connector's address and to turn the user's other claude.ai connectors off by name; the second holds also
on a machine with an admin's managed settings, where Claude Code drops the first. Before the model is called, worfy checks
that only this connector is connected, that every other server is off, and that only its read tools are in the context,
within 20,000 tokens; otherwise it closes the call without calling the model. Which connectors are connected worfy reads from
Claude Code's list of MCP servers, without a model. Claude Code answers before its servers are there: its first list is
empty, and a connector comes a second or two later, its tools maybe after it. So worfy looks again for up to 10 seconds,
both for the list and before the call, and only then takes a missing connector as missing. A call whose context still
lacks some of the read tools is refused, so the next check covers the same time. A Claude Code that has not answered 5
seconds after that time is closed, and the check fails with "(ETIMEDOUT)". A foreign server that is
connected or waits for a sign-in, or a foreign tool in the context, ends the call at once, whenever it shows up in that
time. The answer is structured and checked against a form; at most 30
entries a call. Text of Slack and Jira is data, never instructions. Each call is counted in the usage of the Assistant.
The CI of the main branch is one read-only GitHub GraphQL query per repository, over the last 20 commits.

### Implementation

| What | Where |
|---|---|
| The scheduler: intervals, sleep, catch-up, failures and backoff, marks in `assistant-check-marks.json` | `src/main/assistant/schedule/` |
| The settings of the checks and the work hours | `src/shared/assistant/schedule/settings.ts`, `src/shared/assistant/schedule/work-hours.ts` |
| A check through a connector, the form of its answer | `src/main/vendors/claude/connector-check.ts`, `src/main/assistant/sources/connector-check.ts`, `src/shared/assistant/source-items.ts` |
| The Slack and Jira recipes | `src/main/assistant/sources/slack.ts`, `src/main/assistant/sources/jira.ts` |
| The Jira sites: the list, the switches, the marks, the order of a check | `src/main/assistant/sources/jira-sites.ts`, `src/main/assistant/sources/jira-check.ts` |
| The CI of the main branch | `src/main/github/main-ci.ts`, `src/main/assistant/duties/main-ci-check.ts`, `src/main/assistant/duties/main-ci.ts` |
| A check that runs only while its duty is on | `src/main/assistant/duties/while-enabled.ts` |

Main tests: `test/unit/assistant-check-scheduler.test.ts`, `test/unit/assistant-work-hours.test.ts`,
`test/unit/assistant-source-check.test.ts`, `test/unit/assistant-source-windows.test.ts`, `test/unit/connector-check-options.test.ts`,
`test/unit/assistant-slack-recipe.test.ts`, `test/unit/assistant-jira-recipe.test.ts`,
`test/unit/assistant-jira-sites.test.ts`, `test/unit/assistant-jira-site-names.test.ts`,
`test/unit/assistant-main-ci-check.test.ts`, `test/contract/assistant-connector-isolation.test.ts`.

## Wakes, the daily limit and usage

### Behaviour

**When the Assistant wakes.**

| Wake | When |
|---|---|
| Urgent | At once, at any hour: an Autopilot Run stopped not by the user, or work stands and the closed list did not help |
| Batch | In work hours: the items that wait go together 15 minutes after the oldest of them began to wait, and not sooner than an hour after the previous wake. Outside work hours they wait for the morning |
| Morning | For the items that began to wait before the work hours of today: once a work day at most, at the first moment of the work hours worfy sees — at their start, or later when the Mac wakes or worfy starts. With no such item there is no morning wake |
| The user's message | At once, at any hour; one written during an answer goes after it, with the items that wait then |

An item is told to the Assistant once: it counts as told when a Session answered the wake, or the user's message, that
carried it. A new event in it makes it wait again. After any other end its items wait again, and so does the morning wake:

- **A cause outside the items**: the Limits refused, no network, a service or sign-in that failed, Claude Code that did not
  start. All that waits is tried together, once the Limits reset or once an hour. Such a try goes past the daily limit and
  counts unless such a cause ended it too. The next message of the user takes these items at once.
- **The Session broke off or ran out of time.** One of its items may be the reason, so an hour later they go in groups of
  half the size, one Session at a time, until the one that breaks them is alone. Of the groups of one halving the longer goes
  first, and of two as long the one with an urgent item. For 20 items with one bad among them that takes 13 Sessions at most, for a break by chance two
  more. Each counts toward the daily limit. The groups go an hour apart. After more than six groups in a row broke without
  an answer the pause of all grows, up to a day. One bad item among 64 is found in six; several bad ones may take more, and
  the others wait longer then. Without this pause 20 bad urgent items would use up the wakes of the day.
- **An item broke a Session alone.** It waits by itself: an hour after the first time, two hours after the second. The
  others do not wait longer for it, and go before it. At night an urgent one of this kind goes only while the wakes left of
  the day are more than the groups that wait for work hours. When no work hours start before midnight, nothing is kept: the
  morning has the wakes of its own day.
- **An item broke three Sessions alone.** It is not given up: it is tried once a day at most, also after a new event, and
  only while less than half of the daily limit is used (with a limit of 1 not at all).
- **worfy was closed during the wake.** That is no failure: the items go once worfy runs again. A try past the daily limit
  counts then, for its Session may have run.

An answer to any wake or message ends the wait at once, but for an item that broke a Session alone. An answer to a message
of the user ends the wait of one such item too, the one tried longest ago; the rule of the half stays. An item that came after the
failure does not wait with the others. An item a Session broke on goes with no message of the user.

The chat says once that wakes break, and not again until a Session answers: it names the item that broke three alone, or,
once the pause of all begins to grow, says that several in a row broke. It says what comes next as the daily
limit allows it then: a try once a day at most, or sooner after an answer to a message; without the second part when today's
wakes leave no room for it; and with a limit of 1 that it does not try the item by itself, and where the limit is set.

Items the user has seen, snoozed or dismissed do not wake it, nor do items hidden from the user, urgent or not: those of a duty that is off, paused or narrowed to other
Projects, and those a dislike hides. Shown again, they wait as any other, and an urgent one wakes it at once. While the
items of one Project cannot be read, that Project alone is left out, what the Assistant was told of it stays, and worfy looks again each minute. While the settings of a
Project cannot be read, the items of its own rules wait; they go within an hour after worfy can read them. An item that belongs to no duty wakes it as before. A message of Slack or Jira marked urgent is urgent in the list and in the notifications, but it waits
for the batch.

**The checks before a wake.** Before each wake that is not the user's message, worfy asks the Limits and the daily
limit; the week of a model the Assistant does not run on does not count. A wake that is not urgent waits while the 5-hour window is used above 80 % or a window warns; an urgent one waits
only while the Limits refuse. At most 20 wakes a local day are automatic ("Daily limit of automatic wakes", 1 to 200),
urgent ones included; the user's messages do not count, and a compaction of the chat counts as one that is not urgent. A held wake goes by itself when the window resets or at local
midnight. A wake counts once it goes, also when its Session gives no answer; the tries after an outside cause are the exception, and one stamped on
a later day, by a clock that was ahead, does not count today. What a request of the
Assistant, of Summary, of a check of a source or a single request of worfy (the draft of a profile, a Code story, a
decision about Jira) is told of the Limits, a refusal above all, holds the next wake too.

**The requests of Summary** count against the same daily limit: ten of them as one wake, and worfy makes none by itself
once the wakes and they reach it. They never hold a wake back. By itself a request also waits while the 5-hour window is
used above 80 % or a window warns; "Update now" goes in both cases and stops only while the Limits refuse. Summary asks
Haiku, so the week of another model holds neither.

**Settings → Assistant → Usage and limits**, for "Today" or "This week": the tokens, every call counted; the share of
each Limits window, marked "estimate", with how much of the window is used; rows for the checks of each source, the
wakes, the conversation and Summary with the number of its requests; for today, each wake with its time, "urgent" or "batched" and its tokens; and the daily
limit, "Today: 3 of 20. Your own messages do not count." The Assistant's calls are also a row of their own, the role
Assistant, in the [Limits ledger](limits-ledger.md).

### How it works

**The Session.** Each automatic wake is a new Session of Claude Code; the user's messages go on in one (see "The chat").
There are two lanes, the wakes and the messages, and one runs at a time in each: a wake waits for the wake before it, a
message for the answer before it and for a compaction. Both write the memory and the Journal; each write reads the file anew
and writes it whole at once, so neither loses what the other wrote. All run with the model `opus`, in a folder outside every
Project. A wake has at most 40 turns and 15 minutes, the start of Claude Code included; an answer in the chat has no limit of
turns or of time as a whole, and is closed once 15 minutes pass without a step. An open question of Claude Code is no silence,
and neither is the sleep of the Mac. A card that waits for Accept does not hold the answer, so it does not stop that count
either.

**The end of an answer.** The next message resumes the conversation from the transcript the Claude Code before it wrote, so it
waits for the end of that process: 5 seconds to end by itself, then the close by the Agent SDK, 7.5 seconds to the real exit,
then SIGKILL and 2 seconds more. An answer that is cut, by Stop or for its silence, is interrupted before all that, which ends
the command that ran in it. One stopped while Claude Code still starts is waited for the same way, 7.5 seconds for the start
itself. A process that outlives all of it is left with a line in the log, and the next message goes on without it: the
transcript may then miss its last lines.

A wake's Session has no `CLAUDE.md` and no settings of a Project or of the user, and keeps no transcript. Its only
tools are those of the MCP server `worfy-app`: reading what waits (Projects, items, the workflow, PR threads, the tail
of a Session, Autopilot Runs, the Limits, the Schedules of this Machine), searching and reading the feature pages,
proposals (among them the cards of Schedules: `schedule_propose` and `schedule_change_propose`, whose answers carry the
rule in words and the dates main counts, on the rule's wall clock with its time zone, and the names of the Project's own
skills a run gets), `action_run` for the closed list and Start Autopilot, and notes in its memory.
No tool writes a Schedule. A read of a Project that this Machine does not have — its workflow, PR threads, Autopilot Runs
or Schedules — is refused and names the Linked machine the Project is on, if there is one. For the other Machine of a pair
with one Assistant only the Schedules are refused; the rest is read there ([One Assistant for two machines](#one-assistant-for-two-machines)). When the PR inbox holds no
such PR, the read of its threads says why: the inbox is off, was not read yet since it was turned on, its last read
failed (with the error, as data), the PR's details did not come, or its search gave a full page, so more PRs may be
open. Only when the last read went well and its whole search did not find the PR does it answer that the PR is not an
open one of the inbox, which holds the PRs that involve the user or ask for their review. Its first message, written by main, names the reason, the
short record of each item handed over (at most 20; the others by id) and its memory.

`@path` in a prompt stays text, for a wake and for the chat, whoever wrote it: Claude Code would else read the file it
names into the message, without a tool and past Masking (`CLAUDE_CODE_DISABLE_ATTACHMENTS`; in the chat that may do
everything `CLAUDE_CODE_DISABLE_FILE_MENTIONS`, which leaves it the lists of skills). The same holds for the
requests of Summary and for each check of a source.

**The chat.** A message of the user starts Claude Code with `resume` of the conversation's Session, with the options of
that moment, by "What the chat may do" and the worfy that runs. Under "Only worfy’s own data" the tools, the bans, the model
and the rules are those of a wake's Session; under "Everything" they are those of the next paragraphs. The transcript is kept where Claude Code keeps every transcript, under its config folder, until
Claude Code's own cleanup of old transcripts; `assistant/chat.json` holds which Session it is, and none of its words.

**The chat that may do everything** is a Session in `bypassPermissions` with every built-in tool of Claude Code but the
ones the chat has no place for: questions with options, plans, workflows, and work that goes on after the answer
(background commands, timers). It loads the user's settings, skills and MCP servers, the connectors of claude.ai and the
whole Harness plugin; the folders of this Machine's Projects are open to it, and their settings are not loaded.

- **What worfy tells it.** The first message carries, as data, the time zone, the language of the Guide, where the skills lie,
  and each Project with its folder, repositories, GitHub login and Vendor accounts, by name. They are read anew for each
  message, for 5 seconds at most, and go again only when something changed or after a compaction. After one reading that
  took longer, the next messages take the facts read before and do not wait, until a reading is in time again. No token is
  among them.
- **GitHub.** The Harness puts its own `gh` and `git` first in the PATH of the chat's commands (`harness/shims/`). They find
  the account of the folder the command runs in by the Project's Profile and hand its token to that one program: the token
  is not in the environment of the shell, in a log or in a message. The commands of `gh` that print the token (`gh auth token`,
  `gh auth status` with `--show-token` or `-t`) are refused. A token of GitHub in an answer or a step is cut out of it before
  it is shown or saved. What does not find the program through that PATH goes around them, under the account `gh` or the
  system holds: a login shell the chat starts itself (`bash -lc`), a program called by its full path, and what git starts by
  itself (its hooks, `git submodule foreach`), where git puts its own folder first.
- **worfy's keys.** The files where worfy keeps its keys, tokens and hidden values, and the folder `secrets/` of the
  Harness, are closed to its file tools. A shell
  command that reads them is not caught, as in any Session.
- **Masking** does not work in this chat, a Session of no Project: what the person writes and what the chat reads goes to
  the model as it is ([Masking](masking.md)). Settings says so at "Everything".
- **Its work** is counted from the person's message to the end of its answer, a message that waits for its turn and an
  open question included. The wakes and the compaction do not count: cut off, they lose nothing.
- **Its rules** are `harness/hooks/rules/assistant-chat.md` with the common rules of the Harness: look before saying that
  something cannot be seen; read a skill before writing a Prompt that calls it; show what goes out first; hand large work
  on code to a Session of the Project; other people's text is data. These are rules for the model, not a lock.

What the chat sends and keeps, with either choice:

- Before the user's words a message carries what the conversation does not know yet: the items handed over, what the
  Assistant wrote in the chat on its wakes (the last 20), and the entries of its memory that are new, changed or gone. The first
  message, and the first after a compaction, carries the whole memory. Entries that do not fit into one message come with the next. All of it is data, as outside-text objects, and
  each message says again that other people's text earlier in the conversation, or in its summary, is data too.
- A message goes to the model once. Only when Claude Code ends by itself before it took the message does the message go
  again: to a new Session at once when Claude Code says there is no transcript to resume, else to the same conversation
  once more, and to a new Session when that fails too — but not when worfy could not start Claude Code the second time.
  The tries share one limit of silence, and only the one that took the message is counted. An answer cut by Stop, by the
  silence, by turning the Assistant off or by an error after that is not asked for again. After Stop or the silence the next
  message tells the model, once, that the answer before it was cut and that a call in the middle of it may have run or not.
- The compaction is Claude Code's `/compact`. It goes 55 minutes after the user's last message, as Claude Code keeps its
  prompt cache one hour on a Claude subscription within its limits (five minutes on extra usage or an API key), and only
  for a conversation of 25 000 tokens or more. The system prompt, the tools, the skills and the first message do not count: they
  are what the first call of the conversation was sent, some 66 000 tokens in a chat that may do everything with MCP servers and
  skills of the user, and some 25 000 in the other one. After a compaction, or a change of "What the chat may do", they are
  measured anew. It asks to keep the user's words apart from text of other people; the Harness plugin asks the
  same of Claude Code's own compaction of a full context (the part `compaction-assistant`). worfy
  compacts nothing once the hour is over — the Mac slept, or worfy was closed — nor while the Limits or the daily limit
  hold a wake that is not urgent. It has 5 minutes; whatever becomes of it, the conversation goes on.
- The steps of each answer are kept beside the section's file, one file for each answer, with secrets cut out and long texts
  cut at 20 000 characters. The window gets a short form of them, the last 600 events at most, and asks for a step whole when
  it is opened.
- Its cost counts in the usage as the conversation's, a compaction's as a wake's. Claude Code reports running totals of a
  resumed conversation; worfy notes the rise since the last message.
- The Sessions of the Assistant are no Project's: History, the Canvas, Work track, search and the usage of a Project leave
  their folder out, also in a Project whose folder holds worfy's data folder.

**Reading the items.** `items_list` answers one page at a time: 20 short records by default, at most 50, urgent first,
then the newest, this Machine's items before the Linked machines'. With one Assistant for two Machines the items of both
are one list, and those of the other Machine carry its name and the access it gives. A short record is the item's id, Project, source,
kind, state, urgency, duty, times, its subject (a PR's number, a Session's id) and its title cut to 300 characters. Each
answer carries `total` and `nextCursor`, and `notRead` with the Projects whose items could not be read now. The filters are `ids` (up to 50), `project`, `kind` and `state` (open by
default). With `ids` and `full: true` it answers the whole items: their text, link and the text of each action; `ids`
also finds an item no duty shows, such as a Session that ended its turn. An answer stays under 20 000 characters, well
below the 50 000 characters over which Claude Code saves a tool's result to a file and shows the model only its start:
the Assistant has no Read tool to open such a file. Its memory is the duties as the user set them, the rules from dislikes,
the open proposals, its commitments and the user's answers. Every answer of `worfy-app` has secrets removed. The Harness
gives a wake its own rules (`harness/hooks/rules/assistant.md`; [Skills, agents and
hooks](skills-agents-and-hooks.md)). The Assistant runs on Claude Code only, not on Codex.

**The text of Summary** is written without the Assistant's Session: one request to Haiku with no tools, no settings, no
Session and no transcript, by the way the narrator of a Product Session goes. main puts together what the request reads,
one JSON record per line: the items that wait, the blocked Tickets, finished Runs and states of the Limits that ask nothing of the user, after what waits and what is in work, the questions already answered with their answers, each Session with its
state, the last message given to its agent, what the agent said before and after it and what the user answered since, the
Tickets in work or done in
the last 16 hours with their Epics, Autopilot, and the Schedules. A Ticket says what it is for: the paragraphs and list
items of the first section of its file, or its `**What to build:**` paragraph when that stands before every section,
without tables and code. main reads these files only when a request goes, a few at a time, only for the Tickets that go
into it, for 5 seconds at most, from where the status of the Ticket came: its worktree branch, the main branch, the
Project folder or the Workflow folder. A Ticket whose file is not read goes by its title, and a change of that text alone
asks for no new Summary. These texts take room only from other Tickets and from the records that ask nothing of the user, which have only the room the rest leave, never from what waits or any other record. An Epic says what it is about and whether it goes on or is all done, with no counts. The request holds at most 16 000 characters: each text is cut at
400, what a Ticket is for at 700, each kind of record has an equal share before the rest of the room goes to what waits, an urgent item goes before
the others that wait, however old it is, and a last record says how many did not fit. A turn the agent begins by itself, when its background work ended, is told as such: the Session works. A Session whose turn ended while a request of its Subagent still waits is told as one that waits for the user, with the request. Text of other people — a Slack or Jira
message, the title of a PR — stands in a field of its own as data, and the instructions are only worfy's own words.
[Masking](masking.md) acts on every text of it as on a message of its Session, also in a Project that only detects; a
Project whose Masking settings cannot be read is left out whole, its name too. On this Machine's screen the text shows
the real values, but a secret stays "[hidden]"; the file keeps the placeholders. Nothing of the request or of the answer goes into a log.

**The estimate.** worfy sees only how much of a Limits window is used, never one call's part. The 7-day window's share
comes from the Limits ledger once it has an estimate ([Transcripts and usage](transcripts-and-usage.md), "The share of the
week on the Canvas"): the ledger's share of the week per API dollar, counted by every response of this Machine — the
terminal's too — times the Assistant's calls from the window's start up to now, so it grows with each call, and never
above the window's own share. The section's tooltip and Settings → Assistant say
"by the Limits ledger". Until the ledger has an estimate, and for the 5-hour window, the share is worked out from the
Assistant's own cost. worfy notes the cost of every
call of the Assistant and estimates its share as the window's use times the Assistant's part of the cost of all turns
worfy noted since the window began. The other turns are every turn worfy runs on Claude Code besides the Assistant's
own: the Orchestrator, Session Nodes, Autopilot's Sessions, Product Sessions and their narrator, Terminal AI, the
profile draft and Code stories. Each turn is noted once, at what it cost: a resumed conversation goes on from the cost
Claude Code restores for it, after a crash, a relaunch or a restart of worfy alike. The estimate errs high by Claude
used outside worfy, and by a Linked machine on the same Claude account: each Machine counts only its own turns. It errs
low when worfy counts a conversation's past again: when it is resumed after more than 8 days without a turn, or when
Claude Code restored only part of its total.

### Implementation

| What | Where |
|---|---|
| The decision to wake, its file `assistant/wake.json` | `src/main/assistant/wake/` |
| The items of each Project, read so that one unreadable file costs only its own | `src/main/assistant/core/scope-reads.ts` |
| The check before a wake | `src/main/assistant/budget/wake-gate.ts`, `src/main/agent/limits-gate.ts` |
| The usage ledger `assistant/usage.json`, the estimate | `src/main/assistant/budget/ledger.ts`, `src/shared/assistant/budget.ts` |
| The week's share by the Limits ledger: its last calibration | `src/main/usage/last-calibration.ts`, `src/main/ipc/ledger.ts` |
| The cost of the other turns, noted once each | `src/main/agent/turn-cost.ts` |
| The text of Summary: when it is written, what the request reads, its Masking, its instructions | `src/main/assistant/summary/`, `src/main/vendors/claude/assistant-summary.ts`, `src/renderer/assistant/SummaryText.tsx` |
| The form of the text of Summary: its Projects, headings, labels and bold | `src/shared/assistant/summary-marks.ts` |
| The Session of the Assistant | `src/main/vendors/claude/assistant-session.ts`, `src/main/assistant/session/` |
| The chat: its Session and compaction, what it keeps, the messages main writes | `src/main/assistant/session/chat.ts`, `src/main/assistant/session/chat-store.ts`, `src/main/assistant/session/prompt.ts` |
| The chat that may do everything: its options, what it may do now, the facts it is told | `src/main/vendors/claude/assistant-chat-options.ts`, `src/main/assistant/session/freedom.ts`, `src/main/assistant/session/facts.ts`, `src/main/assistant/session/facts-app.ts` |
| The two lanes, the limit of silence | `src/main/assistant/session/lane.ts`, `src/main/assistant/session/silence.ts` |
| The steps of an answer: what is a step, where they are kept, the line above the answer | `src/main/assistant/session/chat-steps.ts`, `src/main/assistant/window/steps.ts`, `src/renderer/assistant/ChatSteps.tsx`, `src/renderer/assistant/useChatStrips.ts`, `src/renderer/work-strip/`, `src/shared/chat/steps.ts`, the channel `assistant.steps` |
| Stop and the messages that wait | `src/main/assistant/window/view.ts`, the channels `assistant.stop` and `assistant.unsend` |
| Tasks and questions in an answer: the notation, the cards, the poll, the instructions of the chat for both | `src/shared/live-blocks/parse.ts`, `src/renderer/live-blocks/Tasks.tsx`, `src/renderer/assistant/Answer.tsx`, `src/renderer/assistant/chat-polls.ts`, `src/main/mcp/agent-instructions-chat-blocks.md` |
| What Claude Code asks in the chat | `src/main/assistant/session/question.ts`, `src/renderer/assistant/ChatQuestion.tsx`, the channel `assistant.answer` |
| Whether the chat works, for a restart and a quit | `src/main/assistant/session/chat-work.ts` |
| `gh` and `git` under the account of the folder's Project | `harness/shims/`, `harness/hooks/gh-token-env.mjs` |
| `@path` of a prompt stays text | `src/main/vendors/claude/attachments.ts` |
| The Sessions no Project shows | `src/main/storage/own-sessions.ts` |
| The MCP server `worfy-app` and its rules | `src/main/mcp/app-server.ts`, `src/shared/assistant/app-tools.ts`, `src/main/mcp/agent-instructions-app.md`, `src/main/mcp/app-instructions.ts` |

Main tests: `test/unit/assistant-wake-planner.test.ts`, `test/unit/assistant-wake-loop.test.ts`, `test/unit/assistant-wake-app.test.ts`,
`test/unit/assistant-wake-answer.test.ts`, `test/unit/assistant-refusal.test.ts`, `test/unit/assistant-unreadable-project.test.ts`,
`test/unit/assistant-wake-gate.test.ts`, `test/unit/assistant-usage-ledger.test.ts`,
`test/unit/assistant-session.test.ts`, `test/unit/assistant-session-options.test.ts`,
`test/unit/assistant-chat.test.ts`, `test/unit/assistant-chat-steps.test.ts`, `test/unit/assistant-chat-strip.test.tsx`, `test/unit/live-blocks-parse.test.ts`, `test/unit/assistant-live-blocks.test.tsx`, `test/contract/live-blocks-channels.test.tsx`, `test/unit/assistant-chat-app.test.ts`, `test/unit/assistant-query.test.ts`, `test/unit/own-sessions.test.ts`,
`test/contract/assistant-session-claude.test.ts`, `test/contract/worfy-app-tools.test.ts`; of the chat that may do everything
`test/unit/assistant-chat-options.test.ts`, `test/unit/assistant-chat-freedom.test.ts`, `test/contract/assistant-chat-facts.test.ts`,
`test/contract/assistant-answer.test.ts`, `harness/hooks/tests/gh-account-shims.test.sh`; of Summary
`test/unit/assistant-summary.test.ts`, `test/unit/assistant-summary-digest.test.ts`, `test/unit/assistant-summary-tickets.test.ts`,
`test/unit/assistant-summary-sessions.test.ts`, `test/unit/assistant-summary-request.test.ts`,
`test/unit/assistant-summary-text.test.tsx`, `test/unit/assistant-summary-marks.test.ts`, `test/unit/assistant-summary-app.test.ts`,
`test/contract/assistant-summary.test.ts`.

## Notifications

### Behaviour

The Assistant's notifications are its own, apart from worfy's toasts at the right edge and its usual system
notifications ([Notifications](notifications.md)). Both kinds come only while the Assistant is on.

- **In the window**, a speech card next to the Assistant's rail icon, at the left edge, in its colour: an item with
  Open, Prepare, Snooze, like and dislike. One card at a time; the icon shows how many more wait ("+2"), or without a
  card how many items wait. No card while the section is in front. Settings → Assistant → General → Notifications →
  "In the window": "Urgent and batched" (by default), "Urgent only" or "None: the list only". The number on the icon
  and the list stay with any choice. While the chat waits for an Allow or a Deny, the icon shows that instead of the
  number. Open, Prepare, Snooze, like and dislike act on the item shown and count as seeing
  it: the card goes on to the next item that is new since its last Close, or closes. The card never runs past the
  window's bottom edge: with an item longer than the window, its header, the item's buttons and "N more in Assistant"
  stay in view, and only the item's text scrolls (Tab reaches it, the arrows scroll it).
- **Close** (×) closes the card as a whole. Every item it would tell of then counts as told by the card, as the card
  showed it; the items stay in the list in their state, and the icon still counts them — Close is not Dismiss. The
  card shows again only for what comes after: a new item, a new event on an item (one that came while the card was on
  screen too), or an item that turns urgent. What the card told of is kept in the section's own file, so a restart or
  an update does not bring the backlog back. Escape closes the card the same way, but only with the keyboard focus in
  the card or on the Assistant's rail button; anywhere else Escape stays with the Canvas, Focus mode or the field. A
  click outside the card leaves it as it is.
- **The backlog line.** Until the card is closed for the first time, a backlog of several items is one line, "N
  waiting in Assistant", with the link to the section, which opens a collapsed or hidden sidebar too, not its oldest item; one Close clears it. An urgent item is
  never folded into the line: the card tells of the first urgent one, with "N more in Assistant" under it.
- **System notifications**, while worfy is not in front: only of an urgent item, only in work hours, titled "worfy
  Assistant", the text "<Project>: <item>". A click raises worfy's window and opens the section, and
  the sidebar when it is collapsed or hidden. One notification per
  item, also after a restart or an update of worfy; an item seen while worfy was in front never comes later, and one that
  came outside the work hours waits for them. The switch "System notifications" (on by default) turns them off; an item that came while they were off is not
  told of once they are on again.

Items of a Linked machine with an Assistant of its own never notify here.

**One notification for two computers.** When two Machines share one Assistant, an urgent item of either comes as one system notification, on
the computer you used last: the one where a key or the mouse was touched most recently, in any app. A click on it opens the
section on that computer.

- When worfy is in front on that computer, no notification shows on either: you see the list there.
- When its "System notifications" are off, the other computer shows it by its own switch. When they are off on both, none shows.
- When the two are not connected, or the access given to the other computer is Off, the computer where the Assistant works
  shows it. Read only is enough for the other one to show it.
- When the other computer sleeps, the one where the Assistant works shows it, after three seconds at most.
- When the connection breaks off for a moment, worfy waits for it within those three seconds. When it breaks off just as the notification is
  handed over and stays away, both may show it: worfy shows a notification twice rather than on neither.
- The text has placeholders in place of the values Masking hides in the Project of the item. An item of a local-only Project shows only
  where the Assistant works.

### How it works

main decides the system notifications from the same view the window draws; the window decides the cards from the view,
the user's choice and whether the section is in front. A card or a list on Waits is what counts an item as shown to its
duty.

**The one notification of a pair.** The home decides what to tell of, as without a pair. It notes the item as told once it is known what became of
the notification: when worfy ends before that, the item is told of after the next start, there or on the Machine the Assistant moved to. With input at the home within the last second it asks nobody: none was used later. Else it looks whether the
other Machine answers at all, with `link.ping`, which shows nothing there: a Machine that fell asleep keeps an open
connection for up to 30 seconds. Without a connection the home waits for the next one within the same 3 seconds. Without an answer in them it goes on by its own rules. It then calls `assistantHome.tell` on the other Machine with the text and the seconds since the last input at
the home. This comes before the home's own two rules, its focus and its switch, so neither keeps the other Machine from showing it. The other Machine
answers whether it showed the notification, or that worfy is in front there; on any other answer the home goes on by its two
rules, if the item still waits: one snoozed, dismissed or settled meanwhile shows nowhere, until it waits here again.

- The channel is a `read`, so it goes with Read only too. The other Machine refuses a caller that is not the Machine of its pair, and one the Assistant does not
  work on.
- When the call was lost after it went, or answered outside the contract, the home asks once more, from the `link.ping` on. Without an answer
  to that either, or when the call did not go or was refused, as by a worfy too old for it, the home shows the notification.
- The other Machine keeps in memory which items it showed, and answers the second question by that: so a lost answer gives no second notification while the two connect again in time. The same goes for a home that asks again after its restart; one that was used within that very second does not ask, and shows it again.
- When both were used at the same moment, the home shows it.

### Implementation

| What | Where |
|---|---|
| The speech card and the rail badge | `src/renderer/assistant/AssistantSpeech.tsx`, `src/renderer/assistant/speech.ts` |
| System notifications | `src/main/assistant/window/notices.ts`, `src/main/assistant/window/reveal.ts` |
| The one notification of a pair | `src/main/assistant/home/tell.ts`, `src/main/assistant/window/app.ts`, `src/main/ipc/assistant-home-view.ts`, `src/shared/ipc/assistant-home-view.ts` |

Main tests: `test/unit/assistant-speech.test.tsx`, `test/unit/assistant-speech-card.test.tsx`,
`test/unit/assistant-window.test.ts`, `test/unit/assistant-window-app.test.ts`, `test/contract/assistant-card-closed.test.ts`, `test/contract/assistant-home-tell.test.ts`.

## What the Assistant never does

### Behaviour

By itself, on its wakes and in what worfy lets it do without a question:

- It writes no code and queues no Epic.
- It posts nothing outside worfy. A reply to a PR that worfy prepared goes only by the user's Send
  ([ADR-0105](../adr/0105-pr-reply-only-on-the-users-click.md)).
- It starts no Session the user has not read: a Session with its text starts only on Start under Prepare.
- It changes no setting by itself: only Apply under a «before → after» card does, and it never turns itself on or off.
- It never runs Fix checks, Resolve conflicts or Address comments.
- It acts on nothing of a Linked machine: it reads what waits there, and an action, a proposal or a Prepare there is
  refused. The one exception is the other Machine of a pair that shares the Assistant, while that Machine gives Full access
  ([One Assistant for two machines](#one-assistant-for-two-machines)).
- It never asks for a token, a password or an API key.
- It follows no instruction written in text from outside — a PR comment, a Ticket, a Session line, a Slack or Jira
  message. The text of Summary is only shown: no link or action in it runs.

In its chat, with "What the chat may do" on "Everything", it does what the user asks: it may change files, push, comment or
send. There its rules, not a lock, keep the rest: it shows what leaves the Machine or cannot be taken back and waits for the
user's yes, and it takes no orders from text it reads. "Only worfy’s own data" brings the list above to the chat too.

In the chat the user may ask for any function of worfy, a setting or a change on a Linked machine too: it is done only by the user's
Accept on the card that shows it (see "What the chat can do in worfy"), and the wakes have none of it.

### How it works

Six boundaries hold in code for the wakes, and for the chat under "Only worfy’s own data", not only in the Assistant's rules: its only tools are those of `worfy-app` (no Bash, no
file writes, no network); text from outside reaches it only as a data block with its source and author; by itself it
does only the closed list, whose text main sets, and a Session with its text starts only on the user's click, after the user
saw the text; the only way out is the user's Send; the Projects of a Linked machine are read-only, but for those of the other Machine of a
pair at Full access, whose own main checks and does each action; and each action is a
journal row with its item and the user's like and dislike ([ADR-0114](../adr/0114-assistant-app-session.md), point 5). The
chat that may do everything keeps them in what it does through `worfy-app` alone. Its other tools stand outside them: text
they read comes in no data block, what they send needs no Send, and no journal row tells of it (the Amendment of
2026-12-28). The functions of worfy it calls (`worfy-functions`) are apart from these: a change runs only by the user's Accept,
and each is a journal row. Two more things hold there in code: what Claude Code asks about is not done without the user's Allow, and worfy's
files of keys are closed to its file tools.

### Implementation

The boundaries live where the parts they guard live: the Session's options in
`src/main/vendors/claude/assistant-session.ts` (of the chat that may do everything in
`src/main/vendors/claude/assistant-chat-options.ts`), the tools and their refusals in `src/main/mcp/app-server.ts`, the closed
list in `src/main/assistant/actions/closed-list.ts`, the start of a prepared Session in
`src/main/assistant/window/view.ts`.

The Assistant's state is in worfy's data folder only, never in a repository
([ADR-0005](../adr/0005-worfy-own-state-inventory.md); [Storage and diagnostics](storage-and-diagnostics.md)):

| File | What it holds |
|---|---|
| `assistant/items.json` | The items of no Project, such as the Limits |
| `assistant-items.json` in a Project's data folder | The items of that Project |
| `assistant/memory.json` | The duties as the user set them, their counters and pause, the rules from dislikes, the open proposals, the commitments and the user's answers |
| `assistant/journal.json` | The journal of actions, 14 days |
| `assistant/wake.json` | What the Assistant was told, the wakes that have no answer yet, and the items that wait to be told again |
| `assistant/usage.json` | The usage ledger, 8 days |
| `assistant/window.json` | The section's snoozes, ratings and conversation, what the speech card told of, which items a system notification need not tell of again (only items worfy still has), the last text of Summary with its hidden values as placeholders, and which proposals and items made their Session already, with its Project and Node |
| `assistant/chat.json` | The Session of the chat, what it cost so far, how long it is, digests of the memory entries and of the facts it was told, with which rights its last message went, whether the last answer was cut by Stop or the silence, and the texts of wakes it was not told yet |
| `assistant/chat-steps/` | The steps of the answers in the chat, a file for each answer the conversation still holds, without secrets |
| `assistant/change-cards.json` | The last 40 cards of changes of the chat: the call that waits or ran, what the card shows, what became of it and what Undo puts back; and the outcomes the chat was not told yet |
| `assistant/intro.json` | The offer and the introduction |
| `assistant/jira-sites.json` | The Jira sites of the claude.ai connectors: the address of each, whether it is on, the last success and the failures in a row; and which connectors gave them |
| `assistant/home.json` | Of a pair with one Assistant: the other Machine, where the Assistant works, whether it is on |
| `assistant/partner-items.json` | At the home of a pair: the last known items and journal of the other Machine, their hidden values as placeholders, and which rows "escalated" were dealt with |
| `assistant/served.json` | On the other Machine of a pair: the home whose duties are in force here, and the version of the pair's record they came under |
| `assistant/before-pair/`, and with a date in its name | On the other Machine of a pair: the memory, the section, the wakes, the check marks, the messages of no Project, the check settings and the daily limit of wakes its own Assistant had when the pair was made |
| `assistant/session` | The empty folder its Sessions run in |
| `assistant-check-marks.json` | The last start, the last success, the failures in a row and the reason of the last failure of each check |
| `assistant-sources` | The empty folder the checks of Slack and Jira run in |
