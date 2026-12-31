# Epic overview

One Feature. The **Epic overview** shows one Epic over the whole main area of the window: its spec, its Tickets with
their results, its materials and its work, and it lets you edit their text by section where you read it. Terms are
explained in [Concepts](concepts.md). The Epic on the Canvas is on [Epic frames](epic-frames.md), and what Tickets and
their states mean is on [Workflow](workflow.md).

## Epic overview

### Behaviour

**How it opens.**

| Entry | What opens it |
| --- | --- |
| Epic frame | A double click anywhere on the frame but on one of its buttons or Tickets; a frame opened from the Done shelf too |
| Sidebar | A double click on the Epic's row; an Epic of another Project opens that Project first |
| Project panel | The name of an Epic group in In work |
| Command palette | "Open epic overview", one row per Epic of the Project, closed Epics too |
| The Orchestrator's conversation | The name of one of the Project's Epics in an answer, in prose or as inline code; `<epic>/<NN>` opens it on the Tickets tab with Ticket NN open |

In the conversation only the names of the Project's Epics become links: another word, a path, a code block and the text
of a link stay as they are, and the answers of any other Session have no such links. The overview starts on its
Overview tab, or on the Tickets tab when a Ticket was named, with the focus on the Epic's title. Esc or **Back** returns
to the view it was opened from, such as the Canvas, the Project panel or the conversation; opened from the palette, it
returns to the Canvas. An open dialog, menu or list, and a text field with the focus, keep Esc for themselves. Picking
another Project in the sidebar closes the overview and shows the Canvas.

**The header.** The tag "Epic", the name, the title (the first heading of `spec.md`, else the name), and where the
overview was read from:

| Line | When |
| --- | --- |
| `read from main · <commit>` | Full mode: one commit of the main branch, its first seven characters |
| `read from the Project folder` | Full mode when the main branch does not resolve |
| `Workflow folder` | Silent mode: the Workflow folder on disk |

Under it: the Epic's stage by the rule of `epic-status` (`/to-spec`, `/wayfinder`, `/to-tickets`, `/implement` or
`closed`, else `no stage`), a progress bar with `N of M done` (`No Tickets yet` without Tickets), and `Spec accepted
<date>`, `Spec not accepted yet` or `No spec.md`. In Full mode, while there are unsaved edits, the header has **Save**
(see Editing below).

**Overview tab.**

- **Progress by wave**: a row per Wave of the spec's Waves table, each Ticket number coloured by its state with its title
  and state in the tooltip, and `done/total`. A Ticket the table does not name stands under `Outside the plan`, last.
  Without a Waves table that reads, the waves are the levels of `Blocked by`, and a line says so.
- **Next**: `Next: NN <title>`, the first open Ticket whose blockers are all done, or `No Ticket is ready to start.`
- **Latest results**: the five newest results, each with its Ticket, its local date (`done <date>`), its PRs (`no PR`) and the
  first paragraph of its result. With none: `No Ticket has a result yet.`
- On the right, three summaries, each with a link to its tab: the spec (accepted when, its lines and `##` sections, or
  `No spec.md`), the materials (how many of each kind and how many are not found, or `No materials`) and the work (pull
  requests and results, `none yet`).

**Spec tab.** The text of `spec.md` whole, with a table of contents of its `##` sections on the left: a click scrolls to
the section and puts the focus on its heading. The header lines of the spec (`Status:`, `Critic:`, `Source:` and the
others between the title and the first section) are a table above the text. A link of the spec opens only a material
the overview found; any other is shown as not found and opens nothing. An Epic without a spec says `This Epic has no
spec.md.`

**Tickets tab.** The Tickets by wave, each with its number, title, state, the PRs of its `PR:` lines (a PR of the
Project's own repository opens its GitHub page in the browser, by the rule of the Work tab) and the first paragraph of its result as plain words (no
links or formatting; the opened text has them), cut to three lines, with the date of the result. A Ticket without one
says `No result yet`. A click, Enter or Space on a Ticket opens its full text in place: only then is that one file read,
and closing it drops the text. While an agent works on a Ticket, its row shows the same status line as its card. The
arrow keys, Home and End walk the Tickets, End to the Epic's last one; a screen reader hears each as its number, title
and state.

