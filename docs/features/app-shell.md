# App shell

What surrounds the Canvas in every window, on every Project. Nine Features: the **Sidebar**, the **View buttons**, the
**Footer**, the **Command palette**, **Shortcuts**, the **Menu**, **Settings**, the **worfy Guide** and the **Theme**.
[Notifications](notifications.md), the tenth, has a page of its own. Terms are explained in [Concepts](concepts.md).

A window is the sidebar on the left, the main area on the right with the toolbar over it, and the footer across the whole
width at the bottom. The toolbar holds the title of the Project, the View buttons of its zone, the Limits (see
[Transcripts and usage](transcripts-and-usage.md)), the button that pauses the Project (see [Projects](projects.md)) and the "Search or run…" field of the Command palette. Eight View buttons
pick what the main area shows, and each stands in one of three zones: the toolbar, the sidebar's rail or the footer (see
[View buttons](#view-buttons)). Every view stays mounted while another one is shown, so switching back finds it as it was.

**The view a window starts on.** A window opens on the Orchestrator's conversation of the active Project, with the
Project panel beside it, or on the Canvas: "Open worfy on" in Settings → General, Orchestrator until changed, kept on the
Machine. Changing the Project keeps the view on screen. While the window shows another view the Canvas is laid out once,
unseen, and is hidden after that, so its first show finds React Flow, its Terminals and its Browsers at their real size.
When worfy cannot start the Orchestrator, "Starting the Orchestrator…" gives way to "The Orchestrator did not start:"
with the reason and **Retry**, which asks again. "Starting the Orchestrator…" stands only in a Project that has no
Orchestrator yet: otherwise its conversation is on screen while it starts. What a change of Project shows first is in
[Projects](projects.md#project-switcher). The start and the panel have their own page, [Project panel](project-panel.md).

A part that fails to render stays a part: a sidebar section, a tab of the Assistant or a view shows "This section failed
to render" (or "This tab…", "This view…") with the error's message and **Reload**, and the rest of the window keeps
working. An error outside all of them shows the message and **Reload window** instead of a blank window.

## Sidebar

### Behaviour

The column on the left of the window, 264 pixels wide until you drag its right edge (worfy-polish ticket 158). From the
top:

- **The strip**, as high as the toolbar. On macOS the traffic lights sit on its left. Then comes the wordmark "worfy" and,
  at the right edge, the button "Collapse sidebar" (⌘B, Ctrl+B on Windows). Dragging the strip moves the window.
- **The Project switcher**, a row of its own under the strip, as wide as the sidebar: the name of what the sidebar shows
  and a chevron at its right end. A long Project name has the whole row.
- **The rail**, a column of icons, one per section: first the Assistant, in its own colour and above a rule, then
  Projects, Sessions, Pull requests, Acceptance, Pipeline, Epics, ADR, and at its foot Health check, Machines and Settings. Under
  the sections of the top, after a thin line, stand the View buttons of the Sidebar zone, Pull requests, Jira and Acceptance by
  default (see [View buttons](#view-buttons)). The chosen section has an accent bar. A section's icon carries a badge that shows while
  its panel is not on screen, so while another section is open or the sidebar is collapsed: the number of busy Sessions of the Projects the switcher shows, in the colour of work, the
  number of pull requests that need you (review, answer or fix), the number of checks in Ready to check of
  [Acceptance](acceptance.md), in the colour of work, a dot while a Ticket in work is blocked or waits for
  someone, and the dot of the Linked machines.
- **The panel**, next to the rail. It shows one section: its name, which Projects it shows, its own buttons, and its list,
  which scrolls by itself.

**The width.** The right edge of the sidebar is a handle about 6 pixels wide: the pointer turns into a resize cursor over
it, and a line of the accent colour shows while the pointer rests on it, while it has the keyboard focus and while it is
dragged. Dragging it changes the width of the whole sidebar, live. The width is saved once, when the mouse button is let
go; Escape during a drag puts the width back where the drag started and saves nothing. The handle is a Tab stop: ← and →
move it by 16 pixels, Home and End to its bounds, and a key that moves it saves. A double click puts the default 264
pixels back. A press without a move, a drag back to where it started and a key against a bound save nothing; the drag
is also cancelled when the window loses focus, at the next press if a release was missed, and when the sidebar is collapsed
or hidden mid-drag.
The width stays between 220 and 640 pixels, and never wider than leaves the rest of the window 480 pixels; a window made
narrower only shows the sidebar narrower, never below 264 pixels, and a wider one shows the saved width again. The width
is one per Machine, the same in the normal view and in focus mode, and a sidebar opened again after it was collapsed or hidden comes back at
it. It counts in pixels of the page, so the interface scale enlarges it as it enlarges the rest of the window.

The rail is one Tab stop. ↑ and ↓ walk it and wrap round, Home and End go to its ends, and the section under the focus
opens at once. The section that is open is remembered for the window. A window that never chose a section opens on
Projects, not on the Assistant above it.

**The collapsed sidebar.** ⌘B and the button "Collapse sidebar" leave the rail in its place and take away the rest: the
panel, the Project switcher and the handle of the width. The toolbar then takes the whole width of the window, with the
button "Expand sidebar" at its left, and the rail, 48 pixels wide, stands under it down to the footer. The icons keep
their distance from the left edge of the window.

- **A click on an icon** of a section opens the sidebar on that section. A click on the icon of the section that is already
  open collapses the sidebar, in the normal view only.
- **No icon is chosen** while the sidebar is collapsed, and every section shows its number or dot, the last open one too.
- **The keys.** ↑, ↓, Home and End move only the focus; Enter or Space opens the section under it.
- **The focus** never gets lost: from the panel, the switcher or the handle it goes to the icon of the section that was open, and
  on an icon it stays there both ways.
- The View buttons, the card of the Assistant beside its icon, the tooltips, Health check and Settings work as in the open sidebar.
  The sections stay mounted, so what was typed in one is there when the sidebar opens.

The sidebar is hidden whole, with its rail, only in [focus mode](focus-mode.md), which has an answer of its own.

**The [Assistant](assistant.md)** (worfy-assistant ticket 14) is a section of its own: what waits over every Project of this Machine,
each item with its reason, its source and its duty, and Open, Prepare, Snooze and Dismiss; like and dislike on each of
its messages; the journal of its actions, each row with the item that caused it; a summary; the conversation; and its
usage line, whose share of Limits is marked as an estimate. Prepare shows the exact text of the Session before it starts;
nothing starts until Start. While the Assistant is on, its own notification is a card next to its rail icon, in its
colour, one at a time, the rest a number on the icon; when worfy is not in front, a system notification titled
"worfy Assistant" comes only for an urgent item and only in work hours, and a click opens the section. Settings →
Assistant → General → Notifications narrows them (worfy-assistant ticket 25): the card in the window tells of urgent and batched
items, of urgent ones only, or of none (the number on the icon and the list stay), and the system notification can be
turned off. Under an applied «before → after» card of the Assistant, Undo puts its settings back, unless one of them
changed since Apply.

The Assistant is off until the user turns it on (worfy-assistant ticket 16). worfy offers it once: on the page "Meet
Assistant" of [First run](onboarding.md#first-run) for a new user, in one notice in the corner for an existing one, and at
the top of the section while the offer stands — "Turn on and meet" or "Not now", which ends the offer for good. The first
time the Assistant is turned on, by the offer or in Settings → Assistant, it introduces itself in the conversation, in the
language of the Guide: who it is, what it does and what it can, which of Slack and Jira it sees connected in claude.ai
and where to connect the others (claude.ai → Settings → Connectors). It never asks for a token. It asks the work hours,
and a card "before → after" with the first setup follows: the work hours Monday to Friday, 09:00–18:00 in this Machine's
zone, unless chosen, and the check of each connected source. Nothing changes until Apply. worfy writes the introduction
itself, without a model, so it costs no tokens; an Assistant that was on before the introduction existed is not
introduced.

**Health check** is a button of the rail right above Machines, always there. It is not a section: it shows nothing in the
panel, and a click opens Settings → Health ([First run](onboarding.md#first-run) describes the rows). Like Settings, it is
not one of the tabs that ↑ and ↓ walk; Tab reaches it after them. Its dot is the worst level of the Health check report of
this Machine and every Project open on it:

| Dot | When |
|---|---|
| Red | A critical row is not OK: git, the Claude Code sign-in, the Harness, gh while a Project is on GitHub |
| Yellow | Only non-critical rows are not OK, such as the qmd models or git identity, or a row could not be checked |
| None | Every row is OK |
| Grey ring | There is no report yet at this start, "Check again" runs, or the only rows that are not OK are still being checked |

A row that could not be checked (no network, a timeout) never makes the dot red. The tooltip says "Health check" and why
the dot is there: "critical: Harness plugin", "non-critical: qmd models", "Couldn't check: <reason>", "checking: Harness on Claude Code", "everything works".
The button reads the report main already keeps and runs no check itself. There is no toast and no system notification
about a new red row: only the dot.

**The Project switcher** answers "All Projects" or one Project of the window's Machine:

- **All Projects** mixes the Projects in Sessions, Pull requests, Acceptance, Pipeline, Epics and ADR. Each of Sessions, Epics and
  ADR shows the open Project's list first, then the list of every other Project that has one, each under its name. A
  click on an Epic shows the Canvas, whatever view was on screen, and centres the Epic on it; an Epic of another Project
  opens that Project first. A click on a Session of
  another Project opens that Project, then the Session as a click in its own list does, once its Node is on the Canvas
  (within 15 seconds). A click on an ADR of another Project opens that Project, then the ADR.
- **One Project** opens that Project, as its row in the Projects section does, and the sections show it alone once it is
  open. When the Project cannot be opened, the switcher says why and keeps its answer. While the switcher is on one
  Project it follows the open one: opening another Project shows that one.
- Projects and Machines are not filtered: Projects is where Projects are opened, added and removed.

**The Projects section** shows each Project of the window's Machine as a card of two lines: the name and the branch, then
its live state, "N busy · N need you", or "quiet". A long branch stays on one line, takes at most half of it
and is cut with an ellipsis, so the name keeps the rest; its tooltip holds the whole branch. A [paused
Project](projects.md#the-pause-of-a-project) carries a chip with the pause mark alone after its name, its word in the tooltip. The switcher's menu gives a
branch at most half of an item the same way. Busy is in the colour of work, need you in the
colour of a block. A part that is zero or unknown is left out. "Need you" is the number of Asks in Needs you of the
Project's panel, the number its Work tab shows, read from the same list: a question or a permission request of a
Session, a Run, a Session or a Ticket to resume, a Ticket or a Product Session that waits for your answer, the pull
requests that need you (one Ask for all of them), the Schedules that wait for you, and Ready to check of Acceptance
(one Ask for all of it). An answer to a Ticket that reads "Sent" is not counted. The card counted
"N PR need you" and "N waits" before; a Ticket that waits for the team or for another Machine is no longer in the card's
number, and the dot of the Pipeline button still shows it ([Project panel](project-panel.md#needs-you)). A click on "N need you" opens the Project, then the
conversation of its Orchestrator with the panel on Work; a click anywhere else on the card opens the Project only. No
part of the live line is cut: a part that does not fit moves whole to the next line, without the " · " before it, and
the card grows with it. Each part has a tooltip that says what it counts: busy — the Sessions in a turn; need you — the
Asks that wait for you in Needs you of the Project panel. The same words are the description of the card itself, so the
keyboard focus on the card and a screen reader give them too. A Project of a Linked machine keeps its single line.

**The Acceptance section** shows the [Acceptance](acceptance.md) queue by Project: each Project's name, then a row per
group that holds a check of that Project — Ready to check, Update first, Waits for you, Failed — with its count. In work
and Older have no row there. A click opens the Acceptance view on that Project's first row of that group; the view is
over every Project, so the click opens no Project. With no row in any of those groups the section says "Nothing to
check". Its rail badge is the number of Ready to check of the Projects the switcher shows: under "All Projects" it is
the number the Acceptance View button counts.

**The Sessions section** lists the live Sessions, then the finished ones of the open Project in the group "Finished", each
with Archive: see [Sessions](sessions.md#session). "New session" and "Product Session" open the new Session at once.
In a sidebar narrower than 264 pixels "All Projects" or the Project's name takes a line of its own under the heading, and
the two buttons stand under each other once they do not fit side by side, so each reads whole.

In another Project's group, a Session shows the name Claude Code gives it, else "Session <id>", and "terminal" or
"desktop". That Project's Canvas is not read, so its worfy Sessions are not marked "worfy" there. "New session", "Product
Session" and History work with the open Project.

The answer is remembered for the window, as the open section is. A new window and a restart start from the last choice
made in any window. On one Project with no Project open, the sections show every Project. With no Project open, Epics,
Sessions and ADR keep their header and say "Open a Project to see its …".

While the sidebar is collapsed, the button that opens it again is at the left of the toolbar. In focus mode the bar of focus
mode has a button that hides and shows the sidebar whole, and the sidebar's strip has none. The keyboard focus follows the
button: collapsed from its strip, the focus is on the toolbar's button; opened from the toolbar, it is on the button in the
strip. The toolbar's title names the open Project alone while the sidebar shows the wordmark ("No Project open" with none),
and "worfy — <Project>" while the sidebar is collapsed.

### How it works

Each section is a file `src/renderer/shell/sidebar/<Name>Section.tsx` with its order and its rail entry: a title, an icon,
whether it stands at the foot and whether a window that chose no section may start on it. Every section stays mounted while another one is shown, so it keeps what it read and its
badge stays current; the others are only hidden. The switcher's answer and the open section are kept in the window's local
storage, in worfy's data folder. No setting of the app holds them.

The other Projects cost no watcher per Project in each window. Their Sessions and busy counts come in one answer from
main, `projectPulse.get`, and one event, `projectPulse.changed`; their Asks come from main's one hub of Asks, which the
Project panel reads too (`asks.get`, `asks.changed`). Main keeps one reader
for every window. It lists the folder of live Sessions in the Claude home every second while a window is subscribed, and
reads it again when it changed. Codex writes no such folder, so the busy count adds the Codex Sessions worfy itself runs,
in a turn now; worfy looks at them at every poll. They are counted and not listed: another Project's group shows no
Codex Session, and a Codex started outside worfy is not known. A process that died without removing its file changes no file, so while a Session is
live each poll also asks the system whether its process still runs, which starts no other process. The whole folder,
with the start-time check that tells a reused process number apart, is read again once a minute. The start time it
compares may have been read up to 30 seconds before, so a reused number is told within about 90 seconds. A Session of a
Project inside the open one is listed and counted once, under its own Project. A Linked machine gets no Project that
is kept on this Machine only. It takes the pull requests from the PR inbox as last read, so it makes no GitHub call of its own. It
takes the waits from the Stages it already computes for the windows. A window subscribes once and stays subscribed until
it closes. The other Projects' ADRs are read once with `docs.adrs`, each time the ADR section comes into the panel or a collapsed sidebar opens on it, with no
watcher. Only the open Project's documents are watched.

### Implementation

| What | Where |
|---|---|
| Strip, rail and panel | `src/renderer/shell/Sidebar.tsx`, `src/renderer/shell/shell.css` |
| Width of the sidebar and its edge | `src/renderer/shell/sidebar-width.ts`, `src/renderer/shell/SidebarResizeHandle.tsx`, the divider `src/renderer/theme/kit/Divider.tsx`, the bounds in `src/shared/settings/app-settings.ts` |
| The Assistant's section, speech card and Prepare | `src/renderer/shell/sidebar/AssistantSection.tsx`, `src/renderer/assistant/`, in main `src/main/assistant/window/` and `src/main/ipc/assistant.ts`, channels in `src/shared/ipc/assistant.ts`, tokens `--assistant*` in `src/renderer/theme/tokens.css` |
| The offer of the Assistant and its introduction | `src/renderer/assistant/Offer.tsx`, `src/renderer/assistant/offer-notice.ts`, the page in `src/renderer/shell/FirstRun.tsx`, in main `src/main/assistant/intro/` (its words in `src/main/assistant/intro/words/`), the state in `src/shared/assistant/intro.ts` |
| Health check button and its dot | `HealthRailButton` in `src/renderer/shell/Sidebar.tsx`, `openHealthCheck` in `src/renderer/settings/settings-window.ts`, the worst level in `src/shared/health/severity.ts`, the tokens `--health-critical` and `--health-warning` in `src/renderer/theme/tokens.css` |
| Frame of a section | `src/renderer/shell/SidebarSection.tsx`, `src/renderer/shell/sidebar-section.css` |
| Project switcher | `src/renderer/shell/ProjectSwitcher.tsx` |
| Answer, open section, badges | `src/renderer/shell/sidebar-scope.ts` |
| Live state of every Project | `src/shared/ipc/project-pulse.ts`, `src/main/claude-home/pulse.ts`, `src/main/ipc/project-pulse.ts`, `src/renderer/projects/useProjectPulse.ts` |
| "N need you" on a card, the Asks the badges count | `src/renderer/project-panel/asks-store.ts`, the hub `src/main/asks/hub.ts`, the count `needYouCount` in `src/shared/asks/asks.ts` |
| A Session of another Project, opened after its Project | `src/renderer/shell/session-request.ts` |
| Sections | `src/renderer/shell/sidebar/` |
| What a part that fails to render shows | `src/renderer/shell/ErrorBoundary.tsx`, `src/renderer/shell/error-boundary.css`; placed in `Sidebar.tsx`, `AppShell.tsx`, `src/renderer/assistant/AssistantPanel.tsx` and `src/renderer/main.tsx` |
| Rail entries of the sections | `src/renderer/shell/registry.ts` |

Main tests: `test/unit/sidebar-scope.test.tsx`, `test/unit/sidebar-collapse.test.tsx`, `test/unit/error-boundary.test.tsx`, `test/unit/sidebar-resize.test.tsx`, `test/e2e/sidebar-resize.spec.ts`, `test/unit/assistant-window.test.ts`, `test/unit/assistant-panel.test.tsx`, `test/unit/assistant-speech.test.tsx`, `test/unit/assistant-intro.test.ts`, `test/unit/assistant-offer.test.tsx`, `test/e2e/assistant.spec.ts`, `test/unit/sidebar-section.test.tsx`, `test/unit/health-rail-button.test.tsx`, `test/unit/acceptance-section.test.tsx`, `test/e2e/sidebar-rail.spec.ts`,
`test/e2e/sidebar-sections.spec.ts`.

## View buttons

### Behaviour

A View button switches the main area to one of eight views: **Canvas**, **Session**, **Pipeline** (see
[Workflow](workflow.md)), **Runs** (see [Flight Recorder](flight-recorder.md) and [Work track](work-track.md)), **Pull
requests** (see [Pull requests](pr-inbox.md)), **Jira**: the Jira epics of the open Project, each with its stories,
read through the Integration Jira and Confluence and never written (which epics to choose from:
[Open epics of Jira](#open-epics-of-jira)), and the Triage and the Research of an epic In work (see
[Triage of a Jira epic](#triage-of-a-jira-epic) and [Research of a Jira epic](#research-of-a-jira-epic)), **Acceptance** (see [Acceptance](acceptance.md)) and **Schedules**: the
Schedules of every Project of the Machine, each with its history (see [Schedules](schedules.md)). A Code story and the Changes of a Ticket have no
button: they open from their Ticket.

Each button stands in one of three zones, in an order of its own:

| Zone | Where | By default | Look |
|---|---|---|---|
| Header | The group of the toolbar, after the title of the Project | Canvas, Session | Icon, label and badge |
| Sidebar | A block of the rail under a thin line, after the sections of the top group and before Health check | Pull requests, Jira, Acceptance | A square of 34 pixels with an 18-pixel icon and a small window mark in its corner; the tooltip on the right |
| Footer | The left part of the footer | Pipeline, Runs, Schedules | 22 pixels high: icon, label and badge |

These pages call the top strip the toolbar; "Header" is the name of its zone in the button's menu. Where the buttons
stand is the layout. It is one per Machine, kept in the app settings of this computer, and every window of this computer
shows it and follows each change at once. No button can be hidden: each of the eight always stands in exactly one zone. A
zone may be empty and then draws nothing, except during a drag.

**Pressed, badges, tooltips.** The button of the view on screen is pressed, in whatever zone it stands, and a press on it
opens its view again. Runs opens the Run history at the newest Run and keeps the Project's choice between Run history
and Work track. The tooltips are "Canvas", "Session view", "Pipeline board", "Run history", "Pull requests of the open
Project", "Jira epics of the open Project", "Checks that wait for you" and "Schedules — sessions that start by time on this machine". Pull requests,
Acceptance and Schedules count the Asks of the Projects, the list behind Needs you of the Project panel and "N need you"
on the Project cards: Pull requests the pull requests of the open Project that need you, Acceptance the checks Ready to
check of every Project, Schedules those of every Project that wait for your Accept or are paused after failed runs.
Pipeline has a dot while a Ticket of the open Project is blocked or waits for a person, the team included, by its own
rule over the board. Canvas, Session, Runs and Jira have no badge. A screen reader hears the
badge as the button's description. On the rail a button shows no badge while the section of the same name stands there
with its own, and the window mark on its icon says that it opens a view of the main area, not a panel of the sidebar.

**Inactive.** Runs, Pull requests and Jira show the open Project. Without one they are dimmed in every zone, and their tooltip
says "Open a Project to see its Runs", "Open a Project to see its pull requests" or "Open a Project to see its Jira epics". An inactive button stays a Tab stop
and can be moved like any other, by its menu, its keys or a drag; a press on it opens nothing.

**Keyboard.** Each zone is one Tab stop. ← and → walk the buttons of the toolbar and of the footer, ↑ and ↓ those of the
rail. The rail's block is not one of the sections that ↑ and ↓ walk above it: a press switches the main area, not the
panel of the sidebar.

**Window width.** In the toolbar the buttons show their icons and labels. With four buttons or more they show their
icons alone in a window 1400 pixels wide or less, and with any number at 1100 pixels or less. In the footer the labels
show in a window wider than 1100 pixels; at 1100 or less a button shows its icon and badge, and its tooltip names it. On
the rail a button always shows its icon alone.

**The sidebar collapsed.** The rail stays in a [collapsed sidebar](#sidebar), and its View buttons stay on it: their menu,
their keys and a drag work as in the open one. Only where there is no rail, with the sidebar hidden in focus mode, do they
belong to the end of the toolbar's group after a thin line, and there the layer of focus mode covers them.

**Focus mode.** The layer of [focus mode](focus-mode.md) covers the toolbar with the main area. The View buttons of the
rail and of the footer are inert while it is on: the view under the layer is not seen, so there is nothing to switch.
The version chip of the footer keeps working.

**Moving a button.**

- **The menu.** A right click on a View button, a click with two fingers on a touchpad, or Shift+F10 on the focused
  button opens its menu. Under the heading "Move to" come **Header**, **Sidebar** and **Footer** as a choice of one: the
  zone the button stands in is checked and inactive. "Move to" is a heading, not a submenu. Then a line and **Reset
  layout**, inactive while the layout is the default one. Move to puts the button at the end of that zone, and the focus
  follows it there, on the rail of a collapsed sidebar too.
- **The keys.** ⌥← and ⌥→ in the toolbar and the footer, ⌥↑ and ⌥↓ on the rail, move the focused button within its zone,
  and the focus stays on it. At the edge of a zone the keys do nothing: only the menu or a drag takes a button to another
  zone. A key pressed again before the last move is saved steps on from the place that move asked for.
- **A drag.** A View button can be dragged with the mouse, an inactive one too, within its zone or into another one.
  While the drag goes, every zone on screen has a dashed accent frame, the one under the pointer a solid one, and a line
  marks the gap the button will land in: a vertical one in the toolbar and the footer, a horizontal one on the rail. The
  gap is before the first button whose middle is past the pointer, or after the last one. An empty zone shows a place of
  one button, "Drop here", only during a drag. Escape, or letting go outside a zone, ends the drag and changes nothing. A
  zone takes only a drag that began in its own window. A drag whose button goes away before it ends (another window moved
  it) ends at once.
- **Reset layout** puts every button back in its default zone and place. Settings → General has the same button in its
  row "View buttons", inactive while the layout is the default one; when main does not save the reset, the row says
  "Not saved: …" with the reason.

**While a view is read.** Every view, and every section of the sidebar, that waits for its first answer shows the grey
outlines of what comes: rows, columns with cards, lanes, the lines of a diff. They are seen after 150 ms, so a quick answer
does not blink, and after 5 seconds "Still loading…" stands over them, with the name of the Linked machine in its window. A
short read inside a view — a line of Settings, a popover, a button — has a small ring and its words instead, such as
"Reading the plan…". A view says that it has nothing, "No Schedules yet" for one, only when it has read that. One that was
not read says why, with "Retry", which reads it again and shows the outlines meanwhile. A section of the sidebar and the
Schedules view say the same of the list of the Projects when that was not read. What was read before stays on the
screen while it is read again, and under the reason when that later read failed. The outlines and the ring stand still in a hidden window and when the system asks for less
motion; a screen reader hears one message, for example "Loading the Pipeline…". The chat and Results follow the same rules
(see [Transcripts and usage](transcripts-and-usage.md) and [Results](results.md)). The Acceptance view says with words
that it is reading. Acceptance, the view and the section of the sidebar, the text of
one ADR and a search for pull requests give the reason without "Retry"; the button of the Jira view is "Try again".

#### Windows

Alt+← and Alt+→, and Alt+↑ and Alt+↓ on the rail, move a button. Shift+F10 and the menu key open its menu under the
button. The window keeps its system frame and title bar there; the zones and the footer are the same as on macOS.

#### On a Linked machine

A window on a Linked machine's Project shows the layout of this computer, and a move in it changes the layout of this
computer: the app settings are read and written here, not on the Linked machine. Its badges count what its own views
show, and the tooltip of Schedules says "on the Linked machine", whose Schedules its view shows.

### How it works

One registry holds the views of the main area, the eight with a button among them; the Code story, the Changes of a
Ticket and the Epic overview open from what they show. Each view's name, tooltip, icon,
badge, whether it needs a Project and what a press opens are written there once, and the View rows of the Command
palette are built from it too. A badge reads the source its view already reads: every view stays mounted, so a badge
asks main and GitHub for nothing new.

The layout is the field `viewButtons` of the app settings. It is absent until the person moves a button, which means the
default layout. Main repairs what it reads and what a window sends: an unknown id is dropped, of a repeated id the first
stays, a missing id goes to the end of its default zone, and anything but three lists is the default layout. A damaged
field never makes the rest of the settings unreadable. Each move is one write of the whole layout, and Reset layout is
one write that removes the field. Every window hears it through `appSettings.changed`. The settings channels are `local`
([ADR-0053](../adr/0053-several-screens-on-one-project.md)), so a Linked machine's window reads and writes the app
settings of this computer. The layout is one more piece of worfy's own state
([ADR-0005](../adr/0005-worfy-own-state-inventory.md)), and no ADR of its own was needed.

The drag is native HTML5 drag and drop, with no library, as in the queue of Autopilot. It is kept in the window's own
module, so a zone takes a drop only from a drag that began in its own window and carries a View button. While it goes,
the shell carries `data-view-drag`, and the whole toolbar stops being the area that moves the window: such an area gets
no drag events.

### Implementation

| What | Where |
|---|---|
| The registry of the views: names, tooltips, icons, badges, what a press opens, the View rows of the palette | `src/renderer/shell/views.tsx` |
| The layout, its default and its repair | `src/shared/layout/view-buttons.ts`; the field `viewButtons` in `src/shared/settings/app-settings.ts`, read and saved by `src/main/settings/store.ts` |
| A zone: its group, the menu, the keys and the drag | `src/renderer/shell/ViewZone.tsx`, the kit `src/renderer/theme/kit/ToggleGroup.tsx`, `src/renderer/theme/kit/ContextMenu.tsx` and `src/renderer/theme/kit/Menu.tsx` |
| One button in the look of its zone | `src/renderer/shell/ViewButton.tsx`, `src/renderer/shell/shell.css` |
| Where the zones are drawn | The toolbar `src/renderer/shell/Toolbar.tsx`, the rail `src/renderer/shell/Sidebar.tsx`, the footer `src/renderer/shell/footer/Footer.tsx` |
| Reset layout in Settings | `src/renderer/settings/GeneralSection.tsx` |
| The outlines of a view, the ring with words, a read that failed | `src/renderer/theme/kit/Skeleton.tsx`, `src/renderer/theme/kit/Spinner.tsx`, `src/renderer/theme/kit/loading.ts`; in a section of the sidebar `src/renderer/shell/sidebar/SectionLoading.tsx` |

Main tests: `test/unit/views-loading.test.tsx`, `test/unit/kit-skeleton.test.tsx`, `test/unit/view-buttons.test.ts`, `test/unit/view-registry.test.tsx`, `test/unit/view-zones.test.tsx`,
`test/unit/settings-reset-layout.test.tsx`, `test/unit/toolbar-runs.test.tsx`, `test/contract/app-settings.test.ts`,
`test/e2e/view-buttons.spec.ts`, `test/e2e/toolbar.spec.ts`.

## Which Jira site a Project works with

### Behaviour

A Project works with one Jira site, and worfy reads the epics of that one alone. With one Integration Jira and Confluence on,
whose sign-in reaches one site, there is nothing to choose. When two such Integrations are on, or one reaches
several sites, the Jira view asks once: **Which Jira is this Project's?** Each site stands there by its address with the
label of its Integration, and none is marked for the person. An Integration that does not answer is named with the reason, and
**Ask again** asks once more; the sites of the others can be chosen. Until **Use this site** worfy reads no epic, and
two Integrations are not asked for anything but their sites.

The choice is kept with the Project. It stands in Project settings → Integrations as the line **Jira site**, where
**Change the site** opens the same question. While an epic is In work only its own site is taken: worfy says to unlink the
epics first. After a change the lists and the epic of the site before leave the window, a read that was going on ends, and
the words in the field and the search for them are cleared: they were for the other site. The same when another Integration
or another sign-in takes the place of the one before, though no site was chosen yet, and when worfy asks whose Jira it is. A
new token of the Integration is another sign-in as soon as it is saved, before its check is answered. A
search goes only to the Jira its words were typed for.

The address of an issue names its site, so with one Integration that reaches several sites an issue also opens by its
address, and its Start work makes that site the Project's. When the chosen Integration is turned off or
removed, nothing is In work and one other is on, that one is read; with several others on worfy asks again.
A window on a Linked machine shows neither the view nor the line.

### Implementation

| What | Where |
|---|---|
| When to ask, the sites of each Integration, the choice | `siteNow`, `sites` and `chooseSite` of `src/main/jira/link.ts` |
| The question and the line in Project settings | `src/renderer/jira/SiteChoice.tsx` |
| The channels `jira.sites` and `jira.chooseSite`; the state `choose-site` | `src/shared/ipc/jira.ts`, `src/shared/jira/state.ts` |

Tests: `test/contract/jira-project-site.test.ts`, `test/unit/jira-view-site.test.tsx`, `test/unit/integrations-section.test.tsx`.

## Open epics of Jira

### Behaviour

On the left of the Jira view, under the field **Key, link or words** and the group **In work**, stands the group **Open
epics**, so nobody has to look up a key. Its switch has two sides:

- **Mine**, which is there first: the open epics the person is the assignee of, and those with an open issue assigned to the
  person, since an epic is often nobody's. A row of an epic that is not the person's says why it is there: "2 of your
  issues". The reporter and the watchers do not count.
- **All**: every epic of the site that is not closed.

The choice is one for all Projects of the window; after a restart of worfy it is Mine again. When Mine has no epic, the
group says so and offers **Show all**.

The newest epic stands first, by the time of creation. A row has the title, the key, the status in the team's words and the
time of the last change; a press opens the epic as its key in the field does. An epic In work stands in that group alone. An
epic is told by the level of its type in Jira, and an open one by the category of its status: a team may call both as it likes.

**Search by words.** Words in the field, then Enter or **Search**, look for open epics of the whole site by their title,
whatever the switch says. An epic is found when every word is the start of a word of its title. Jira does not index small
words such as "the" and "of": beside whole words they are passed over, and alone they find nothing. So with a small word among
them only the last word may be unfinished: "export of rep" finds "Export of reports", "exp of reports" does not. A word with an apostrophe has to be whole too: "customer's". Jira tells the Russian letters "ё" and
"е" apart: "отчет" does not find "отчёт".

What was found stands in place of the list, under "Found:" and the words; **Clear** or Esc brings the list back. While the
person types nothing is searched for. A key or an address in the same field opens its issue, and the button then says
**Open**. An address may stand without `https://`: it has no space, a dot or a port before its first `/`, and it
names an issue; "search/browse" and "Node.js/React" are words. A word that looks like a key, such as `utf-8`, is taken for one: type `utf 8`. Signs only part the words, and an
emoji is not looked for. A search takes 40 words and 255 characters at most, so a whole title can be pasted, and no tab or
line break. A longer text is not cut: the field says so, and nothing is searched for.

A list is read when it is first turned to, once more when the view opens again or the settings it opened are closed, and
by **Refresh**; never by a timer. The first Start work chooses the site of the Project, and a list is read once more after it
in three cases: it failed and has no page to go on from, it had no epic, or it is not known to be of that site. Rows of a site that is known to be another
go at once; while the site is not known the rows stay until the new list is there.
**Show more** reads the next page. When a page has nothing but epics that are shown already, worfy reads on, five pages at
most. An epic opened after it was closed in Jira leaves the lists.

When Jira does not answer, the group says why and offers **Try again**, with **Sign in to Jira** for an ended sign-in. What was
read stays, and an issue still opens by its key. **Try again** goes on where the reading stopped; when Jira refused the
page, or nothing was read yet, it begins anew. A failure of one list is not under another. With no epic to show the group says so,
and a search says what it looked for.

The right side of the view says it too when the failure stops more than the list: Jira does not answer or asks to wait, the
sign-in ended, a tool is closed. The epic that is open stays there, and the line goes when Jira answers the list again. A
failed call of the right side keeps its own line.

**Limits.** Mine does not look for the epic of a sub-task: that stands under a story, and only what an issue stands under
directly counts. It looks at the 500 newest open issues of the person at most, in five pages; when there are more, a line under the list says how many it saw.
An epic this account may not see is not in the list. A site without levels of types has no list, and the group
says that an issue opens by its key. While the Project's site is not chosen there is no list: the
view asks for it first ([above](#which-jira-site-a-project-works-with)). A window on a Linked machine shows no Jira yet.

### How it works

The window has the lists in memory alone: nothing of it is written, and no model gets it. Titles are shown as Jira gives them, as in
In work: Masking stands before a model, not before the person at the Machine of the Project.

- Mine takes two searches: the open issues assigned to the person, for what each stands under, then the open epics that are
  theirs or have one of those keys. "Show more" goes on with the second alone. All and a search by words take one. worfy
  checks the level and the category once more in each answer.
- One place in the code makes every one of these searches. Of an answer of Jira only a key of the right form goes into it.
  Of what a person typed only words do, letters, digits and the signs inside a word, in lower case and in quotes. A search has three forms joined by OR: every word unfinished, only the last one, and none. The words go to
  Jira and nowhere else: worfy writes them into no file and no log.
- An answer goes to the list it was asked for, also when the person has turned to the other one. An answer to a search that
  was cleared, or replaced by another, is dropped.
- The calls stand in the one line of the Integration, and the pause Jira asks for holds here too. Between two of its calls
  the list lets an epic go first that is asked for by its key or by Start work: the issue, its stories and the team's fields,
  and of an epic that is not In work its pages too, 50 at the most. The call under way is not cut off: the epic waits for it,
  15 seconds at the most. The comments of an epic, a call per issue, do not hold the list up: there the two take turns, a call each.
- The Integration, its sign-in or the site may change while the list is read. The late answer is then dropped, and the list
  is read again from the new place. After three such reads in a row the group says so and offers **Try again**.
- An answer in a form worfy does not know is told in the group and starts no pause of Jira. A good list does not end the
  pause that such an answer about stories has started. The search for the team's own fields goes by the same rule.

### Implementation

| What | Where |
|---|---|
| The group | `src/renderer/jira/OpenEpics.tsx`, inside `src/renderer/jira/JiraView.tsx` |
| The searches, their JQL and their pages | `src/main/jira/open-epics.ts`; the form of an answer — `src/main/jira/client.ts` |
| Whose turn it is, and what a change of the place does | `src/main/jira/pace.ts`, `src/main/jira/link.ts` |
| The field, and what in it is a key, an address or words | `src/renderer/jira/JiraView.tsx`, `src/shared/jira/types.ts`, `src/shared/jira/open-epics.ts` |
| The channel `jira.openEpics`, and how the pages are put together | `src/shared/ipc/jira.ts`, `src/shared/jira/open-epics.ts` |

Tests: `test/contract/jira-open-epics.test.ts`, `test/unit/jira-open-epics-view.test.tsx`.

## What the agents get of a Jira epic

### Behaviour

The part **What the agents will get** stands above the stories of an epic, before Start work and after it:

- how many issues have a description;
- how many comments go. Of each issue the last 20 go, and the view says of a longer one "the last 20 of 64 comments" before
  Start work and "Read 20 of 64 comments, 44 older not read" after it. All of them are kept on this Machine;
- the pages of Confluence the texts link to, by their titles;
- the team's own text fields, each with a checkbox. One that is turned off goes to no model, and neither do the pages it alone
  links to. The choice holds for every epic of the same Jira project on the same site. An epic that moves to another project takes it
  along: what was off is off there too, beside what is off there already, also when it moves between opening it and **Start work**. A site that is renamed keeps it. A field with a number, such as story points, stands
  beside the story and goes to no model. A person, a list, a choice, a date, a rank or a mere key of an issue, such as Epic
  Link, is left out.

**Not readable** lists what worfy did not read, with the reason: a page without rights or a deleted one, designs, attachments
and pictures (they are counted, never opened), links to other addresses, the pages past the 50th, and a field of the team whose text
Jira gives in a form worfy does not know, with the issues that have it. A site without Confluence
is asked once, and the reason is "This site has no Confluence".

Only pages of the Confluence of the epic's own site are read, by the links in Jira's texts. No other address is opened, and the
links inside a page are not followed. Opening an epic by its key reads the pages its descriptions and fields link to; Start work
reads the comments, and then the pages only they link to.

**More than 100 stories.** worfy leaves none out by itself: "240 stories. Choose up to 100 for Scoping". Triage does not begin
before the choice, and the choice is kept with the epic.

An epic may pass 100 stories after Triage or Research. Then **Research** and **Research again** offer the choice too, with the
stories of before marked, and begin with what is chosen; the result and the answers of before stay. A story that is added
later does not ask again. Above its columns the board says how many it has: "60 of 121 stories of the epic."

**A long read.** Comments take a call per issue, so a big epic takes minutes. The view says "Reading 120 of 240 issues of ST-1"
and has **Cancel**, whichever window began the read. After a Cancel nothing is written and the epic is not In work. What was
read before a Cancel or a failure stays in memory, and the next Start work or **Try again** goes on from there; an issue that
changed since is read again, and a page after 15 minutes. A restart of worfy, Unlink, removing the Project from the list and
turning the Integration off forget it. It is kept of five epics of a Project: the one that was not read for the longest time goes. While an epic is read, its Start work is inactive.

### Implementation

| What | Where |
|---|---|
| The part of the view, the choice of stories, the line of a read | `src/renderer/jira/ContextList.tsx`, `src/renderer/jira/StoryChoice.tsx`, `src/renderer/jira/Reading.tsx`, `src/renderer/jira/useReadings.ts` |
| What of a snapshot goes to a model, and what is said of the rest | `src/main/jira/context.ts`; its shape and the limits — `src/shared/jira/context.ts` |
| Which links name a page, and one page read | `src/main/jira/pages.ts` |
| The team's own fields | `src/main/jira/fields.ts` |
| The snapshot with all comments and pages | `src/main/jira/snapshot.ts`, `src/main/jira/client.ts` |
| The reads that go on, Cancel, and what is kept in memory | `src/main/jira/reading.ts`, `src/main/jira/link.ts` |
| The channels `jira.field`, `jira.chooseStories`, `jira.readings`, `jira.cancel`, `jira.readingChanged` | `src/shared/ipc/jira.ts`, `src/main/ipc/jira.ts` |

The form of a page that was read was never seen on a real site: it follows the description of the tool `getConfluenceContent`.
A page in another form stands in Not readable, and the epic is read all the same.

Tests: `test/contract/jira-context.test.ts`, `test/contract/jira-client.test.ts`, `test/unit/jira-context.test.ts` and
`test/unit/jira-context-view.test.tsx`.

## Triage of a Jira epic

### Behaviour

**Start work** keeps the epic, its stories and their comments on this Machine and begins a Triage: is the epic ready to be
worked on. An epic In work without a result has the button **Triage**. The line below says beforehand what is sent: the
text of the issues, and the code Triage reads, go to Anthropic. Masking follows the Project: with Masking off or on Detect
only the line says that the text goes without replacement; when the Masking settings or the own words that are to be hidden
cannot be read, nothing is sent, and the line gives the reason. Of a text too long for one request the line says how many
requests Triage makes: "about 6 requests to the model", or that the text is too long for it. It is counted before Masking, which
changes the length a little.

While it runs, the view says which step it is at and which file is read, and **Stop** ends it: the epic stays In work.
There are two steps, five minutes each at most; a long epic is read in parts, one after the other, each with five minutes of
its own, and the view says "part 2 of 5". A step that gave no answer by then is stopped, and there is no advice:
**Try again** begins anew. So does a restart of worfy in the middle of a Triage. Removing the Project from the list stops it.
After a failure the parts that were read already are not sent again while their text stays the same, and the view says how
many. They are in memory alone: **Stop**, Unlink and a restart forget them.

**A change while it runs.** What goes is decided when Triage begins. When a field is turned off or on, or the Masking settings or
own words of the Project change meanwhile, Triage stops before its next request, or before it writes the result, and says so; **Try again** goes by the new choice.

The result has:

- **Advice**: Research, Plan it now, Ask the team or Not now, with the reason. It is an advice: nothing depends on it.
- **Questions so far**: up to three of the model's, and besides them each wish of the text to loosen rights, checks or tests
  and each claim that such a thing is agreed.
- **Already in the code**: stories whose result the code has, fully or partly, and where.
- **In the words of the team**: a few quotes.
- **Left out**: the texts that read like an instruction to an AI agent and that you continued without.

**A text that reads like an instruction to an AI agent** is not followed. The view shows it word for word with its story and
waits: **Continue without it**, or **Stop**. The model that reads the code does not get it. A long text is folded to ten
lines, and **Show all** opens it. When the model named such a text and did not quote it, the view waits too and says so.

**Not now** asks for a reason, keeps it on this Machine and shows it; **Undo** takes it back. Jira is told of nothing.
**Unlink** deletes all of it.

Triage runs on Claude Code, whatever the Vendor of the Project. When nobody is signed in to it, the epics are shown all the
same, and Triage is off with the reason.

**An epic that says nothing**, with neither a description, a text field, a page, a story nor a comment, is sent to no model: the
advice is Ask the team, with the question what result the team wants. It holds as long as the epic says nothing: once the team
wrote something and the epic was opened again, Triage is offered anew.

**Limits.** Triage gives no size. The class of size the model names was right in 4 answers of 16 on eight public epics, so it is
kept in `scoping.json` and not shown. A request of the Reader takes 400,000 characters of text, and there are ten of them at most: an epic that takes more is
refused before anything is sent. Masking takes 2,000 different values to hide in one epic and about 1,000 in one text;
fewer when each stands there many times, or when the text has hundreds of thousands of characters. Past that nothing is sent:
the view names the page, the field or the story, and says what can be done. The values of texts that are gone from Jira count
too, until **Unlink**. A name inside a text goes
to the model unless it is among the own words: Masking looks for no names. The code Triage reads goes as it is.

### How it works

The text of Jira may be written by anyone, so the protection is in what each request can do, not in what it is asked
([ADR-0128](../adr/0128-where-jira-text-lives-and-who-sees-it.md)):

1. The first request, the Reader, gets the text and has no tool and an empty folder. It answers by a form: facts in its own
   words, and apart from them quotes and suspicious texts, which only the person sees. The names in the author fields and the
   address of the site, also one it had before it was renamed, are left out of what it gets. A long text is cut between lines where it can be, never inside a placeholder,
   and code puts the facts of all parts together: an order one part found is taken out of the facts of all of them.
2. Code goes over the answer: a fact that loosens something becomes a question to the person, any other text that repeats a
   suspicious one is dropped, and so is a key of a story worfy did not give.
3. The second request gets the facts, never the text. It reads the Project with Read, Glob and Grep alone, fifteen calls at
   most, all inside the Project: the next one is refused with "answer with what you have".

Masking runs before each request and once more before the result is written. It goes text by text and lets worfy do its
other work in between, so the app stays usable and **Stop** works; no text is cut for it, since a value cut in two would be
found in neither half. A field whose name says that it holds a secret, such as "Test account password", is hidden whole when it is one line that is no sentence, or has a word that looks like a
password: eight characters or more with a letter and a digit, other than the key of an issue or an address. In other prose
there only what Masking finds in any text is hidden: a passphrase of seven words, or one that ends with a full stop, and a
password of letters alone on a second line go to the model. Each epic In work has a table of placeholders of
its own, so a value keeps its placeholder until Unlink. The result belongs to the text the Reader read, which is kept beside
it, also when Jira was read again meanwhile. No transcript is kept.

### Implementation

| What | Where |
|---|---|
| The part of the view | `src/renderer/jira/TriagePart.tsx`, `src/renderer/jira/jira.css` |
| The two requests | `src/main/jira/triage.ts` |
| The run of Triage and of Research, its limits and its Stop | `src/main/jira/run.ts` |
| What the Reader gets and what is made of its answer | `src/main/jira/reader.ts` |
| A long text in parts | `src/main/jira/portions.ts` |
| Masking of an epic | `src/main/jira/masking.ts` |
| The files | `src/main/jira/store.ts`, `src/main/jira/scoping-text.ts` |
| The limit of calls (`maxReads`) | `src/main/vendors/one-shot.ts`, `src/main/vendors/claude/one-shot.ts` |
| The channels `jira.triage`, `jira.triageOff`, `jira.triageStart`, `jira.triageContinue`, `jira.triageStop`, `jira.notNow`, `jira.triageChanged` | `src/shared/ipc/jira.ts`, `src/main/ipc/jira.ts`; the texts in them — `src/shared/jira/triage.ts` |

Tests: `test/contract/jira-triage.test.ts`, `test/unit/jira-triage.test.ts`, `test/unit/jira-masking.test.ts`,
`test/unit/jira-triage-view.test.tsx` and
`test/e2e/jira.spec.ts`. What a real model makes of the texts is measured by hand: `evals-history/jira-scoping/`.

## Research of a Jira epic

### Behaviour

Once a model made the Triage of an epic, the part **Research** stands under it with the button **Research**: what is missing
before the work can begin. The line below the button says what is sent: the facts Triage found in the issues, the titles of
the last changes in git, and the code Research reads. The text of the issues goes again only when it changed since Triage: another status or order
of the stories is no such change, another key is one. A text that
reads like an instruction to an AI agent then waits for the person as in Triage.

It takes up to 15 minutes. The view says which file is read, and **Stop** ends it. A Stop, a failure, the end of the time, a
restart of worfy, and a change of the fields or of Masking meanwhile leave everything that was found before as it was. An
epic has one run at a time, a Triage or a Research. Triage's own questions give way to those of Research.

**The screen.** Once Research is made, its screen stands above Triage. An answer moves the stories and the size at once; no
model is asked for it.

- **At the top** one line says what is missing: "5 answers away from a plan", "3 stories can start, 1 question waits for the
  team" or "Ready to plan: 5 stories". Under it stands what people can do once the epic is done.
- **The size** is a range of changed lines of source code for the whole epic, never a sum of the stories, with marks where similar past
  changes of this Project were, and under it the range of Tickets and what both rest on. The upper bound of the lines is twice
  what the model said, since every range of the trials that missed lay below the truth; the Tickets are as it said them. The tooltip says so, and how
  many lines of tests come on top by the past changes of this Project; when git says too little of it, with fewer than about 50 changes
  or with documents alone, "not estimated". There is never one number, a date or a chance of success.
- **Decide** holds the questions, with "2 of 7" answered. One is open, with its reason, its place, two or three answers and
  what follows from each. One of them is marked "proposed". Every question also has **Ask the team** and **Other answer** with a text
  of one's own. The questions that hold a story stand first. Five questions are in view, **All questions** shows the others. **Take all proposed**
  answers the questions that have no answer yet and leaves the others. For the wishes of the text to loosen rights, checks or tests worfy
  proposes nothing: they hold no story, and stand after those that do.
- **Stories** stand in three columns, and the stories of the open question are marked. A story has its class, S, M, L or XL, and
  no number of lines; when an answer changed the class, "M → L". One the model said nothing about is XL and says so. A press on the title
  shows its place in the code, a note, and **Leave out of the plan** or **Take into the plan**; a press on "question 2" opens that question.
  When Jira has no story in the epic, one sentence stands in place of the columns, until an answer adds a story; it speaks of such an answer only when there is one.
- **Risks**, **Contradictions**, **Similar work** (past changes of this Project with their lines), **Not read** and
  **Assumptions** are tabs, each with how many there are.
- **At the foot** stands what can start by class, "3 stories: 1 S, 2 M", and **Questions for the team**.

**Where a story stands.**

| Column | When |
|---|---|
| Left out | It is closed in Jira, it is in an Epic already, an answer took it out, or the person did |
| Waits | A question about it has no answer or waits for the team; an answer made it wait for something outside; Jira has only a title of it and no question is about it; or a story that goes before it cannot start |
| Can start | Every other one. No question is left about it, which is no promise that it goes well |

A story that is closed or in an Epic holds nobody up. One that goes after a story left out by an answer or by the person waits, and says why. Stories that go after each other in a circle all wait, and their details say so. A story
that an answer adds is marked **New story**: Jira does not have it, and worfy does not write it there. A question that holds no story says "holds nothing" and does not
count as missing.

**What moves the size.** An answer that changes a class, adds a story or takes one out, by the lines of the classes; the range
then says "rough". The proposed answer does not move it, since the range was given with it. Neither does **Leave out of the plan**,
an answer that makes a story wait, or **Other answer**: the screen says that **Research again** counts that one. When the person takes
another answer than a proposed one that changes a class, adds a story or takes one out, the range says "rough" too: the proposed one is counted in it, and
nobody knows with how much.

**Questions for the team** puts into one text the questions with **Ask the team**, why each is asked, what worfy would take
without an answer, and a request to describe the stories that are empty in Jira. **Copy** copies it as it stands in the window, also what
was changed there; placeholders of Masking are named, since the values have to be written in by hand. worfy writes nothing in Jira. When the
answer comes, it is chosen on the screen.

**Research again** reads the epic from Jira once more and gives the model the last questions with the answers. Until it ends,
all of the screen stays and works, and a Stop or a failure changes neither the result nor the answers. An answer stays when its question has the same stories
and the same words of its options. Else the question is open again, and the earlier answer is shown beside it. So it is with a wish of the text to loosen
something, when the text now says it in other words. When the text had several such wishes about one story, nobody can tell which of them became which: beside
the changed one stand the earlier answers to all of them, each with the words it was given to, but for those that still count.

A story that left the epic opens no question: the answer goes on counting for the stories that stay. When the model itself names other stories, the question is open
again. What the answer does to a story that left is kept, and holds once more when the story comes back, though the model hears of it only while the story is there. A question the model gives back word for word, with the same stories and options, is the one of before even when the model does not say so, and stands on the
screen once; so do two new ones that ask the same, and of two old ones the one answered last stays. When Masking hides more than before, the answers are compared after the same Masking, so they stay too.

What a chosen answer does stays with it, whatever the model says this time: the stories it took out stay out, those it added stay, and a
story it lets wait goes on waiting, while they are in the epic. A question with such an answer stays on the screen even when the model does not
ask it again. The answer is the proposed one now, so it does not move the size any more. A class it changed is now the class of the
story itself, and the model may name another one. An answer given while Research runs keeps all it does, the class too, and moves the size.

A question answered in the person's own words stays too when the model does not ask it again, with the answer. One about a story that left
the epic goes when it was the Reader's, and so does one the Reader now asks about the same story in other words: the answer then stands beside the new one.

**Another key in Jira.** An issue that moves to another project gets another key; worfy knows it by its id. With the next read of the
epic the result, the answers and the stories that were taken out follow the new keys. A Triage or a Research that runs meanwhile stops and says so.

**Own words that are not saved** stay while the person looks at another epic, another Project or another view: back again, their question is open
with them. Own words, saved or not, also wait in the field when another answer is chosen in their place: **Other answer** brings them back,
unless another window saved own words to that question meanwhile: then those stand in the field. Words that are being written stay.
They are in the memory of the window alone, since they may not have passed Masking: a restart of worfy and Unlink forget them, also an Unlink in another window.
A damaged `link.json` does not: worfy makes the row again from the last read of the epic and keeps the words.

**Two windows.** An answer given over an older state of the screen, after another window changed something or a new Research came, is
not kept: the screen shows what holds now, what changed, and what was not kept. Own words that were not kept stay in their field as they were typed. When an
answer could not be kept and the person is at another epic by then, a toast says so.

**A damaged file.** When worfy cannot read the file with the answers, it sets it aside, every question is open again, and the screen says so until the
next answer.

**The keyboard.** The arrows go over the answers and choose, and the focus stays in the question; **Next question** goes on. A press of the
mouse on an answer opens the next question without one. The scale moves without an animation when the system asks for less motion.

### How it works

Research asks one model, with Read, Glob and Grep inside the Project and nothing else, in an empty folder and without a
transcript. It begins from the facts of the Reader, not from the advice of Triage. It gets no text and no quote of Jira.

The past changes are up to 400 of the branch that is checked out, a merge as one change and without a commit that has none before it (the first
one, and the last one a shallow clone holds), each with its day, its title, and its lines of
source code and of tests. worfy tells tests, documents and code of others apart by the names of files and folders. Git only
reads, has 20 seconds, and is stopped past 8 MB of output; what came before counts. Without git Research goes on without them. The
titles pass Masking before they are sent.

Code goes over the answer. A story worfy did not give is dropped, and so is an action of an answer that is not one of four:
another class for a story, a new story, a story taken out, a story that waits for something outside. A past change the model names has to
be one of git's. An answer in which a question has no proposed answer, or two, is refused whole; an answer to choose from
without words is dropped, and a question left with one is shown without any. Characters that are drawn as nothing are taken out. The rest passes Masking
once more, and goes into `scoping.json` and `scoping.md` in one step with `base.json`, the text of Jira it was made of: when one of the three
cannot be written, all three stay as they were. `scoping.md` holds what Research found and nothing else; the answers are not in it.

What the answers change is said by Research beforehand, for each option. So the screen and the main process count by the same pure
functions, `planOf` and `decided`, and nothing is sent. The answers are in `answers.json` with a number that grows with each write: a write names the number and the Research it was decided on, and
is refused when either is another one. An answer is kept with the stories and the options of its question, and counts only while they are the same. An answer in the
person's own words passes Masking before it is kept, and again before it is sent. A Research made again writes `answers.json` only when a story of an answer left the
epic, or Masking changed a text in it: in one step with the result, under the next number. A read of the epic does so when a story of an
answer has another key, before it keeps the new snapshot; `base.json` and the plans keep the old keys with the ids, so what could not be written then follows with the next read.

A Research made again gets the questions with their ids, and gives back the id of one that means the same. The code takes an id
only when it was given, and once. The words come before the id: a question with the text, the stories and the options of one of before gets the id of that one. A new question gets an id that no question had: the last number is kept in `scoping.json`. A question of the Reader is known again
by its story. The model gets what each option does too, but `withAnswers` carries it over at the end, by the answers of that moment. The table of placeholders is that
of the epic, so a secret keeps its placeholder; two texts of one epic are masked one after the other. The files of accepted plans, `plans/<Epic>.json`, are read here and never written.

### Implementation

| What | Where |
|---|---|
| The part of the view | `src/renderer/jira/ScopingPart.tsx`, drawn by `src/renderer/jira/TriagePart.tsx`; its parts are `Questions.tsx`, `StoryBoard.tsx`, `SizeScale.tsx` and `TeamQuestions.tsx` beside it |
| The rules: where a story stands, the size (`SHIFT_LINES`), what an answer keeps after another Research (`withAnswers`), the texts | `src/shared/jira/plan-state.ts` |
| An answer on its way to the disk, and one that was refused | `src/renderer/jira/useDecisions.ts`, `decide` of `src/main/jira/triage.ts` |
| Own words that are not saved | `src/renderer/jira/own-words.ts` |
| Another key in Jira | `src/main/jira/moved.ts`, `save` of `src/main/jira/store.ts` |
| The request and what is kept of it | `src/main/jira/research.ts`, over the run of `src/main/jira/run.ts` |
| The past changes from git | `src/main/jira/history.ts` |
| The form of the answer, its reading, the ranges (`LINES_UPPER_FACTOR`) | `src/shared/jira/scoping.ts` |
| `scoping.md` | `src/main/jira/scoping-text.ts` |
| The files `answers.json` and `plans/<Epic>.json` | `src/main/jira/store.ts` |
| The channels `jira.researchStart`, `jira.researchAgain`, `jira.decide`; the others are those of Triage | `src/shared/ipc/jira.ts`, `src/main/ipc/jira.ts` |

Tests: `test/unit/jira-plan-state.test.ts`, `test/unit/jira-moved.test.ts`, `test/unit/jira-scoping-screen.test.tsx`, `test/contract/jira-decisions.test.ts`,
`test/contract/jira-research.test.ts`, `test/contract/jira-history.test.ts`, `test/unit/jira-scoping.test.ts` and
`test/unit/jira-scoping-view.test.tsx`. What a real model answers is measured by hand:
`evals-history/jira-scoping/run.mjs research`.

## Footer

### Behaviour

A strip 28 pixels high across the whole window, under the sidebar and the main area, at an interface scale of 100 %. It
grows with the interface scale, as the rest of the window does: there are no window buttons under it. Its left part
holds the View buttons of the Footer zone (see [View buttons](#view-buttons)), its middle stays empty, and the version
chip stands at its right end; an empty footer shows the chip alone. It is no area to drag the window by, and toasts
keep clear of it, so a toast at the right edge never covers the chip. In focus mode the footer stays on screen, outside
the focus layer: its View buttons are inert, and the chip keeps working.

**The version chip** is the app version, `v<major>.<minor>.<N>`, with one dot for everything its popover offers to do,
the worst first ([Harness](harness.md), [Updates](updates.md)):

| Dot | When |
|---|---|
| Red | The Harness needs the user: its last call failed ("Harness unavailable"), it is not installed or broken while this run can Install or Retry, or an old Harness waits to be moved ("Move old Harness…") |
| Amber | An update waits: an Update of worfy that gives a signal (a quiet Available update gives none), a Harness with an accented "Update Harness", a Harness plugin disabled in Claude Code ("Enable"), or a Codex line with a button or "Codex: approve hooks" |
| None | Otherwise. "Replace Harness" of the same version gives no dot, and neither does a development run that cannot install |

While the Harness's own install runs, the dot waits for its answer. The chip's accessible name and the first line of its
tooltip are the version and what the dot is for, such as "worfy v0.4.N — Harness needs Install". While an Update
builds, the chip shows its step, cut with an ellipsis, and the whole step is in the tooltip; in a window 1100 pixels wide
or less the chip shows the version alone.

A press on the chip opens a popover above it, with up to four rows:

1. **worfy**: the version, what the Update waits for, and its actions: Update worfy, Restart now, Restart when idle and
   What's new (see [Updates](updates.md)). What's new opens in the popover's place.
2. **Harness**: the Harness line with its buttons, Install, Update Harness, Replace Harness, Retry, Enable and Move old
   Harness… (see [Harness](harness.md)).
3. **Codex**: the Codex line with its button, while the Harness is in Claude Code (see [Vendors](vendors.md)).
4. **Memory**: worfy's own memory, while "Memory in the version popover" is on in Settings → General.

Esc, a press outside or a second press on the chip closes it. Install, Update and Replace first name every command in a
dialog. The move form and the step "Approve the Harness hooks in Codex" open as windows of their own and close the
popover; the hooks step still opens by itself while the popover is closed.

#### Windows

The window keeps its system frame and title bar; the footer is the same as on macOS.

#### On a Linked machine

The chip shows the version, the Update and the Harness of this computer, not of the Linked machine: their channels are
`local`.

### How it works

The window is a column: the row of the sidebar and the main area, and the footer under it. The footer's height does not
shrink with the interface scale, as the toolbar's does, because it has no window buttons to line up with. The chip is
mounted for the life of the window and holds the Harness state, so the dialogs and the Codex hooks step do not depend on
the popover being open. The dot is one pure rule over the Update, the Harness state, the offer to move an old Harness and
the failure of the last Harness call. A strip of 28 pixels has no room for the Harness's lines, so the chip carries one
dot and the lines live in the popover.

### Implementation

| What | Where |
|---|---|
| The strip | `src/renderer/shell/footer/Footer.tsx`, `src/renderer/shell/AppShell.tsx`, `src/renderer/shell/shell.css`, `--footer-height` in `src/renderer/theme/tokens.css` |
| The version chip and its popover | `src/renderer/shell/footer/VersionChip.tsx`, the kit `src/renderer/theme/kit/Popover.tsx`, the app row `AppLine` in `src/renderer/update/UpdateChip.tsx` |
| The rule of the dot | `src/renderer/shell/footer/version-dot.ts` |
| The Harness and Codex lines | `src/renderer/harness/HarnessStatus.tsx`, `src/renderer/harness/harness-lines.ts`, the state in `src/renderer/harness/useHarnessStatus.tsx` |
| The memory row | `src/renderer/memory/AppMemory.tsx` |

Main tests: `test/unit/version-dot.test.tsx`, `test/unit/update-chip.test.tsx`, `test/unit/view-zones.test.tsx`,
`test/e2e/footer.spec.ts`, `test/e2e/view-buttons.spec.ts`.

## Command palette

### Behaviour

One field over the window that finds commands and things of the Project. The "Search or run…" field of the toolbar opens
it, and so does ⌘K (Ctrl+K on Windows). In a window up to 1100 px wide the field shows its icon and the shortcut alone,
so the toolbar fits the smallest window with the sidebar open. The panel is 560 pixels wide and at most 440 high.

Typing ranks the rows. ↑ and ↓ walk all the rows across the groups and wrap round, and the pointer over a row selects it.
Enter or a click runs the selected row. Esc or a press outside the panel closes the palette.

The selection stays on its command when the list changes while the palette is open, for example because a Ticket is taken
or a pull request is merged: a row that comes or goes above it moves the selection with the command. When the selected
command itself leaves the list, no row is selected, Enter runs nothing, and a line under the list says "“`<command>`” is no
longer in the list. Select another command." ↑, ↓, the pointer or typing select again. A click runs the row that was
pressed, also when the list moved under the pointer before the button was released.

The palette is modal. Tab and Shift+Tab stay inside it. While it is open, the window's own ⌘ shortcuts (⌘F, ⌘↩) do
nothing; the items of the app menu still work. On closing, the focus goes back where it was before the palette opened. Settings opened over the palette with ⌘, lies on
top of it and takes the keys; when Settings closes, the focus goes back to the palette's field, with the query kept.

When no row fits the query the palette says "Nothing matches", but "Reading the Project…" while the Tickets or the documents
of the Project are not read yet: their rows may still come.

A command that worked closes the palette. A command that failed leaves it open with the reason at the bottom, until the
next typing or pick. While a command runs, its row is grey and says "Running…", and another pick does nothing.

Closing the palette does not stop a command that runs. If it fails after that, a toast names the command and the reason. Its
answer changes nothing in a palette opened since: that one stays open with its query, and other commands run from it. The
row of the running command says "Running…" there too and does nothing until the answer has come.

**Groups.**

| Group | Rows |
|---|---|
| Action | New session; New Product Session; a "New …" for each item of the Canvas menu; Tidy up; Arrange by Epic; Re-pack; Archive finished sessions now; Process gate queue; Add habit… ([Habits](habits.md#the-habits-chip)); Run wave `<epic>`; Run all accepted; Ship ticket `<epic>/<NN>`; Open changes `<epic>/<NN>`; Resolve conflicts, Fix checks and Address comments `<owner>/<repo>#<N>`; Reconnect machine…; Remove machine…; Update worfy; Restart now, while an Update waits for the quiet |
| View | Switch to Canvas; Switch to Session; Pipeline board; Open Run history, with a Project; Pull requests, with a Project; Jira, with a Project; Library, with a Project; Open code story; Open epic overview; Acceptance; Schedules; First-run checks; Health check; Getting started; Settings…; Search settings; Keyboard shortcuts; worfy Guide; Guide: `<Topic>`, for each Topic; Show only tag `<tag>`; Show all Nodes |
| Project | Switch to project `<name>`, for each other Project |
| Go to | Orchestrator; each Epic, Ticket and ADR; each Node of the Layout, except those worfy draws from the workflow and binding anchors |
| Manual check | Each unchecked manual check of a Ticket. These rows appear only after typing |
| In transcripts | The Project's Sessions whose conversation contains the query |

"Health check" opens Settings → Health, as the Health check button of the rail does. "First-run checks" opens the First run
dialog, the window of the first setup of the Machine; the two names are not interchangeable.

Some rows exist only in some states:

- Process gate queue: only on the Machine whose Profile gives it the role `serve` of the cross-machine gate. Its detail
  counts the waiting PRs and the age of the oldest.
- New session and New Product Session: the new Session opens in the Session view with the focus in its field
  ([Sessions](sessions.md#session)).
- Run wave and Ship ticket: only where the Epic frame or the Ticket has that button.
- Open changes `<epic>/<NN>`: for a Ticket with a worktree branch, a `Branch:` line or in work, the Ticket in the detail.
  It opens the Ticket's [Changes view](changes.md#the-changes-view) over the whole window, as the button Changes of the
  card does; **← Canvas** and Esc go back. It reads git only, so a read-only screen keeps it active.
- Open epic overview: one row per Epic, closed Epics too, the Epic in the detail. It opens the Epic overview over the
  whole main area; Esc and **Back** go to the Canvas. It only reads, so a read-only screen keeps it active.
- Resolve conflicts, Fix checks and Address comments `<owner>/<repo>#<N>`: a row for each action the button of a
  Ticket and its «▾» offer, the Ticket in the detail. An inactive row gives the same reason as the button. Picked from
  the palette, a new Session Node goes where any new Node goes.
- Reconnect machine…: only for a Linked machine that is not online, or whose certificate changed. Remove machine…: for
  each Linked machine. The name of the Machine is in the detail of the row.
- Show all Nodes: only while a tag filter is on.
- Guide: `<Topic>`: only after typing. It opens the [worfy Guide](#worfy-guide) at that Topic.
- Update worfy: only where Update is on, with or without a Project. It restarts into a built Update, builds the
  Available update, or checks for one, and its detail says which: see [Updates](updates.md).

A "Go to" row shows the Canvas and centers it on the Node. An archived or hidden Node is brought back first;
when main refuses that, a toast says why and the camera stays. A Ticket of a
collapsed frame centers its frame. An ADR row opens that ADR read-only and does not move the Canvas. It opens with the sidebar collapsed too; with the sidebar hidden in focus mode, it opens when the sidebar is shown. The Orchestrator row
opens the Session view and starts the Orchestrator if it does not run. "Acceptance" opens the
[Acceptance](acceptance.md) view, with or without a Project. A Manual check row opens the Acceptance view on that item
when the item is in its queue, and otherwise goes to its Ticket; it ticks nothing. Picking an "In transcripts" row opens that Session in the Session view.

**Ranking.** An exact key beats every title, for example a Ticket number (`07`, `7`, `worfy-mvp/07`) or an ADR number. Then
come, in order: the start of the title, the start of a word in the title, anywhere in the title, the detail, all the words of
the query, and the characters of the query in order with gaps. At most 50 command rows are shown, and typing more reaches the
rest. A group stands where its best row stands. With an empty field in a Project, the groups come as Action, View, Project,
Go to.

**Inactive rows.** A Run wave or Ship ticket that cannot run now stays in the list, grey, with the reason next to the title
and in its tooltip. It is the same reason the button shows. A click or Enter on such a row does nothing.

**Long titles.** On a row with no state of its own, a title cut on screen has its whole text in the tooltip. A Manual check
row wraps its title onto up to 3 lines and then cuts it. The tooltip of an "In transcripts" row is its whole snippet.

**In transcripts.** The search starts 250 ms after the last key, for a query of 3 to 200 characters. Case is ignored. It
covers every Session Claude Code recorded for the Project, wherever it was started: worfy, a terminal or Claude Desktop. It
also covers the Project's Codex Sessions, those the last list of them found (see [Sessions](sessions.md)). It reads the
user's messages and the agent's replies, not tool calls, their output, thinking, hooks or the records of Subagents.

At most 20 Sessions come back, newest first, Claude Code's and Codex's together, each with a snippet of up to 120
characters from around the match. Each row ends with the logo of the Vendor whose agent ran the Session; its tooltip names
the Vendor. One search reads at most 200 transcripts and 64 MiB; a Codex thread counts as one transcript, and its messages
count against the 64 MiB. When a limit leaves some unread, the group says "Older transcripts were not searched". It says the
same when Codex fails to read a thread: the rest of that search asks Codex for no other thread. It also says "Searching…" and
"Could not search the transcripts: …". These rows come in addition to the 50 command rows, below them.

**Without a Project** the palette has the View rows, the Project rows, the machine rows and, where Update is on, "Update
worfy" with the "Restart now" next to it, and no transcript search.

#### Windows

Inside a Terminal, Ctrl+K belongs to the shell and the palette does not open. See [Shortcuts](#shortcuts).

#### On a Linked machine

On a read-only screen, the rows that would change the Project are inactive with the hint "… gives this Machine read-only
access". These are New session, New Product Session, New …, Tidy up, Arrange by Epic, Re-pack, Archive finished sessions now, Process gate queue,
Run wave, Run all accepted, Ship ticket, Fix checks, Resolve conflicts and Address comments, and a Go to row of an archived or hidden Node. The views, moving the Canvas and switching Projects
stay active. The Orchestrator row only shows the Orchestrator and does not start it.

The machine rows stay active: they concern this Machine's link and not the Project. The transcript search runs on the
Machine of the Project.

### How it works

- **The palette keeps no list of its own.** Commands are built from what the window already knows: the workflow model, the
  Layout, the Sessions, the ADRs, the Projects. A Node type that exports `createLabel` gets a "New …"
  row the same way it gets an item in the Canvas menu ([ADR-0014](../adr/0014-canvas-menu-items-from-node-type-files.md)).
- **A command only asks.** It goes through the same requests of the Canvas and the same IPC calls as the button it stands
  for. Whether Run wave or Ship ticket is active comes from the code the buttons use, and main checks again before it starts
  anything. Nothing here writes a Ticket's status or a file of the Project
  ([ADR-0002](../adr/0002-worfy-is-a-view-over-the-workflow.md)).
- **Commands rank in the renderer, transcripts search in main.** Ranking is a pure function that runs on every keystroke.
  The transcript search runs in main and keeps the text of a transcript in memory, by its file's size and modification time.
  It keeps the text of a Codex thread the same way, by the thread's time; a thread whose time changed is read again.
  An answer to an older query is dropped when it arrives.

### Implementation

| What | Where |
|---|---|
| The field, the panel, the keys, the transcript search | `src/renderer/palette/CommandPalette.tsx` |
| The modal window under the panel: focus, Esc, the layer | `src/renderer/theme/kit/Dialog.tsx`, `src/renderer/theme/layers.ts` |
| Building the commands from the window's state | `src/renderer/palette/commands.ts` |
| Grouping the ranked rows | `src/renderer/palette/groups.ts` |
| The commands that run, kept when the palette closes | `src/renderer/palette/running.ts` |
| Ranking (`rankItems`), shared with Canvas find | `src/renderer/find/search-index.ts` |
| What makes Run wave and Ship ticket active | `src/renderer/canvas/actions/gates.ts`, `src/shared/actions/render-template.ts` |
| What Run wave, Ship ticket and Process gate queue start | `src/main/actions/launch.ts`, `src/main/ipc/actions.ts` |
| The transcript search and its limits | `src/main/claude-home/search.ts`, `src/shared/ipc/claude-home.ts` |
| The Codex threads the search reads | `src/main/ipc/claude-home.ts`, `src/main/vendors/codex/sessions-on-canvas.ts` |

Main tests: `test/unit/palette-commands.test.tsx`, `test/unit/palette-groups.test.tsx`, `test/unit/palette-dialog.test.tsx`,
`test/unit/palette-transcripts.test.tsx`, `test/unit/palette-manual-check-row.test.tsx`, `test/unit/palette-choice.test.tsx`,
`test/contract/claude-home-search.test.ts`, `test/e2e/palette-find.spec.ts`, `test/e2e/palette-groups.spec.ts`.

## Shortcuts

### Behaviour

Every shortcut of the list below is written in one registry in the code, and the user cannot change them. On Windows the
primary key is Ctrl, where macOS has ⌘.

| Group | Action | macOS | Windows |
|---|---|---|---|
| Window | Search or run a command | ⌘K | Ctrl+K |
| Window | Settings | ⌘, | Ctrl+, |
| Window | Collapse or open the sidebar | ⌘B | Ctrl+B |
| Window | Keyboard shortcuts | ⌘/ | Ctrl+/ |
| Window | Keyboard shortcuts, outside a text field | ? | ? |
| Window | Bigger, Smaller, Actual size of the interface | ⌥⌘=, ⌥⌘-, ⌥⌘0 | Ctrl+Alt+=, Ctrl+Alt+-, Ctrl+Alt+0 |
| Window | Library | ⇧⌘L | Ctrl+Shift+L |
| Canvas | Zoom in, Zoom out | ⌘=, ⌘- | Ctrl+=, Ctrl+- |
| Canvas | Undo, Redo | ⌘Z, ⇧⌘Z | Ctrl+Z, Ctrl+Shift+Z |
| Canvas | Move the selection to the trash | ⌫ or Delete | Backspace or Delete |
| Canvas | Drag without snapping | ⌘ + drag | Ctrl + drag |
| Focus mode | Open the selection in focus mode | ⌘↩ | Ctrl+Enter |
| Focus mode | Leave focus mode | Esc | Esc |
| Find | Find on the Canvas, or in the Session | ⌘F | Ctrl+F |
| Find | Next match, Previous match | Enter, ⇧Enter | Enter, Shift+Enter |
| Find | Close the find bar | Esc | Esc |
| Find | Search settings, in the Settings window | ⌘F | Ctrl+F |
| Session | Back to what started the Subagent | ⌘[ | Ctrl+[ |
| Session | Next Session tab, Previous Session tab | ⌃Tab, ⌃⇧Tab | Ctrl+Tab, Ctrl+Shift+Tab |
| Session | Send the message, New line | ⏎, ⇧⏎ | Enter, Shift+Enter |
| Session | Earlier and later messages | ↑↓ | ↑↓ |
| Session | Choose the slash command | ⏎ | Enter |
| Session | Comment on the text selected in an answer | ⇧⌘M | Ctrl+Shift+M |
| Session | Save the comment | ⌘↩ | Ctrl+Enter |
| Session | Send the answers of a poll | ⌘↩ | Ctrl+Enter |
| Terminal | Command request (zsh with Terminal AI) | ⌘I | none |

The zoom keys also answer to `+` and `_`.

**The Keyboard shortcuts window** lists these entries in the groups above, with the keys as this system writes them. It
opens from Help ▸ Keyboard Shortcuts, from ⌘/, from `?` outside a text field and outside a Terminal, and from the palette.
Esc, Close or a press on the backdrop closes it, and the focus goes back where it was. While it is open, no key reaches the
app behind it, except the accelerators of the app menu. Settings → Shortcuts shows the same list. With Settings open, "open
the shortcuts" shows that section, and Settings opening over the window closes the window.

**Keyboard layouts.** A Latin letter is read from the key cap, so a shortcut follows the letter on QWERTZ, AZERTY, Dvorak
and BÉPO. With a layout of another script, the letter comes from the place of the key: the Cyrillic letter on the key of K
is K. `[` of Back is also read by place when the layout has a letter there. For other punctuation Shift is not counted,
because it only picks the character: `?` works wherever the layout puts it. A press with the other modifier held matches no
entry: Ctrl on macOS, the Windows key on Windows. The Session tabs alone are on Ctrl on macOS too, and inside a terminal
their keys stay with the shell on both systems.

#### Windows

- Inside a Terminal, an entry with Ctrl does not match, so Ctrl+K and Ctrl+F reach the shell. Zooming the Canvas is the
  exception: Ctrl+= and Ctrl+- still zoom, and only Ctrl+\_ stays with the shell. See [Terminal](terminal.md).
- AltGr types a character and is never a shortcut, although it arrives as Ctrl+Alt. Ctrl+Alt pressed as two keys is a
  combination.
- The menu shows Ctrl+/ but does not take it. The page catches it, outside a Terminal, where it stays with the shell. With
  Settings open the key does nothing. Ctrl+B stays with the shell by itself: xterm.js cancels it, and the menu gets only the presses the page did not cancel.
- ⌘I has no entry here, because Ctrl+I is Tab of the shell.

### How it works

- **One list for everything that speaks about a key.** The handlers of the renderer, the labels next to buttons, the
  accelerators of the app menu and the Keyboard shortcuts window all read one registry, so a key and what is written about it
  cannot drift apart. An entry is written without the system: `primary` is ⌘ on macOS and Ctrl elsewhere.
- **Places do not clash.** An entry has a scope such as `app`, `canvas` or `terminal`. Two entries of one scope never share
  keys, and no entry shares the keys of an `app` entry. A test checks this.
- **The rule of the Terminal is one rule.** On Windows the shell's keys share Ctrl with worfy's, so an entry with the primary
  key gives up a press inside a terminal. An entry names in `shellKeeps` the keys the shell keeps, and the entry keeps the
  rest. Without `shellKeeps`, the shell keeps all of them. On macOS the shell's keys are on Ctrl and worfy's on ⌘, so nothing
  is given up there.
- **The system comes from the user agent**, with no IPC channel: `src/renderer/main.tsx` writes it on `<html>` as
  `data-platform`, and the styles and `currentPlatform` read it there.

### Implementation

| What | Where |
|---|---|
| The registry, and the accelerator of an entry | `src/shared/shortcuts.ts` |
| Matching a press, the label, text fields and Terminal Nodes | `src/renderer/shortcuts/match.ts` |
| The system, the primary key, the key of a press, the writing of a combination | `src/renderer/platform.ts` |
| The window and the list | `src/renderer/shortcuts/ShortcutsOverlay.tsx`, `src/renderer/settings/ShortcutsSection.tsx` |
| Its state | `src/renderer/shortcuts/shortcuts-window.ts` |
| The modal window it is drawn in, and the keys of the app while it is open | `src/renderer/theme/kit/Dialog.tsx` |

Main tests: `test/unit/shortcuts.test.tsx`, `test/unit/shortcuts-overlay.test.tsx`, `test/unit/platform-shortcuts.test.tsx`,
`test/unit/platform-keys.test.ts`, `test/e2e/shortcuts.spec.ts`.

## Menu

### Behaviour

The app menu is built on Electron's default menu, plus worfy's own items.

| Menu | Items |
|---|---|
| App menu, named after the app (macOS) | About; Settings…; Services; Hide, Hide Others, Show All; Quit |
| File | macOS: Electron's default. Windows: Settings…; Quit |
| Edit | Electron's default |
| View | Reload; Force Reload; Toggle Developer Tools; Actual size; Bigger; Smaller; Toggle Full Screen; Library; Toggle Sidebar; Show Minimap |
| Window | Electron's default |
| Help | worfy Guide; Keyboard Shortcuts; on macOS also the system's search field |

- **Settings…** (⌘,) opens the [Settings](#settings) window of the window it was chosen for.
- **Bigger and Smaller** change the interface scale of the Machine by a tenth, from 80 % to 150 %, and **Actual size** sets it
  to 100 %, in every window. They stand where Electron's zoom items stand and do not zoom one window. Their keys carry ⌥ (Alt), because ⌘= and ⌘- zoom
  the Canvas. Bigger is disabled at 150 % and Smaller at 80 %, also when the scale changed in Settings.
- **Toggle Sidebar** (⌘B) collapses the sidebar to its rail or opens it, wherever the focus is; in focus mode it hides the
  sidebar whole or shows it. The one exception is inside a Terminal on Windows, below. The normal view and focus mode have separate answers, and the switch changes the answer of what the window it was
  chosen for shows now. Both answers are settings of the Machine: every window in that mode follows, and they outlive a
  restart. The button in the toolbar and in the focus mode bar does the same.
- **Library** (⇧⌘L) opens the Library of the Project the window shows, wherever the focus is: on the Canvas, in a Session
  view, inside a Terminal. Without a Project the item is disabled. The Library only reads, so it opens on a read-only
  screen too.
- **worfy Guide** opens the [worfy Guide](#worfy-guide). It has no key.
- **Show Minimap** is a checkbox, on at first. It applies to every window and lasts until worfy quits.
- A command chosen right after a window appears is carried out and not lost. It waits for the page for up to 10 seconds, and
  up to 8 commands per window wait. A reload of the page drops what waited.

#### Windows

The window has the system's own frame, and the menu is under its title bar. There is no app menu, so Settings… is in File.
Inside a Terminal, Ctrl+B stays with the shell: see [Shortcuts](#shortcuts).

#### On a Linked machine

The menu belongs to the Machine whose screen shows it. Its commands never go to a Linked machine, and a window that shows a
Linked machine's Project opens the Settings of its own Machine.

### How it works

Setting a menu replaces the default one as a whole, so the default's roles are spelled out and the app menu and File are
spelled out item for item. Every accelerator comes from the registry of [Shortcuts](#shortcuts). The accelerator is the
menu's and not a key handler of the page, which is why ⌘B works wherever the focus is.

An item that needs the window's renderer sends it `menu.command`: to the window the item was clicked for, else the focused
one, else nobody. A window may be on screen before React has mounted. So main sends a command only after the page has said,
with `menu.ready`, that it follows that command, and holds it until then. The order is kept within one command, not across
commands.

Only the page knows which Project it shows. It tells main with `menu.library`, and main enables Library while the focused
window shows one. A new document of the page counts as no Project until the page says again.

The minimap state is kept in main's memory and is not a setting.

### Implementation

| What | Where |
|---|---|
| The template and its installation | `src/main/menu.ts` |
| Holding and delivering `menu.command` | `src/main/ipc/menu.ts`, `src/shared/ipc/menu.ts` |
| Following a command in the page | `src/renderer/menu-command.ts` |
| The state of Show Minimap | `src/main/ipc/view.ts`, `src/shared/ipc/view.ts` |
| The steps of the scale | `src/main/settings/interface-scale.ts` |
| Toggle Sidebar in the page | `src/renderer/shell/sidebar-visibility.ts` |
| Library in the page | `src/renderer/results/library-store.ts` |

Main tests: `test/contract/view-menu.test.ts`, `test/unit/menu-command.test.tsx`, `test/unit/shell.test.tsx`,
`test/e2e/focus-sidebar.spec.ts`.

## Settings

### Behaviour

Settings are the settings of worfy itself on this Machine. The window opens from "Settings…" of the app menu (⌘,) and from
the palette. It is modal, with its sections in a column on the left, under the headings of four groups: App, Agents,
Workflow and Workspace. Each row has an icon before its name. The list scrolls under the search field when the rows are taller than the window.
Esc or Close closes it, and the focus goes back where it was; over the unsaved edits of Pipeline, or what is typed
about an account in [Vendors](vendors.md), it asks first ([Workflow](workflow.md)). ↑ and ↓ move through the sections from one group into the next,
and Tab goes round the controls of the window. A group heading is a label: it takes no click and no focus. While it is
open, ⌘K and ⌘↩ do nothing, and ⌘F goes to the search field. A press beside the window leaves it open, and so does a press on a toast. Settings, Keyboard shortcuts and the
Guide are one modal window of the app's own kit: the app behind it is hidden from a screen reader, the toasts are not, and
they stay above the window.

| Group | Section | What it holds |
|---|---|---|
| App | General | Interface scale; Open worfy on (Orchestrator or Canvas, the view a new window starts on); Memory in the version popover; Fold Epics without work after (the «Older» group of the Epics section, see [Workflow](workflow.md)); View buttons (Reset layout); on Windows only, "Keep worfy running in the background while schedules are active" (closing the last window then leaves worfy in the tray, with Open worfy and Quit, while a Schedule is Active or a scheduled run is still going) and "Start worfy when I sign in" (with the first on and a Schedule Active, the start opens no window, only the tray icon), both off until turned on; Version; Updates, where Update is on: see [Updates](updates.md) |
| App | Health | The First run checks with their actions and "Check again". Opening the section checks. A pressed button shows its work with a spinner and its own words ("Checking…", "Installing…", "Downloading…"), and its row says "Running…" (every row says "Checking…" while "Check again" runs); the other buttons are off, and their tooltip says another check is running. A long action (npm, qmd models, qmd collections, the Harness) names its step and the time it has taken under its row |
| App | Shortcuts | The list of the Keyboard shortcuts window |
| App | Machines | The switches of the link and the access level of each Linked machine: see [Link](link.md) |
| App | Diagnostics | Send daily reports, with the last report that was sent and the installation ID; how often, by day over the last 14 days, the main process held its thread over 200 ms and a window took 100 ms or more for one frame, with the newest lines of both logs; Open log folder and Record CPU profile: see [Storage and diagnostics](storage-and-diagnostics.md#settings--diagnostics) |
| Agents | Assistant | The Assistant on this Machine: its switch, work hours, checks of sources and notifications, its duties, usage and limits, and the rules it remembers: see [Assistant](assistant.md) |
| Agents | Claude memory | What Claude Code remembers for each repository of the active Project: see [Claude memory](claude-memory.md) |
| Agents | Terminal AI | The switches and models of Terminal AI: see [Terminal](terminal.md) |
| Agents | Vendors | One row per Vendor this build runs, with its account or a sign-in: see [Vendors](vendors.md) |
| Agents | Sessions | The autocompact window of Sessions, and "Live summary while the advisor works" for Product Sessions, on by default |
| Workflow | Autopilot | The default Run mode, the Start window and the daily budget of the Limits: see [Run planning](run-planning.md#settings--autopilot) |
| Workflow | Plan | The plan Claude Code is signed in with, and for Pro a preset with an Apply button |
| Workflow | Pipeline | The Pipeline of the active Project: see [Workflow](workflow.md) |
| Workflow | Pull requests | The notifications and the morning digest of the PR inbox, both on by default: see [Notifications](notifications.md#the-morning-digest) |
| Workflow | Schedules | The thresholds of the Limits a scheduled run starts under, of every Schedule that has none of its own: see [Schedules](schedules.md#limits) |
| Workspace | Canvas | The automatic archive of finished Sessions |
| Workspace | Browser | When a Live Browser goes to sleep |
| Workspace | Integrations | Every Integration of the Machine, its status and the Projects that use it, with Sign in, Sign out, Remove and Clean up: see [Integrations](integrations.md#settings--integrations) |

**Search.** The field "Search settings" stands above the list of sections. ⌘F (Ctrl+F) goes to it from anywhere in the window,
a letter typed on a section begins a search, and "Search settings" of the palette opens the window with the focus in it.

- **What it finds.** Every word of the query has to be in the name of a setting, its description, the name of its section or
  its hidden synonyms ("font size" finds Interface scale), whatever the case and the form of a quote or an ellipsis. A mistyped word finds nothing. The live
  data of a section, such as the names of Linked machines or the lines of a log, is not searched.
- **On the left** only the sections with something found stay, under their groups, each with its number of found settings.
  The section on screen stays while it has something found; else the first found one is shown.
- **On the right** the section shows only the found settings, and they work as always. A section found by its own name
  shows whole, and so do Health, Shortcuts, Machines and Vendors, which are not made of rows that stand alone. In Assistant
  only the tabs with something found stay. The found words are highlighted in the section and in the names of the list.
- **Nothing found** says "Nothing found for “…”", with a button that clears the search.
- **Keys.** ↓ goes from the field to the section shown. Esc clears the field, and in an empty one closes the window. After
  the search is cleared, the section on screen stays, whole.
- **Unsaved edits** of Pipeline and of the accounts in Vendors keep the section on screen, whole, whatever is searched; leaving it asks first, as always.

A change reaches every window of the Machine at once. When main cannot save it, the section says so with the reason, and the
setting stays as it was. Most sections word it "Not saved: …".

**Values and defaults.**

| Setting | Values | Default |
|---|---|---|
| Interface scale | 80–150 % by 10 % | 100 % |
| Memory in the version popover | on, off | on |
| Sessions: Orchestrator | 100K–1M tokens by 10K, or Claude Code default | 400K |
| Sessions: Other Sessions | 100K–1M tokens by 10K, or Claude Code default | 500K |
| Archive finished sessions after | Never, 6 h, 24 h, 3 days, 7 days | 24 h |
| …and when their Ticket is done | on, off | on |
| Notify about new review requests and replies | on, off | on |
| Morning digest | on, off | on |
| Live browsers at once | 1, 2, 3, 4, 5, 6, 8, 10 | 3 |
| Sleep when off screen after | 10 s, 30 s, 1, 2, 5, 10 min | 30 s |
| Sleep when unused after | 1, 2, 5, 10, 15, 30 min, 1 h | 5 min |
| Readable from zoom | 25, 30, 40, 50, 60, 75 % | 40 % |
| Default run mode | Fastest, Budget-aware, Start window | Budget-aware with the budget on, Fastest with it off |
| Start window from | 00:00–23:00 by whole hours | 23:00 |
| Start window to | 00:00–23:00 by whole hours | 07:00 |
| Daily budget of the Limits | on, off | off |
| Reserve for your own work | 0, 5, 10, 15, 20, 25, 30, 40, 50 % of the week | 15 % |
| 5-hour window threshold | 50–100 % by 5 % | 80 % |
| Weekly threshold | Off, 50–100 % by 5 % | Off |

- **Interface scale.** The whole window zooms: text, Canvas, Terminal, Cards. While the thumb is dragged, only the value next
  to the slider changes. The scale applies when the thumb is let go or a key makes a step. View ▸ Bigger, Smaller and Actual
  size change the same setting.
- **Memory in the version popover** shows how much memory worfy's own processes use, on the last row of the popover of
  the version chip in the footer. Terminal sessions are not counted. Main samples the memory only while the setting is on
  and a version popover is open.
- **View buttons** has Reset layout: Canvas and Session back in the toolbar, Pull requests, Jira and Acceptance on the rail,
  Pipeline, Runs and Schedules in the footer, as the item of a View button's menu does (see [View buttons](#view-buttons)). It is
  inactive while the layout is the default one.
- **Version** is the build number, `<major>.<minor>.<N>`, as the version chip of the footer shows it: N counts the commits from the start of
  the history to the commit worfy was built from (`git rev-list --count HEAD`), so a newer build of `main` has a bigger
  number, and one commit gives one number on every Machine. Next to it, in brackets, is the build version
  `<semver>+<short SHA>`, which names the commit. A build with uncommitted changes ends in `.dirty`: it does not match its
  commit. A build from a shallow clone or from a folder outside git has no number and shows the build version alone.
- **Sessions.** A field takes thousands of tokens, and a typed value is brought into range and onto a step. A line under each
  role names where the window comes from: Custom, Claude Code default, Claude Code's settings file, or worfy default. The
  window applies after restarting the Session, and worfy restarts none by itself. When the login shell sets
  `CLAUDE_CODE_AUTO_COMPACT_WINDOW`, the section says that it overrides both settings.
- **Canvas.** A finished Session leaves the Canvas this long after its last message, and nothing is deleted. A Session of a
  done Ticket leaves an hour after its last message while the second switch is on.
- **Autopilot.** While no run mode is chosen, the default follows the budget switch. The Start window is local time and may
  go across midnight. Its two hours are disabled unless the default run mode is Start window, and an hour equal to the other
  edge is not saved. The reserve is disabled while the budget is off, unless the default run mode is Budget-aware.
- **Plan.** Max and plans worfy does not know get no offer. Nothing is written without the click on Apply.
- **Schedules.** A scheduled run may not start while a window is used at its threshold or above it. A window the Vendor
  refuses holds the run whatever the thresholds, and unknown Limits hold none. The weekly threshold is for the 7-day window
  of Claude and for the windows of Codex of a day and longer; a schedule can have thresholds of its own in place of both
  (see [Schedules](schedules.md#limits)).
- A value set by hand outside the offered list, within the bounds, shows as it is. This holds for the Browser values, the
  reserve and the thresholds of Schedules.

The sidebar has three more settings of the same kind and no row in this window: whether the «Older» Epics of a Project are
folded, whether the sidebar is open (separately for the normal view, where the other answer is collapsed, and focus mode, where it is hidden), and its width (dragged at its right
edge, see [Sidebar](#sidebar)).

Settings of a Project, such as its Terminal shell, are not here. They are in "Project settings…": see
[Projects](projects.md).

#### On a Linked machine

A window that shows a Linked machine's Project reads and writes the settings of its own Machine, and a Linked machine never
reaches them. Pipeline shows the Pipeline of that Machine read-only and says where to edit it. Plan says that the plan and its
settings are applied in worfy on the Machine of the Project.

### How it works

- **Settings are worfy's own state** ([ADR-0005](../adr/0005-worfy-own-state-inventory.md)). They go in no repository and no
  Profile. Two sections are the exception: Pipeline and the preset of Plan change the Profile, and main does it through the
  Harness's `bin/profile-set`.
- **Most sections share one file**, `app-settings.json` in the data folder. Terminal AI keeps `terminal-ai.json` and Machines
  keeps `link/settings.json`.
- **What is read is forgiving, what is written is strict.** No file gives the defaults. A file that cannot be parsed
  is set aside as `app-settings.json.unreadable-<time>` and the defaults apply; so is one with a value of the wrong type in
  `interfaceScale`, `sidebar` (but its `width`), `autoCompactWindow`, `autoCompactWindowChosen`, `memoryIndicator`, `autoUpdate`,
  `sessionArchive` (but its `after`) or `revision`. In any other field such a value reads as not chosen, and the rest of the file stays. While the file is
  there but cannot be read (another program holds it), the defaults apply, a change is refused with the reason and nothing is
  written; the next read that passes brings the settings of the file back, in every open window too. When a change itself is
  what reads the file again, it is refused once more: it was made over the defaults the window showed. A missing field takes
  its default, an unknown one is dropped, and a scale or an autocompact window out of range is brought into range. An archive
  threshold this version does not know, or a Browser, Autopilot or Schedules value outside its bounds, reads as not chosen, and
  the rest of the file stays.
- **A choice outlives the defaults.** `sessionArchive`, `browserSleep`, `autopilotBudget` and `scheduleLimits` keep only the
  fields the person chose, so a later change of a default does not touch them. An autocompact window not chosen gives way to `autoCompactWindow`
  in `~/.claude/settings.json`: then worfy passes nothing. Otherwise worfy passes its own default.
- **Each window keeps the newest state.** Main owns the settings, and a change that changes nothing writes nothing. Each other
  change raises `revision` and goes to every window as `appSettings.changed`. A renderer keeps the state with the highest
  revision, because an answer and an event can arrive out of order.
- **A setting is read when it is needed.** Main reads the autocompact window at every start of a Session's Claude Code, the
  archive settings at every run of the archive, the sleep settings at every check of the rules, and the budget before every Wave.
- **The strips around the window buttons keep their size.** The scale zooms the whole window, but the macOS window buttons stay
  where they are in window pixels. So `--toolbar-height` is 52 pixels of the window at any scale, and what is inside it still
  scales. The footer has no window buttons, so its `--footer-height` scales with the rest. Each load of a page gets the scale again, because Chromium keeps a zoom per origin of its own.

### Implementation

| What | Where |
|---|---|
| The schema, the bounds, the defaults, where a window comes from | `src/shared/settings/app-settings.ts` |
| The store and the reading of the file | `src/main/settings/store.ts`, `src/main/storage/json-file.ts` |
| The `appSettings` channels, all `local` | `src/shared/ipc/app-settings.ts`, `src/main/ipc/app-settings.ts` |
| The scale as the zoom of every window | `src/main/settings/interface-scale.ts` |
| The renderer's copy of the settings | `src/renderer/settings/useAppSettings.ts` |
| The window and its state | `src/renderer/settings/SettingsDialog.tsx`, `src/renderer/settings/settings-window.ts` |
| The modal window, its focus and the keys of the app while it is open | `src/renderer/theme/kit/Dialog.tsx`, `src/renderer/theme/kit/layer.ts` |
| The list of sections, their groups and icons: each `*Section.tsx` exports `order`, `title`, `group` and `icon` | `src/renderer/settings/sections.ts`, `src/renderer/settings/icons.tsx` |
| The search: what a query finds, the field, the highlight | `src/renderer/settings/search.ts`, `src/renderer/settings/SettingsSearch.tsx`, `src/renderer/settings/found-words.ts` |
| The scale on `<html>` | `src/renderer/settings/interface-scale.ts` |

A section is one file `src/renderer/settings/<Name>Section.tsx` that default-exports a component and exports `order`,
`title`, `group` and `icon`. Adding the file is all it takes: the window finds it with `import.meta.glob`, and a file without those exports stops
the renderer with its path. The rows share `src/renderer/settings/controls.tsx`.

The search reads no section on screen, because Health and others start checks when they are drawn. Each section exports its
settings as `searchRows`, and its rows take their name and description from there; `searchWords` holds synonyms of the
section's name, and `searchWhole` says that a found section shows whole. `test/unit/settings-search-index.test.tsx` draws every
section and fails when a row on screen is not in the list or the other way round.

Main tests: `test/contract/app-settings.test.ts`, `test/unit/use-app-settings.test.tsx`, `test/unit/settings-dialog.test.tsx`,
`test/unit/settings-search.test.tsx`, `test/unit/settings-search-index.test.tsx`, `test/unit/interface-scale.test.tsx`, `test/e2e/settings.spec.ts`, `test/e2e/interface-scale.spec.ts`. Each section has its own
test, such as `test/unit/settings-sessions.test.tsx`.

## worfy Guide

### Behaviour

The worfy Guide is short visual help inside the app. It is a window over the app window: the list of Topics on the left, the
Topic on the right. A Topic is one screen: a diagram, a short text, **Under the hood** folded below it (more text, a table of
the main files, the limits) and **Full page**.

- **Opening.** Help ▸ worfy Guide and the palette's "worfy Guide" open it where it was. Each Topic also has a palette row,
  "Guide: `<Topic>`", that opens the Guide at that Topic. The link "worfy Guide" at the bottom of the
  [Getting started](onboarding.md#getting-started) panel and under the concepts of First run's "Welcome to worfy" opens it
  too; the panel and First run stay as they were behind it. Nothing opens it by itself.
- **Closing.** Esc, Close or a click outside the window closes it, and the focus goes back where it was. While it is open, no
  key reaches a shortcut of the app.
- **One modal window.** Opening the Guide closes Settings and Keyboard shortcuts, and either of them closes the Guide.
  Settings ask first over the unsaved edits of Settings → Pipeline or Vendors, and the Guide opens on "Discard edits".
- **Language.** EN / RU in the header switches the Guide between English and Russian. The rest of worfy stays English.
  Until a choice is made, the Guide is Russian when the first language of the system is Russian, and English otherwise. The
  choice is a setting of the Machine and outlives a restart.
- **Links.** Full page and the files of Under the hood open GitHub in the system's browser, at the commit of this build. A
  build that does not know its commit links to `main`.
- **Diagrams.** Dots run along the arrows of a Topic's diagram. The pointer or the keyboard focus on a block lights the
  block, its neighbours and its connections, shows the labels of those connections and fades the rest. A block that names
  another Topic opens it on a click or Enter. Under the diagram, Play goes through its steps, one every 4 seconds, and stops
  on the last; a step button shows one step and says what happens in it, and pressing it again shows the whole diagram. The
  dots move only while the Guide is open and the diagram is in view. With Reduce motion in the system settings they stand
  still and the highlight changes at once. A screen reader reads the diagram's description and each of its connections.
- **No Project and no network** are needed.
- The test Topic "How the Guide works" is shown only when worfy runs from a build that is not packaged (`pnpm dev`, the e2e
  tests).

### How it works

The Guide's window, its texts and its diagrams are a chunk of their own. The app loads it the first time the Guide opens, so
the start of worfy does not load it. The first chunk holds only the registry of Topics: one line per Topic with its id and
English title, which the palette needs.

A diagram is SVG drawn by the Guide's own scene kit (`src/renderer/guide/scene/`), with no animation library. Its dots
follow the path that draws their line, frame by frame (`requestAnimationFrame`); the frames stop while the page is hidden or
the diagram is out of view, and end when the Guide closes. Block colours follow the block's group: three groups take the
colours of the Node kinds, and Machine, Project and Tools have colours of the Guide's own, kept apart from the status
colours. Every title and note stands inside its block in both languages: a block whose title is too long for the usual width
has a wider one of its own in the diagram's description. `test/unit/guide-autopilot.test.tsx` estimates each text by its
characters and fails when one runs past its block.

Each Topic is a folder with `topic.json` (the pages of `docs/features/` it was checked against, each with a commit, and its
main files), `en.json` and `ru.json` (every text, the same keys in both) and its diagram. A test fails when a string has only
one of its two versions, or when a page or a file a Topic names is not in the repository. `scripts/guide-lag.mjs` reports
Topics whose page has commits after the one they were checked at, and Russian texts older than their English ones. It is not
part of `pnpm lint`: a lag does not fail a PR. The decisions are in ADR-0090.

### Implementation

| What | Where |
|---|---|
| The registry of Topics, read by the palette | `src/renderer/guide/registry.ts` |
| Open, closed, the Topic on screen | `src/renderer/guide/store.ts` |
| The modal window it is drawn in | `src/renderer/theme/kit/Dialog.tsx` |
| Loading the window on the first opening | `src/renderer/guide/GuideHost.tsx` |
| The window | `src/renderer/guide/GuideWindow.tsx`, `src/renderer/guide/guide.css` |
| The texts and Topics | `src/renderer/guide/content.ts`, `src/renderer/guide/strings/en.json`, `src/renderer/guide/topics/skeleton/topic.json` |
| Language and links | `src/renderer/guide/language.ts`, `src/renderer/guide/links.ts` |
| The report of lagging Topics | `scripts/guide-lag.mjs` |

Main tests: `test/unit/guide.test.tsx`, `test/unit/guide-content.test.tsx`, `test/unit/guide-window.test.tsx`,
`test/unit/guide-lag.test.ts`, `test/e2e/guide.spec.ts`.

## Theme

### Behaviour

worfy has no theme setting. The window follows the light or dark appearance of the system, and changes at once, a running
Terminal included.

- The light palette has a pale grey ground and a blue primary colour (`#0071e3`). The dark palette, called Graphite, has a warm
  dark ground and a lime primary colour (`#c8f25a`).
- A Terminal has a dark ground in both.
- Light has soft layered shadows. Dark has no shadows, only 1 px borders.
- An Orchestrator, a Session and an Epic each have a colour of their own, used for the header band, the kind icon and the
  minimap. A Subagent has the colour of its Session, as an outline only. These colours are never status text.
- A control a click acts on shows the pointer cursor, a veil under the pointer and the accent ring on keyboard focus. An
  inactive control shows none of them and has the "not allowed" cursor.
- A block a click acts on (a tile of Results, a tab of the Project panel, a row of In work) shows the veil inside a
  rounded box with room around its content. A text link («Open Ticket», «View all», «← Work») shows no veil: under the
  pointer and on keyboard focus it is underlined, and keyboard focus draws the same accent ring.
- Every item of a menu is a row with room on its sides and the veil in a rounded box; a menu with a look of its own
  keeps it. An inactive item is muted, and the reason it does nothing, where a menu gives one, is small text under its
  name («+» → Pin a Card of the Project panel in a window of a Linked machine).

#### macOS

No title bar. The traffic lights sit in the sidebar's top strip, at the toolbar's height, before the wordmark, and over
the toolbar while the sidebar is collapsed, as they are wider than its rail. The sidebar is translucent, so the system's vibrancy shows through it.

#### Windows

The system's own frame with its title bar, and an opaque page and sidebar. Until the page has painted, the window shows the
ground colour of the theme the system had when the window was created.

### How it works

The system appearance picks the set of tokens through `prefers-color-scheme`. The shared building blocks take their colours
only from the tokens, so they need no code for each theme. A Terminal hands the colours of the tokens to xterm.js as options,
and hands them again when the scheme changes. The design is variant F ([docs/design/F-SPEC.md](../design/F-SPEC.md)), and the colours by
Node kind are [ADR-0077](../adr/0077-node-kind-tokens.md).

The tokens are checked by tests: every colour against the table of the design spec, and each pair of text and ground for a
contrast of at least 4.5:1, on a hovered ground too. The dark shadows are a transparent zero shadow and not `none`, because
rules put them into comma-separated lists, and `none` in a list makes the browser drop the whole declaration.

### Implementation

| What | Where |
|---|---|
| The tokens of both themes, and the rules for controls | `src/renderer/theme/tokens.css` |
| Shared building blocks | `src/renderer/theme/primitives.tsx`, `src/renderer/theme/primitives.css` |
| The shared list control in place of the native one | `src/renderer/theme/Select.tsx`, `src/renderer/theme/select.css` |
| The frame of the window by system | `src/main/window-frame.ts`, `src/main/window.ts` |
| The opaque page outside macOS | `src/renderer/shell/shell.css` |
| The colours of a Terminal | `src/renderer/canvas/nodes/TerminalNode.tsx` |

Main tests: `test/e2e/theme.spec.ts`, `test/e2e/theme-shadows.spec.ts`, `test/e2e/controls.spec.ts`,
`test/unit/contrast.test.ts`, `test/unit/kind-tokens.test.ts`, `test/unit/shadow-tokens.test.ts`,
`test/unit/terminal-theme.test.tsx`, `test/unit/window-options.test.ts`.
