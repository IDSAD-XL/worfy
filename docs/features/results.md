# Results and Library

What the work of a Project made, in one place. A **Result** is something the work made that can be opened: a Card, an
HTML prototype of a Product Session topic, a screenshot or a clip of a Ticket's Evidence, or a Code story. **Results** is
the section of the Project panel that shows the newest of them as tiles; the **Library** is a layer over the window with
every Result of the Project. A **Pinned Card** is a Card kept as a tab of the Project panel. Terms are explained in
[Concepts](concepts.md); the panel itself is on [Project panel](project-panel.md).

## Results

### Behaviour

**Where it stands.** Results is the second section of the tab Work of the Project panel, between Needs you and In work.
The panel stands beside the Orchestrator's conversation only, so Results has no other place.

**The tiles.** Only a Result with a picture is a tile: a Card, a prototype, a screenshot, a clip. A Code story is never a
tile. The tiles go newest first: four in a 2×2 grid, or one row of two while more than one Ask waits in Needs you.

- The screenshots of one Ticket are one tile, its newest screenshot, with "+N" for the others.
- The light and the dark shot of one screen (`<name>-light.png` and `<name>-dark.png`) are one screenshot; the tile shows
  the one of worfy's theme. `<name>.png` is the light shot of a `<name>-dark.png` that has no `<name>-light.png`; beside
  a `<name>-light.png` it is a screenshot of its own.