**Materials tab.** Every file the spec and the Tickets link to, the ADRs they name as `ADR-NNNN` and the other files of
the Epic folder, grouped by kind: Product Session drafts, critic reviews, ADRs, notes, prototypes, images, PDFs, files
of the Epic folder. A relative link is read from the folder of the file that holds it; a place in the file after its
name, as in `notes.md:42`, is no part of the name. A file that is not there, or that
lies outside the Tickets root and the Workflow folder, shows its path, "not found" and why, and opens nothing. A click
opens a file in place:

| File | How it opens |
| --- | --- |
| Markdown | As a document; its `##` sections can be edited (see Editing below) |
| Text and code | Read only, in a monospace block with Copy |
| Picture: PNG, JPEG, GIF, WebP, AVIF, BMP or SVG | As an image of its bytes, up to 4 MB, when the bytes match the kind |
| PDF | In Chromium's PDF viewer, up to 20 MB, on a page of its own that reaches nothing but that file and opens no window |
| Prototype `.html` | Live, in the [prototype viewer](results.md#prototype-viewer) of Results, as soon as it is opened and again by **Run the prototype** |
| `.ico` | In the default app |

The prototype's page may load the pictures, CSS, scripts and fonts beside it, in its folder and the folders under it,
and nothing else of the Project. It may call the network over https only, gets no storage and no API of worfy, and has
the rights of a prototype's page in Results. Nothing a file holds runs in worfy's window itself.

Each open file has its fallbacks: **Open in editor**, **Open in browser** for a prototype (its second button in the
viewer is **Open in the default program**), **Open in default app** for a picture or a PDF, and the PDF worfy refuses
to show. **Ask about this** puts the file's path into the input field of the conversation with the Orchestrator and
shows that conversation; nothing is sent. **Beside the spec** and **Beside a Ticket** put the file in two columns next
to the spec or a Ticket's full text. The divider between them changes their width, and **Close** on either column
leaves one. Under the list, **Results of this Epic** shows up to four of its Results as the same tiles as Results of the
Project panel, and **View all in Library** opens the [Library](results.md#library) on this Epic.

**Work tab.** The work of the Epic; opening the tab asks neither GitHub nor a model.

- **Pull requests**: one row per `PR:` line of its Tickets, with the Ticket. The PR links to `<repository page>/pull/<N>`,
  built from the number and the `origin` of the Project. A PR of another repository, or of a Project without a GitHub
  page, is plain text. Whether a named repository is the Project's own is told by its folder, not by its name on GitHub;
  until worfy knows the Project's repositories, a PR with a repository's name is plain text. A bare `PR: #N` of a Ticket
  with several `Repo:` lines does not say which of them it is of, so it is plain text too.
- **Sessions**: the archived Sessions of the Epic and of its Tickets, the list of the frame's «N sessions». A click opens
  the Session read-only from its transcript.
- **Run history and Code story**: [Run history](flight-recorder.md) with the list of runs kept to this Epic, and the
  [Code story](code-stories.md) of the Epic and of each Ticket that has one. A story that does not open says why.
- **Evidence**: for each Ticket with items in its done section, `N of M verified`, its manual items, and **Show the
  matrix**, the Ticket's [Evidence](evidence.md) matrix.
- **Returns**: the summary of the frame's [Returns](epic-frames.md#epic-frame), from the same read. It is read only when
  **Read returns** is pressed; **Read again** reads once more: only the Tickets that changed, and those a source did not
  answer for 5 minutes ago or more. The summary on screen stays while it is read again.

A part with nothing in it says so: `No pull requests`, `No archived Sessions of this Epic.`, `No Code story yet.`,
`No Evidence`, and an Epic without Tickets has no returns to read.

**Editing by section.** Each `##` section of the spec (Spec tab), of an opened Ticket (Tickets tab) and of an open
markdown material (Materials tab) has **Edit**. It turns the section, in place, into its markdown in an editor
(CodeMirror, loaded on the first **Edit**), with the focus in it; **Done** shows the section again and puts the focus
back on its **Edit**. Esc in the editor keeps the text and the overview open and moves the focus to **Done**. A file has
one section in the editor at a time; while it is open, the file's other sections have no **Edit**. The text typed is
kept until **Done** or **Discard your text**: switching the tab, collapsing the Ticket or closing the overview and
opening it again brings the section back in the editor with that text, and a section that a new read took away shows
the text as `Your text`. The window also stores it on this Machine, by the Project's Machine, the Project and the file, so
it is there again after the window loads again or worfy restarts: the section is open with that text. **Done** then goes
by the version the section was opened on, so a file changed meanwhile shows both versions, as for any edit; when the file
has the typed text already (the answer of the first **Done** was lost with the link), the section closes as written.
What is typed on while **Done** still goes is kept too: the section stays open with it, over the version just written, and
the next **Done** writes it. When the text written made several sections of one, the later text is shown as `Your text`
beside the file instead, to copy from and discard: it is not opened again, for **Done** would write the other sections
twice. **Discard your text** beside **Done** puts the typed text away, also with read-only access. After
**Done** or **Discard your text** nothing stays. Two windows with one file open keep one text, that of the last one typed in.

- **Full mode.** **Done** keeps the edit in worfy's data folder; the repository and its checkout are not written. The
  section shows `not in main yet`, the file `<name> has an unsaved edit`, and the header has **Save** with the number of
  unsaved edits of the Project it would send. **Save** hands them to the Orchestrator, which commits them to a branch from main and
  opens a docs PR, and a line says what was sent: `Sent N files to the Orchestrator for a docs PR`, `These edits were
  sent to the Orchestrator already`, or `Autopilot runs the Orchestrator: nothing was sent`. The same edits go once more
  only on **Send again**, which stands beside the second answer: for a message taken off the Orchestrator's queue, or a
  docs PR that was not made. When main changed the file
  after the edit, the sections that differ are shown side by side, `Your edit, not in main yet` and `main now`, nothing
  is overwritten, and **Save** does not send or count that file; it takes the edit away when main had its text after the
  version the edit was made on (the last time main had that version, so a docs PR merged and reverted before the edit does not count). When
  main no longer has the file (a Ticket renamed or deleted
  before **Save**), no tab shows it, so the edit stands over the tabs of every Epic's overview of the Project: which file
  it was, **Show text**, **Copy text** and **Discard edit**. worfy neither moves such an edit to the new name nor drops it
  by itself, and **Save** does not send or count it, and is inactive when only such edits are left. After **Discard edit** the same place offers **Undo** until the overview is
  closed. A section typed while main dropped its file is kept the same way on **Done**.
- **Two windows, Full mode.** When another window (or a Linked machine) kept or took away an unsaved edit of the same
  section since this one read it, **Done** keeps nothing: the section is shown as `Your text` and `The unsaved edit now`
  (`main now` when that edit is gone), with **Edit again over that version** and **Discard your text**. An edit of
  another section of the file goes in beside the first one: a section is replaced only while its text is the one the
  window read, whatever was edited, undone or discarded around it. **Undo** of an edit another window changed is refused too, and
  the newer edit is shown. A worfy of an older version on a Linked machine does not say which edit it saw: its **Done** and
  **Undo** work as before.
- **Silent mode.** **Done** writes the section to the file in the Workflow folder; there is no mark and no **Save**, and
  no repository is written. When the file changed on disk since it was read (an agent, `bin/ticket`), nothing is
  written: the section is shown as `Your text` and `On disk now`, with **Edit again over the version on disk**, which
  opens the editor with the typed text over the new version, and **Discard your text**. The section has no plain
  **Edit** until the typed text is discarded. Both versions stay while another section is edited
  or refused too: each refused section of a file, in both modes, keeps its typed text until its own choice.
- **Undo** puts back the version before the last edit of the file, in both modes, up to ten edits back. A refused write
  stays: its other side shows the file as **Undo** left it. A section open in the editor meanwhile is edited over that
  file when its own text did not change.

**What stays read only.** No **Edit** on:

- the header lines of a Ticket (`Status:`, `Blocked by:`, `PR:` and the others above its first `##`): `bin/ticket` alone
  writes them;
- product code: a file outside the Epic folder that is not `.md`, `.markdown` or `.txt`; code changes through a Ticket,
  with its tests and the gate;
- a file not in UTF-8, since worfy keeps the encoding of a file it writes, in both modes: `<name> is read only: not UTF-8
  text: worfy keeps the encoding of a file it writes`. An unsaved edit an earlier worfy kept of such a file stays, is not
  counted and not sent by **Save**, which names the file, and **Undo** or
  **Discard edit** takes it away: the second one whole, however many edits it had;
- in Silent mode, a file inside a repository of the Project;
- in Full mode, every file while the main branch does not resolve;
- text and code materials, which are shown read only.

**While it is open.** The overview reads the Epic again when something changes: in Full mode when the main branch moves,
in Silent mode when a file of the Epic folder or a material outside it changes. It also reads again after each **Done**,
**Undo** and **Save**. An open PDF keeps its page meanwhile: it opens again, from its first page, only when its own file
changed. When a later read fails, the overview stays on the tab and the material you were on, and a line over it says "The
overview of <Epic> could not be read again: <reason>. It is shown as last read."; the next read that works takes the line away.
Before the first read the outlines of the overview stand in its place; when that read fails, the reason and **Retry** do.

**A large Epic.** The overview first carries only the Tickets' titles and results; a Ticket's full text is read when it
is opened. The Tickets tab draws 20 Tickets at a time: the next 20 come when the end of the list nears the view or the
keyboard reaches the last Tickets drawn, and the rows far from the view are not laid out or painted.

**What it does not do.** It calls no model and asks GitHub nothing: the PR numbers come from the `PR:` lines. The one
read from GitHub is the summary of returns, and only when **Read returns** is pressed.

#### On a Linked machine

The overview reads on the Machine of the Project. With Full access the edit, **Undo** and **Save** go there too. With
Read only access there is no **Edit** and no **Save**. The window loads again by itself when the Machine comes back after
more than 10 seconds; a section open in the editor is open again with its text. A PDF keeps **Open in default app** and does not open in place. A
prototype runs in this Machine's prototype viewer, without the files beside it.

### How it works

**A view over the workflow.** The overview owns no state of the workflow
([ADR-0002](../adr/0002-worfy-is-a-view-over-the-workflow.md)). Its model is one pure function from the files of the Epic
and the facts `epic-status` gives for it to what the view shows, the same in both modes. In Full mode the files are one
commit of the main branch, never the checkout's working tree, so an Epic merged a minute ago is there even when the
checkout lags behind ([ADR-0107](../adr/0107-workflow-read-from-main-branch.md)). In Silent mode they are the Workflow
folder on disk ([ADR-0042](../adr/0042-profile-on-machine-full-and-silent-modes.md)), and a result is dated by its file's
time, not by a commit.

**The read boundary.** A material is read only inside the Tickets root or the Workflow folder: in Full mode the Project
root, in Silent mode the Workflow folder and not the repositories. A link that leaves them through a symbolic link is
refused, and from a commit a symbolic link is not a file. `ADR-NNNN` is found as `docs/adr/NNNN-*.md` in Full mode and
`<Workflow folder>/docs/adr/` in Silent mode.

**Hand edits** ([ADR-0123](../adr/0123-epic-overview-and-hand-edit.md)).

- **Full mode.** worfy writes nothing into the repository ([ADR-0005](../adr/0005-worfy-own-state-inventory.md)): an
  unsaved edit is its own state, kept in the Project's data folder with the blob of main it was made on and the new text
  of the whole file, and shown over main with the mark. The version a window gives back with an edit, an Undo or a
  Discard is that blob and the SHA-256 of the unsaved edit it was shown; an edit also carries the section's text as
  it was read. **Save** sends every unsaved edit of the Project to the
  Orchestrator in one message, the same way as Save of a Product Session ([Product Session](product-session.md)), and
  the Orchestrator makes the commit and the docs PR. An edit main already carries leaves the data folder.
- **Silent mode.** The edit is the write of the file in the Workflow folder, the one exception ADR-0123 adds to
  ADR-0005 and ADR-0002. worfy writes only while the file is still the version that was read, its SHA-256 and its time,
  because `bin/ticket` and the agents write these files too. The write goes through a temporary file in the same folder
  and a rename, as `bin/ticket` does, and the version is checked once more just before the rename. An edit and an
  **Undo** of a Ticket hold the lock `bin/ticket` writes under ([Harness](harness.md)), so neither loses the other's line.
  While another command holds it, worfy waits up to 10 seconds, then refuses and writes nothing. An agent that edits the
  file by hand takes no lock: for it the check of the version only narrows the race.
- **Both modes.** The version before each edit or write is kept in the data folder, so **Undo** works without git. An
  edit keeps the file's line endings (CRLF when it has them) and a BOM at its start; the header of a Ticket is never
  part of the section an edit replaces.

### Implementation

| Module | What it holds |
| --- | --- |
| `src/shared/workflow/epic-overview.ts` | `epicOverview`: the header, the spec's sections and header lines, the waves, the Tickets with their results and PRs, the next Ticket, the latest results, the missing parts. Pure |
| `src/shared/workflow/epic-materials.ts` | The materials: the links of the spec and the Tickets, `ADR-NNNN`, the Epic folder, their kinds, the read boundary by mode. Pure |
| `src/shared/ipc/epic.ts`, `src/main/ipc/epic.ts` | The channels `epic.read`, `epic.material`, `epic.image`, `epic.pdf.open`, `epic.watch`: the model, the texts and the materials from the workflow's source, inside the read boundary; the watch of an open overview |
| `src/main/epic/pdf-viewer.ts`, `src/main/browser/attach-policy.ts` (`pdfAttachRefusal`), `src/main/schemes.ts` | The PDF viewer: its in-memory partition, the `worfy-pdf` scheme that serves only the open PDF, the walls of its page |
| `src/main/ipc/epic.ts` (`materialPrototype`), `src/main/results/prototype-viewer.ts`, `src/renderer/results/PrototypeViewer.tsx` | A prototype of the materials in the prototype viewer of Results, with the files beside it |
| `src/shared/workflow/section-edit.ts` | The section an edit replaces, the Ticket's header left alone, the line endings and the BOM. Pure |
| `src/shared/ipc/epic-edit.ts`, `src/main/ipc/epic-edit.ts`, `src/main/storage/epic-edits.ts` | The channels `epic.edit`, `epic.undo`, `epic.discard`, `epic.save`; the unsaved edits and kept versions in `epic-edits.json` of the Project's data folder |
| `src/main/product/save-signal.ts` (`saveOverview`) | The message **Save** sends the Orchestrator |
| `src/renderer/epic-overview/open.ts`, `src/renderer/epic-overview/EpicOverview.tsx` | Opening the view, Esc and **Back**, the header and the tabs Overview and Spec |
| `src/renderer/epic-overview/TicketsTab.tsx`, `src/renderer/canvas/nodes/ticket-text.ts` (`useTicketText`) | The Tickets tab: by wave, drawn in parts, the text of an opened Ticket through `tickets.read` |
| `src/renderer/epic-overview/MaterialsTab.tsx`, `src/renderer/epic-overview/materials.ts`, `src/renderer/epic-overview/ask-about.ts` | The Materials tab: the files by kind, how each opens, two columns, Ask about this, the Epic's Results |
| `src/renderer/epic-overview/WorkTab.tsx` | The Work tab |
| `src/renderer/epic-overview/SectionEditor.tsx`, `src/renderer/epic-overview/MarkdownEditor.tsx`, `src/renderer/epic-overview/edits-store.ts` | **Edit** and **Done** by section, the CodeMirror editor, `not in main yet`, **Save**, **Undo**, both versions, the text typed |
| `src/renderer/epic-overview/GoneEdits.tsx` | The edits whose file main no longer has: their text, **Copy text**, **Discard edit** and its **Undo** |
| `src/renderer/canvas/nodes/EpicFrameNode.tsx`, `src/renderer/shell/sidebar/EpicsSection.tsx`, `src/renderer/project-panel/InWork.tsx`, `src/renderer/palette/commands.ts`, `src/renderer/markdown/epic-links.ts` | The entries: the frame, the sidebar, the Project panel, the palette, the Epic names in the Orchestrator's answers |

**Data flow.** The view asks `epic.read` for the Epic. main takes the Epic's facts from the workflow model the window
already has, reads `spec.md`, the Tickets' files and the list of materials from the same source as that model, lays an
unsaved edit of Full mode over main's text, and answers with the model. `epic.watch` sends `epic.changed` while the
overview is open, and the view reads again. An edit goes through `epic.edit`, which keeps it in the data folder (Full
mode) or writes the file after the version check (Silent mode); **Save** goes through `epic.save` to the save signal.

**Main tests:**

- `test/unit/epic-overview-model.test.ts`: the model, its waves, results, PRs by `Branch:` and `Repo:`, the missing
  parts, both modes; `test/unit/epic-materials.test.ts`: the links, `ADR-NNNN`, the boundary, the places of Silent mode.
- `test/contract/epic-read.test.ts`: the read channel, a picture and a PDF inside the bounds and refused outside them;
  `test/contract/epic-pdf-viewer.test.ts`, `test/unit/webview-attach-policy.test.ts`: the PDF viewer serves only its PDF.
- `test/unit/section-edit.test.ts`, `test/contract/epic-edit.test.ts`: the edit channel: a changed file refused, **Undo**
  from the data folder, an edit whose file is gone, two windows over one section, a Ticket's header untouched, CRLF kept, Full and Silent mode, a Linked machine without Full
  access refused; `test/contract/epic-save.test.ts`: **Save** and its message.
- `test/unit/epic-overview-view.test.tsx`: the view, its header, tabs and entries;
  `test/unit/markdown-epic-links.test.tsx`: the Epic names in the Orchestrator's answers;
  `test/unit/epic-overview-tickets.test.tsx`: the Tickets tab, an Epic of 210 Tickets drawn in parts;
  `test/unit/epic-overview-materials.test.tsx`: the Materials tab; `test/unit/epic-overview-work.test.tsx`: the Work
  tab, with no call when it opens; `test/unit/epic-overview-edit.test.tsx`: **Edit**, **Done**, both versions, **Undo**,
  an edit whose file is gone, the read-only cases, the keyboard and axe; `test/unit/epic-overview-unsaved.test.tsx`: the
  text typed, stored by Machine, Project and file; `test/contract/epic-edit-over-link.test.tsx`: the same over a real link
  that breaks off, with a file changed meanwhile.
- `test/contract/prototype-viewer.test.ts`, `test/e2e/results-prototype-viewer.spec.ts`: a prototype of the materials in
  the viewer with the files beside it.
- `test/e2e/epic-overview.spec.ts`: the frame's double click and the palette open it, Esc goes back; a section of the
  spec edited in Full mode shows `not in main yet` and **Save**, and the repository is not written; an Epic of 210
  Tickets opens and scrolls with no block of main's thread over 200 ms. `test/e2e/silent-project.spec.ts`: in Silent
  mode a section of a Ticket edited with **Edit** and **Done** is written to the Workflow folder, and nothing else is.
