# Acceptance

**Acceptance** is the list of checks that wait for the owner in every Project of the Machine: the manual items of
Tickets that nobody has proved yet, and the Tickets that wait for the owner's decision. worfy keeps this queue in the
main process, in groups, with the Evidence of each item, the line that says whether the change is in the owner's Stable
copy, and a "Sent" mark for a decision that is on its way. The **Acceptance** view of the window shows it, and the owner
passes or fails each item there. The decision goes to the Project's Orchestrator as the text of "Record owner check";
the Harness's skill `owner-check` writes the `owner-check` Evidence line, ticks the item on Pass and files a rework
Ticket on Fail ([Evidence](evidence.md), "Who writes which line"). worfy itself writes nothing into a Ticket
([ADR-0002](../adr/0002-worfy-is-a-view-over-the-workflow.md)). Acceptance is not the Stage Human review of the
[Pipeline](workflow.md): that Stage waits for a review on GitHub before the merge, and Acceptance reads the Evidence of
manual items, usually after it. Terms are explained in [Concepts](concepts.md).

## The view

### Behaviour

**Where it opens.**

- The **Acceptance** View button, on the sidebar's rail by default ([App shell](app-shell.md)). It carries the count of
  the items of Ready to check that are not Sent (an item whose decision is "Not recorded yet" counts again) in the
  toolbar and the footer — on the rail the Acceptance section next to it carries that count — and its tooltip says
  "Checks that wait for you". It works without an open Project: the view is over every Project of the Machine.
