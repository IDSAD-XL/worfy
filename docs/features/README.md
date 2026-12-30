# worfy feature documentation

Permanent documentation of worfy as it is today: how each Feature behaves, the principles it works by and how
it is implemented. A Feature is a capability of the product that a developer uses, such as Canvas, Terminal or
Autopilot. A Feature outlives any Epic and several Epics change it, so these pages are organised by Feature and
not by Epic or Ticket.

The pages are for developers who use worfy and for developers who change it, on equal terms. The reader is
assumed to be a developer: there is no separate text for anyone else.

Russian translation: [docs/features/ru/README.md](ru/README.md). New to the terms: start with
[Concepts](concepts.md). Plans are not here: they are in the [roadmap](../roadmap.md). Reasons and history stay in
the [ADRs](../adr/) and in Tickets, and a page links to them.

## Pages

| Page | Sections |
|---|---|
| [Autopilot](autopilot.md) | Autopilot |
| [Autopilot faults and recovery](autopilot-faults.md) | Waits, stops and recovery: the wait for the Limits, the retry after an API error, stop reasons, Fault scenarios |
| [Starting Autopilot from a chat](autopilot-chat.md) | The command `/worfy:epic-wave` typed in a chat, the canvas tool `autopilot_start` and its ask |
| [Auto-approval](auto-approval.md) | Auto-approval: the modes Off, Shadow, On and All, the approval policy, park |
| [Run planning](run-planning.md) | Run mode and Epic forecast: Start window, the budget of the Limits |
| [Flight Recorder](flight-recorder.md) | Run history: the timeline of an Autopilot Run |
| [Work track](work-track.md) | Work track: all the work of a Project over a Day, a Week or a Month |
| [Terminal](terminal.md) | Terminal, Terminal AI |
| [Cards](cards.md) | Card as a file, Card API, Canvas MCP |
| [Canvas](canvas.md) | Node and Layout, Find, inserting images |
| [Epic frames](epic-frames.md) | Epic frame, Done shelf |
| [Epic overview](epic-overview.md) | Epic overview: one Epic over the whole window, its entries, the tabs Overview, Spec, Tickets, Materials and Work, materials opened in place and a prototype run live, editing by section in Full and Silent mode, Save and Undo, what stays read only, a large Epic, a Linked machine |
| [Focus mode](focus-mode.md) | Focus mode |
| [Projects](projects.md) | Full mode and Silent mode, the switch between them, viewing ADRs and HANDOFF |
| [Team reviewer](human-review.md) | Team reviewer: a private review skill of a Project in its team's voice, its offer, build, check and monthly update |
| [Workflow](workflow.md) | Ticket and Epic on the Canvas, Pipeline, Binding |
| [Changes](changes.md) | Reading the changes of a Ticket: the subject, the base, the scopes, the limits, nothing written into the repository; the Changes view over the window |
| [Evidence](evidence.md) | Evidence, privacy check, screenshots and clips |
| [Code stories](code-stories.md) | Code story: the PR story, the Epic story, the story by the button, `story-check` and the merge guard; the Story view, a question about lines, Check yourself, read marks |
| [Sessions](sessions.md) | Session, Subagent |
| [Project panel](project-panel.md) | The start of a window on the Orchestrator's conversation and "Open worfy on"; the Project panel: its tabs, Needs you and every kind of Ask, "Sent" and "Not recorded yet", In work, Context, its place and strip, "N need you" in the sidebar, a Linked machine |
| [Results and Library](results.md) | Result: Results in the Project panel, its tiles, the line of Code stories and 7 days of quiet; the Library, its filter, search, days and "Show older"; the pictures of Cards and prototypes and the rights of the page they are taken from; the prototype viewer; the files of a Linked machine's Results; Pinned Card and "+" |
| [Masking](masking.md) | Masking: categories and levels, «Secrets» by default, where it masks, the input field, the chat and a Linked machine, the boundary hints, what it does not cover |
| [Habits](habits.md) | Habit: a short standing instruction of the owner, its store and limits, how it reaches Claude Code and Codex beside each message, who gets none, what it does not lift; the chip «Habits · N» and its popover; "Don't ask this again" and its draft |
| [MCP servers of a Session](mcp-servers.md) | The chip «MCP n/m» and its popover, Reconnect, Sign in, Turn off for this Session, Allow, taking in a new server, the MCP inventory, the status in Project settings |
| [Integrations](integrations.md) | Integration: an account of a service worfy signs in to and keeps on the Machine, the catalogue, a token or the service's sign-in page, the Tools filter and its price, Project settings and Settings → Integrations, Autopilot, Health check, a Linked machine |
| [Product Session](product-session.md) | Product Session, Mind map, the critic before a spec is accepted, product ideas, the share of accepted advice |
| [Orchestrator modes](orchestrator-modes.md) | The Modes menu: Eco mode, Auto-approval, Auto-continue; the continuation of a manual turn of the Orchestrator and its countdown |
| [Vendors](vendors.md) | Vendor: Claude Code and Codex, the driver of each |
| [Transcripts and usage](transcripts-and-usage.md) | Transcript, Claude home, Memory, Limits |
| [Limits ledger](limits-ledger.md) | Where the Limits went: usage by Session, role, Ticket, round, model and Vendor, the estimate of the share of the week, prompt cache losses |
| [Claude memory](claude-memory.md) | Claude memory: the section of Settings with its search, edit and delete, the index against its limits, the guard in a Session without a person, the rules of the Harness |
| [Gate and GitHub](gate-and-github.md) | Gate, Gate full, Failure records, PR and CI badges |
| [Pull requests](pr-inbox.md) | PR inbox: the user's open PRs and review requests of a Project, review threads, the sidebar section |
| [Assistant](assistant.md) | Assistant: worfy's own agent over every Project of the Machine; turning it on and its introduction, its section (Waits, Summary, Journal, Chat), Duty and Action mode, Check of Slack, Jira and the CI of the main branch, wakes, the daily limit and usage, its notifications, a Linked machine |
| [Acceptance](acceptance.md) | Acceptance: the manual items of every Project that wait for the owner, their Evidence and Stable copy line, Pass and Fail, the ways in, a Linked machine |
| [Schedules](schedules.md) | Schedule and scheduled run: the Schedules view, the editor and the cards of the chat, consent and Needs Accept, the rule and its time zone, the Limits threshold, the worktree and the branch of a run, sleep and catch-up, the failures and what the user sees, a Linked machine, Windows |
| [Browser](browser.md) | Browser, Browser profile |
| [Link](link.md) | Machine, Linked machine |
| [App shell](app-shell.md) | Sidebar, Command palette, shortcuts, menu, Settings, theme |
| [Notifications](notifications.md) | Notifications |
| [Onboarding](onboarding.md) | First run, Getting started, Demo project |
| [Storage and diagnostics](storage-and-diagnostics.md) | data folder, diagnostics |
| [Daily reports](insights.md) | Report and Diagnosis: what worfy sends its developer about its own errors and use, what it does not, how to see it and turn it off, the toast "Fixed: …" |
| [Harness](harness.md) | installing from the app, plugin |
| [Updates](updates.md) | Update, Available update |
| [Skills, agents and hooks](skills-agents-and-hooks.md) | skills, agents, hooks |

