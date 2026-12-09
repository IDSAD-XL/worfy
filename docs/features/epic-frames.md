# Epic frames

Two Features of the [Canvas](canvas.md). **Epic frame** draws an Epic and its Tickets. **Done shelf** holds finished
Epics as chips. Terms are explained in [Concepts](concepts.md). What Tickets and their states mean is on
[Workflow](workflow.md).

## Epic frame

### Behaviour

Each Epic of the workflow is drawn as a frame, unless it is on the Done shelf. An Epic with Tickets and no spec gets one
too. A frame cannot be selected or deleted. It is dragged by its header, and its Tickets are not dragged at all.

**Header.** It shows the tag "Epic", the name, the title, a progress bar of 12 segments (done, working, blocked, open),
the count done/total, the Epic's actions and a chevron that collapses the frame. The frame is at least 520 wide and wide
enough for the whole name. A collapsed frame is exactly 56 tall. A frame with no Tickets says "No tickets in this epic."

**Columns.**

| Column | What is in it |
| --- | --- |
| Done | Finished Tickets in a folded stack with "N done" and their numbers; first when there are any |
| Level 1 … Level n | Tickets not done, by their depth in `Blocked by` among the Tickets not done |
| Needs attention | A `Blocked by` that does not parse, is empty or is not there at all, a missing blocker, or a cycle |

Level 1 has the chip "Ready wave · N" when N Tickets are ready, and a ready Ticket has a Ready chip. A Ticket is 240
wide and at least 138 tall, as tall as its content. Columns are 24 apart and rows 12. Double click on a Ticket opens
focus mode. Double click anywhere else on the frame — its header, its columns, its empty space, but not one of its
buttons — opens the Epic overview over the whole main area: the Epic's header, the tabs Overview, Spec, Tickets, Materials and Work,
read from the main branch in Full mode and from the Workflow folder in Silent mode; Esc or **Back** returns to the
Canvas. A frame opened from the Done shelf opens it the same way. A double click on the empty plane still creates a
Note. In the Orchestrator's conversation, the name of an Epic of the Project in an answer, in prose or as inline code,
is a link that opens the same overview; `<epic>/<NN>` opens it on the Tickets tab with Ticket NN open, and Esc returns
to the conversation. Only the names of the Project's Epics become links: another word, a path, a code block and the
text of a link stay as they are, and the answers of any other Session have no such links.