- The **Acceptance** section of the sidebar counts the queue by Project, and its rail button carries the count of Ready
  to check ([App shell](app-shell.md#sidebar)). A click on a row opens the view on that Project's first row of that
  group.
- **Needs you** of the Project panel ([Project panel](project-panel.md#needs-you)) holds Ready to check of its Project as
  one Ask, "N checks are ready", counted as the View button counts; a click opens this view on the first of
  them, so Pass and Fail stand under a check of the Project where the click was. The badge of the View
  button is the sum of these Asks over every Project.
- The Command palette has **Acceptance** in its View group. A Manual check row of the palette (found only by typing)
  opens the view on its item when the item is in the queue, else goes to its Ticket.
- A click on an "is waiting for you" notification opens the view on that Ticket when the queue holds it (on its
  question when it has checks too), else the
  Pipeline board of its Project ([Notifications](notifications.md)). A queue that has not answered by the time the
  notification stops waiting for its page counts as not holding it.

Above the panes there may be the strip that opens the checks one after another (see [A Sitting](#a-sitting)), and cards
that offer a whole Epic for one click (see [Accept by use](#accept-by-use)).

**Two panes**, as in [Pull requests](pr-inbox.md). On the left, the groups that hold a row, each with its count;
**In work** and **Older** are closed until the owner opens them by their title. A row shows:

- the Ticket and the item's number;
- at its right, the platform the item's `needs:` line names, or "Sent" while a decision waits for its line, or "Not
  recorded" once it has waited 24 hours or the item has another number since. "Refused" there is main's refusal of the
  last decision on the item, with the reason in its tooltip; "May have been sent" there is a decision whose answer the
  link lost (see [On a Linked machine](#on-a-linked-machine)). Both go with the item to a new number, and the next
  decision on the item, or a Sent mark on it that comes or goes, takes them away;
- the start of the item's text as plain text, without its manual mark and Markdown markers; for a row of Failed, the
  words of its last `fail` line instead; for a row of Waits for you, its `Question:`, else its
  `Blocked reason:`;
- the Project.

A click selects a row. **↑** and **↓** move the selection along the open groups from anywhere in the view except a text
field, a menu or a dialog, and stop at its ends; with a modifier key held they do nothing. No other key is new. Before
the owner chooses, the first row of the open groups is selected, which is the first of Ready to check when it has one.
When the selected row leaves the queue, the row that now stands in its place is selected. While the queue is read the
view says "Reading the Tickets…"; with no row in any group it says "No check waits for you".

**When the Tickets of a Project could not be read** (`epic-status` failed or took too long), its checks of the last good
read stay, with their decisions, until the next good read, and a line above the groups says so with the reason: "The last
read of the Tickets of <Project> failed, so its checks may be out of date: …". The line comes too when the folder of the
Project was moved, within a minute: "… Project folder not found: <path>"; it goes once the folder is back.
A Project whose Tickets were never read well since worfy started is named there as "The Tickets of <Project> could not be
read: …". With either line "No check waits for you" is not said. The Acceptance section of the sidebar has a short line for
the same Projects, with the reason in its tooltip, and then no "Nothing to check".

**The selected item**, on the right:

- the Project, the Epic, the Ticket and its title; under them "Item N of M · manual · needs <platform> <copy>", M the
  checkbox items of the Ticket's done section ("Item N" until the Project's workflow model is read; no `needs` part for
  an item without a `needs:` line);
- the Stable copy line of an item of Ready to check or Update first (see [Stable copy](#stable-copy)), with **Update
  worfy** when an Available update has the change, or the sentence that says why there is none;
- for an item whose `needs:` line names another platform than this Machine's, the build of the Linked machine of that
  platform (see [On a Linked machine](#on-a-linked-machine));
- the item's text, drawn as Markdown;
- the item's Evidence: the matrix of this one item, with the thumbnail of a screenshot that opens over the window and
  a clip that plays in place, with its contact sheet ([Evidence](evidence.md)). The view is the first place outside
  focus mode where they show;
- **Prepared by the Orchestrator · n of m verified**: the items of the same Ticket that are not manual, each with ✓ for
  verified, ✕ for failed and ○ for not yet;
- **Open Ticket** (the Ticket's card on the Canvas of its Project, which the view selects first) and **Open PR #N**
  when the Ticket has a `PR:` line and the page of the PR's repository is known. In a Project over several repositories
  a bare `PR: #N` is of the repository of the Ticket's one `Repo:` line, and only the page of the Project root's own
  repository is known: for a PR of another one, and for a bare one of a Ticket with several `Repo:` lines, there is no
  **Open PR**. **Open Ticket**, then **Open PR** on the card
  (while the Ticket's branch has a pull request there), leads to it.

**The decision row**, under the item:

- a comment field, "Comment (required for Fail)". Fail needs a comment: without one it is inactive, and its tooltip
  says so. In a Project in Full mode a line under the field says that the words go into the repository with the
  `owner-check` line. When the Ticket file changes under typed words and the row shows another item, the words leave the
  field and stay under it to read and copy, with the text of the item they were for ("Item N changed. This comment was
  for “…”, not for this item"); they are back in the field when that item is back, or on its row
  when it has another number now. Of two items of one Ticket with the same text neither takes the words of the other. The
  words stay with their item while another row is selected, its group is folded or
  the row goes to another group, until main takes the decision or the window is closed or reloaded: they are in the
  window's memory alone;
- **Checked in:** the platform and the copy, each a choice. The platform starts at the one of the window's Machine; the
  copy at the one the item's `needs:` line names, else `stable` when the change is in the Stable copy, else
  `installed`. On the platform of a Linked machine (the window's Machine, or a connected one of the platform chosen),
  the decision carries the commit of the build that Machine runs (none, `-`, for a build with uncommitted changes), and
  the row shows that build. Otherwise, with the
  copy `stable` on the platform of this Machine, it carries the commit of this Machine's Stable copy (the one its Stable
  copy line reads, which main sends with the queue), and the row shows its version when the window is that copy, else
  its short commit. In every other case the commit is `-`, and the skill writes the line without one;
- **Pass** and **Fail**. A click sends "Record owner check" ([Projects](projects.md), "Project settings…"): the
  Project's template with the item, the verdict, the platform, the copy and the commit, and the owner's words after it,
  to the Project's Orchestrator, into its queue while a turn runs. The item's text as the view shows it goes too: main
  refuses a decision on an item whose text has changed since ("… has changed since you looked at it: reload the
  Acceptance view"). While main has not answered, both buttons are inactive with the tooltip "Sending…". Once it has,
  the row reads **Sent · waits for the line (pass)** (or `fail`) and the next row is selected; after a press from the keyboard that row has the focus, so ↓ goes on
  from it and a second Enter decides nothing. While the item is Sent,
  its Pass and Fail stay inactive ("Sent: the decision waits for its line in the Ticket"), so a second decision is never
  sent by mistake. After 24 hours without the line, the row reads **Not recorded yet (pass)**, with **Send again**, and
  Pass and Fail are active again. When the item gets another number while its decision waits for the line, its row
  reads "This item changed or moved after you sent pass, so that decision may not be recorded: look again and
  decide", with no Send again, and Pass and Fail are active: the skill `owner-check` refuses such a decision and writes
  nothing (below, "Sent"). A refusal of main stays under the buttons and on the row in the list, with the words in the
  field: an empty template, Autopilot, an item that
  is no longer a manual item waiting for the owner, a changed text, an Orchestrator without a Session.
- While Autopilot runs in the item's Project, Pass and Fail are inactive, and the row says why: "Autopilot is running in
  this Project: stop it to record an owner check". On a read-only screen the tooltip of a read-only screen comes first.

**A Ticket of Waits for you** shows "Waits for you", its `Question:` when it has one, its `Blocked reason:`, **Open
Ticket** and **Open Orchestrator** (the Session view of the Project's Orchestrator); it has no Pass and no Fail: it waits
for a decision, not a check. A Ticket with a question and with checks has both rows; Pass and Fail do not answer the
question, and the answer decides no check. The
same Ticket is an Answer Ask in Needs you of the Project panel, whose field sends your words to the Orchestrator, during
an Autopilot run too, and reads "Sent" until the Ticket changes ([Project panel](project-panel.md#needs-you)).

#### On a Linked machine

The Acceptance view of a window on a Linked machine shows the queue of that Machine's Projects, as Pull requests shows
its pull requests. With Read only, Pass and Fail are inactive with the read-only tooltip, and that Machine refuses the
decision anyway. With Full access, a decision goes to the Orchestrator of the Project on that Machine. "Checked in"
starts at that Machine's platform, and the commit is the one of the build it runs, from its `hello`. The Stable copy line
is that Machine's too: in Update first it says "Update worfy on <name>" in place of the Update worfy button, which would
update this Machine.

When the link loses the answer to a decision (none in 30 seconds, or the connection closed), the decision may still go to
the Orchestrator there. The row then says "May have been sent: check the transcript before sending again", as Needs you
does, and the words stay in the field. Both last until the window loads again, as it does by itself once the connection
that lost the answer is back ([Link](link.md)). Pass and Fail stay active: when the first decision has gone, the Machine
refuses the second one (below, "Sent"), and the row reads Sent as soon as its mark comes. The words that went with the
decision then leave the field; words changed since stay, and so do those of a decision with the other verdict. The mark
names no words: when a decision with the same verdict but other words was made elsewhere meanwhile, the words in the
field go too.

An item whose `needs:` line names another platform than this Machine's shows the build of the Linked machine of that
platform: `PC build: <build> (<name>)` on a Mac while the PC is connected (`Mac build: …` and `Linux machine build: …`
the same way), `PC not connected` otherwise, also while a connection is open but its `hello` has not come yet. A worfy
over there without the view makes the view say `Update worfy on <name>: its worfy has no Acceptance view yet`; a window
whose Machine's `hello` names its build but no platform says `Update worfy on <name>: it does not say its platform`.
Another Linked machine without a platform may as well be a Mac, and is not counted. Screenshots and clips are not sent
over the link, as on [Evidence](evidence.md). See [Link](link.md), "On a Linked machine".

### How it works

The window reads the queue once with `acceptance.get` and then takes every `acceptance.changed`; the View button's count and the
sidebar section read the same copy, so the window asks main once whatever shows it. The view only draws: the groups,
the Stable copy line and the Sent marks come from main. What the window keeps itself is the selection, which groups are
open, the words typed, the decisions main has not answered yet, and those it answered while the queue has no Sent mark
for them. Main marks a decision before it answers, so the window makes such a mark of its own only when main's never
came, and drops it when main marks the item, an `owner-check` line comes or another item takes the number. Whether Autopilot
runs comes from `autopilot.state` and `autopilot.changed` for the selected row's Project; the Project's mode from
`checks.repos`; the Evidence links and previews take the Project's workflow model, its repositories and the Ticket file's
folder, as focus mode does. The view opens that model only while it is on screen, and keeps it while the selection moves among the rows
of one Project: an open model fetches the Project's main branch
([ADR-0107](../adr/0107-workflow-read-from-main-branch.md)). The keyboard focus in the list follows the selection. The
item's text in the list row and in the Evidence matrix is plain text; the pane draws it as Markdown.

A window on a Linked machine sends `acceptance.get`, `acceptance.changed` and `actions.ownerCheck` to that Machine by
their access marks, as any other channel ([Link](link.md)). The build and platform of each Linked machine come from its
`hello`, which main keeps while the connection is open and gives to the windows with `linked.state`. A platform value
this build does not know is dropped and the rest of the `hello` kept, so such a Machine reads as one without a
platform.

### Implementation

- `src/renderer/acceptance/AcceptanceView.tsx`: the view, its two panes and the decision row.
- `src/renderer/acceptance/useAcceptance.ts`: the queue in the window, the selection, `sendDecision`.
- `src/renderer/acceptance/open.ts`: opening the view on a row or on the first check of a Project, Open Ticket and Open Orchestrator.
- `src/renderer/acceptance/acceptance.css`; the View button is in `src/renderer/shell/views.tsx`, drawn in its zone by
  `src/renderer/shell/ViewZone.tsx`, and the view is mounted in `src/renderer/shell/AppShell.tsx`.
- The ways in: `src/renderer/shell/sidebar/AcceptanceSection.tsx` (the section and its rail badge),
  `src/renderer/palette/commands.ts` (Acceptance and the Manual check rows),
  `src/renderer/canvas/overlays/NotificationTarget.tsx` (the click on an "is waiting for you" notification).
- `src/shared/acceptance/linked-build.ts`: the build of a Linked machine for an item, the commit of a decision checked
  there, and "Update worfy on <name>".
- The decision in main: `actions.ownerCheck` (`src/shared/ipc/actions.ts`), handled by `ActionLauncher.ownerCheck`
  (`src/main/actions/launch.ts`), the template and its placeholders in `src/shared/projects/action-templates.ts`.
- Tests: `test/unit/acceptance-view.test.tsx` (the groups, the View button, ↑ ↓, every kind of Stable copy line, Fail without a
  comment, Autopilot, Pass, Sent and Not recorded yet, a refusal, Waits for you, a window on a Linked machine),
  `test/unit/acceptance-section.test.tsx` (counts by Project, the rail badge, a click), the "where a Manual check row
  leads" cases of `test/unit/palette-manual-check-row.test.tsx`, `test/unit/notification-ticket-click.test.tsx` (the
  click on an "is waiting for you" notification), `test/unit/acceptance-linked-build.test.ts` (the build line and the
  commit of a Linked machine); `test/e2e/acceptance.spec.ts` (the built app on the fake agent: an item with a screenshot
  and a clip, Pass reaching the Orchestrator, the line written into the Ticket taking the item away, ↑ ↓, screenshots
  at 1280 and 1600 px in both themes), `test/e2e/sidebar-rail.spec.ts` (the badge on the rail and the way into the view
  in the built app), `test/e2e/linked-acceptance.spec.ts` (two built worfy: the queue of the other Machine, Read only).

## The queue

### Behaviour

**What waits for the owner.**

- A manual item of a Ticket's done section (an item with the Profile's manual mark, `(manual)` or the old Russian one)
  that has no `[x]` and is not verified. "Verified" is the state the item's Evidence lines give it: for a manual item,
  an `owner-check`, `screenshot` or `video` line with `pass`, on the platform and copy its `needs:` line names. An item
  whose last Evidence line is `fail` still waits.
- A Ticket that waits for the owner by itself: `blocked` with `Waits: owner`. The check of `Waits: owner` is the one
  Autopilot's queue of Epics uses to tell the owner's Tickets apart, one function for both; Autopilot also leaves a
  Ticket with no status to the owner, the queue does not show one as waiting. When such a Ticket has items that wait too,
  it is a row of its own only with a `Question:`: an `Action:` or a bare `Blocked reason:` beside a check is most often
  the check itself ("Open Acceptance and pass item 2").
- An item that is not manual never waits for the owner. It is shown next to the manual items of its Ticket as what the
  agents and the Orchestrator prepared.

**Groups**, in this order; each has a count, the number of its rows:

| Group | What is in it |
|---|---|
| Ready to check | An item that waits, and its change can be looked at: the Ticket is done in the checkout (merged), or the Ticket itself waits for the owner (the Orchestrator prepared the acceptance). |
| Update first | The same, but the change is not in the owner's Stable copy yet (see [Stable copy](#stable-copy) below). Only a Project whose repository is worfy's own has a Stable copy. |
| Waits for you | A Ticket that waits for the owner and asks a `Question:`, or has no item waiting: a decision, not a check. The row shows its question, else its `Blocked reason:`. The items of a Ticket with a question stand in their own groups beside it. |
| Failed | A manual item whose last Evidence line is `fail`, whatever the state of its Ticket. |
| In work | An item that waits, and its change is not merged: the Ticket is open, claimed, blocked for someone else, or done only in its worktree branch. |
| Older | An item of a Ticket closed more than 14 days ago (the time of its `Status:` line). A Ticket whose Status has no time readable stays out of Older. |

Inside a group the rows go by Project, in the order of the Project list, then by Epic, Ticket number and item number.

**Sent.** A decision the owner sends on an item (Pass or Fail) is marked "Sent" on that item until the Ticket file in
the checkout has a new `owner-check` line with the same verdict; then the mark goes. An older line with the same
verdict does not count: a Fail sent on an item that already failed waits for a new fail line. 24 hours after it was
sent without the line, the mark reads "Not recorded yet". While it reads "Sent", main refuses a second decision on the
item from any window ("The decision on item 2 of shop 07 is already sent (pass): it waits for its line in the Ticket")
and sends nothing; later, or once the item has another number, a second decision replaces the first. The mark also goes when the item no longer waits for the owner, or no item of the Ticket has its text any
more. A restart of worfy keeps the marks.

A decision is made on the item the owner saw. Its message may wait in the Orchestrator's queue while the Ticket file
changes, so the default command ends with a short hash of the item's text, and the skill `owner-check` refuses a number
whose item has another text by then, writing nothing. When another agent changes the list while the skill is writing, the
line and the tick follow the text to its new number; when no item has that text any more, or several have it and nothing
tells which one was meant, the skill refuses. If that happens after the line and before the tick, it says that the line is
written and the tick is not. A Pass on a rework Ticket goes to the item with the same text, and of several to the one whose
last `owner-check` is a fail; with none or several of those the skill only says that the reworked item is not recorded. The mark of an item with another number by then moves there with it and says that it changed. It stays until the owner decides again on that item, the item no longer waits, or the line comes after all
(the skill may have written it before the change). When the text itself was rewritten or removed,
the mark goes and no other row says anything: the owner decided nothing on the item that has the number now. The skill
compares the hash in the branch of the day's documents PR, so in Full mode it first merges the base into that branch, and
on a conflict it records nothing and says so. A template of the owner's own carries no hash, and the number alone
decides, as in a command typed by hand.

### How it works

The queue is computed in the main process over the workflow model of each Project, the same model the Canvas and the
"is waiting for you" notifications read ([Notifications](notifications.md)). The model is kept by watching the Ticket
files, so no Profile command runs while nothing changes; the queue itself runs gh and git only for the Stable copy line
(below). The queue is computed again when a model, the Project list or a Sent mark changes, when a mark turns "Not
recorded yet", when an answer for a Stable copy line comes, and once a minute. "Merged" is read from the model alone:
the list of Tickets is read from the Project's main branch
([ADR-0107](../adr/0107-workflow-read-from-main-branch.md)), so a Ticket done there has its change merged.

One answer covers every Project of the Machine: a window asks once, with no Project in the request, and gets the whole
queue again after each change. A row carries everything a view needs: the item with its Evidence lines, the items of
the Ticket that are not manual, the Sent mark, and the Stable copy line of an item of Ready to check or Update first.

The Sent marks are worfy's own state, in the data folder of the Project
([ADR-0005](../adr/0005-worfy-own-state-inventory.md)): the Project, the Epic, the Ticket and item numbers, a hash of
the item's text, the verdict, the time, and the number of `owner-check` lines with that verdict the item had then; a
line comes when the item has more. The owner's words and the item's text are not kept there. Main keeps a mark only
after the decision's text has gone to the Orchestrator, so an item never reads "Sent" for a decision that did not go.
A Ticket the model no longer has keeps its marks, and a read of the Tickets that failed settles none.

#### On a Linked machine

A Linked machine reads the queue of this Machine's Projects while "Linked machines can work with my Projects" is on,
as it reads the other live state of the Projects. A Project kept on this Machine only is left out of the answer and of
every change sent after it.

### Implementation

- `src/shared/acceptance/queue.ts`: the rule (`itemWaitsForOwner`, and `ownersOwn` of
  `src/shared/autopilot/epic-queue.ts`) and the groups (`acceptanceQueue`), pure functions over the models.
- `src/main/acceptance/service.ts`: the service. It follows every Project of the list through the workflow hub
  (`src/main/workflow/watch.ts`), keeps the Sent marks and drops those whose line has come.
- `src/main/acceptance/sent-store.ts`: the Sent marks, `acceptance-sent.json` in the Project's data folder.
- `src/shared/ipc/acceptance.ts` and `src/main/ipc/acceptance.ts`: the call `acceptance.get` and the event
  `acceptance.changed`. The service starts with the app (`src/main/index.ts`).
- Tests: `test/unit/acceptance-queue.test.ts` (the rule, the groups and their order),
  `test/contract/acceptance-service.test.ts` (the service over two temporary Projects: the answer, a change after an
  edit of a Ticket file, the Sent marks across a new instance of the service), `test/contract/acceptance-linked.test.ts`
  (the queue and the decision over the link, the build from `hello`).

## Stable copy

### Behaviour

Each item of Ready to check and Update first carries one line that says whether its change is in the owner's Stable
copy, the copy of worfy the owner checks in:

- **In your Stable copy 0.4.N — the change is there since 0.4.M.** The item stays in Ready to check.
- **Not in your Stable copy yet: it runs 0.4.K, the change is in 0.4.M.** The item goes to Update first. When an
  Available update has the change, the row offers **Update worfy**; otherwise it says that `main` waits for a green CI.
  A copy that does not check for updates (a dev run: Update is on only in the Stable copy) cannot know either, and the
  row says so: "This copy does not check for updates: update from your Stable copy".
- **Stable copy not checked**, with the reason: no Stable copy found on this Machine, GitHub did not answer, no merged
  PR found, the Stable copy's commit or the merge commit is not in this checkout (worfy never fetches the Project's
  repository for this line), or git did not answer. The item stays in Ready to check, and the line is asked again
  about 5 minutes later.

The numbers are build numbers, as worfy shows its own version: `0.4.N` is the major and minor of the commit's
`package.json` and the count of commits up to it. `0.4.M` is the first build with the change; a Ticket of several merges
is in the copy only when all of them are, since the build of its latest one. A shallow clone has no honest count, so
there the line names the commits by their short SHA instead.

Only a Project whose repository is worfy's own (`origin` is `IDSAD-XL/worfy`) has a Stable copy. Any other Project's
line says only **merged #N** (or **merged** for a Ticket done without a PR) or **not merged**.

### How it works

- The commit of the Stable copy: when this window is the Stable copy, this run's own commit, read once (not the one the
  last update check saved, which right after a restart into an Update still names the copy before); otherwise, and
  until that commit is known, the one the file next to the copy names (`worfy-stable.json`, written by the install).
  The queue names this commit too (`stableCommit`): the commit of a decision the owner checked in the Stable copy.
- The merge commit is the one of the Ticket's `PR:` line, else of the merged PR of its branch (not one from the
  fork of somebody else, see [Gate and GitHub](gate-and-github.md)), asked of gh as the Project's GitHub account. A Ticket that waits for the owner without a PR of its own takes the merges of its blockers
  that are done. gh is asked once per merged PR, only for the items of Ready to check and Update first, and the answer
  is kept for the rest of the run: a merged PR's merge commit does not change. An answer that may still change (not
  merged yet, not in the checkout, a refusal) is asked again about 5 minutes later.
- Whether the change is there: `git merge-base --is-ancestor <merge> <Stable copy commit>` in the Project's checkout.
  A yes or a no is kept for the rest of the run. A yes is shared by every worktree of the repository; a no only by its
  own checkout, because a shallow clone may lack the history between two commits it has. A checkout that lacks the
  Stable copy's commit is asked only that (`git cat-file -e`), not once per merge. These git commands run at most three
  at a time.
  The version numbers come from `git rev-list --count` and the commit's `package.json`, none in a shallow clone.
- Whether the Available update has the change: by the build numbers when both are known, else by
  `git merge-base --is-ancestor <merge> <its commit>`; Update worfy is offered only when one of them says yes. When
  that commit is not in the checkout, the row says so: "The update's commit is not in this checkout: fetch to check".
- Nothing is written to the Project or to GitHub, and nothing is waited for: a line not known yet is empty, and the
  queue is sent again when it comes.

### Implementation

- `src/main/acceptance/stable-line.ts`: the Stable copy line (`StableLine`), its gh and git questions and the answers
  kept; `src/main/ipc/acceptance.ts` gives it the PR tracker's gh and the Update service's Available update.
- The file next to the Stable copy: `src/main/update/stable-copy.ts`; the version text:
  `src/shared/version-number.ts`.
- `src/main/workflow/git-ancestry.ts`: the `merge-base --is-ancestor` answers kept for the run, one question per pair
  at a time, and the limit of three git processes.
- Tests: `test/unit/acceptance-stable-line.test.ts` (the text of the line, the versions, the merges of the blockers, one
  gh call per merged PR, no git process in a second cycle, at most three at once), `test/unit/git-ancestry.test.ts`,
  `test/contract/acceptance-stable-copy.test.ts` (a temporary worfy repository and Stable copy:
  in the copy, not in it, a commit not in the checkout, and no second gh call for a later snapshot).

## A Sitting

A Sitting is checking one by one, one go of the owner through their checks: worfy opens what to look at, says where to look,
takes the answer and opens the next one. It works on the items that have a [Check recipe](evidence.md#check-recipes); for the
older ones without a recipe the owner can ask an agent (**Prepare older checks**, below). Without one recipe in
the queue there is no strip, and the view is as described above; any item can still be passed or failed in the panes.

### Behaviour

**The strip** stands above the panes: "6 checks are ready for you" and **Start checking, 6 checks**. Under it, three groups:

- **worfy can open these**: the change can be looked at, the recipe fits the text of the item, the item has no Sent mark,
  and its last Evidence line is not a `fail`. "Can be looked at" is wider than Ready to check: the Ticket is merged; or it
  waits for the owner; or it is open, nobody has taken it, everything it is blocked by is done, and each of its items
  that is not manual is ticked. So the acceptance Ticket of an Epic is offered once the Epic is ready for it. The groups of the
  queue stay as they are;
- **These need more than a screen**, with the reason: "Needs the PC" (or the Mac, the Linux machine; "another machine" when it is a second one beside this), "Needs your
  sign-in", "Needs time", "Needs macOS itself", "Needs a real Session". A recipe for a newer worfy stands here too;
- **Could not be prepared**: the recipe is broken or was written for another text of the item, or its place is not there. **Ask
  the agent to fix it** sends the Orchestrator of the Project the item, the file, the step and the error. While Autopilot runs in
  the Project it is inactive, as Pass is.

**A Sitting takes up to ten checks**, of every Project, by Project and Epic; inside an Epic texts first, then pictures, then screens of worfy, and
last the line that the owner accepted the Epic.

**One check.** On the left its place:

- a section of the Epic's spec, of a Ticket or of an ADR. A spec with an edit made in worfy that is not merged yet is shown
  with the edit, and the line above it says "with an edit that is not in main yet";
- one to four pictures side by side, with the theme of each and the commit they were made at. A click opens a picture over
  the window;
- a screen of worfy itself, in a second worfy: **Open the check window** (below, The check window);
- the Epic as a whole: the owner's other checks of the Epic, each accepted or with what it waits for. While one is open the
  first line says so: "2 other checks of this Epic are still open". A check with a Yes in this Sitting is not open: its
  Yes goes first.

On the right **Look here** (what to do and what should be there), **Prepared by worfy**, what is not real about the
place, and always "Nobody has judged the result yet: that is your answer". worfy never says that something works. Then the
answers:

- **Yes, it is right** and **Something is wrong**, inactive until the place is on the screen, and again when the check gets
  another place meanwhile. The Epic as a whole takes no Yes while another check of it is open, and says how many are;
- **Something is wrong** asks "What is wrong?" and cannot be saved without words. The step can be named. Under the field stands
  what goes with the words: the place, the step, the commit, and in Full mode that the words go into the repository;
- **Skip** is always active and sends nothing: the check stays in the list.

No answer has a key. After each answer the focus stands on the title of the next check, so one Enter too many answers nothing, and
neither does the second click of a double click, on any button that comes up where another one stood. A section or a picture that is not there takes the check into Could not be prepared, and the
next one opens. A document main could not read says why, with **Retry**. A check that cannot be looked at now says why too:
its Ticket waits for another one, its recipe could not be read this time, it has a Pass or a Fail already.

**An answer stays until the owner changes it.** Opened again by **Change**, a check shows the answer and its words. When
its place does not open any more the reason stands beside the answer, and the owner keeps it (**Keep my answer**), changes
the words or skips. Answers and words not saved yet belong to the text of the item, not to its number: an item that moved keeps
them; one with other words says "This check changed: look again" and shows them under the old text. Two items of one Ticket with the same
text are told apart by their numbers alone: once one of them has moved, their answers do not go; skipped, they are asked again in the next Sitting.
When the place goes away while the owner writes what is wrong, the field and its words stay, and Save waits.

**Finish later** goes back to the list, which then says "You stopped at check 4 of 6", with **Continue, 3 left** and
**Review answers**. A restart of worfy loses no answer. An answer that could not be written, on a full disk for example,
is a toast, and the check stays on the screen with its words. Two windows show one Sitting; an answer from a window that lags
behind is refused. A check asked for from elsewhere, by a notification or the palette, opens the list on its row, and the words typed stay.

**The summary** lists every answer with **Change** and says what they do: "After you send: 4 checks are closed, 1 rework
Ticket is made from your words, 1 check stays in the list." Nothing goes before **Send 5 answers**. Then the answers of each Project go to its
Orchestrator as "Record owner check", all in one message: a Yes as Pass with the words `yes (prepared data: <what was shown>)`, a "Something is wrong" as
Fail with the owner's words and the place, which the rework Ticket gets as its state. A Codex Orchestrator, an older Harness and a
template of the owner's own take one decision at a time: there it is a message for each. An answer whose item has other words by now does not go: "This check changed: look
again"; nor does one whose item got a Pass or a Fail in the panes meanwhile. A Yes on the Epic as a whole goes last, and does not go while another check of the Epic is open or
was refused on the way. An answer that did not go holds back no other: it stays in
the summary with the reason and is not counted as sent.

**While Autopilot runs** in a Project the owner can answer and press Send. The answers of that Project wait: "3 answers of
<Project> go when Autopilot stops". They go by themselves once the Run has ended, in one message and each once, also when worfy was restarted
in between; until then **Change** takes one back. When worfy stopped at the very moment an answer was on its way and nothing tells
whether it arrived, the answer stays in the summary and says so, and worfy does not send it again by itself.

**The check window.** A check of a screen of worfy opens a second worfy, the Check copy, on made-up data: its Project and its Sessions
are files the recipe names, and none of the owner's are in it. The first check of a Sitting that needs it opens it by the button. With the
answer the window closes, and the next check of a screen opens by itself in a new one: what the owner did in one check is not in the next,
also when both are over the same made-up data. Each opens for some seconds. One such window is open at a time.

- Its title is "worfy — check copy", and a strip "Check copy" stands across its bottom: the title of the check, the steps, what
  is not real, and the same three answers. "Hide the steps" makes it one row and gives the room back to the screen that is looked at.
  The answers wait there until the view stands on the screen.
- An answer counts once, given there or in the Acceptance view; both go on. One that worfy does not take stays in the strip with the reason and the
  words. When the check changed meanwhile, the window still shows the old one: it is closed and opened again in the Acceptance view.
- **Bring it to the front** in the Acceptance view brings up the window that is open, with what is typed in it. An Update that waits
  for a quiet moment waits for the window too; a quit of worfy closes it without a question, and the words in it are gone.
- **Something is wrong** takes a picture of the window at that moment, before the words cover anything. "Attach this
  picture" is ticked; without the tick nothing is kept, and the picture of an earlier answer to the check goes too. When the computer gives no picture the
  strip says so, and the words go without one. worfy asks macOS for no permission: it takes its own window, not the
  screen. The summary says "With a picture of the check window". The words go into the Ticket; of the picture only its name does, and the agent that
  mends the check gets the path in the message.
- The window closed by hand leaves the check without an answer: the Acceptance view offers **Open it again**. A window that does not
  show its view within a minute goes into Could not be prepared, with the last lines the second worfy wrote.
- The agent there is a stand-in: it answers with a prepared text or says that no model answers. Update, notifications, GitHub, Jira, Slack,
  Linked machines, Schedules, the Assistant, Autopilot, Codex and the Report of errors are off. A Terminal opens the person's own shell, in the
  folder of the copy.
- The views of one Epic (its story, its changes, its overview) do not open there: the made-up Project has no Epic.
- The window shows the build that runs. A check whose change is not in that build yet is not offered before the Update, in whatever group it
  stands: a Ticket just merged, one of an older Epic, and one whose own work is still open. Without an answer from GitHub worfy cannot tell, and offers it.
- While Settings or another dialog is open in the window, the key Tab stays inside it: the strip is then reached by the mouse alone.

A Yes given for such a check is recorded for the worfy that opened it: `stable` when that is the Stable copy.

**What worfy does not prepare.** worfy opens a text or a picture that lies in the repository, or a screen of its own on made-up data, and nothing else. It does not sign in to an account,
does not work on another machine, does not wait a week, does not press a button of macOS and does not judge work a real agent did: such a check
has a recipe that says which of these it is, and stands under These need more than a screen. The owner does it and answers in the panes.

**Prepare older checks** stands under the groups while a check that can be looked at now has no recipe at all, with their
number beside it. A check whose Ticket is not ready yet is not counted. The window lists them for one Project at a time, the acceptance of an Epic first and
ticked, the others below; up to twenty can be ticked. Beside the button stands how much it is before it is pressed: "The agent
reads 12 Tickets. This spends Limits." **Ask the agent** sends the Orchestrator of the Project one message: which checks, each by Epic, Ticket,
number and the hash of its text, and the request to write their recipes in one docs PR. A check that a test proves needs no
recipe: the agent closes it by a Delegated check. The message holds no text of the checks and no word of the owner. While
Autopilot runs in the Project the button is inactive, and says why. A check that was asked about is marked "Asked today" and cannot be
ticked again until its recipe is there or worfy was restarted; if one of the ticked checks has changed meanwhile nothing goes, and worfy says so.

A window on a Linked machine has neither the strip nor the three groups nor this button: a Sitting and its words belong to the Machine
the owner sits at.

### How it works

Main reads the recipes. In Full mode a recipe comes from the same commit of the main branch as the Tickets, so one that is
not merged says nothing; in Silent mode from the disk. A symbolic link is not read. The answer for a commit is kept, and the
queue carries it in the field `recipe` of the item's row, which is left out of what a Linked machine gets. A git that failed is
not a missing file: the recipe is asked for again within a minute. A place that did not open is a fault until the next commit; in
Silent mode until the recipe or a document or picture it names changes.

The Sitting is worfy's own state: `acceptance-sitting.json` in the data folder of each Project that has a check in it
([ADR-0005](../adr/0005-worfy-own-state-inventory.md)): the item's text, the answer, the words, the step, what was shown and
its commit. The owner's words lie there until they are sent and no longer; the file is readable by the user alone, and goes when
nothing is left in it. A Project removed from the list takes its answers with it: its file is deleted. The file of a Project
that is added again is read before anything is written. One that the disk does not let be read closes its own Project only, and the strip
says so. An answer is written before the window sees it taken. Each change has a number, and an answer names the
number it saw. No log and no error text holds the words, and the calls of a Sitting are closed for the Assistant and for a
Linked machine.

Send marks every answer of a message in the file before the message goes, and takes those that went out of it once the
call has returned, with their words. So a worfy that stops in between sends none of them twice. Which checks an Orchestrator was asked to
prepare lies in the memory of the main process alone, for every window; nothing of it is written to the disk.

The Check copy is the same program, started once more over a folder of its own, `check-copy/<id>/` in the data folder of the Project:
its data folder, its Claude home, its home folder, the made-up Project with a repository worfy makes itself, and the scripts of the
stand-in agent. Its environment is a list written from nothing, so no token, no proxy and no setting of the person reaches it. The
variable `WORFY_CHECK_COPY` marks it. With the mark worfy starts only when every folder and every stand-in is named and none
of them is a real one of the account; otherwise it says why and ends. The mark only turns services off: it gives nobody anything. Every
service worfy starts stands in one table that says whether the copy has it, and one that is not there does not compile.

The two talk through two files in that folder, not through a port. The copy ends when it is told to, when its folder is gone, and
when the worfy that started it is gone; after a crash of both the next start of worfy ends what is left and removes the
folder. A process is taken for a left copy only by its command line, never by a number in a file.

A picture lies in `acceptance-pictures/` of the Project's data folder, for its user alone. It goes when its answer
becomes a Yes or a Skip, when a newer picture takes its place, when the item has its Pass, after 30 days, and with its Project; other words
for the same item keep it. No channel gives it to a window, a Linked machine or a phone.

### Implementation

- `src/shared/acceptance/queue.ts` (`canBeChecked`), `src/shared/acceptance/sitting.ts` (the order, the texts of both sides),
  `src/shared/acceptance/epic-line.ts` (the line that the owner accepted the Epic).
- `src/main/acceptance/recipes.ts` (reading the recipes), `src/main/acceptance/sitting.ts` (the answers and their way out),
  `src/main/acceptance/sitting-store.ts` (the file).
- `src/renderer/acceptance/Sitting.tsx` (the strip, the groups and one check), `CheckPlace.tsx` (the place),
  `SittingSummary.tsx`, `PrepareChecks.tsx` (the button and window of Prepare older checks), `useSitting.ts` (the Sitting in the window), `sitting.css`.
- `src/main/actions/launch.ts` (`ownerChecks`): the message with the decisions of one Project.
- The Check copy: `src/main/check-copy-mode.ts` (the mark, the refusal, the table of services), `src/main/acceptance/check-copy.ts` (the
  process), `check-copy-env.ts` (its environment), `check-copy-folder.ts` and `recipe-data.ts` (its folder and the made-up data),
  `check-copy-driver.ts` (between the Sitting and the window), `check-copy-side.ts` (the copy itself), `pictures.ts`;
  `src/renderer/check-copy/` (the strip), `src/renderer/acceptance/CheckWindow.tsx` (its place in the view).
- Channels `acceptance.sitting.*`, `acceptance.askToFix` and `acceptance.askToPrepare` (`src/shared/ipc/acceptance.ts`) and
  `checkCopy.*` (`src/shared/ipc/check-copy.ts`), all `local`.
- Tests: `test/unit/acceptance-queue.test.ts`, `test/unit/acceptance-sitting-rules.test.ts`,
  `test/contract/acceptance-recipes.test.ts` (a commit, the disk, a symbolic link),
  `test/contract/acceptance-sitting.test.ts` (kept across a restart, exactly once, one message per Project, Autopilot, the request),
  `test/unit/acceptance-sitting.test.tsx` (the screens), `test/unit/acceptance-prepare.test.tsx` (Prepare older checks),
  `test/e2e/acceptance-sitting.spec.ts` (from Start checking to Send in the built app, the groups and Prepare older checks from the
  keyboard, screenshots at 1280 and 700 px in both themes).
- Tests of the Check copy: `test/unit/check-copy-mode.test.ts`, `test/unit/check-copy-env.test.ts`,
  `test/contract/check-copy-services.test.ts` (nothing of the table starts), `test/contract/check-copy-process.test.ts`,
  `test/contract/check-copy-side.test.ts`, `test/contract/check-copy-driver.test.ts`, `test/contract/recipe-data.test.ts`,
  `test/contract/acceptance-pictures.test.ts`, `test/unit/check-strip.test.tsx`, `test/e2e/check-copy.spec.ts` (two real processes,
  over the built and the packaged app).

## Accept by use

### Behaviour

An Epic of worfy itself that ran in the owner's Stable copy for two weeks without a complaint can be accepted with one
click, without going through its checks. worfy closes nothing by itself: it draws a card, and the owner answers it.

**The card** stands above the panes; with one, the whole view scrolls, opens on the cards, and
moves to a row only when the owner chooses it or decides on the one before. Three cards are shown, the rest after **Show N
more**, the Epic longest in the copy first. There is no notification for a card and no count on the View button. It says:

- "<epic>: in your Stable copy for 16 days, worfy used on 12 of them. No Fail and no open rework Ticket." From 30 days on
  it reads "30 days or more";
- "worfy does not know whether you used this feature itself. It only saw no Fail.";
- every check the click would close, each with a checkbox. An unticked one keeps waiting. The line "The owner accepted the
  Epic", when the Epic has one, goes last and only together with every other check: with one unticked it is unticked too;
- **Stay for you**: the checks the click does not close, each with the reason, and then "2 checks stay for you, so the Epic
  stays open";
- **Something is wrong** at each check: it selects that check in the panes below, with the focus in its comment, where Fail
  asks for the words.

**Accept N checks by use** sends the ticked checks to the Project's Orchestrator in one message, as "Record owner check" with
Pass on this Machine's platform, the copy `stable` and its commit. The Orchestrator records them in one turn and one commit,
and answers for each check whether it was recorded or why not; one that is refused holds back no other. The owner's words are always the same and always in English:
"accepted by use, not checked: 16 days in the Stable copy, worfy used on 12 of them". So a line written this way is never
taken for a check somebody made. Main computes the card again at the click and refuses one that no longer holds, a Fail
that came since for example. It computes it once more right before the message goes, since the Orchestrator may take a while to
open: with a Fail by then nothing goes, a check that changed, was recorded or needs another machine by now is left out, and with another check
to make the line that the owner accepted the Epic is left out. A toast says how many went and why the others did not: first
that the Epic is not accepted as a whole, then each reason once with the checks it holds for. After
Accept and **Not yet** the focus goes to the card that takes the place, and to the list when none is left. While Autopilot runs in the Project the button is
inactive, as Pass is.

**Not yet** hides the card for 14 days, also after a restart. A Ticket of the Epic merged meanwhile ends that, as it
begins the count of days again.

**An Epic is offered** when all of this holds:

1. The Project's repository is worfy's own: no other Project has a Stable copy.
2. Every Ticket of it is done in the main branch, except its acceptance Tickets: no `PR:` and no `Branch:`, not claimed (open, or
   blocked on the owner), blockers done, everything the agents prepared ticked. An open rework Ticket is work, not
   acceptance, and a Ticket that asks you a `Question:` waits for your answer first.
3. No manual item has a `fail` as its last line, a `fail` dated within these days, or one without a date that no `pass`
   followed.
4. The Stable copy has had the whole Epic for at least 14 days, and worfy was used on at least 7 of them. The first day counts neither as passed nor as used. A day counts once
   somebody was at worfy on it: a key, a click or a scroll, or a window that got the focus. A night of Autopilot does not
   count, and neither does the focus a window takes when worfy starts, after an Update at night for example.
5. At least one check is left that the click may close.
6. No decision on its checks is on its way, and no "Not yet" is in force.

**These checks stay with the owner.** The rule goes by words, in Russian and in English, and errs on the safe side: a word
too many leaves one check more to look at.

| Reason on the card | How worfy knows |
|---|---|
| needs another machine or another build | the `needs:` line names another platform or the copy `dev` or `ci`; or the text names Windows, Linux, a PC, a Linked machine, another or a second machine, a dev build |
| asks for your decision | the text says confirm, approve, decide, a decision on something, choose a variant, or names an ADR |
| is about security or access | the text or the Ticket's title speaks of a password, a secret, a token, a key, OAuth, Masking, a permission, Allow, something private, an account, signing in |
| is about money | the text says cost, price, bill, budget, paid, USD, or names the Console |
| needs a set-up by hand | the text names a sandbox or a test Project, something broken on purpose or done by hand or in a terminal, a process to kill, Wi-Fi, a Mac asleep, a third start; or it has a command in a code span (`ps`, `git`, `gh`, `ssh`, `ticket`, `node` and others); or it is about review comments on GitHub or in a draft |
| may lose data or cannot be undone | the text says delete, remove, erase, overwrite, discard, lose, restore, move, migrate, roll back, merge, push, close a PR |
| does not name the Stable copy | there is a `needs:` line, and its copy is not `stable`: `needs: mac` alone may be a bill, a report or another app |
| has a line worfy cannot read | a `needs:` or an Evidence line of the item does not read |

The last Pass on an acceptance Ticket also closes the Ticket: the skill `owner-check` runs `ticket done` for it in the
same documents PR, because it has no PR whose merge would. That holds for an ordinary Pass too. A Ticket without a
`Blocked by:` line, one `ticket done` refuses, or one whose `Question:` you have not answered stays as it is, and the skill
says so. When you answer that `Question:` later, your answer asks the Orchestrator to close the Ticket. The skill refuses a Pass on the line
that the owner accepted the Epic while another manual item of the Epic waits, and names those items; another such line, as
in the rework Ticket after a Fail of it, does not count.

#### On a Linked machine

The days are those of this Machine's Stable copy, so a window on a Linked machine shows no such card, and neither Accept
nor Not yet can be called over the link.

### How it works

- worfy keeps the days itself, from the first version with this feature on: `stable-builds.json` in its data folder has, per
  build of the Stable copy, the local days somebody was at worfy on. Only the packaged Stable copy writes it, once a day
  per build; days older than 90 are dropped, once worfy was used in the last 30 days. The history is never filled in
  backwards, so the first card can come two weeks after that version is installed.
- A wrong clock: a day it wrote later than today, or out of the order of the others, stays in the file and counts for
  nothing once the clock is right. One such day drops nothing. A clock that stays wrong for a second day drops the days more
  than 90 days before its own date, so when it is far ahead the count begins again.
- Whether a build has the whole Epic is read from the Tickets in the tree of its commit: every Ticket that is done in the main
  branch now is done there too. The documents PR that writes `Status: done` is merged after the code, so the code is there
  already. Git alone answers, never gh. The walk goes from the build that runs now backwards to the first one without the
  Epic, at most 30 days, so a rework that was merged and a copy rolled back to an earlier build both begin the count again.
  A commit that is not in the checkout ends the walk.
- It runs once an hour per Project, one walk at a time, in the background, and starts no git process while the history is
  shorter than two weeks. What a commit says is kept for the rest of the run.
- The message names a list: `/worfy:owner-check list <file>`. The file is worfy's own, `owner-checks/<time>-<random>.json` in the
  Project's data folder: the checks with their texts, the words, the commit and the day of the click, once for all. So no text
  of a check passes through a command, and the same message sent again, also on a later day, adds no second line. A list
  older than 30 days goes when the next one is written.
- One check goes in the form with one item, as Pass does. So does every check, a message each, when the Orchestrator does not
  know the list: it runs on Codex, which has a Harness of its own version, the old Harness is on the Machine, the
  "Record owner check" template is your own, or the path of the data folder has a `'`. There a send that fails stops the rest.
- A list that still waits in the queue when the Project moves to Codex goes to the new Orchestrator Session, held like the
  other messages. An older Harness in Codex does not understand it and would record none of the checks, so the chat says
  so and names what to use before "Send queued": "Update Harness in Codex" or "Install in Codex", whichever the version popover shows.
- The "Not yet" answers are in `acceptance-by-use.json` in the Project's data folder: the Epic, the day the card may come back
  and the numbers of the Tickets done then ([ADR-0005](../adr/0005-worfy-own-state-inventory.md)).

### Implementation

- `src/shared/acceptance/by-use.ts`: the rule: which Epic, which checks stay, the words of the line. Pure functions.
  `src/shared/acceptance/epic-line.ts`: the line that the owner accepted the Epic.
- `src/main/acceptance/stable-builds.ts`: the days of use (`followUse`: what counts as somebody at worfy).
- `src/main/acceptance/list-file.ts`: the list of a click; `ownerCheckList` of `src/main/actions/launch.ts` sends it, and
  `harness/skills/owner-check/record-list.cjs` records it, item by item, through `record.cjs`.
- `src/main/acceptance/by-use.ts`: the walk over the builds and the click; `src/main/acceptance/not-yet-store.ts`: the "Not
  yet" answers; `src/main/acceptance/service.ts` puts the cards into the queue it sends.
- `acceptance.byUseAccept` and `acceptance.byUseNotYet` (`src/shared/ipc/acceptance.ts`), both `local`.
- `src/renderer/acceptance/ByUse.tsx`: the cards. `harness/skills/owner-check/record.cjs`: closing an acceptance Ticket.
- Tests: `test/unit/acceptance-by-use.test.ts` (each condition and each row of the table),
  `test/contract/acceptance-by-use.test.ts` (the walk on a real git repository, Accept, Not yet, a Linked machine),
  `test/contract/acceptance-stable-builds.test.ts` (the days), `test/unit/acceptance-by-use-view.test.tsx` (the cards),
  `test/contract/actions-owner-check.test.ts` (the message with a list), `harness/bin/tests/owner-check.test.sh` (the last
  Pass, and a list).