A page that is not written yet holds its heading and one line that says so. A pull request (PR) that writes a page
replaces that line and does not edit this index.

## Section template

One page covers one Feature or several close ones, and each Feature gets a section. A section has three blocks, in
order from the user to the code, so that one section answers both readers:

- **Behaviour**: what the developer sees and does, the states, the limits. No file paths.
- **How it works**: the principles and the model. "Why it is so" takes one or two sentences and a link to an ADR.
- **Implementation**: modules and entry points with their paths, the data flow, the main tests. No line numbers and
  no copied signatures: they go out of date first.

Platform differences and work on a Linked machine go under a subheading inside the block they concern (`On a Linked
machine`). Windows has no page of its own, and Linux is not described: it has no package. A Feature with many states
may use subheadings and tables inside Behaviour. Concrete numbers stay on a page.

A page describes only the present: no changelog and no retelling of ADRs. Code and tests are the source of a page,
and a claim they do not confirm stays off it. A difference between a page and the code is a bug to fix. There are
no screenshots: they go out of date and nothing checks them. A page longer than about 400 lines is split in two.

## Form of paths

The path check of `pnpm lint` (added by Ticket 02 of Epic `worfy-feature-docs`) reads this form on the English
pages `docs/features/*.md` and fails only when a path does not exist. Two things count as a path:

- inline code without spaces that starts with `src/`, `test/`, `scripts/`, `harness/`, `docs/`, `build/` or
  `.github/`, read from the repository root;
- a relative Markdown link to a file of the repository, read from the folder of the page. External addresses do
  not count, and the part after `#` is not part of the path.

Code inside fenced blocks is not read. A token with `<`, `>`, `*` or `{` is a template and is skipped. The check
does not read the Russian files: a translation may lag, and a lagging translation must not break lint after a
rename.

## Translation

The English version is the only source ([ADR-0088](../adr/0088-feature-pages-in-english.md)). A PR that changes the
behaviour of a Feature edits only the English page. Terms and UI names stay in English in both languages.

The Russian version is in `docs/features/ru/` and may lag behind. The first line under its heading says so, and it
is visible when the page is read on GitHub:

```markdown
> Перевод [английской версии](../autopilot.md), commit `1a2b3c4d`.
```

The commit is the last commit that changed the English file the translation was made from. The first version of a
page merges its English and Russian files in one PR. Merges in this repository are squashed, so the SHA of that
commit is not known in advance, and the line carries the word `same-pr`:

```markdown
> Перевод [английской версии](../autopilot.md), commit `same-pr`.
```

`same-pr` means that the translation matches the English version at the commit that last changed the Russian file.
The lag of such a page is counted from that commit. Any separate edit of a translation, a batch update included,
replaces `same-pr` with a real SHA: by then the English file is in `main` and its commit is known. Otherwise the new
edit would move the starting point of the count and hide the lag.

A report script (Ticket 02 of Epic `worfy-feature-docs`) prints the pages whose English version has moved past the
commit in this line. An agent updates such translations in a batch. A page that is not written yet has no such line
in either language.