- A clip shows its first frame with ▶.
- A Card and a prototype show a drawn tile — the icon of their kind and the title — until their picture is taken
  ([Pictures of Cards and prototypes](#pictures-of-cards-and-prototypes)).
- A tile under the picture says the title, the kind and how long ago ("just now", "5 min ago", "3 h ago", "2 d ago").

A tile shows a copy of its screenshot no wider than 480 pixels — a `.png`, `.jpg`, `.jpeg`, `.gif` or `.webp` alike —
which worfy makes once per file, as a JPEG (a PNG when the picture has transparent pixels). Opened, the screenshot is the
whole one.

**While the list is read.** After 150 ms the outlines of one row of tiles stand in their place, as large as the tiles; before
that they take no room, and a Project with nothing to show has only its heading. After 5 seconds "Still loading…" stands over
them, with the name of the Linked machine in its window. A list that was not read says why, with "Retry". A tile whose
picture is on its way shows an outline in the place of the picture, and a clip its ▶ once its first frame is there. The rules
are those of a [Transcript](transcripts-and-usage.md).

**Seven days of quiet.** When nothing with a picture came in the last 7 days, no tiles show. The heading with "View all"
stays, and so does the line of Code stories.

**The line of Code stories.** Under the tiles, "N Code stories since yesterday →" ("1 Code story" for one) counts the
Code stories from the start of yesterday, local time. It is gone when there are none. It opens the Library on Code
stories only; "View all" in the heading opens it with every kind.

**Opening a tile.**

| Kind | What opens |
|---|---|
| Card | Its details in place of the sections, "← Work" back: its picture, when it changed, Open on Canvas and Pin |
| Prototype | The [prototype viewer](#prototype-viewer) over the window |
| Screenshot | The screenshot over the window, in worfy's theme |
| Clip | The clip, playing over the window |
| Code story | Its Story view ([Code stories](code-stories.md)) |

**In work.** A row of In work whose Ticket has a screenshot or a clip in its Evidence shows the newest one left of its
title. A Card's picture is not shown there: it is taken only while its own tile is on screen.

The tiles are buttons, reached with Tab. A screen reader hears the title, the kind and how long ago, then the number of
other screenshots a tile stands for.

#### On a Linked machine

A window on a Project of a Linked machine shows the same pictures as a window of that Machine: the tiles, a Card's
details and the rows of In work. It takes no picture itself. The Machine of the Project sends each file over the link by
the Result it belongs to, never by a path, at Read only access too. A screenshot or a clip opens over the window there as
well, and a prototype in the viewer of this Machine. A screenshot of a Linked machine comes whole, with no 480-pixel copy.
A Machine whose worfy sends no such files yet shows "Preview on the other Machine" in place of the picture. A file that
does not come says why in its place, on the tile and over the window: "The other Machine is not reachable", "File not
found", "File over 8 MB" or "File cannot be shown". worfy asks for it again every 30 seconds, ten times in a row and ten
more each time you come back to the window, and shows it once it is there. A file over 8 MB is not asked for again. One the
window cannot draw is loaded once more, and once more each time you come back to the window. A screenshot or a clip of this Machine that does not load over the window
says why and comes back the same way; its tile stays drawn, with the title. The link itself is on [Link](link.md).

### How it works

- **What a Result is** is decided once, in main, for the whole app: the four kinds above, each with its time, its origin
  and what opens it. The window only shows the list main sends. No model is asked
  ([ADR-0120](../adr/0120-results-and-library.md)).
- **The time of a Result depends on its kind.** Results go by it, newest first.

  | Kind | Its time |
  |---|---|
  | Card | The last change of its files |
  | Prototype | The commit that brought this version of the file to the main branch; a version the main branch never had — the time of the file on disk |
  | Screenshot, clip, Code story file | The commit that added the file to the main branch |
  | Code story made by the button | When worfy kept it |

  Read from the folder (Silent mode, a Tickets root outside git), a file's time on disk is its time.
- **Where a Result comes from.** A Card: the Session that edited it last and the Epic or Ticket `link_card` linked it to.
  A prototype: its topic. A screenshot or a clip: its Ticket and the Ticket's PR. A Code story: its PR and Ticket.
- **The commit times come from `git log`**, two processes of their own, never a read in the main thread. They run again
  only when the main branch is at another commit than the last read's, and only while a window wants the list.
- **The list follows its sources.** A Project's list is read when a window first asks for it, then again on the events
  of its sources while any window is subscribed: the files of its Cards, the topic folders (listed every 2 seconds — no
  watcher), the workflow model and a move of the main branch, a Code story kept by the button, a Card picture kept. A
  Project is read at most once a second, and a list equal to the one before is not sent again. The last window to leave
  drops the list.
- **An Evidence file comes from the commit of its line.** The address of a screenshot or a clip carries the main-branch
  commit its Evidence line was read from, and the bytes come from git objects of that commit, so a Project folder that
  lags behind main still shows the file ([Evidence](evidence.md), "Screenshots and clips").
- **A screenshot's copy is made outside the app's main process**, so a new tile does not hold the app while it decodes a
  large screenshot. On macOS the system's Quick Look scales a PNG; a hidden page of worfy's own — no window, no network,
  given only the picture's bytes — scales every other picture, and on Windows and Linux every one. A copy neither of
  them makes within 2 seconds, and one asked for before the hidden page is ready, the main process makes itself, and its
  log says why.
- **Nothing is written into a repository.** The list is not stored anywhere. The Card and prototype pictures and the
  Pinned Card are kept in the Project's data folder ([ADR-0005](../adr/0005-worfy-own-state-inventory.md)).

### Implementation

| What | Where |
|---|---|
| The contract of a Result | `src/shared/results/result.ts` |
| The rules: what is a Result, its time, its origin, the order, the tiles and "+N" | `src/shared/results/rules.ts` |
| The facts and the events of the list; the commit times | `src/main/results/sources.ts`, `src/main/results/times.ts` |
| The hub: one list per Project for every window | `src/main/results/hub.ts` |
| The channels `results.get`, `results.changed`, `results.close` | `src/shared/ipc/results.ts`, `src/main/ipc/results.ts` |
| The list in a window | `src/renderer/project-panel/results-store.ts` |
| The section, its tiles, the 7 days, the grid or the row | `src/renderer/project-panel/Results.tsx`, `src/renderer/project-panel/results-tiles.ts` |
| A tile's picture, the drawn tile, a Card's details | `src/renderer/project-panel/ResultPicture.tsx` |
| Opening a Result; what opens over the window | `src/renderer/project-panel/open-result.tsx`, `src/renderer/project-panel/ResultOverlay.tsx`, `src/renderer/project-panel/results-actions.ts` |
| The screenshot copy and the file of a commit | `src/main/images/protocol.ts`, `src/main/images/copy-renderer.ts`, `src/main/images/stores.ts` |
| The row of In work | `src/renderer/project-panel/InWork.tsx` |

**Data flow.** The window asks `results.get` for its Project. The hub reads the facts of `sources.ts` — Cards, topic
folders, the workflow model, the commit times, the stories kept by the button, the pictures — and `assembleResults` of
`rules.ts` makes the ordered list. The hub follows the sources while the window is subscribed and sends each new list with
`results.changed`. The window picks the tiles with `shownTiles`.

**Main tests:**

- `test/unit/results.test.ts`: the rules — kinds, times, origins, the order, the two themes of a screen, "+N".
- `test/contract/results-list.test.ts`: the list of a real Project folder and git repository and its events — a Card
  changed, `git log` again only when the main branch moved, Silent mode, an unchanged list not sent twice, the versions
  of the pictures, the same list for a Linked machine's window.
- `test/unit/project-panel-results.test.tsx`: the section — the grid and the row, the 7 days, the line of Code stories,
  opening each kind, the name a screen reader hears.
- `test/contract/evidence-from-commit.test.ts`: the Evidence file from the commit of its line.

## Library

### Behaviour

**How it opens.** "View all" of Results opens the Library with every kind, and the line of Code stories opens it on Code
stories. The Command palette's "Library" and View ▸ Library of the app menu (⇧⌘L, Ctrl+Shift+L on Windows) open it from
any view, the Canvas too, on the Project the window shows. "View all in Library" in the Materials tab of an Epic overview
opens it on that Epic's Results ([Epic overview](epic-overview.md)). There is no View button for it.

**What it shows.** The Library is a layer over the window; Esc closes it. The Results go by day, newest first: "Today",
"Yesterday", then the date. A day shows its tiles on top — the same tiles as Results, the screenshots of one Ticket in one
tile with "+N" — and its Code stories as rows under them: title, PR, Ticket, time. Each Result says where it came from:
its Ticket, PR and Session (the first 8 characters of its id), and a prototype its topic.

- **A filter** by kind: All, Cards, Prototypes, Screenshots (clips too), Code stories.
- **An Epic field**: All Epics, or one Epic a Result came from. Opened from an Epic overview, it holds that Epic, even
  one with no Result yet. It goes with the filter and the search.
- **A search** by title, Ticket ("worfy-results 06" or "worfy-results/06"), PR ("#2692"), Session and a prototype's topic.
  Every word of the query must be found in one of them. A new query or a new filter goes back to the first 300.
- **The 300 newest first**, and "Show older" adds the next 300.
- An empty list says "No Results yet.", and a search that finds nothing "Nothing matches.". A list not read yet shows the
  outlines of a day and its tiles, and one that was not read says why, with "Retry", both as in Results.

A Result opens as from a tile of Results. A screenshot, a clip and a prototype's viewer open over the Library. A Card's
details open inside the Library, with "← Library" back. A Code story and a Card's Open on Canvas go to another view, and
the Library closes behind them.

**Pictures as you scroll.** A tile loads its picture only once it is near the view of the list, and drops it again once it
is more than 1500 pixels of the list away, so a long scroll keeps only the pictures around the view. Tiles that come near
together take turns: four pictures a frame, those in view first, and a clip's first frame one at a time when the window is
idle (at most half a second later), after the pictures; pictures that come near meanwhile do not wait for it.

#### On a Linked machine

The Library of a Project of a Linked machine shows the pictures of that Machine, as Results does. Nothing in the Library
writes, so Read only access sees all of it.

### How it works

- **One list.** The Library shows the list main sends for Results; there is no second list and no second rule.
- **Pure rules.** The days, the filter, the search, the 300 and the count of Code stories since yesterday are pure
  functions of the list and the time. The start of a day is taken from the calendar date, so a day whose daylight-saving
  time starts at midnight does not cut the first hour off yesterday.
- **A layer, not a view** ([ADR-0120](../adr/0120-results-and-library.md)): it opens from the panel, the line of Code
  stories and the Command palette wherever the person works, and adds no View button. It is mounted once in the app shell.

### Implementation

| What | Where |
|---|---|
| Days, filter, Epic, search, the 300, Code stories since yesterday | `src/shared/results/library.ts` |
| The layer, its tiles and rows, the pictures near the view | `src/renderer/results/Library.tsx`, `src/renderer/results/library.css` |
| Opening it, with a filter and an Epic | `src/renderer/results/library-store.ts` |
| The command of the palette; View ▸ Library | `src/renderer/palette/commands.ts`, `src/main/menu.ts` |
| Where it is mounted | `src/renderer/shell/AppShell.tsx` |

**Main tests:** `test/unit/library.test.ts` (the days, the filter, the Epic, the search, the 300, the start of yesterday across a
daylight-saving change) and `test/unit/library-view.test.tsx` (the layer, "Show older", the name a screen reader hears,
the pictures near the view, opening a Result).

## Pictures of Cards and prototypes

### Behaviour

**When.** A Card's picture is taken while its tile is on screen and the window is shown, one at a time. worfy draws the
Card's page over the tile in a temporary page of its own, at the size of the Card's Node (360×280 when no Node shows the
Card), and takes the picture after 1.5 seconds of quiet, 6 seconds at most. A prototype's picture is taken the same way,
one at a time with the Cards', from a page laid out at 1280×800. Menus, toasts and tooltips over the tile are not on the
picture.

**Again.** A change of the Card's files or data, or of worfy's theme, takes the picture again; each theme has its own
picture. A change of the data alone does not stop a picture under way: the tile keeps the last picture of the same files
and takes the new one at most once every 30 seconds. A prototype's picture is taken again when its file or worfy's theme
changes.

**Failures.** After two failures in a row the tile stays drawn until the files change. The failures are counted in
memory: a restart of worfy tries twice more.

**Where they are kept.** In the Project's data folder (`card-pictures`), never in the repository. A picture goes with its
Card or prototype; removing a Project from worfy deletes its pictures, and the rest of its data folder stays.

#### The rights of the page a picture is taken from

That page has less than a Card on the Canvas, and a prototype's page has less still:

| | Card on the Canvas | Card's picture page | Prototype's picture page |
|---|---|---|---|
| Network | `connect-src https:` | None, even after the Card goes to another of its pages | None |
| `data.get`, `workflow.get` | Answer | Answer | No Card API at all |
| `data.set` | Writes | Answers success and writes nothing | — |
| `ask` | Asks you | Answers "canceled", with no dialog | — |
| localStorage, IndexedDB | The Card's own | Its own, in memory, wiped before and after every picture; the Card on the Canvas never sees it | None |
| Mouse and keys | Yes (the mouse once its Node is active) | No | No |
| Windows, dialogs, downloads, permissions | No | No | No |
| Files served | The Card's files | The Card's files | Only the `.html` files of its own topic folder: no other file, no path out of the folder, no link to a file elsewhere |

One known limit: a `<link rel="dns-prefetch">` with a name the Card chose still makes an ordinary DNS request for that
name. The page gets no answer from it ([ADR-0121](../adr/0121-card-and-prototype-picture.md), Amendments).

### How it works

- **A temporary `<webview>`.** The page is a `<webview>` on a partition of its own in memory (`worfy-card-snapshot`), with
  its own `worfy-card` handler and its own request filter; main captures the guest's own surface. A spike compared it with
  an iframe in the tile and a capture of the window: the iframe took the keys meant for the conversation and froze the
  window under a hung Card, the `<webview>` did neither ([ADR-0121](../adr/0121-card-and-prototype-picture.md)).
- **The walls are layered.** The snapshot CSP (`connect-src 'none'`, images and fonts only of its own and `data:`), the
  session's request filter that lets through only `worfy-card:` (`worfy-prototype:` for a prototype), `data:` and
  `about:`, a proxy that leads nowhere for WebRTC, `disableDialogs`, `window.open` denied, downloads cancelled, permissions
  refused. The Card API is put into the page by the protocol: there is no bridge to the window.
- **A prototype's CSP sandbox has no `allow-same-origin`**: its origin is opaque, so localStorage, IndexedDB and cookies
  are out of its reach. A Card's has it, for its own storage in memory.
- **The page follows the picture's theme**, not the system's: main sets `prefers-color-scheme` on it through its own
  debugger.
- **The version of a picture** is in its file name: a hash of when the Card's files changed and of its data, or of when
  the prototype's file changed.

### Implementation

| What | Where |
|---|---|
| The engine: the queue, the timing, the walls, the files | `src/main/results/card-pictures.ts` |
| The Card's picture page: its CSP and its Card API | `src/main/cards/protocol.ts` |
| The prototype's page: the `worfy-prototype` scheme, its CSP, the topic folder | `src/main/results/prototype-pages.ts`, `src/main/schemes.ts`, `src/main/product/topic.ts` |
| Which `<webview>` may attach | `src/main/browser/attach-policy.ts`, `src/main/window.ts` |
| The page over the tile and the queue of a window | `src/renderer/project-panel/CardSnapshot.tsx`, `src/renderer/project-panel/card-snapshots.ts` |
| The store `card-pictures-<project label>`; removing them with the Project | `src/main/images/stores.ts`, `src/main/projects/store.ts` |

**Main tests:** `test/contract/card-pictures.test.ts` (the timing, the failures, the retake after 30 seconds, the files and
their removal), `test/contract/card-snapshot-protocol.test.ts` (the Card API of the page), `test/contract/prototype-scheme.test.ts`
(the files a prototype's page is served and refused), `test/contract/web-policy.test.ts` and
`test/unit/webview-attach-policy.test.ts` (the attach rule), `test/unit/card-snapshot.test.tsx` (the window's queue),
`test/e2e/results-card-picture.spec.ts` (a real picture, the network, a hung Card, both themes, a prototype).

## Prototype viewer

### Behaviour

A prototype opens inside worfy, in a viewer over the window, from Results and from the Library. The viewer's header names
the prototype and its topic. The Materials tab of the [Epic overview](epic-overview.md) opens a prototype `.html` of the
Epic's materials in the same viewer, whose header then names the Epic. Close and Esc close it, Esc also with the focus inside the page. Its second button, "Open in
the default program", opens the file there after the question worfy asks for any HTML file.

The page in the viewer has the rights of the prototype's picture page, with one difference: it may call the network over
https, as a Card on the Canvas may. It gets no storage and no API of worfy, opens no window, dialog or download, gets no
permission and never leaves the prototype's address (an anchor inside it stays). It follows worfy's theme, a change of it
included.

A window that loads again (View ▸ Reload) closes its viewers, and so does one whose page crashed. A prototype opened after that is read or fetched anew.

A prototype of an Epic's materials may also load the files beside it: the pictures, CSS, scripts and fonts in its folder
and in the folders under it. They are read the way the Epic overview reads its materials: in Full mode from the same
commit of the main branch, in Silent mode from the Workflow folder, and only inside the Tickets root and the Workflow
folder. A path out of the prototype's folder — `..`, an absolute path, a hidden file or folder, a link to a file
elsewhere — gets nothing. A prototype of a Product Session topic opened from Results is served alone, as before
([ADR-0121](../adr/0121-card-and-prototype-picture.md), Amendment 2026-12-09).

#### On a Linked machine

A prototype of a Linked machine's Project opens in the viewer of this Machine. worfy keeps a copy of its file in its own
data folder while the viewer is open (at most 8 MB; a larger prototype does not open there), removes it when the viewer
closes, its window closes or its window loads again, and clears any left at its start. "Open in the default program" there shows "File is on <Machine>". A prototype
of an Epic's materials comes the same way, with that Machine's `epic.material`, and is served without the files beside
it.

### How it works

- **The same scheme as the picture**, `worfy-prototype`, on a session of its own (`worfy-prototype-viewer`, in memory),
  with the CSP of the picture page plus `connect-src https:`. The session lets through only that scheme, `data:`,
  `about:` and `https:`. The handler serves only a file some window has open
  ([ADR-0120](../adr/0120-results-and-library.md), Amendment 2026-12-06).
- **A prototype of an Epic's materials** has an address that names its viewer,
  `worfy-prototype://material-<token>/<file>`, so each such viewer is an origin of its own; the path below it is a file
  of the prototype's folder. main reads the prototype and each file beside it inside the read bounds of the `epic`
  channels and serves only the kinds a Card may serve.
- **Several viewers at once.** Each viewer has its own token, so a viewer over Results and one over the Library live side
  by side, and closing one leaves the other. Two viewers of one topic prototype share its address, also in two windows. For
  a Linked machine's prototype each keeps its own copy, and the page is served the newest copy still open.
- **A window that loads again** keeps its web contents, and its old page closes nothing. main forgets that page's viewers
  when the new document comes, and a prototype still being read or fetched for the old page is not opened.
- **Esc inside the page** is caught by main before the page gets it, and sent to the window, which closes the viewer.

### Implementation

| What | Where |
|---|---|
| The viewers in main: the session, the guest, Esc, the theme | `src/main/results/prototype-viewer.ts` |
| The viewer's CSP and the page by its address | `src/main/results/prototype-pages.ts` |
| A prototype of an Epic's materials and the files beside it, inside the read bounds | `src/main/ipc/epic.ts` (`materialPrototype`) |
| The copy of a Linked machine's prototype | `src/main/results/linked-prototypes.ts` |
| The channels `results.prototype.open`, `results.prototype.close`, `results.prototype.escape` | `src/shared/ipc/results.ts`, `src/main/ipc/results.ts` |
| The Dialog | `src/renderer/results/PrototypeViewer.tsx`, `src/renderer/results/prototype-viewer.css` |

**Main tests:** `test/contract/prototype-viewer.test.ts` (two viewers in one window, two viewers of one
prototype, a window that loads again, a late answer, the network over https only, Esc inside the page, the theme, the
copy of a Linked machine's prototype removed, a prototype of an Epic's materials in Full and Silent mode with the files
beside it served and a path out refused), `test/contract/prototype-scheme.test.ts`
(the addresses of a prototype of an Epic's materials), `test/e2e/results-prototype-viewer.spec.ts` (opening from Results,
from the Library and from the Materials tab, what the page may not do, Esc inside it, the theme).

## Files of a Linked machine's Results

### Behaviour

What a window on a Project of a Linked machine sees is in the sections above, under "On a Linked machine". Seeing the
pictures, a Card's details and a prototype is reading: it works at Read only access and at Full access.

### How it works

- **By the Result, never by a path.** The window's Machine asks the Machine of the Project with `results.file`: the
  Project, the id of a Result and the part it wants (`light`, `dark` or `prototype`), with an offset and a length. That
  Machine finds the Result in its own list and reads only its file: a Card's or a prototype's picture from the pictures of
  its data folder, an Evidence file from the commit of its line, a prototype's `.html` from its topic folder.
- **Refusals.** A Project that is not of that Machine is an error; an id not in the list and a part the Result does not
  have are `missing`; a picture or an Evidence file over 8 MB is `too-large`, and a prototype over 8 MB is `missing`, as
  its topic folder does not serve it. The file goes in pieces of at most 4 MB.
- **A smaller copy of a picture** is a part too: `light-small` and `dark-small`, the picture of that theme at most 600
  pixels wide. No window of worfy asks for it yet: a tile of a Linked machine's screenshot still gets the whole file. The
  Machine of the Project finds the picture inside the same checks and the same 8 MB as the whole one, makes the copy at
  each request and keeps it nowhere. A picture no wider comes as it is. A clip, and a picture that cannot be read, answer
  `no-copy`; a Code story, which has no picture, `missing`. The copies are made four at a time, and a picture is never decoded
  in the app's main process, not even when Quick Look and the hidden page fail: the answer is then `no-copy`. When the
  hidden page crashes, each copy it had is tried once more, one after another. A worfy that does not know the part refuses
  the call.
- **The address in the window** is `worfy-image://results.<machine label>/<result id>`, with the Project, the part and a
  key that changes with the file, so a new file is a new address. A clip is served in ranges, as on its own Machine.

### Implementation

| What | Where |
|---|---|
| The channel `results.file` | `src/shared/ipc/results.ts`, `src/main/ipc/results.ts` |
| Finding the file of a Result | `src/main/results/result-files.ts`, `src/main/results/hub.ts` |
| The smaller copy | `src/main/results/result-files.ts`, `src/main/images/protocol.ts` (`offMainOnlyResizer`), `src/main/images/copy-renderer.ts` |
| The window's side: the address, the files fetched over the link | `src/renderer/project-panel/result-files.ts`, `src/shared/images.ts`, `src/main/images/remote.ts`, `src/main/images/protocol.ts` |

**Main tests:** `test/contract/results-file.test.ts` (the refusals, whole pieces, Evidence from a commit, ranges, the
smaller copy of each kind of Result, Read only and Full access over a real link), the scenario `results-small-pictures` of
`test/contract/main-thread-budget.test.ts` (60 smaller copies at once), `test/unit/link-access.test.ts` (`results.file` is a read),
`test/unit/result-file-failed.test.tsx` (the reason in place of a file that did not come, and how often it is asked for),
`test/e2e/results-linked.spec.ts` (two worfy linked: the Library, a Card's details and a prototype of the other Machine).

## Pinned Card

### Behaviour

**"+"** stands left of the panel's chevron, "Add to the Project panel". It has two items:

- **Scheduled tasks** opens the Schedules view ([Schedules](schedules.md)).
- **Pin a Card** lists the Project's Cards, newest first, in place of the tab, with "← Back"; with none it says "This
  Project has no Cards yet."

Pin a Card, or Pin in a Card's details, makes that Card a fourth tab of the panel, **Pinned Card**: the Card itself, live,
in the same frame with the same Card API and the same rights as on the Canvas ([Cards](cards.md)). Its Nodes on the Canvas
do not change. A Project pins one Card: a second Pin replaces the first, and Unpin on the tab takes the tab away. Pin in
the details of the Card already pinned opens its tab. The tab stands last and is there only while a Card is pinned; a
Card whose folder is gone shows "Card files missing", as on the Canvas. The pinned Card is there again after a restart.

#### On a Linked machine

A window on a Project of a Linked machine shows the tab and the Card in it, but pins and unpins nothing: Pin, Pin a Card
and Unpin are inactive, with the reason beside them. The Machine of the Project refuses such a call too, at any access,
Full access included: "A Card is pinned only on the Machine of its Project, not from a Linked machine."

### How it works

- **The same frame, not a copy.** The tab draws the iframe a Card Node draws, and its wrapper carries the Card's id, so
  the window's Card API bridge answers it with the same rights as a Node.
- **One record per Project**, `pinned-card.json` in the Project's data folder (`{ "cardId": … }`; Unpin writes `null`),
  never in the repository ([ADR-0120](../adr/0120-results-and-library.md)). A window reads it when it first shows the
  panel and changes it only by its own Pin and Unpin.
- **Pin is refused over the link by the handler.** `pinnedCard.set` refuses every call that came through Link, whatever
  the access; `pinnedCard.get` is a read.

### Implementation

| What | Where |
|---|---|
| "+" and Pin a Card | `src/renderer/project-panel/PanelPlus.tsx` |
| The tab, Pin and Unpin | `src/renderer/project-panel/PinnedCardTab.tsx`, `src/renderer/project-panel/pinned-card.ts`, `src/renderer/project-panel/tab.ts` |
| The Card's frame, shared with the Node | `src/renderer/canvas/nodes/card-frame.ts` |
| The channels `pinnedCard.get` and `pinnedCard.set` | `src/shared/ipc/pinned-card.ts`, `src/main/ipc/pinned-card.ts` |
| The record in the data folder | `src/main/projects/pinned-card.ts` |

**Main tests:** `test/unit/project-panel-pinned.test.tsx` (the tab, "+", a second Pin, the bridge answers the tab, a
Linked machine's window) and `test/contract/pinned-card-ipc.test.ts` (the record, the refusal through Link).
