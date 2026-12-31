# Workflow

Three close Features. **Ticket and Epic on the Canvas** show the work of a Project as its Ticket files state it.
**Pipeline** says on which Stage each Ticket stands. **Binding** ties each agent to the Ticket or Epic it works on. Terms
are explained in [Concepts](concepts.md).

## Ticket and Epic on the Canvas

### Behaviour

Each Epic of the Project is a frame on the Canvas, and each Ticket is a card in its frame. How frames are placed, moved,
collapsed and put on the Done shelf is on the [Canvas](canvas.md) page. A card cannot be dragged.

**The Ticket card** shows, from the top:

- The number, two digits at least. In a Project over several repositories, a chip with the `Repo:` line of the Ticket,
  or `no repo`.
- The stepper of its Stage (see [Pipeline](#pipeline)). While main has no Stage for it, a chip with the status instead:
  `open`, `claimed`, `blocked`, `done` or `no status`.
- A `Ready` chip when the Ticket is in the ready Wave.
- The title: the first H1 of the file without its leading number, or the slug of the file name when there is no H1.
- While an agent works on the Ticket, its status line: what it does now and how long this step has taken, `Running pnpm
  test · 12 s`. See [The agent's line on the card](#the-agents-line-on-the-card).
- The reason of a blocked Ticket that has one. Otherwise one line: `no blockers`, `waiting on 03, 04`,
  `blocked by 03 · done`, or why the Ticket needs attention.
- Badges and actions: the chips of [Gate and GitHub](gate-and-github.md), the chip `Evidence n/m`, the count of archived
  Sessions, Ship ticket and Open PR.

Nothing on the card is cut, except the agent's status line. Text wraps and the card grows in height, from 138 pixels at a width of 240. Its tooltip shows the Status line with
the reason, and `(in <branch>)` for a status that came from a worktree branch.

#### The agent's line on the card

The agent is the Session or Subagent [bound](#binding) to the Ticket, in any mode: an Autopilot run, a Wave run by hand, Ship
ticket, a Session bound by hand. An agent works now when it has a status line. A Session that worfy runs has one while its turn
runs or waits for the user's answer. A running Subagent of such a Session has one too. The text is the one the agent shows on
its own Node: `Reading notes.md`, `Running pnpm test`, `Thinking…`, `Waiting for your permission`
([Sessions](sessions.md)).

- **Two agents at work**, an implementer and a reviewer for example: the card shows the line whose step began later, then
  `+1`. The tooltip of `+1` reads "1 more agent works on this Ticket".
- **No agent at work**: no line. The card looks as it did before.
- **A Session that worfy does not run**, a Claude Code started in a terminal for example, sends no events, so it gives no line.
  Its Binding line on the Canvas stays.

The line is one line, 16 pixels high. Its text is cut with `…` to the card's width, and the tooltip shows all of it. Only a
card with a line has that room (20 pixels with the gap), so the frame lays its cards out again when a line appears or goes.

**Evidence.** A Ticket whose done section has checkbox items shows the chip `Evidence n/m`: n items verified by their
Evidence lines (`- evidence: …` under an item, written by `ticket evidence` of the Harness) out of all m items. It is green
when every item is verified, red when an item failed, neutral otherwise; its tooltip reads `3 verified, 1 not verified,
1 failed`. A Ticket without such items has no chip. Only a card with the chip is one line of chips taller (18 pixels): the
checks chips take their lines, and the Evidence chip starts the next one. worfy does not check a link against its source,
for example whether a CI run is green. The grammar of the lines, who writes them, the privacy check and the pictures are on
[Evidence](evidence.md).

**Status.** It comes from the `Status:` line of the file. No Status line, or an old form of the header, reads as `no
status`. In Full mode the status of a Ticket's worktree branch goes over the checkout's, so a Ticket claimed in its
worktree shows `claimed` at once. A branch does not change a Ticket that is `blocked` or `done` in the checkout, and a
branch that says `open` or has no status changes nothing. In Silent mode no branch is read.

**Focus mode.** A double click on the card opens the Ticket in Focus mode: the whole file as markdown under the same
header. Focus mode shows one Ticket; the Tickets tab of the [Epic overview](epic-overview.md) shows every Ticket of the
Epic with its result, opens a Ticket's text in place and edits it by section. Above the text, a Ticket with checkbox items in its done section shows the Evidence matrix: `Evidence · n of m
verified`, then a row per item with its number, the start of its text and its state, `Verified`, `Not verified: <reason>`
(for example `needs windows stable, got windows installed`) or `Failed`, and under it the item's Evidence lines: kind and
verdict, platform and copy, the short SHA, the ref. The SHA opens `<repository>/commit/<sha>` and `PR #N` opens
`<repository>/pull/<N>` on the page of the Project's `origin`, an https URL opens as it is, all in the browser; without an
`origin` page the SHA and the PR are text. A path in backticks resolves from the Ticket file's folder and opens in the
system's default program. A `screenshot` line whose file lies in `<epic>/evidence/` shows a thumbnail under it; a click
opens the image over the window, with "Open in default app". A `video` line's clip (webm or mp4) plays in place, muted,
with its controls, and "Contact sheet" opens the sheet next to it over the window. A file that does not load says "File
not found", "File over 8 MB" (worfy serves Evidence files up to 8 MB) or "File cannot be shown" (served, but not a picture
or a clip the window draws), with "Open in default app"; a missing contact sheet says so next to the clip. A window on a Linked machine shows no preview. The text and the matrix follow the file: in Full mode with the Tickets in git, the file as the main branch has it (see "The list is read from the main branch" below), so an edit in the Project folder shows once it is in main; in Silent mode and outside git, edits of the file. "Open in editor" opens the file in the folder; when it does not open, a toast says why: `Could not open the file: …`. A file over 1 MB is not read. When a read
fails, "The Ticket file could not be read" shows with the reason, and the text read earlier stays.

**The Epic frame.** Its header has the Epic's name, the H1 of its `spec.md`, a progress bar of 12 segments, the count
`done/total`, the count of archived Sessions when there are any, Run wave and the [Autopilot](autopilot.md) buttons. The columns inside go from left to right:

| Column | Tickets |
|---|---|
| `Done` | Done Tickets, folded into one stack with their numbers until "Expand" opens it |
| `Level 1`, `Level 2`, … | The rest, by dependency. Level 1 has no blocker that is not done, apart from blockers in `Needs attention` |
| `Needs attention` | Tickets whose blocking cannot be read: a "Blocked by" that is not a list (a range such as `02-05` is not one: write `02, 03, 04, 05`), is empty or is not there at all, a blocker outside the Epic, a cycle. The card's line names the reason |

An arrow goes from a blocker to the Ticket it blocks. It is dashed while the blocker is not done, and pale until it lies on
the lit chain of a hovered or selected Node. The arrow of a done blocker is solid and is drawn only while lit. An arrow is
drawn only when both Tickets have a card on the Canvas.

**The sidebar and the palette.** The Epics section lists the Epics of the active Project — under "All Projects" of the
sidebar's Project switcher, then those of every other Project with Epics, each under its name (see
[App shell](app-shell.md#sidebar)) — with their progress, `N in
work` and how long ago their last work was ("2h", "3d"); a click shows the Canvas and centres the frame, and a double click opens the
[Epic overview](epic-overview.md): one Epic over the whole main area, with the tabs Overview, Spec, Tickets, Materials
and Work; Esc or **Back** goes back to the view before the double click. The Command palette's "Open epic overview" opens it from the keyboard, one row per
Epic, closed Epics too. An Epic's last work is the newest
status change among its Tickets (the time of the `Status:` line: claim, block, done). An Epic none of whose Tickets has
changed status yet takes the time its `spec.md` was last written. Epics with a Ticket in work come first, then the rest
by last work, newest first. An Epic with no Ticket in work and no work for longer than the threshold goes into the group
"Older · N" at the bottom of the section, closed Epics and Epics with open Tickets alike. The group is folded until a
click opens it, and the fold is kept for each Project. The threshold is "Fold Epics without work after" in Settings →
General: Never, 3, 7 or 30 days, 7 days by default; Never keeps every Epic in the list. The Command palette has a "Go to" row for each Epic and Ticket, and for a Ticket with no
card it centres the frame. Each unchecked manual check of a Ticket (an item of its done section with the Profile's manual
mark) is a palette row found only by typing. Picking it opens the [Acceptance](acceptance.md) view on that item when
its queue holds it, else goes to the Ticket. worfy does not tick these items.

**A manual item is one step for the owner.** An acceptance keeps its steps in its Ticket: each manual item is one step,
`Do: … → Expect: …` in the language of the Project's documents (in a Russian Ticket, «Сделай: … → Должно быть: …»),
with a `needs: <platform> [<copy>]` line under it that names where the owner checks it. A longer check is several such
items, never one item with a list of steps. What the Orchestrator prepares before the owner's steps — a sandbox
Project, a fixture, an update of the Stable copy — is items of the same Ticket without the manual mark, before the step
they serve. The rule is the Harness's: the ticket template of `harness/skills/to-tickets/SKILL.md` and the manual checks
of `harness/skills/ship-ticket/step-6-manual-gui-checks.md`. The [Acceptance](acceptance.md) view shows each such item
with the prepared items of its Ticket, and the owner passes or fails it there.

**The ready Wave** is computed for each Epic and stored nowhere. A Ticket is in it when:

- It is `open`.
- It has a "Blocked by" line that is not empty, the line reads, and it has no blocker outside the Epic. A cycle whose
  other members are all done counts as no cycle.
- Every blocker is done in the checkout. A blocker done only in an unmerged worktree branch is not done yet.
- No file of its trail section overlaps a held file. Tickets in work and Tickets done only in a branch hold their files,
  and so does each Ticket already taken into this Wave, in number order. An entry that ends in `/`, `/*` or `/**` holds its
  whole folder, and any other glob (`src/*.ts`, `docs/{link,canvas}.md`) holds what it matches. Two globs overlap when some
  file could match both; a part worfy does not work out, such as `[ab]`, counts as any text, so in doubt the Ticket waits.
- Its worktree branch, if it has one, was read. An open Ticket whose branch read failed may be claimed there: it is not in
  the Wave and holds its files until a read of the branch works.
- Its PR is not merged yet. A Ticket whose PR `land` merged and whose done mark waits in the docs queue
  (`merged (done pending #N)` in `epic-status`) counts as done, whatever its status line still says: it is not taken again,
  closes the Tickets behind it and holds no files.

A Ticket without a trail section can be in the Wave: it holds nothing. Tickets of the Wave have the `Ready` chip, and the
label of Level 1 shows `Ready wave · N`.

**Actions.** Ship ticket and Run wave send the Project's action template, filled in with `{epic}`, `{NN}`, `{wave}`,
`{slug}`, `{branch}` and `{tickets}`. With the Harness plugin the defaults are `/worfy:ship-ticket {epic} {NN}` and
`/worfy:epic-wave tickets {tickets} of epic {epic}`. Both actions are also rows of the Command palette. An inactive button
gives the reason in its tooltip.

| Action | Shown | Active when | What it does |
|---|---|---|---|
| Ship ticket | On a Ticket that is `open`, `blocked` or has no status | It is `open`, its PR is not merged with its done mark still in the docs queue, every blocker is done in the checkout or merged so, no Session it launched for this Ticket is alive, the template is set and renders | A new Session Node with the text as its first message, right of the strip of frames at the Ticket's height. Without those on the Canvas, where any new Node goes. From the Command palette no spot is sent: the Node goes where any new Node goes |
| Run wave | On a frame, unless all its Tickets are done | The ready Wave is not empty and the template is set and renders | The text goes to the Orchestrator, into its queue while a turn runs. Refused while Autopilot runs in the Project, and while a Wave of the same Epic sent by hand waits in the queue, runs, or has background tasks at work that began after it did: the refusal names them. One that ended or was removed from the queue is in nobody's way, and neither is a background task from before the Wave. The driver of Codex tells of no background tasks, so there a Wave ends with its turn |
| Open PR | On a Ticket with a PR | The address is on `https://github.com/` | Opens the PR in the browser and writes nothing to GitHub |
| Changes | On a Ticket with a worktree branch, a `Branch:` line or in work; such a card has a second line for its actions | Always, on the read-only screen of a Linked machine too | Opens the Ticket's [Changes view](changes.md#the-changes-view) over the whole window; **← Canvas** and Esc go back. Reads git and writes nothing |
| Resolve conflicts, Fix checks, Address comments | On a Ticket whose PR is in the Project's PR inbox and needs one of them: one button for the first reason in the order Resolve conflicts (the PR is in conflict), Fix checks (its CI is failing), Address comments (changes are requested or a thread waits for the user's answer), and «▾» beside it with the other reasons. A Ticket with PRs in several repositories gets an item per PR and reason, each naming its PR. A Project with `"prInbox": false` shows none | The PR is the user's own and not from a fork, the reason is still there, and the template is set and renders. main also refuses while Autopilot runs in the Project and while the Orchestrator is busy with a Wave of the Ticket's Epic (that Wave fixes its own pull requests) | Hands the PR to a Session with the template, filled in with `{repo}`, `{pr}` and `{sha}`: the Claude Code Session bound to the Ticket when its transcript was written to in the last 24 hours, else a new Session Node right of the strip of frames at the Ticket's height; from the Command palette no spot is sent, and the Node goes where any new Node goes. main reads the PR again first; its refusal is the tooltip of the button or of «▾» |

A template with an unknown placeholder or one without a value does not render, and the error is the reason on the button.
worfy reads the workflow again when Ship ticket or Run wave is clicked and takes the same decision again, so a Ticket
claimed meanwhile in a terminal is not shipped twice. The launched agent changes the status itself, with `ticket claim`.

**Empty and failed.** A Project without Epics shows the label "Plan your first epic →" above the Minimap, at the bottom
right of the Canvas (in that corner while the Minimap is hidden). Clicking it opens the Orchestrator and sends it nothing. A frame without Tickets says "No tickets in this epic." When the workflow cannot be read, the Canvas has
no frames and the Epics section shows the reason.

#### On a Linked machine

Epics and Tickets are read on the Project's Machine, for Projects of its list only. On a read-only screen Ship ticket, Run
wave, Resolve conflicts, Fix checks, Address comments, collapsing a frame and "Plan your first epic" are inactive and say why. With write access the actions run on the Project's
Machine. Focus mode reads the file there too, and "Open in editor" shows the toast "File is on <Machine>".

### How it works

- **worfy reads the workflow and never writes it.** The source of truth is the files, so no code of worfy changes a status
  ([ADR-0002](../adr/0002-worfy-is-a-view-over-the-workflow.md)). The only reader of the Ticket format is `epic-status
  --json` of the Harness found on the Machine. worfy adds what that script does not carry: the files of the trail section,
  the manual checks, the Epic's title and a hash of the Ticket's text.
- **Where the workflow lives** is the Harness's answer. In Full mode it is `.scratch` of the repository (or the Profile's
  `tickets.root`), in Silent mode the Workflow folder ([ADR-0042](../adr/0042-profile-on-machine-full-and-silent-modes.md)).
  A folder with no Profile reads as Full mode. A failed call of `profile` is not guessed around: the model carries the
  reason, and the call is repeated after 10 s, 30 s, 60 s and then every 5 minutes.
- **The list is read from the main branch, not from the Project folder** ([ADR-0107](../adr/0107-workflow-read-from-main-branch.md)).
  In Full mode with the Tickets in git, the Epics, the Tickets, the specs, the text of a Ticket, `HANDOFF.md` and the
  ADRs all come from one commit: `origin/<main>` when Tickets end with a PR, the local `<main>` for `local-green`.
  `<main>` is the branch of the Profile's `worktree.base`. In a Profile without one it is the branch `origin/HEAD` points
  to, else `main`, else `master`; of the local branches `main` comes first. `worktree.base: origin/HEAD` names none. A named
  branch of `origin` that is not here gives way to `origin/HEAD`, and is fetched beside it: once it has come, it is the one read.
  It is not asked for after a fetch of the branch read has failed, but where the server answers that it has no such branch any
  more; the fetch asks git for its untranslated messages (`LC_ALL=C`) to know that answer. A new `worktree.base`,
  `workflow.finish` or `tickets.root` counts within a few seconds, without a restart: worfy looks at the Profile's `profile.json` every 2 s, and
  when it says something else, the watch of the Project is made anew and the windows get what changed. While a changed Profile
  is gone or does not answer (broken JSON, say), the one before it holds; it is asked again when its file changes, or after 10 s, 30 s, 60 s and then every 5 minutes.
  The remote is dropped from `worktree.base` by the repository's own list of remotes, so a branch `feature/main` is not
  `main`. The notice about unsaved changes, unsaved edits of an Epic, the local merges of Run history and Work track take the
  main branch by the same rule; Work track and the path of a Ticket also read that of another remote, and take the local one
  only for `local-green` or without a remote's. In `local-green` a folder on
  `<main>` or on a Ticket's branch is read as it is, since the Harness writes the status there before it commits it. A folder that lags behind,
  sits on a detached HEAD or another branch, or holds untracked files does not change the list. While a window shows the
  Project, worfy runs `git fetch --prune origin <main>` when the window opens it, every 2 minutes, and when a window gets
  the focus (at most once in 30 s); a Project only Autopilot or the notices follow is not fetched, and a fetch from a
  terminal is seen too. From GitHub it goes as the account the Profile names
  ([Gate and GitHub](gate-and-github.md#github-access)); when GitHub refuses it and your own login, the line about the failed fetch names
  the account.
  A fetch asks nothing: no password prompt, no credential window, ssh in batch mode
  (`-o BatchMode=yes` goes only to a command that runs ssh itself, after any leading `NAME=value` words and `env`; plink, TortoiseGitPlink and other programs are left as
  they are). `<main>` may have any name git takes, with letters outside ASCII, `+` or `#`; a name that starts with `-` is
  refused. A failed fetch keeps the list as it was. When git cannot read the main branch for `HANDOFF.md` and the ADRs,
  they keep their last read; at the start, with none yet, the HANDOFF Node and the ADR section say they could not be
  read, with git's error, not that there are none. Either way they are read again after 2 s,
  then after twice as long each time up to once a minute, and at once when the branch moves. The canvas tools of a
  Session (`link_card`) and the Browser tools check their Epic and Ticket targets against this same read. The status of a
  Ticket's worktree branch still goes over main's, and so does the folder's own branch when it names a Ticket. In the middle
  of a rebase git has no branch checked out there; the branch the rebase will give back counts, so a Ticket whose agent
  resolves a conflict stays in work and goes into no other Wave. Silent
  mode and a Tickets root outside git read the folder, as before. When the main branch does not resolve (no `origin`),
  the folder is read and the Epics section shows "As of <commit>" with the reason; the same line, with the time of the
  last update, shows when fetch has failed for 10 minutes.
- **The headings are the Profile's.** `tickets.trail_section`, `tickets.done_section` and `tickets.manual_mark` name them.
  Without them the defaults are `## Where in code`, `## Done when` and `manual`, and the older Russian names are read too.
  A manual item's mark is read in three forms whatever the Profile names: the Profile's own, `manual` and the older
  Russian `вручную`. So `(manual)` is a manual item in a Project whose Profile names `вручную`, and the other way round.
- **The files of the trail section** are read by the rules of the Harness (`harness/bin/TICKETS.md`, "Trail"): the paths,
  folders and globs in backticks on its list items. A line suffix (`:12-20`) is dropped. A span with a space, or
  with neither `/` nor `.` (`ready()`), is no file. An item that starts with `Read only` or `Read-only`, up to a colon,
  names files the Ticket only reads: neither they nor those of its nested items count. Code blocks are skipped.
- **Reads follow changes.** A file event under the Tickets root leads to one full `epic-status` after 300 ms of quiet, and
  at the latest 1 s after the first event of a series. worfy then reads and parses again only the Ticket files whose
  mtime or size changed since its last read; the others keep their last parse. A Ticket file, or an Epic's folder of
  them, that cannot be read for a moment keeps its last parse too, so its Ticket still holds its files. When the list is read from the main branch, a file event alone
  reads nothing again: the list is read again when that branch moves (a fetch, a merge). Reads never overlap. In Full mode the git refs and the worktree list
  are watched too, and only branches whose head moved are read again, all of them in one `epic-status` run (`--ref` once
  per branch); an older Harness that reads one branch a run gets one run per branch, four at a time, and so does a run
  with several branches that fails as a whole, so one bad branch fails alone. A branch whose read failed keeps
  the status its last good read gave and is read again by itself after 30 s, then 1 min, 2 min and every 5 minutes while
  it keeps failing; a new commit on it starts the waits over. A failed `git worktree list` is such a failed read for
  every branch at once: no worktree is taken as gone, each branch keeps the status its last good read gave, and each open
  Ticket counts as one whose branch read failed (it is in no Wave) until the list is read again on the same waits. A
  one-off read with no earlier read to keep asks a failed list once more at once, unless the list ran out of time
  (60 s): a hung git would hold the read that long again. Autopilot's own reads of the workflow take a list that fails
  twice, or once by a timeout, as a failed read of the workflow. At the start of a run this refuses the start ("Cannot
  read the workflow: …"), and a run that waited for the Orchestrator ends with `start-refused`. After a turn of the
  Orchestrator it stops the run with `workflow-error`. The read that sends "Run wave" holds the open Tickets instead. A
  list that fails right then sends only the interrupted Tickets that the first Wave of a run takes back after a Force
  stop or a `session-error`; with nothing to send, the run stops with `send-failed` ("No ready wave"). On macOS a Tickets root that is not a
  folder is looked for every 2 s. Only the files `epic-status` reads are watched: Epic folders, `spec.md`, `map.md` and `issues/*.md`;
  and the Code stories worfy reads itself, an Epic's `story.md` and `stories/*.md`.
- **The Project folder itself is looked at once a minute.** A folder moved as a whole, or gone with the disk it is on, may
  send no event. Within a minute the Epics section and Acceptance say `Project folder not found:` and the path; Needs you keeps the
  questions of the Tickets as last read well. The folder is then looked for every 2 s, and once it is back the Project is read and its watches are made anew, without a
  restart of worfy. The same look finds a disk that was not there at the start, and another folder put in the place of the
  first. In Silent mode the Workflow folder is looked at too: it may lie on a disk of its own. While that disk is away the
  Epics section shows no Epics and gives no reason; once it is back the Tickets are read again. While nothing changes the look
  costs one `stat` per open Project, two in Silent mode; on a Mac also one of each Ticket file and git ref it watches, about
  15 ms for 700 Tickets.
- **An external disk pulled out does not end worfy.** The other Sessions go on, and the Projects on that disk are found missing
  by the look above. On a Mac a watch of a single file ends the whole process when the disk of that file goes, so worfy
  watches only folders of a Project there: the Tickets root and the folder it is in, the folders its links lead to, and in
  Full mode the Project folder, the git folder, its `refs` and its `worktrees`. The open overview of an Epic is watched the
  same way. What a change asks to be read is the same as on the other systems. macOS may lose a change made at the very moment
  worfy starts or stops watching some other folder, when another Project is opened for one: a Ticket or a branch changed then
  is seen by the look above, within a minute.
- **An Epic lists its Code stories.** The Epic's `story.md` and the stories of its Tickets' PRs, `stories/NN-<slug>.md`, are
  read from the same place as its spec and Tickets: the main branch, or the folder in Silent mode. The model carries
  where each is and a hash of its text; the story itself is read when it is opened, and a file that does not fit the
  format of `harness/bin/TICKETS.md` then gives the reason. The code of a step comes from git when the step is shown: the fragment is
  looked for by its code in the commit that added the story to the main branch (in Silent mode, the merge commit of
  the story's PR, or its head before the merge, read with `gh pr view` once per PR: a merged PR's answer is kept, an
  open PR's for a minute), and shown with that commit's line numbers. A Silent story whose header still says `PR -`
  takes its PR from its Ticket's `PR:` line. When that commit no longer holds the fragment in this form, or there is
  no such commit (a Silent story whose Ticket has no PR yet, a commit this clone does not have), the story's own code
  is shown, marked as the code of the PR's head with the reason.
- **A Code story opens from where its Epic or Ticket is.** The Story view shows a story over the whole main area; Esc
  goes back to the view it was opened from, and to the Canvas when the Command palette or a toast opened it. It opens from **Code story** on the Epic frame, beside its archived Sessions, and in the
  frame's **⋯**; from **Code story** on a Ticket card, beside **Open PR**; from **Code story** of a pull request in
  [Pull requests](pr-inbox.md); from the Command palette's **Open code story**, a row per Epic and per Ticket with a
  story; and from the toast "The Code story of Epic <name> is ready" with **Open**. On a card **Code story** is inactive,
  with the reason, for a Ticket that is done and names no PR; a Ticket with neither a PR nor a story has no button. The toast comes once per Epic, the first time worfy sees its `story.md`, and never
  again: the Epics it was shown for are kept in the window's local storage in worfy's data folder. The first time
  worfy reads a Project it only notes the stories that are already there, so a Project with finished Epics brings no
  stack of toasts. A PR story gives no toast. When the story cannot be read, **Open** shows the reason in an error toast.
- **A Code story can be made by the button.** Where there is no story file — the Epic frame before the Epic's
  `story.md`, a Ticket card whose `PR:` has no `stories/NN-<slug>.md` (its PR read in the repository a `PR: <repo>#N` line names), and any pull request in [Pull requests](pr-inbox.md)
  without one (an ordinary Session's, a colleague's, an old one) — **Code story** builds the story. The build is
  invisible: no Session and no Session Node, only a progress bar with the last lines of what the agent reads and
  **Stop** — on the Canvas a panel under the button, drawn over the frame and the cards, in Pull requests in the
  button's place; then the Story view opens on it. **Stop** works from the press on, also while worfy still reads the
  PR from GitHub. It is one request on the Project's Vendor, with Read, Glob
  and Grep inside the PR's checkout only and no Harness plugin; a Project on Codex shows the reason in the bar and starts
  nothing. For a PR worfy reads its diff, its text, the file of its Ticket and the review verdicts of the Project's
  GitHub account with gh (read only); for an Epic, its spec and the stories of its merged PRs, each with the head of its
  PR read from GitHub, and the Tickets not ready yet are marked at the end of Start. The story is kept in
  `stories.json` of the Project's data folder: pressing **Code story** again opens it with no request, and **Rebuild
  story** in Pull requests builds it again. Of a colleague's PR worfy keeps the agent's text only — not the PR's text,
  its comments or its title. A stopped or failed build keeps nothing, and leaving the screen while it builds stops it.
- **A question about lines of a story.** Lines selected in the code of a step, or the whole fragment with "Ask a
  question", open a question field after them. The question goes to a one-off request of the Project's Vendor — no
  Session, no Session Node — with the story, the PR's diff, its text and its review verdicts (the last 20 `VERIFIED` and
  `REJECTED` comments of the Project's own GitHub account, read with `gh`), the Ticket's file, the selected lines and
  the question (at most 2,000 characters); each part is cut to its bound, and what cannot be read is named in the
  request, and the question goes on without it. The request reads only one checkout: the git worktree where the
  story's PR head is checked out, else the Project's folder. For a story made by the button the renderer names the key
  it was kept under (`owner/name#N`); then the checkout is that repository's worktree at the head, else its clone, and
  `gh` reads that repository's PR. While it runs, a progress bar with the agent's last lines
  and Stop stands in the field's place; the answer then shows after the same lines: the agent's text, what it rests
  on (code, story, PR text, review verdict, or "no support" in the story's words) and the lines it quotes, as
  `path:line` at the checkout's HEAD. Answers are kept in
  `stories.json` of worfy's data by what the story names — its file, or its PR or Epic for one made by the button — and
  show again when the story is opened, also after an edit: then marked as asked about an earlier text of the story. An
  answer names the step by its Ticket and its number inside that Ticket's chapter, so a chapter that becomes ready
  before it moves nothing; one about lines or a file the step no longer shows is listed at the end of its code card or
  step, marked the same way. The
  field and the answer speak the story's language. A stopped or failed question keeps nothing.
- **A story remembers what was read, and may end with "Check yourself".** Each screen shown is marked read in the bar of
  segments, and with a Project the mark is kept in `stories.json` of worfy's data under the same name as the story's
  answers, never in the repository: after a restart the story opens with its read screens marked. A step's mark names
  its Ticket and its number inside that Ticket's chapter, so a chapter of an Epic story that becomes ready before it
  moves no mark. A story with questions ends with the screen "Check yourself": each question has a field for an answer
  in the person's own words, and "I don't know"; the right answer stays hidden until one of them is given, then shows
  with the lines it rests on, and a line that a step of the story shows opens that step. The answers are kept the same
  way, one per question. Nothing depends on the marks or the answers. A story without questions has no such screen.
- **A branch never undoes the checkout.** This is why a blocked Ticket with an old worktree branch does not look open
  ([ADR-0033](../adr/0033-autopilot-names-wave-tickets.md)).
- **Frames and cards are computed, not saved.** The Layout keeps only a frame's offset and collapse
  ([ADR-0011](../adr/0011-epic-frames-derived-nodes.md)). ELK picks the order inside the columns and the routes of the
  arrows in a Web Worker; until its first answer a simple layout stands in ([ADR-0037](../adr/0037-epic-frame-layout-by-elk.md)).
  A card's height is computed from the Ticket's data, nothing is measured on screen.

#### Windows

- The Tickets root is watched by a watcher that reads each link before following it, not by chokidar. Reads of Ticket files
  and specs treat a link that leads to a network share, or cannot be checked, as a file that cannot be read. The Project
  root, its real path and the Tickets root may lie on a share themselves.
- A missing Tickets root is waited for at the nearest folder above it. A look at the root that fails is repeated every 2 s,
  and every 30 s after five failures in a row.
- When a folder of the branch watch is removed, the watch is closed and made anew on the same paths.
- Without the Harness on the Project's machine there is nothing to read the Epics with: the section Epics says that it is not
  installed there and that Settings → Health installs it.
- An older Harness's bash script cannot run on Windows: `epic-status` fails with a message that says to update the Harness
  ([ADR-0055](../adr/0055-harness-scripts-in-node.md)).

### Implementation

| What | Where |
|---|---|
| Reading the model, the trail section, the branch overlay | `src/main/workflow/reader.ts` |
| The watch and the hub that shares it | `src/main/workflow/watch.ts` |
| Where the workflow lives; the Profile | `src/main/workflow/folder.ts`, `src/main/workflow/profile.ts` |
| The model and its delta | `src/shared/workflow/types.ts` |
| Levels, the ready Wave, Wave numbers | `src/shared/workflow/waves.ts` |
| Headings, manual checks | `src/shared/workflow/doc-headings.ts`, `src/shared/workflow/manual-checks.ts` |
| The IPC of the model and of a Ticket's text | `src/shared/ipc/workflow.ts`, `src/main/ipc/workflow.ts`, `src/shared/ipc/tickets.ts`, `src/main/ipc/tickets.ts` |
| Code stories: the format, a story file, the code of a fragment, the stories made by the button | `src/shared/stories/parse.ts`, `src/shared/stories/schema.ts`, `src/main/ipc/stories.ts`, `src/main/stories/code.ts`, `src/main/stories/store.ts` |
| The entries into the Story view and the toast of an Epic story | `src/renderer/stories/open.ts`, `src/renderer/canvas/actions/EpicStory.tsx`, `src/renderer/canvas/actions/TicketStory.tsx`, `src/renderer/stories/story-toast.ts`, `src/renderer/stories/use-story-toasts.ts` |
| A question about lines of a Code story | `src/main/stories/ask.ts`, `src/renderer/stories/LineQuestion.tsx`, `src/renderer/stories/story-answers.ts` |
| The read marks and "Check yourself" of a Code story | `src/renderer/stories/SelfCheck.tsx`, `src/renderer/stories/story-marks.ts`, `src/main/stories/store.ts` |
| A Code story made by the button: its material, its build and Stop, the button and its progress bar | `src/main/stories/by-button.ts`, `src/main/stories/one-shot.ts`, `src/renderer/stories/StoryBuildButton.tsx`, `src/renderer/stories/story-build.ts` |
| The renderer's shared copy | `src/renderer/workflow/useWorkflow.ts` |
| Frames and cards as Nodes; columns; card height | `src/renderer/canvas/sources/epics.ts`, `src/renderer/canvas/epic-layout.ts`, `src/renderer/canvas/ticket-card.ts` |
| The views | `src/renderer/canvas/nodes/TicketNode.tsx`, `src/renderer/canvas/nodes/TicketBody.tsx`, `src/renderer/canvas/nodes/ticket-text.ts`, `src/renderer/canvas/nodes/EpicFrameNode.tsx` |
| The agent's line on the card: the agents bound to each Ticket, which of them works, the line | `src/renderer/canvas/sources/workflow-bindings.ts` (`ticketAgentsOf`), `src/renderer/canvas/ticket-agent-line.ts` |
| Evidence: the items' states, the chip, the matrix, its screenshots and clips | `src/shared/workflow/evidence.ts`, `src/renderer/canvas/badges/Evidence.tsx`, `src/renderer/canvas/nodes/EvidenceMatrix.tsx`, `src/renderer/canvas/nodes/EvidencePreview.tsx`, `src/main/images/stores.ts`, `src/renderer/canvas/badges/evidence.css` |
| The arrows | `src/renderer/canvas/edges/blocking.ts` |
| Sidebar, palette, first-epic label | `src/renderer/shell/sidebar/EpicsSection.tsx`, `src/renderer/shell/sidebar/epics-order.ts`, `src/renderer/palette/commands.ts`, `src/renderer/canvas/overlays/FirstEpic.tsx` |
| The buttons | `src/renderer/canvas/actions/TicketActions.tsx`, `src/renderer/canvas/actions/EpicActions.tsx`, `src/renderer/canvas/actions/OpenPr.tsx`, `src/renderer/canvas/actions/PrFollow.tsx`, `src/renderer/canvas/actions/pr-follow-choices.ts`, `src/renderer/canvas/actions/gates.ts` |
| Whether an action can run; templates | `src/shared/actions/render-template.ts`, `src/shared/projects/action-templates.ts` |
| Starting the work | `src/main/actions/launch.ts`, `src/main/ipc/actions.ts`, `src/shared/ipc/actions.ts` |

**Data flow.** The first view of a Project in each window calls `workflow.open`. `WorkflowHub` keeps one watcher per Project, runs
`epic-status`, lays branch statuses over the checkout and answers with the model. After each read that changed something,
each subscriber gets `workflow.changed` with only the Epics and Tickets that changed. The renderer applies it to its shared
copy, and `sources/epics.ts` turns the copy into Nodes. The same hub serves the Stages, Autopilot and the notes of waits.

**Main tests.**

- `test/e2e/epic-frame.spec.ts`, `test/e2e/ticket-focus.spec.ts`, `test/e2e/ship-ticket.spec.ts`, `test/e2e/ticket-evidence.spec.ts`:
  the Feature in the app.
- `test/e2e/ticket-agent-line.spec.ts`: the agent's line on the card of a Ticket shipped by hand, then of the Ticket the same
  Session is bound to by hand, on the fake agent.
- `test/contract/workflow-reader.test.ts`, `test/contract/tickets-read.test.ts`, `test/contract/actions.test.ts`: a stub
  `epic-status` run as a child process, the file guard and the channels.
- `test/unit/waves.test.ts`, `test/unit/epic-layout.test.ts`, `test/unit/ticket-card.test.tsx`,
  `test/unit/render-template.test.ts`, `test/unit/launch.test.ts`: the pure rules; the last also runs `ActionLauncher` over fakes.
- `test/unit/evidence-matrix.test.tsx`: the Evidence chip, the matrix and where its links lead.
- `test/unit/story-entries.test.tsx`, `test/unit/story-toast.test.ts`, `test/e2e/code-story.spec.ts`: the entries into the
  Story view, the toast of an Epic story once per Epic, the code of a fragment asked where the story is anchored.
- `test/contract/story-by-button.test.ts`, `test/unit/story-progress.test.tsx`, `test/e2e/code-story.spec.ts`: a story made by
  the button — what the request holds, a colleague's PR kept without their words, Stop keeps nothing, a kept story
  opens with no request, each chapter of an Epic's story at its own PR head, a build left behind is stopped.
- `test/unit/story-parse.test.ts`, `test/contract/story-code.test.ts`, `test/contract/story-store.test.ts`: the Code story
  format on the shared fixtures of `harness/bin/tests/fixtures/code-story/`, the code of a fragment from git, the store.
- `test/contract/story-ask.test.ts`, `test/unit/story-ask.test.ts`, `test/unit/line-question.test.tsx`: a question about
  lines of a story — what the request holds and reads, the answer's schema, Stop, the field and the answer after the lines.
- `test/unit/story-self-check.test.tsx`, `test/contract/story-store.test.ts`, `test/contract/stories-handler.test.ts`,
  `test/e2e/code-story.spec.ts`: "Check yourself" and the read marks — the answer hidden until answered, its links to the
  steps, the marks by Ticket and step, and both kept across a restart with the repository untouched.
- `test/contract/workflow-watch-retry.test.ts`: retries of the layout.
- `test/contract/workflow-profile-change.test.ts`: over the real Harness scripts, `worktree.base`, `workflow.finish` and `tickets.root`
  changed while the Project is watched, and a Profile that is broken, gone or does not answer.
- `test/contract/workflow-read-from-main.test.ts`, `test/contract/canvas-workflow-from-main.test.ts`,
  `test/contract/docs-first-read-retry.test.ts`, `test/contract/workflow-fetch-guard.test.ts`: the read from the main
  branch, the canvas tools' read, the documents after a failed first read, and the fetch guard of the tests (the URL
  after `insteadOf`).
- Windows: `test/unit/tickets-watch.test.ts`, `test/unit/workflow-remote-links.test.ts`, `test/contract/workflow-watch-links.test.ts`,
  `test/contract/workflow-branches-gone.test.ts`, `test/contract/workflow-branches-handles.test.ts`.

## Pipeline

### Behaviour

Each Project has a Pipeline, and each Ticket stands on one of its Stages. Without configuration the Pipeline is Queued,
Implementing, CI, Agent review, Gate & merge, Closing, Done.

**Where it shows.**

- **The stepper on a Ticket's card:** a dot per Stage (passed, current, future, and a skipped Check drawn apart), the name of
  the current Stage, its flags and who the Ticket waits for. When that does not fit one line, when the Ticket has the `Ready`
  chip or a repository chip, or on a card narrower than 240 pixels, it drops the dots and shows `N/M` instead. The tooltip
  has the whole picture in words.
- **The board:** the "Pipeline" View button, in the footer by default ([App shell](app-shell.md)). A column per Stage of the active Project, with its
  count, and a card per Ticket. Done is folded into `N done` until clicked. The board follows changes by itself, and a click
  on a card shows that Ticket on the Canvas, or its frame when the card is folded away. When facts are missing, a notice says
  "Some Stages may be short of facts" with the reason; a worktree branch that could not be read is one of them, by name,
  three at most and the rest counted.
- **The Pipeline section of the sidebar:** the Tickets of every Project of the window's Machine that are neither on Queued
  nor on Done; of the active Project alone while the sidebar's Project switcher is on one Project. Its rail icon has a dot
  while one of them is blocked or waits for a person (the owner, the team, a named one), not while it waits for an agent.
  A click opens the board of that Project. With no such Ticket it says "Nothing in work";
  when facts are missing, it has the notice of the board instead.

**The rule.** The Stages go in Pipeline order, and a Ticket stands on the first one not passed. Status `done` passes every
Stage but Done, and a merged PR passes every Stage up to and including the merge. A Ticket that is `open` or has no status
stands on Queued whatever else is true: only a Ticket `claimed` or `blocked` is looked up on GitHub and in git.

| Stage | Passed when |
|---|---|
| Queued | The status is not `open` and the Ticket has a status |
| Implementing | The Ticket has an open PR or a mark on its head commit, and none of the last marks of each kind there is `failure` |
| CI | It has an open PR and every CI check of it is green. An open PR without checks passes |
| Agent review | The last mark `review` on the head commit is `success` |
| Human review | GitHub's review decision on the open PR is `APPROVED` |
| Check `<name>` | The last mark `check/<name>` on the head commit is `success` or `skipped` |
| Release | Every `Release:` line of the Ticket is met: the tag is in the remote of the library's repository, or the version is published. A Ticket without such lines passes at once (see below) |
| Gate & merge, Awaiting merge | Only the merge, or status `done` |
| Deploy | The merge commit is in a deployed commit: a GitHub Deployment of the Stage's environment or, without an environment, in Full mode only, a commit with the status `deploy` |
| Closing | Only status `done` passes it |
| Done | A Ticket stops here |

A mark counts only on the head commit, so a new push makes earlier verdicts stop counting. A closed PR counts as no PR.

**Flags and captions on a Ticket.**

| Flag | When | On the board | On the stepper |
|---|---|---|---|
| Blocked | Status `blocked`, on whatever Stage | `Blocked: <reason>` | `!` with the reason in its tooltip |
| Rework | On Implementing with a `failure` mark on the head commit | `Rework` | `↺` |
| Returns | The Ticket's path went back to an earlier Stage N times, on whatever Stage it stands now. The path comes from worfy's reader of a Ticket's life, which reads the Tickets in work of a Project shown on the Canvas or the board again every 5 minutes and sends each path it reads to the windows that show it. A window keeps the counts it got while it is open, also after the Project was hidden and shown again. Until the window has the Ticket's path — a window that opens the Project within 5 minutes of the last read gets it with the next one — or when the read failed, the Ticket shows the Rework flag above. The label for a screen reader names the number: `3 returns to an earlier Stage`; on a Card, where the flag opens the path (below), `3 returns to an earlier Stage: show the path` | `Rework ×3` | `↺3` |
| `failing` | On CI with a failed check | A caption | In the tooltip |
| `gate running`, `waiting for gate`, `gate busy` | On Gate & merge while the e2e lock of the Profile is held: for this PR, for others, or with no readable holder | A caption | In the tooltip |
| Waits | The `Waits:` line, else `team` on Human review, Release and Awaiting merge, else `agent`. None on Done | `Waits: <who>` | `<who>` |
| Answers | On Human review, review threads on its PRs wait for the user's answer, from the [PR inbox](pr-inbox.md) (see [PR and CI badges](gate-and-github.md#pr-and-ci-badges)) | `Waits: 2 answers` | None |
| Approvals | On Human review, its PR is open, its base branch has a review rule, and it is not approved yet (by GitHub, or by worfy's own count when GitHub gives no decision), from the [PR inbox](pr-inbox.md); a Ticket over several repositories shows its first such PR | `Waits: team · 1/2 approvals`: the approvals chip of the PR inbox, so `✕ 1/2` on changes requested and `1/?` when the rule is not visible to the account | None |
| Stuck | The time on the Stage reached its threshold | A frame, and `stuck: on CI for 3 h` in the tooltip | The same |

**The path of a Ticket.** On a Ticket's Card the stepper's `↺3` — or `↺` while the path is not read yet — is a button. A
Ticket in Done whose path worfy has not read (after a restart only Tickets in work are read) has a grey `↺` in the
colours of done instead, labelled `Show the path` for a screen reader; once read with returns it shows `↺3`. A click,
or Enter or Space on the button, opens the popover `Path of <epic>/<NN>` on the Card, over the Nodes next to it,
without selecting the Node; keys pressed in the popover do not select or move the Node either:

- Under the heading, a line with the number of returns (and how many of them have no known reason), the time from the
  Ticket's first event, and the Stage and attempt it stands on now, or `done`.
- The Stages the Ticket reached, in a row, each with its time and number of attempts; CI also with its runs and how many
  were red. Red CI is not a return: the Ticket stays on CI. One arc per pair «from → to» under the row, with its count,
  and the reasons of each pair as a line of text under the arcs.
- The attempts in time order: `#N`, the Stage, CI's runs, the time, and under an attempt that ended with a return,
  `back to <Stage> · <reason>`. The reason is `Gate REJECTED`, `Gate NARROW`, the name of a failed mark (`review`,
  `check/<name>`), or `new commit · reason unknown` when only a new commit is seen.
- A time marked `≈` is approximate: a bound of it is the time of a commit or a merge, not of an event.

Only the names of Stages and reasons are shown, never the text of a verdict or a tool's arguments. Each opening asks the
reader for the path again. A Ticket in work has it from the 5-minute read. A Ticket in Done is read when the popover opens
(at most 2 `gh` calls, then kept in memory until the Ticket's status changes or worfy quits), and `Reading the path of <epic>/<NN>…` shows until it is. A
source that did not answer is named under the path, GitHub also when the Profile's account could not be read (`gh` does not
run then); a path that could not be read at all says why. Where the reason may pass — GitHub, the Profile or git did not
answer — **Retry** stands under it, on a read-only screen too, and an opening of the popover reads such a path again once 5
minutes have passed since its last read; the old path stays on screen meanwhile. When GitHub was asked less than 5 minutes
ago, Retry asks nothing and says so; when no `gh` ran, it reads at once. A Project over several repositories, a Tickets
root outside git and a deleted branch have no Retry: they do not pass by themselves. A window on a Linked
machine opens the path the same way, from that Machine. The returns of all the Tickets of an Epic, counted by pair
«from → to», are under **Returns** in the header of its frame ([Epic frames](epic-frames.md)). A Ticket of an Autopilot
run has the same row of Stages in [Run history](flight-recorder.md#the-detail-panel).

**Thresholds of stuck.**

| Ticket | Threshold |
|---|---|
| The Stage has `stuck_after` | That value |
| On Human review, Release or Awaiting merge, or `Waits:` is `owner` or `team` | 24 hours |
| On Implementing, CI, Agent review or Gate & merge | 2 hours |
| Queued, a Check, Deploy or Closing | None |
| Done | Never, also with `stuck_after` |

The time on a Stage is counted from the latest known fact: the status time, or the time of the mark, check or merge that
passed the last Stage. With no known time a Ticket is not judged. The clock on screen ticks once a minute.

**Settings → Pipeline** edits the Pipeline of the active Project within the catalogue: 12 kinds, with no conditions of the
user's own. Queued stays first and Done last. A Stage in between can be moved, removed or added, and Checks can repeat under
different names. Fields:

- Label, on every Stage.
- Stuck after, on every Stage but Done: a number from 1 and `h` or `m`.
- Name, on a Check: lower case letters, digits and dashes.
- Environment, on a Deploy.

Gate & merge and Awaiting merge cannot be in one Pipeline. Save is active only for a valid change, and under it a line says
that every Stage will be computed again. A change is never blocked by Tickets in work, but these ask first:

- Removing a Check that Tickets in work have passed or stand on.
- Saving such a Check renamed.
- "Reset to default", which removes the Project's own Pipeline.

Close, Esc, another section, and Help ▸ worfy Guide or Keyboard Shortcuts over unsaved edits ask first, in the footer of
the window: "Close without saving your edits?", with "Keep editing" and "Discard edits". What is edited while a Save goes on
stays in the form, unsaved, and "Saved." shows only while the form is what was saved. When another Project becomes the
active one over unsaved edits, the section keeps the Project they are for until they are saved or discarded.

A Pipeline changed elsewhere since the read saves nothing and offers Reload. Another write in progress offers "Try again",
which writes the form as it stands then; after "Reset to default" it resets, and what was edited since stays unsaved. A
Harness without the editor's script shows the Harness line with its Update, as the version popover of the footer does. A commit that failed in the Harness home's git
leaves the write in place, with a warning.

**A notification** comes when a Ticket starts to wait for a person, that is, its `Waits:` is `owner` or a Machine's name in a Ticket that is neither `open` nor `done`, and no worfy window of the Machine that shows it has focus. Its
title is `<epic> NN is waiting for you`, its text the blocked reason or `<epic> NN — <title>`, and a click opens the board of
the Project. `team` and `agent` give none, and neither do other transitions such as red CI. One wait notifies at most once: a wait that begins while a worfy window has focus gives no notification later, and another wait of the same Ticket within 10 s of its last notification gives none. A wait
already there when worfy first reads the Project gives none.

#### On a Linked machine

The Stages are computed on the Project's Machine and read like the model. Settings shows the Pipeline read-only and says "Edit
it in worfy on <Machine>": a write is refused to every Linked machine, with full access too. `Waits: owner` notifies the
Project's Machine and each Linked machine that may see its Projects and accepts the message. `Waits: <Machine name>` notifies
only that Machine, and a name no Machine has notifies nobody. A Linked machine drops the note of a Project it has in its own
list, because it notified of it itself. A click on a Linked machine's note opens the board among that Machine's Projects.

### How it works

- **A Stage is computed and stored nowhere.** Each kind has its predicate in code, and the Profile only turns kinds on, orders
  and renames them ([ADR-0067](../adr/0067-pipeline-in-profile-and-sha-bound-agent-marks.md)). PR comments are not read: a
  verdict is a mark bound to a commit.
- **The facts** come from what worfy already reads: the workflow model, the PR tracker, git and the e2e lock. Deployments are
  asked only for a Ticket standing on Deploy. worfy fetches only the main branch, so a deployed commit that the local clone lacks keeps the
  Ticket on Deploy.
- **The branch of a Ticket** is its `Branch:` line, else `<epic>/<NN>`. Its head is the open PR's head, else the local branch's.
- **Marks have two stores, both only read here.** They are the commit statuses of the PR's head commit, except in Silent mode
  and in Full mode with `workflow.finish` `local-green` and no `origin`, where they are in
  `<Harness home>/runs/<project>/marks/<epic>-<NN>.json`, with the number spelled as in the Ticket file's name (`007-x.md`:
  `007`). A broken file counts as no marks, and the log says why once. The
  read of commit statuses carries no description, so a `skipped` mark there reads as `success`, and the stepper draws a skipped
  Check apart only from the file.
- **Recomputing.** The Stages are computed on every change of a Ticket's fields (an edit of its text alone does not count)
  and every 60 s. The PR tracker runs `gh` only when its interval has passed: 60 s, doubling up to 32 minutes while `gh`
  fails. Subscribers get the whole snapshot when anything in it changed. A Project has one computation, which stops when its
  last subscriber leaves.
- **Several repositories.** A Ticket's facts come from the repository in its `Repo:` line
  ([ADR-0045](../adr/0045-one-ticket-one-repository.md)). A `claimed` Ticket without one has no facts, so it stays on the first
  Stage that needs them, usually Implementing. `gh` never runs in a root that is a plain folder. A Ticket with two or more
  `Repo:` lines ([ADR-0104](../adr/0104-one-ticket-several-repositories.md)) gets the facts of each repository it names: the
  head of its branch there, found by the pair (repo, branch), and the PR of that branch there. Each repository is judged on
  its own facts, and the Ticket stands on the earliest of their Stages. So a `review` mark counts only once it is on the head
  of every branch, a new head of any branch takes the verdict off the whole Ticket, red CI of any PR is red CI of the Ticket,
  and with one PR merged the Ticket stands where the other PR stands. The Ticket entered its Stage when the last of its
  repositories reached that Stage, a repository that has gone past it since included. Its Stage then carries `merged`: how many of its
  repositories have their PR merged, of how many. A Ticket of one repository has no `merged`. A repository whose folder is not
  the top level of its own git repository gives no branch heads and no PRs, so neither git nor `gh` reports a parent
  repository's branches or PRs; the snapshot says "<folder> is not the top level of its repository, its PRs are not read".
- **Release.** A Project over several repositories may put the Stage Release in its Pipeline
  ([ADR-0104](../adr/0104-one-ticket-several-repositories.md), items 5 and 6). worfy makes no release, it only notices one,
  for each `Release:` line of a Ticket in work. `Release: <repo> tag <tag>` is met when `git ls-remote --tags origin
  refs/tags/<tag>` in the checkout of that repository lists the tag. `Release: <repo> package <name>@<version>` is met when
  `npm view <name>@<version> version` prints the version; it runs in the checkout of the Ticket's first other repository,
  the consumer, so that checkout's `.npmrc` and registry settings apply. A version npm does not find (no output, or the
  E404 error `No match found for version` with exit code 1 that npm 11 gives) waits. Both run with the login shell's
  environment; the question about a tag goes to GitHub as the account the Profile names
  ([Gate and GitHub](gate-and-github.md#github-access)).
  A remote or registry that does not answer, a package npm does not find at all (E404 `Not Found - GET …`:
  no access to the registry, or a typo in the name), a folder that is not the top level of its repository, and a ref that is not a
  plain tag name (letters, digits and `._/+-@`, so the changesets form `@scope/name@1.4.0` counts) or `<name>@<version>`
  with a plain version (`1.4.0`, `1.4.0-rc.1`; not `latest`, `v1.4.0` or
  `1.4.0+b1`) give "not checked", never released, and a line in the snapshot's reasons. The Stages never wait for these
  commands: all lines are asked at the same time in the background, a read takes the last answer, or "not checked" before
  the first, and an answer that changes what was known computes the Stages again. An answer is asked again after 5
  minutes, a release once seen is kept. The order of the `Repo:` lines is the order of the merges, the library first: each
  repository waits only for the lines of the repositories before it and of libraries that are none of the Ticket's
  repositories, never for its own or a later one's; a Ticket of one repository waits for every line but its own. So the
  library goes on to its review and merge while the consumer waits, and in a chain of three the first repository's red CI
  stays visible while the second waits for it. While a repository waits, its CI
  is not judged: the consumer's red CI before the release does not mark the Ticket `failing`; after the release red CI is
  red again. The Ticket's Stage carries `release`, each line with `released`, `waiting` or `not checked`, for the board. A
  Project without Release in its Pipeline sees no such Stage, its `Release:` lines change nothing, and nothing is asked.
- **The path of a Ticket is computed, not stored.** worfy's reader of a Ticket's life collects the events of one Ticket
  from the sources of the [Flight Recorder](flight-recorder.md): its PRs and the CI runs of its branch from GitHub (at
  most 2 `gh` calls a Ticket), the marks file and the reflog of its branch for a Ticket without a PR, and the history of
  the `Status:` line of the Ticket's own file in git (2 `git log`). The same Stage spans as the Flight Recorder's turn
  them into the path, from the first event to Done or to now, not cut by the end of a run. A return is a move back to an
  earlier Stage: a `failure` mark on the head (a Gate verdict counts as the mark `review`) sends the Ticket back to
  Implementing, and a new commit sends it back to CI. GitHub gives the statuses of the head only, so a mark on an
  earlier head is lost after a push; then only the new commit is seen, and the return reads `new commit · reason
  unknown`. A bound set by a push, a merge or a fact from git is the time of that commit, hence `≈`. No model is called.
- **Reading and the GitHub quota.** The reader polls only the Tickets in work (`claimed` or `blocked`) of a Project
  that a Canvas or a board shows, every 5 minutes. A Ticket in Queued or in Done, and the Returns of an Epic, are read
  only when asked. The poll spends at most 30 `gh` calls an interval for all Projects together, and an interval begins
  5 minutes after the last at the earliest, so at most 360 calls in an hour: the quota is one per GitHub account, shared
  with the PR inbox and CI. Tickets read longest ago go first; the rest wait for the next interval. A read when asked
  is outside that budget and costs at most 2 calls a Ticket. A path is kept with the state and the time of the `Status:`
  line its Ticket had. When the workflow model has others — a Ticket read in Queued went through its work while no window
  showed the Project — the next request reads the path again, and the Returns of an Epic read again only the Tickets that
  changed. A path that a source which may answer later did not answer for (`retry` of its state) is read again too, when
  asked and no sooner than 5 minutes after its last read; the poll skips a Ticket for which GitHub failed on such a
  request within the interval. Paths are kept in memory while worfy runs and nothing is written to disk
  ([ADR-0092](../adr/0092-run-history.md) holds: computed when opened). A Project over several repositories reads only the `Status:` history, and a Tickets root outside git only the current `Status:` line; the
  path says so.
- **A Profile that cannot be read** gives the default Pipeline and a reason in the snapshot. A folder that has no Profile
  gives the default Pipeline and no reason: nothing is missing there.
- **The editor never writes the Profile itself.** It goes through the Harness's `bin/profile-set` with the fingerprint of what
  it read ([ADR-0073](../adr/0073-profile-set-writes-the-pipeline.md)). The rules of a Pipeline exist in the Harness and in
  worfy, and a contract test gives both the same cases.

#### Windows

A root spelled `C:/…` by the Project list and `C:\…` by a window is one computation: main keys it by `path.resolve`, and each
client gets snapshots with the root as it sent it.

### Implementation

| What | Where |
|---|---|
| The catalogue, the schema, `stageOf`, stuck | `src/shared/workflow/pipeline.ts` |
| Collecting the facts; `StageReader`, `StageHub` | `src/main/workflow/stages.ts` |
| Whether a release has come | `src/main/workflow/release.ts` |
| Reading the marks | `src/main/workflow/marks.ts` |
| The PR tracker; Deployments | `src/main/github/prs.ts`, `src/main/github/deployments.ts` |
| The Profile's Pipeline | `src/main/workflow/profile.ts` |
| The Harness's copy of the rules | `harness/lib/pipeline.cjs` |
| IPC, the editor's read and write | `src/shared/ipc/pipeline.ts`, `src/main/ipc/pipeline.ts` |
| The renderer's shared copy | `src/renderer/pipeline/usePipeline.ts` |
| Board, stepper, shared wording | `src/renderer/pipeline/PipelineBoard.tsx`, `src/renderer/pipeline/Stepper.tsx`, `src/renderer/pipeline/board.ts` |
| Sidebar section; opening the board | `src/renderer/shell/sidebar/PipelineSection.tsx`, `src/renderer/pipeline/open.ts` |
| The editor | `src/renderer/settings/PipelineSection.tsx` |
| Notes of waits | `src/main/workflow/waits-notify.ts`, `src/main/notify.ts`, `src/renderer/canvas/overlays/NotificationTarget.tsx` |
| The path of a Ticket: its Stages, attempts, returns and reasons, from its events | `src/shared/flight-recorder/ticket-path.ts`, over `stagesOf` in `src/shared/flight-recorder/spans.ts` |
| The reader of a Ticket's life: sources, the cache, the 5-minute poll and its `gh` budget | `src/main/flight-recorder/ticket-path-reader.ts`, `src/main/flight-recorder/github.ts`, `src/main/work-track/ticket-status.ts` |
| Its channels `ticketPath.*` | `src/shared/ipc/ticket-path.ts`, `src/main/ipc/ticket-path.ts` |
| `↺N` and `Rework ×N`: the counts a window keeps | `src/renderer/pipeline/useTicketReturns.ts`, `src/renderer/pipeline/Stepper.tsx`, `src/renderer/pipeline/PipelineBoard.tsx` |
| The popover «path» | `src/renderer/pipeline/TicketPath.tsx`, `src/renderer/pipeline/ticket-path.css`, the row `src/renderer/flight-recorder/StageRow.tsx` |

**Data flow.** The first view of a Project calls `pipeline.get`. `StageHub` starts a computation that subscribes to the workflow
hub for changes of fields only. For each read, `StageReader` takes the Profile, the PRs, marks and branch heads of the Tickets
in work, and the lock, then calls the pure `stageOf` per Ticket. A changed snapshot goes out on `pipeline.changed`. The notes of
waits do not use this path: `installWaitsNotifications` follows the workflow hub alone, so no `gh`, git or `profile` runs for
them while nothing changes.

**Main tests.**

- `test/e2e/pipeline.spec.ts`: the board, a claim moving a card and the sidebar row, in the app.
- `test/contract/workflow-stages.test.ts`: the facts from a real git repository in Full and Silent mode, the lock and the channels.
- `test/unit/pipeline.test.ts`: `stageOf`, the catalogue and stuck.
- `test/contract/workflow-release.test.ts`: the release reader against real git and a stub `npm`, and the Stage Release in main.
- `test/contract/pipeline-rules-agree.test.ts`: the two copies of the rules give one verdict.
- `test/unit/pipeline-board.test.tsx`, `test/unit/ticket-stepper.test.tsx`, `test/unit/settings-pipeline.test.tsx`: the views.
- `test/unit/notify.test.ts`: the notes of waits and whom they reach.
- `test/unit/ticket-path.test.ts`: the path from events: returns and their count, each reason, `reason unknown`, `≈`.
- `test/contract/ticket-path-reader.test.ts`, `test/contract/ticket-path-ipc.test.ts`: the reader on a fake `gh` and
  git: calls per Ticket, the cache, the poll of Tickets in work only, the budget of an hour, the read again after a
  source did not answer; the channels.
- `test/unit/ticket-path-popover.test.tsx`, `test/e2e/ticket-path-popover.spec.ts`: the popover «path» on the Card.

## Binding

### Behaviour

A Binding says which one Ticket or Epic a Session or Subagent works on. An agent has at most one, and a Ticket may have several
agents. worfy derives it from the agent's work, and the user can set it by hand.

**Where it comes from.** The strongest signal that names a target wins:

| # | Signal | Target | Reason shown |
|---|---|---|---|
| 1 | The user dropped the agent's Node on a Ticket or a frame | That target | `manual` |
| 2 | worfy started the agent: Ship ticket, Run wave | Its Ticket; its Epic | `launched` |
| 3 | The last `ticket claim` command the agent ran | The Ticket it names | `ticket claim` |
| 4 | `/epic-wave` is the agent's last call of these two skills | The last word of its arguments that is an Epic of the Project | `/epic-wave` |
| 5 | The git branch or, failing that, the worktree folder of a Session | The Ticket they name | `branch <name>`, `worktree <folder>` |
| 6 | `/ship-ticket` is the agent's last call of these two skills | The Ticket in its arguments | `/ship-ticket` |
| 7 | For a Subagent: the first Ticket file path in its task | That Ticket | `task` |

So the Orchestrator running a Wave is bound to the Epic, while its implementers and reviewers are bound to their Tickets. From
the third signal on, a signal naming a Ticket or Epic the Project does not have is skipped, and the next one decides. While the workflow cannot be
read nothing can be checked, so signals are taken as they are, and a bare number binds nothing.

**On the Canvas.** A dashed line runs from the agent's Node to the Ticket. It ends at the frame when the Binding is to the Epic
or the frame hides the Ticket, and at the chip when the Epic is on the Done shelf. With no such place on the Canvas there is no
line. The line of a working agent (a live Session, a running Subagent) is always drawn. Another's is drawn only while its Node
or target is hovered or selected, or both are in the lit Family. A pinned, hidden or archived Node has no line.

**By hand.** Drag one Session, Orchestrator or Subagent Node over a Ticket or a frame: the target is outlined with "Bind to …".
On the drop the agent is bound and its Node goes back to where it was, so nothing moves and ⌘Z has no step of it. A Ticket beats the frame around it. A
target hidden by "Show only tag" takes no drop. A selection dragged together does not bind. Binding an agent again replaces its manual Binding.
A Binding main could not save is an error toast: `Could not bind to <target>: …`.

**Removing.** Right-click a Node bound by hand and choose "Remove binding", or use the button of the same name in the Session
rail. The automatic Binding applies again. A launch Binding is not removed by this and cannot be removed by hand.
A refusal is an error toast in both places: `Could not remove the Binding: …`.

**After `/clear`.** `/clear` begins another conversation on the same Session or Orchestrator Node. The Binding made by hand
stays with the Node, as the user bound the Node; "Remove binding" then removes it, also from a menu opened before `/clear`
ended, and the next `/clear` does not bring it back. A launch Binding stays with the conversation it was made for, and so do
the Bindings of that conversation's Subagents: the new one is bound by its own work, and the manual Binding is stronger than
a claim of the new conversation too. The conversation before keeps its Bindings in the history. A Wave of "Run wave" that
waits in the queue is bound as its turn begins, so behind a `/clear` its Binding names the conversation the Wave runs in. That holds
after a restart of worfy and in the Session "New Orchestrator Session" starts too: the message carries its Epic in the queue, and a second Run wave of the Epic is refused while it waits there. An Orchestrator Session started anew begins without the Binding of the one before: "New Orchestrator
Session", Autopilot's next Wave, another Vendor or account of the Project.

**The Session rail** has a Binding block: the target with its title, and the reason. "Show on Canvas" centres the Epic's frame.
An unbound Session reads "Not bound. Drop the Session's Node on a Ticket or an Epic frame to bind it."

**What else reads a Binding.** The Family of a Node, the "ticket done" rule of the automatic Archive, "Arrange by Epic" and the
choice of active Epics in the strip of frames; see [Canvas](canvas.md) and [Sessions](sessions.md). The status line on a
Ticket's card comes from the agents bound to it ([The agent's line on the card](#the-agents-line-on-the-card)).

#### On a Linked machine

Manual and launch Bindings are stored and transcripts are read on the Project's Machine. On a read-only screen no Node is
dragged, so nothing is bound. "Remove binding" in the Node's menu and in the Session rail is inactive and says why. With write access a Linked machine
binds and removes as here.

### How it works

- **Automatic Bindings are never stored.** They are read from the transcripts, or a Codex Session's thread, each time
  ([ADR-0002](../adr/0002-worfy-is-a-view-over-the-workflow.md)). Only manual and launch Bindings are kept, in
  `<Project data folder>/bindings.json`, never in the repository or `~/.claude`
  ([ADR-0005](../adr/0005-worfy-own-state-inventory.md)). An agent has at most one of each. They are in a file, so a Binding survives a restart.
- **The rules are a pure list**, strongest first, so main, the renderer and tests resolve alike. `/epic-wave` comes before the
  branch because the Orchestrator's checkout often holds the branch of a Ticket it merges rather than works on.
- **The forms a signal reads.**
  - A claim is `ticket claim <epic> <NN>` or `<epic>/<NN>` as a word of a Bash command, with any path before `ticket`.
    It counts from the call. When its tool result carries the refusal `ticket claim` prints for that Ticket because
    another branch holds it (a line `<Ticket file>: already claimed … by branch …`) or because the Ticket is done
    (`<Ticket file>: Status: done … — the ticket is closed`), the claim before it counts again:
    with several claims in one command, the last one not refused. The exit code of the command is not read: it is
    that of the command's last part, not of the claim.
  - A branch names a Ticket by that Ticket's `Branch:` line when exactly one Ticket has it, else by `<epic>/<NN>[-<slug>]`.
  - A folder is `.claude/worktrees/<NN>[-<slug>]` or `<Harness home>/worktrees/<project>/<NN>`. It carries no Epic, so it binds
    only when one Epic has that number, or only one Ticket with it is not done.
  - `/ship-ticket` takes `<epic> <NN>`, `<epic>/<NN>` or that same bare `<NN>`.
  - A skill counts under its bare name or with the `worfy:` prefix, not under another plugin's.
  - A task is the first `.scratch/<epic>/issues/<NN>-…` path in a Subagent's first prompt.
- **A Subagent has no cwd or branch of its own.** Its file carries its Session's, so they are dropped from its signals, and its
  task decides unless it claims or calls `/epic-wave` or `/ship-ticket`.
- **Reading is incremental.** main folds the new lines of each transcript into a state, so asking again costs only what was
  appended. They are read again when the transcript index tells of a changed file of the Session or of its Subagents, at most once
  a second per Session, and sent to the renderer only when they changed; the same safety read as for a Subagent tree
  ([Sessions](sessions.md)) finds a change whose event was lost. A Linked machine with a worfy that does not push is asked when a
  transcript changes and every 5 s for a live Session.
- **A Codex Session is read from its thread.** It has no transcript file. Its commands come from its Codex thread through
  the history of the Codex driver, by the same parse as a Claude Code Bash command, and the branch is the one checked out
  now in the folder of its last command. Codex is asked again only when the Project's list of Codex Sessions, asked every
  30 s, shows the thread changed, and only the new events are folded in. Its skills and Subagents give no signal. The
  Session's Vendor is the one whose history names it ([Vendors](vendors.md)).
- **A stored Binding names a conversation** by its session id, not a Node. When the Session of a Session Node reports another
  id, `carryManual` copies the manual Binding to it before the Node's data names it; a Codex Session that goes on with another
  thread is treated the same. So does the Orchestrator's, unless the reported session is the first of a Session started anew.
  A copy that cannot be written leaves the Session working and a line in the log.
- **A launch Binding is written once Claude Code reports the session id** that names the transcript. A Session that reports none
  in 10 minutes is not bound by its launch.

#### Windows

The claim, the Ticket path and the worktree folder are read with `\` as well as `/`, so the same signals bind.

### Implementation

| What | Where |
|---|---|
| The rules and targets | `src/shared/binding/resolve.ts` |
| Signals from transcript records | `src/shared/binding/signals.ts` |
| Reading a branch or a folder as a Ticket | `src/shared/workflow/ticket-ref.ts` |
| Reading transcripts incrementally, in the worker thread of the transcript index | `src/main/usage/transcript-index/agents.ts`; the asking side `src/main/claude-home/binding-signals.ts` |
| Reading a Codex Session's thread | `src/main/vendors/codex/binding.ts` |
| The store of manual and launch Bindings | `src/main/layout/bindings.ts` |
| IPC | `src/shared/ipc/bindings.ts`, `src/main/ipc/bindings.ts` |
| The renderer's copy, resolving | `src/renderer/binding/store.ts` |
| Drop targets; the drag and the menu | `src/renderer/binding/drop.ts`, `src/renderer/binding/drop-taker.ts`, `src/renderer/canvas/overlays/BindingDrop.tsx` |
| Anchors and lines | `src/renderer/canvas/sources/workflow-bindings.ts`, `src/renderer/canvas/edges/bindings.ts` |
| The rail block | `src/renderer/session/rail/BindingRail.tsx` |
| The readers elsewhere | `src/renderer/canvas/family.ts`, `src/main/layout/archive.ts`, `src/renderer/canvas/arrange-by-epic-command.ts`, `src/renderer/canvas/arrangement-record.ts` |

**Data flow.** `useSessionSignals` subscribes by `bindings.watchSignals` for each Session on the plane, and `BindingSignalReader` answers with
the signals of the Session and of each Subagent that has a transcript. It reads no file itself: the worker thread of the
transcript index reads the files, from the same reads as the Subagent tree, and an answer with nothing changed comes back as
the one the main process already has. The automatic Archive and the Limits ledger ask it the same way. `useManualBindings` calls `bindings.get`, then follows
`bindings.changed`. `resolveAgentBindings` runs the rules over both and the workflow model, so a change of any of the three shows
at once. `sources/workflow-bindings.ts` hangs invisible anchor Nodes on the agents and targets, and `edges/bindings.ts` draws
the lines between them.

**Main tests.**

- `test/e2e/binding.spec.ts`: claim, worktree folder, `/epic-wave` and task in the app; a drag that survives a restart; removing.
- `test/contract/bindings.test.ts`: the reader over a synthetic Claude home, the store and the channels.
- `test/contract/node-sessions.test.ts`, `test/contract/app-node-sessions-binding.test.ts`,
  `test/contract/sessions-vendor.test.ts`: what a Session Node is bound to after `/clear`, a restart and another Codex thread.
- `test/contract/app-orchestrators-binding.test.ts`: the same for the Orchestrator's Node, and a Session started anew.
- `test/contract/run-wave-again.test.ts`: a Wave or "Process gate queue" that waits in the queue, its Binding and a second click, also after a restart.
- `test/unit/binding-drop-menu.test.tsx`: the menu with "Remove binding", also when `/clear` ends while it is open.
- `test/contract/codex-binding.test.ts`: a Codex Session on the fake app-server bound by its branch, the reads of only new
  events, `bindings.signals` and the automatic Archive.
- `test/unit/binding.test.ts`: the signals in order of strength, labels, reading transcript records.
- `test/unit/binding-canvas.test.tsx`, `test/unit/done-shelf-binding.test.tsx`: anchors, which lines are drawn, drop targets, the
  rail block.
- `test/unit/ticket-ref.test.ts`, `test/unit/family.test.ts`: branch and folder forms, the Family.