**The Tickets tab of the Epic overview.** The Tickets by wave, each with its number, title, state, the PRs of its `PR:`
lines (a PR of the Project's repository opens its GitHub page in the browser) and the first paragraph of its result
as plain words (no links or formatting; the opened text has them), cut to three lines, with the date of the result; a Ticket without one says «No result yet». A click, Enter or Space on a
Ticket opens its full text in place: only then is that one file read, and closing it drops the text. While an agent
works on a Ticket, its row shows the same status line as its card. The arrow keys, Home and End walk the Tickets, End to the
Epic's last one; a screen reader hears each as its number, title and state. A long Epic is drawn 20 Tickets at a time: the next 20 come
when the end of the list nears the view or when the keyboard reaches the last Tickets drawn, and the rows far from the
view are not laid out or painted.

**Materials of the Epic overview.** The tab lists every file the spec and the Tickets link to, the ADRs they name as
`ADR-NNNN` and the other files of the Epic folder, grouped by kind: Product Session drafts, critic reviews, ADRs, notes,
prototypes, images, PDFs, files of the Epic folder. A file that is not there, or that lies outside the Tickets root and
the Workflow folder, shows its path, "not found" and why, and opens nothing. A click opens a file in place, read only
except the sections of a markdown document (see Editing in the Epic overview below):
markdown as a document, text and code in a monospace block with Copy, and a picture (PNG, JPEG, GIF, WebP, AVIF, BMP or
SVG, up to 4 MB, whose bytes match its kind) as an image of its bytes, read from the same place and inside the same bounds as the text; a window of a
Linked machine reads it on that Machine. A PDF of up to 20 MB opens in place in Chromium's PDF viewer, on a page of its
own that can reach nothing but that one file and opens no window; a window of a Linked machine, or a PDF worfy refuses,
keeps **Open in default app**. An `.ico` opens in the default app. A prototype `.html` runs live in the
[prototype viewer](results.md#prototype-viewer) of Results, a Dialog over the window, as soon as it is opened and again by
**Run the prototype**; its page may load the pictures, CSS and scripts beside it, and nothing else of the Project, and its
second button is **Open in the default program**. A window of a Linked machine runs it in this Machine's viewer, without
the files beside it. Nothing a file holds runs in worfy's window itself. Each open file has its fallbacks — **Open in editor**, **Open in browser** for a
prototype, **Open in default app** for a picture or a PDF — and **Ask about this**, which puts the file's path into the
input field of the conversation with the Orchestrator and shows that conversation; nothing is sent. **Beside the spec**
and **Beside a Ticket** put the file in two columns next to the spec or a Ticket's full text. The divider between them
changes their width, and **Close** on either column leaves one. Under the list, **Results of this Epic** shows up to four
of its Results as the same tiles as Results of the Project panel, and **View all in Library** opens the
[Library](results.md#library) on this Epic.

**The Work tab of the Epic overview** shows the work of the Epic, and opening it asks neither GitHub nor a model:

- **Pull requests**: one row per `PR:` line of its Tickets, with the Ticket. The PR links to `<repository page>/pull/<N>`,
  built from the number and the `origin` of the Project. A PR of another repository, or of a Project without a GitHub
  page, is plain text.
- **Sessions**: the archived Sessions of the Epic and of its Tickets, the list of the frame's «N sessions». A click opens
  the Session read-only from its transcript.
- **Run history and Code story**: Run history with the list of runs kept to this Epic, and the Code story of the Epic and
  of each Ticket that has one. A story that does not open says why.
- **Evidence**: for each Ticket with items in its done section, `N of M verified`, its manual items, and **Show the
  matrix**, the Ticket's Evidence matrix.
- **Returns**: the summary of the frame's **Returns**, from the same read. It is read only when **Read returns** is
  pressed; **Read again** reads once more.

A part with nothing in it says so: `No pull requests`, `No archived Sessions of this Epic.`, `No Code story yet.`,
`No Evidence`, and an Epic without Tickets has no returns to read.

**Editing in the Epic overview.** Each `##` section of the spec (Spec tab), of an opened Ticket (Tickets tab) and of
an open markdown material (Materials tab) has **Edit**. It turns the section, in place, into its markdown in an editor
(CodeMirror, loaded on the first **Edit**), with the focus in it; **Done** shows the section again and puts the focus
back on its **Edit**. Esc in the editor keeps the text and the overview open and moves the focus to **Done**. A file has
one section in the editor at a time; while it is open, the file's other sections have no **Edit**. The text typed is
kept until **Done** or **Discard your text**: switching the tab, collapsing the Ticket or closing the overview and
opening it again brings the section back in the editor with that text, and a section that a new read took away shows
the text as `Your text`. It is kept in the window only, not across a restart of worfy. The header lines of a
Ticket (`Status:`, `Blocked by:`, `PR:` and the others above its first `##`), a file worfy will not edit (product code, a
file not in UTF-8) and a window of a Linked machine without Full access have no **Edit**.

- **Full mode.** **Done** keeps the edit in worfy's data folder; the repository and its checkout are not written. The
  section shows `not in main yet`, the file `<name> has an unsaved edit`, and the header has **Save** with the number of
  unsaved edits of the Project. **Save** hands them to the Orchestrator, which commits them to a branch from main and
  opens a docs PR, and says what was sent. When main changed the file after the edit, the sections that differ are shown
  side by side, `Your edit, not in main yet` and `main now`, and nothing is overwritten.
- **Silent mode.** **Done** writes the section to the file in the Workflow folder; there is no mark and no **Save**.
  When the file changed on disk since it was read (an agent, `bin/ticket`), nothing is written: the section is shown as
  `Your text` and `On disk now`, with **Edit again over the version on disk**, which opens the editor with the typed
  text over the new version, and **Discard your text**. The section has no plain **Edit** until the typed text is
  discarded. Both versions stay while another section is edited.
- **Undo** puts back the version before the last edit of the file, in both modes. A refused write stays: its
  `On disk now` side shows the file as **Undo** left it.

Text and code materials stay read only.

**The agent's status line on a Ticket.** While an agent works on a Ticket, its card shows that agent's status line
under the title: what it does now and how long this step has taken, `Running pnpm test · 12 s`. The agent is the
Session or Subagent bound to the Ticket by a Binding, in any mode: an Autopilot run, a Wave run by hand, Ship ticket or a
Session bound by hand. With two agents at work, an implementer and a reviewer for example, the card shows the line whose
step began later and `+1`. With none, or with only a Session that worfy does not run, there is no line. The line is one
line cut to the card's width, with the whole text in its tooltip. Only a card with a line is taller, by 20 pixels, so the
frame lays out its cards again when a line appears or goes, not at each step. The rest is on
[Workflow](workflow.md#the-agents-line-on-the-card).

**Returns of an Epic.** The action **Returns** in the header, right of «N sessions» and «Code story», opens a popover
`Returns · <epic>`: every move of the Epic's Tickets back to an earlier Stage, counted by the pair «from → to». The pair
seen most often comes first, for example `Agent review → Implementing ×14`, with a bar by its count and, under it, its
reasons with their counts (`Gate REJECTED 9 · check/windows 5`) and its Tickets (`05×2` for two returns of Ticket 05).
A line above says how many returns over how many Tickets. Returns seen only as a new commit are not in the pairs: they
are one line of their own, `New commit · reason unknown ×N`, with their pairs and Tickets. An Epic without returns says
`No Ticket of this Epic went back to an earlier Stage.` A Ticket whose path was not read, and a source that did not
answer, are listed under the summary. Red CI is not a return: its runs stay inside CI, in the
[path of a Ticket](workflow.md#pipeline).

The summary is read only when the popover opens, never polled: `Reading the paths of N Tickets…` shows until main
answers, and each opening asks again. Paths the reader already holds are taken as they are; the others are read with one
GitHub search for the PRs of every branch of the Epic, then the CI runs of each branch with a PR, and kept in memory.
For an Epic of 28 Tickets that is at most 29 `gh` calls when every Ticket has a PR, once. No model is called and
nothing is written. A window on a Linked machine with read access opens it the same way, from the Project's Machine.

**Done stack.** The Done column label has a toggle. Opening the stack moves neither an open Ticket nor the strip. It is
a view state: it is not saved and is not in undo. Esc with nothing selected, no dialog or menu open, and not in a text
field folds the stack opened last. Under the [focus mode](focus-mode.md) layer it folds nothing and the stack stays open; what
the press does there is in that page's Esc table.

**Collapsing.** An Epic with Tickets, all done, is collapsed by default until the user opens it. The chevron is one step
of undo.

**The strip.** Frames stand in K columns in the strip's order: frame i goes to column i mod K. Every column is as wide as
the widest frame of the strip, and frames and columns are 48 apart. The strip starts at y = 0. Its left edge is the first x from 0
rightwards that stays 48 from every Node on the plane in the band of the strip's height. A Node lower than that does not
move it. The size of the window does not count.

**How many columns.** K aims for a shape of 16:10. Without an earlier K, the candidate closest to that wins, the smaller
on a tie. An earlier K stays while it is within 30 % of the target. Otherwise the fresh K replaces it when the fresh one
is within 30 %, or when the old one is more than 1.3 times further off.

**Order of the strip.** With no record of the arrangement, frames go by name. With a record, the order is kept: Epics
that are gone drop out, and new ones go to the end by name. Activity alone changes nothing. Three automatic writes change
the record, all past undo: the first opening of a Project in a calendar day puts active Epics first and picks K afresh, an
Epic on the Done shelf by default leaves the order, and a new K is written when K changes. An active Epic has a claimed Ticket, a live agent bound to it or to its Ticket,
or a running Autopilot. "Re-pack" puts active Epics first and picks K with no bias towards the old one, as one step of
undo.

**Moving a frame.** The drag is rounded and [snaps like a Node](canvas.md#node-and-layout). It is one step of undo and
moves only that frame: the frames below stay at their automatic places. A moved frame yields: if it comes closer than 16
to a Node or another frame, it is drawn at the nearest clear place and keeps its saved offset.

#### On a Linked machine

With Read only access, the frames do not move and the chevron is inactive. Opening the Done stack still works, since it
saves nothing. The automatic writes of the record do not run, and "Re-pack" is inactive.

### How it works

**A frame never covers a Node**, and it is the frame that keeps away
([ADR-0032](../adr/0032-epic-frames-avoid-nodes.md)). ELK lays out the inside of a frame in a Web Worker, for fewer
crossings and lines that go around Tickets ([ADR-0037](../adr/0037-epic-frame-layout-by-elk.md)). The Done column is one
block for ELK, so opening it changes nothing in the graph ([ADR-0039](../adr/0039-done-column-is-one-block-for-elk.md)).
The strip has K columns because one column grew to several screen heights. It does not depend on the window, so two
screens show one Project with the same places ([ADR-0075](../adr/0075-epic-frames-in-columns-and-done-shelf.md)).

**For the frames themselves, the Layout keeps only what the user changed.** The frame itself comes from the workflow
([ADR-0002](../adr/0002-worfy-is-a-view-over-the-workflow.md)). For each changed Epic, the Layout has a locked
`epic-frame` Node of size 1 × 1. Its x and y hold the offset, and its data holds `collapsed`.

### Implementation

| Module | What it holds |
| --- | --- |
| `src/renderer/canvas/sources/epics.ts` | Builds the frames and Tickets from the workflow, the first write, collapse and offset |
| `src/renderer/canvas/epic-layout.ts` | Sizes, columns, levels, the strip and the synchronous layout |
| `src/renderer/canvas/epic-arrangement.ts` | K, its bias, and the order |
| `src/renderer/canvas/arrangement-record.ts` | The `epic-arrangement` record and when it is written |
| `src/renderer/canvas/elk/client.ts`, `src/renderer/canvas/elk/layout.ts` | The ELK requests and the Web Worker's work |
| `src/renderer/canvas/nodes/EpicFrameNode.tsx`, `src/renderer/canvas/epic-frame.css` | The frame |
| `src/renderer/canvas/edges/blocking.ts`, `src/renderer/canvas/edge-types/RoutedEdge.tsx` | The `Blocked by` lines |
| `src/renderer/canvas/ticket-agent-line.ts`, `src/renderer/canvas/sources/workflow-bindings.ts` (`ticketAgentsOf`), `src/renderer/canvas/nodes/TicketNode.tsx` | The agent's status line on a Ticket: the agents bound to it, which of them works, the line and `+N` |
| `src/renderer/canvas/ticket-card.ts` (`AGENT_LINE`), `src/renderer/canvas/epic-layout.ts` (`agentLines`) | The room of that line, given only to the cards that have one now |
| `src/renderer/canvas/actions/EpicReturns.tsx`, `src/renderer/canvas/actions/epic-returns.css` | The action Returns and its popover |
| `src/renderer/epic-overview/open.ts`, `src/renderer/epic-overview/EpicOverview.tsx` | The Epic overview the frame's double click opens, and its read through `epic.read` |
| `src/renderer/markdown/epic-links.ts`, `src/renderer/markdown/Markdown.tsx` (`epicLinks`), `src/renderer/session/Transcript.tsx` (`epicLinks`) | The names of the Project's Epics as links in the Orchestrator's answers: the remark plugin, the link that opens the overview, and the Transcript that turns it on with the Epics of the workflow model |
| `src/renderer/epic-overview/SectionEditor.tsx`, `src/renderer/epic-overview/MarkdownEditor.tsx`, `src/renderer/epic-overview/edits-store.ts`, `src/renderer/epic-overview/section-editor.css` | The edit in place: **Edit** and **Done** by section, the CodeMirror editor, `not in main yet`, **Save**, **Undo** and both versions, through `epic.edit`, `epic.undo` and `epic.save` |
| `src/renderer/epic-overview/WorkTab.tsx`, `src/renderer/epic-overview/work-tab.css` | The Work tab of the overview: pull requests, Sessions, Run history and Code story, Evidence, Returns |
| `src/renderer/epic-overview/TicketsTab.tsx`, `src/renderer/canvas/nodes/ticket-text.ts` (`useTicketText`) | The Tickets tab: the Tickets by wave, drawn in parts, and the text of an opened Ticket through `tickets.read` |
| `src/renderer/epic-overview/MaterialsTab.tsx`, `src/renderer/epic-overview/materials.ts`, `src/renderer/epic-overview/ask-about.ts` | The Materials tab: the files by kind, how each opens, two columns, Ask about this, the row of the Epic's Results |
| `src/shared/ipc/epic.ts` (`epicImage`, `epicPdfOpen`, `epicPdfClose`), `src/main/ipc/epic.ts` (`bytesOf`, `readPicture`, `readPdf`) | The bytes of a picture or a PDF of the materials, inside the read bounds |
| `src/main/epic/pdf-viewer.ts`, `src/main/browser/attach-policy.ts` (`pdfAttachRefusal`), `src/main/window.ts`, `src/main/schemes.ts` | The PDF viewer: its in-memory partition, the `worfy-pdf` scheme that serves only the open PDF, the walls of its page |
| `src/main/ipc/epic.ts` (`materialPrototype`), `src/main/results/prototype-viewer.ts`, `src/renderer/results/PrototypeViewer.tsx` | A prototype of the materials in the prototype viewer of Results, with the files beside it, inside the read bounds |
| `src/shared/flight-recorder/epic-returns.ts` | `epicReturns`: the pairs, their reasons and Tickets, and the line of unknown reasons, from the paths. Pure |
| `src/shared/ipc/epic-returns.ts`, `src/main/ipc/epic-returns.ts`, `src/main/flight-recorder/ticket-path-reader.ts` (`readEpic`) | The channel `epicReturns.read` and the read of every path of an Epic |

**Data flow.** The workflow model reaches `sources/epics.ts`. Synchronous `layoutEpic` draws Tickets by number with
straight lines until ELK has its first answer. While a newer request is out, the earlier places are kept and a new
Ticket waits. A failed request is answered with the synchronous layout, and a collapsed or empty frame always uses it.
The sizes then go to `placeStrip`, with K and the order from the record, and the frames' final places are React Flow
Nodes.

**Main tests:**

- `test/unit/epic-layout.test.ts`: sizes, columns and the strip.
- `test/unit/epic-arrangement.test.ts`, `test/unit/epic-arrangement-record.test.tsx`: K, the order and automatic writes.
- `test/unit/epic-canvas.test.tsx`, `test/unit/elk-client.test.tsx`: frames from the workflow, ELK requests and
  failures.
- `test/e2e/epic-frame.spec.ts`, `test/e2e/epic-columns.spec.ts`, `test/e2e/epic-frame-undo.spec.ts`: on a real window.
- `test/unit/ticket-card.test.tsx`: the agent's status line on a card (one agent, two, none), its room and the layout;
  `test/e2e/ticket-agent-line.spec.ts`: the line on the card of a Ticket shipped by hand, then of a Ticket bound by hand.
- `test/unit/epic-returns.test.ts`, `test/unit/epic-returns-action.test.tsx`: the summary of returns and its popover;
  `test/contract/epic-returns.test.ts`: the read of an Epic's paths on a fake `gh`, and its number of calls;
  `test/e2e/epic-returns.spec.ts`: the action in the app, with the keyboard and axe.
- `test/unit/epic-overview-view.test.tsx`: the Epic overview, its header, tabs and entries;
  `test/unit/markdown-epic-links.test.tsx`: the Epic names in the Orchestrator's answers, what stays text, and the
  overview opened on a Ticket;
  `test/unit/epic-overview-work.test.tsx`: its Work tab, with no call when it opens;
  `test/unit/epic-overview-tickets.test.tsx`: the Tickets tab, its waves, results, text in place, agent's line, keyboard
  and axe, and an Epic of 210 Tickets drawn in parts;
  `test/unit/epic-overview-materials.test.tsx`: the Materials tab, the files opened in place, two columns, Ask about this, axe;
  `test/unit/epic-overview-edit.test.tsx`: **Edit** and **Done**, Full and Silent mode, both versions, **Undo**, no
  **Edit** on a Ticket's header, a read-only file and a Linked machine without Full access, the keyboard and axe, the
  typed text kept across a tab, a collapsed Ticket, a closed overview, a new read and an **Undo**, no plain **Edit** on
  a section with a refused write, and a Materials document edited;
  `test/contract/epic-read.test.ts`: a picture and a PDF read inside the bounds, and refused outside them;
  `test/contract/epic-pdf-viewer.test.ts`, `test/unit/webview-attach-policy.test.ts`: the PDF viewer serves only its PDF,
  and its page attaches only with its walls;
  `test/contract/prototype-viewer.test.ts`, `test/e2e/results-prototype-viewer.spec.ts`: a prototype of the materials runs
  in the prototype viewer with the files beside it, and a path out of its folder gets nothing;
  `test/e2e/epic-overview.spec.ts`: the frame's double click and the palette open it, Esc goes back; a paragraph of the
  spec edited in Full mode shows `not in main yet` and **Save**, and the repository is not written; an Epic of 210
  Tickets opens and its Tickets tab scrolls with no block of main's thread over 200 ms and no frame over 200 ms;
  `test/e2e/silent-project.spec.ts`: in Silent mode a section of a Ticket edited with **Edit** and **Done** is written to
  the Workflow folder, and nothing else is.

## Done shelf

### Behaviour

An Epic with Tickets, all done, and with its frame collapsed, is a chip on the shelf rather than a frame. An open frame
of a done Epic stays in the strip. An empty shelf is not drawn. The shelf cannot be selected, dragged or deleted.

**The chips.** The shelf is labelled "Done" with the number of Epics, and each chip reads `✓ <epic> N/N`. The tooltip
says `<epic>: every Ticket is done. Expand the frame`. A click opens the frame at the end of the strip's order, as one
step of undo. The chips follow the recorded order, then the others by name. A chip wider than the shelf gets its own row
and is cut with an ellipsis.

**The place.** The shelf stands at the strip's left edge, 48 under the tallest column of frames as drawn. Its width is
the strip's, at least 520. An open Done stack moves the shelf down only when its column reaches the shelf. The room for
an open stack is reserved, so opening one never moves the strip. A moved frame yields to the shelf as to a Node.

**Coming and going.** The chevron on a frame whose Tickets are all done sends it to the shelf and takes it out of the
strip's order in one step of undo. An Epic that is on the shelf by default leaves the order by an automatic write, past
undo. If a Ticket is reopened or added, the Epic returns to the strip, last. Epics on the shelf do not count in K.

**Finding.** The sidebar, the palette's Go to and Find all lead to the chip. A Binding line to an Epic on the shelf ends
at its chip, and [Arrange by Epic](canvas.md#node-and-layout) counts its Sessions as Unbound.

#### On a Linked machine

With Read only access, the chips are inactive.

### How it works

Frames of finished Epics take room in the strip, so they become a row of chips under it
([ADR-0075](../adr/0075-epic-frames-in-columns-and-done-shelf.md)). The shelf stands under the frames as drawn and not
under the room reserved for open stacks: that room can be far taller than the frames, and a distant shelf stretched the
minimap ([ADR-0082](../adr/0082-done-shelf-under-visible-frames.md)). It is computed from the workflow and the collapse
state, and the Layout has no Node for it.

### Implementation

| Module | What it holds |
| --- | --- |
| `src/renderer/canvas/epic-layout.ts` | `onDoneShelf`, `layoutShelf`, and how the room in `placeStrip` is reserved |
| `src/renderer/canvas/sources/epics.ts` | `doneShelfNode`, `expandFromShelf`, `toggleFrame`, `shelfChipRect` |
| `src/renderer/canvas/nodes/DoneShelfNode.tsx`, `src/renderer/canvas/done-shelf.css` | The shelf and chips |
| `src/renderer/find/node-rect.ts` | Where a Find match on an Epic on the shelf is |

**Sizes.** Padding is 12, the label 24 tall, a chip 24 tall, and chips 8 apart. Chip width comes from the text at 7.2
per character plus 46.

**Main tests:**

- `test/unit/done-shelf.test.tsx`: who is on the shelf, its place and chips.
- `test/unit/done-shelf-binding.test.tsx`: Binding lines to a chip.
- `test/e2e/done-shelf.spec.ts`: on a real window.
