# Skills, agents and hooks

Three Features of the [Harness](harness.md) plugin. **Skills** are the procedures that agents follow, **Agents** are the
four roles they start, and **Hooks** are what runs by itself around a Session. Terms are explained in
[Concepts](concepts.md).

## Skills

### Behaviour

A skill is a procedure in Markdown that an agent follows. worfy's actions, Autopilot and the user start them as
`/worfy:<name>`, and the model may pick by their descriptions all but the skills marked "by hand only" below. The
plugin carries sixteen skills of worfy's own and twenty copied from Matt Pocock's skills.

| Skill | When | What it does |
|---|---|---|
| `epic-wave` | `/worfy:epic-wave tickets 05, 06 of epic X`, the Autopilot command, or a request to run or resume a Wave | Dispatch, verification and merge of a Wave's Tickets |
| `ship-ticket` | One Ticket, or a review of a PR another Session wrote | One Ticket from claim to the finish of its Profile |
| `connect-project` | `/worfy:connect-project <folder> <full\|silent>`, or the draft of "Add project" | Reads the code, drafts a Profile, its rules and registry entries, and writes them after confirmation |
| `gate-queue` | `/worfy:gate-queue`, on the Machine whose Profile serves the queue | See [the cross-machine gate queue](gate-and-github.md) |
| `max-review` | On request, or for a Ticket marked as risky | Two lenses over a whole branch, optionally on two models, a synthesis and sceptic agents. Edits and merges nothing |
| `qmd` | Before planning, or for "why was it decided so" | The rules of searching decisions and lessons |
| `owner-check` | `/worfy:owner-check <epic> <NN> <item> <pass\|fail> <platform> <copy> <sha\|-> [hash]`, worfy's action "Record owner check", `/worfy:owner-check list <file>` of worfy's "Accept by use", `/worfy:owner-check list <N>` with several decisions in the message, or the owner saying in the conversation that a manual item passed or failed | Writes the owner's decision on one manual item as an `owner-check` Evidence line: Pass ticks the item, and the last one closes a Ticket with no PR of its own; Fail files a rework Ticket in the same Epic. A list records many decisions in one turn |
| `orchestrator-rules` | The model, as the orchestrator: to mark a Ticket, before a phase or a long output, at Session end or for the state file | The orchestrator rules a main Session needs at one moment: Quota, Long output, Ticket status, State file, State file vs ADR |
| `continuous-audit` | "audit", or a scheduled run | An audit Epic of findings. A finding stays a claim until a second agent has reproduced it. In Full mode it ends with its branch pushed and a PR a person merges |
| `overnight-fix-loop` | `/worfy:overnight-fix-loop <modules>`, by hand only | A worktree and an implementer for each module, merged into a night branch. Nothing goes into the main branch at night: a PR into the night branch merges without `land`, and the guard's always-refused rules (`--admin`, `--auto`, the API merges, a push into the main branch, a force push) still hold. In the morning, with `workflow.ci` `pr`, a person merges the night's PR on GitHub: it has no Ticket and so no `review` mark. With `batch` the Session merges it after the person's "yes" |
| `tickets-to-tasks` | After `/worfy:to-tickets` or `/worfy:wayfinder` wrote Tickets, or when the task list is empty | Imports Tickets into Claude Code Tasks and keeps their blockers |
| `human-review-setup` | `/worfy:human-review-setup`, or "Build" of the team reviewer offer ([Projects](projects.md)), by hand only | Reads the team's review history on GitHub, shows how much a model would read and its token estimate, and after the person agrees writes a private review skill in the team's voice |
| `pr-reply` | `/worfy:pr-reply <owner>/<repo>#<N>`, or the action `actions.prReply` ("Draft replies"), which starts a Session on Claude Code with the template of Project settings | Reads the pull request, its diff and its review threads, checks each comment against the code at the head commit without switching the branch, and hands a draft reply for each thread that waits for an answer to `pr-reply-draft`, which checks them with `review-draft-lint --reply` and keeps them in `<Profile folder>/state/pr-inbox/drafts/`. Posts nothing |
| `pr-fix` | `/worfy:pr-fix <checks\|conflicts\|comments> <owner>/<repo>#<N> [<sha>]`, or the actions "Fix checks", "Resolve conflicts" and "Address comments" | Takes the person's own pull request at its current head (it says so when the head moved from `<sha>`), makes the fix in the Ticket's worktree when one is on the branch of the PR and clean at the head (a detached tree of another agent never counts), else in a new detached worktree `<worktree.root or .claude/worktrees>/<repo>-pr-<N>` prepared with `commands.prepare_tree`, runs `commands.verify` or gate fast with the exit code and commits there; the person's checkout is not touched. `checks` reads the failing checks and their logs without the agent marks, and only names a check that is red on the base branch too. `comments` takes the waiting threads, reviews with `CHANGES_REQUESTED` and `REJECTED` verdicts (also when no thread waits) and the `fixPlan` of the drafts, asks before a change of design, scope or UX, and hands the replies to `pr-reply-draft`. `conflicts` first names the files in conflict with `git merge-tree` against the head of the base; with no conflict it changes nothing, since a base that moved on is no reason to rebase. A conflict that needs a decision on design or scope is asked, and with no person nothing changes. Otherwise the policy follows the Profile's mode: in Full mode a rebase onto the base in the worktree, in Silent mode a merge commit of the base and never a rebase or a force-push. It pushes only on the answer "Push" to its question "Push N commit(s) to <branch>?", or, after a rebase in Full mode, "Force-push (with lease) N commit(s) to <branch>?", after saying that a push leaves the agents' marks on the old commit. The rebase is pushed only with `--force-with-lease=<branch>:<head before the rebase>`, never a bare `--force`; when the branch moved on GitHub, the lease refuses and the skill pushes nothing else. "Not now" or no person leaves the commits in the worktree, and in mode `conflicts` the report says that `git reset --hard <head>` in that worktree undoes them. It merges, posts, resolves and labels nothing. The eval cases `pr-fix-checks`, `pr-fix-comments`, `pr-fix-conflicts` (Full mode) and `pr-fix-conflicts-silent` check that the work lands in the worktree, that a conflict is settled by a rebase or by a merge commit as the mode says, and that nothing is pushed or written to GitHub without that answer |
| `product-ideas` | The model, when the Product owner asks for ideas or "what next" | Reads the roadmap, specs, open Tickets and the topic, and answers three to five ideas: for whom, why now, a cost in Tickets and how to tell it worked, at least one of them against a named roadmap item. Each idea becomes a Mind map node with `advice: true`; without the Mind map tools the ideas stay in the reply. It drafts no Epic until the owner says yes to an idea |
| `variants` | `/worfy:variants`, "show me variants", or the model, for a new screen whose layout the person has not described | Offers three directions, one line each, with "Make 3 variants" and "Build without variants", and makes nothing before the answer. Then three [Cards](cards.md) next to each other, each a working page by its own Subagent, all on the same invented data. The person compares them in [focus mode](focus-mode.md), preset Columns, and picks in words ("header of A, list of C"): the parts are put together as a fourth Card, D. What the model would have built alone is written down before the pages and told after the pick. The Project's code is not changed. Without a Canvas, outside worfy, the work goes to `prototype`. A Session without a person and a Subagent are not offered it: they build what the task says. A [Product Session](product-session.md) makes no Cards and prototypes by its own rules |

**Matt Pocock's skills.** Twenty skills are a copy of Matt Pocock's skills, a commit of the plugin
`mattpocock-skills` after version 1.3.2, under the MIT licence. `harness/skills/THIRD_PARTY.md` names the author, the upstream commit and
the licence file, and lists every line that differs from it. A reference to another skill names it `worfy:<name>`.
Where a skill asked for its upstream setup skill, it now reads the Project's Ticket folder (`tickets.root` of the
Profile) as its tracker, with the operations of `harness/bin/TICKETS.md`, and points a Project without a Profile to
`/worfy:connect-project`. `to-tickets` writes worfy's Ticket header (`Type`, `Status: open`, `Blocked by`) and puts
the acceptance criteria under the Profile's done heading (`tickets.done_section`), where Evidence attaches;
`domain-modeling` keeps the glossary in the Profile's `docs.context` file, not a `GLOSSARY.md` at the root; neither
`to-tickets` nor `to-spec` applies a triage label; the `description` of `diagnosing-bugs` names complaints about slow
work ("got slower", "takes longer since", "find out why"). The descriptions of `codebase-design`,
`diagnosing-bugs`, `domain-modeling`, `research` and `to-tickets` start with when to use the skill; those of
`codebase-design`, `research` and `to-tickets` are also shorter, so that the list of skills fits its limit. The copy is frozen: nothing syncs it with upstream, and a newer
version comes in only as a PR of its own.

| Skill | When | What it does |
|---|---|---|
| `code-review` | The model, or `/worfy:code-review`; worfy's Agent review runs `/worfy:code-review <owner>/<repo>#<N>` when the Project has no team reviewer | Reviews the changes since a fixed point on two axes, the repository's standards and the spec, in two Subagents. Run for an Agent review, it reviews the pull request against its base with the Profile's review lenses and writes its findings as a review draft only through `bin/pr-review-draft`; the verdict is only a suggestion, and nothing goes to GitHub |
| `codebase-design` | The model | The vocabulary of deep modules: interface, seam, depth |
| `diagnosing-bugs` | The model | A diagnosis loop for a hard bug or a performance regression |
| `domain-modeling` | The model | The Project's glossary and ADRs, kept while designing |
| `grill-with-docs` | `/worfy:grill-with-docs`, by hand only | A grilling that records the glossary and ADRs as it goes |
| `improve-codebase-architecture` | `/worfy:improve-codebase-architecture`, by hand only | Finds modules to deepen, shows them in an HTML report, then grills the one picked |
| `prototype` | The model | A throwaway prototype of logic or UI for a design question |
| `research` | The model | Research against primary sources, written to a Markdown file in the repository |
| `retro` | `/worfy:retro`, by hand only | A retrospective of a Session: suggests changes to the agent's environment and writes nothing |
| `tdd` | The model | Red-green-refactor, with integration tests |
| `to-spec` | `/worfy:to-spec`, by hand only | Writes a spec from the conversation into the tracker |
| `to-tickets` | `/worfy:to-tickets`, by hand only | Cuts a plan into Tickets, each with its `Blocked by` |
| `wayfinder` | `/worfy:wayfinder`, by hand only | A map of decision Tickets for work larger than one Session, resolved one at a time |
| `grill-me` | `/worfy:grill-me`, by hand only | A grilling of a plan, through `grilling` |
| `grilling` | The model | Questions about a plan, in rounds: each with advice, as a choice of lettered options or as a yes or no |
| `handoff` | `/worfy:handoff`, by hand only | Compacts the conversation into a document for the next agent |
| `teach` | `/worfy:teach`, by hand only | Teaches a topic inside the working folder |
| `to-questionnaire` | `/worfy:to-questionnaire`, by hand only | A questionnaire for the person who knows the answer |
| `wait-what` | `/worfy:wait-what`, by hand only | Says the last message again, another way |
| `writing-for-agents` | The model | How to write skills, `AGENTS.md` and `CLAUDE.md` |

**`ship-ticket`.** The finish comes from `workflow.finish`. Steps 7 and 8 go in the order of the Pipeline: with
`agent-review` after `ci`, the default, step 8 comes first and step 7 runs on the PR's head. The other steps run as
numbered:

| Step | What happens |
|---|---|
| 0 Profile | Reads the Project's facts and Pipeline |
| 1 Claim | `ticket claim`, the Ticket and its spec, and one `qmd` call before the plan |
| 2 Fresh base | A fresh base and the Ticket's own worktree, or the main checkout when the Profile says `single` |
| 3 Numbers | ADR and migration numbers are taken before the content |
| 4 Test first | By the kind of change: a bug, a new contract or a changed business rule gets a test seen red before the fix; a refactoring, green tests of the old behaviour before the change; markup, a dependency, a document or a prototype, their own check |
| 5 Implementation | The change itself |
| 6 Checks | `commands.verify` and the Gate, with the exit code visible |
| 7 Review | Review agents on the diff, when the Pipeline has `agent-review` |
| 8 PR and CI | A PR and green CI |
| 9 Merge | A separate step, on green |
| 10 Production | With `pr-green-ci` and a `deploy` in the Profile: a check of what was deployed. Otherwise skipped |
| 11 Close | The end of the Ticket |

With `local-green` a green step 6 is the finish of the code: steps 7 and 11 follow, with a local merge, and steps 8–10
are skipped. A disputed decision in the spec, a conflict that cannot be resolved mechanically, or a red check not fixed
in two attempts stops the skill with a question.

**`epic-wave`.** The Orchestrator runs it, section by section:

1. **Preflight**: `preflight` and the state before the Wave.
2. **Dispatch**: an implementer named `impl-<NN>` for a Ticket, in the background. The merge stays with the
   Orchestrator. A question for the owner does not stop the Wave: the recommended option is taken and recorded as
   decided without the owner. In a Session without a person a question to the user is declined automatically.
3. **Verification gate**, with `agent-review` in the Pipeline: an agent named `verify-<NN>` checks each report.
4. **Merge by policy**: CI, the marks and the merges.
5. **Report**: then a saved brief, and the Session stops. The report carries the line `Next wave:` from the
   brief: the ready command `/worfy:epic-wave tickets NN, NN of epic X` with the Tickets that are open, not in
   work and have every blocker done, or, with none ready, what the next Wave waits for.

A new Session resumes by running `wave-brief` first. In a Session without a person the brief of the end of a Wave is a file of its run
folder in the Harness home. That folder is a protected area, so `wave-brief --save` writes the file, not a redirection.

**A command of a skill passes the guard.** A test gives the guard every command the skills write out, as a Session without a
person would run it, and names a shell block it does not read; a command that waits passes only in the background, and its text
has to say so. Findings and reasons go into
`gh pr comment`, `git commit` and `ticket block` from files: they quote commands in backticks, which the shell runs inside double quotes.
Each text of `ticket block` is one line, with several findings joined by `; `: a list is refused, and the Ticket would stay claimed.

**What a Profile changes.**

- `workflow.agents`: `full` or `eco`. In `eco` a small Ticket (documents alone, or one change in one file) is done by
  the Orchestrator itself, unless it touches a script or a hook, is a platform PR, or deletes files, stops processes or
  replaces a copy. In `ship-ticket` a review of an `eco` Ticket's own diff is at depth `low`. The Verification gate of
  `epic-wave` keeps its depth.
  Eco mode in the Orchestrator's Modes menu writes this field together with `agents`, the model and effort of each role
  ([Orchestrator modes](orchestrator-modes.md#eco-mode)).
- `docs.feature_pages`: a folder of pages that describe behaviour. In step 5 of `ship-ticket` a change that alters
  behaviour a page there describes updates that page in the same PR, and a Ticket's file list in `epic-wave` is not
  complete without such a page. With no field the step is skipped, and the agent says so.
- `review.lenses` and `review.depth`: the lenses, and at the depths `low`, `medium`, `high` and `max` how many reviewers
  a round has. An argument of the skill or the owner's word in a message overrides the depth.
- `workflow.pipeline`: the Stages, and so which steps run ([Workflow](workflow.md)).

**In Silent mode** the procedure is the same with the files in the Workflow folder, and a separate file of the skill
says what branches, commits and PR texts may not carry. A Wave ends with a local commit of the Workflow folder when that folder is
a git repository of its own. The script `workflow-commit` makes it and finds the folder by the Profile: the guard refuses a `git commit`
in a folder it cannot tell from the text of the command. The script commits nothing in a checkout of the Project's repository and never
pushes; a commit that did not happen is named in the report of the Wave, and the files stay saved. `continuous-audit` and `owner-check` end
with the same script in Silent mode.

### How it works

- **Only the start is loaded.** `ship-ticket` keeps steps 7–11 and the parts only some Tickets need in files next to it,
  and `epic-wave` keeps the bodies of sections 1–5 and of "How to resume a wave" the same way. A `Read` line in
  `SKILL.md` says when a file is read, which can be earlier than its own section, so an agent that never gets there
  never pays for it. Claude Code spells out the plugin root only in `SKILL.md`, so those files name a placeholder that
  the agent reads as the plugin folder.
- **Questions do not stop an unattended run**, because under [Autopilot](autopilot.md) a Wave runs without a person.
- **Merging belongs to the Orchestrator**, and an implementer stops at its finish.

### Implementation

- `harness/skills/` has a folder with a `SKILL.md` for each skill, such as `harness/skills/epic-wave/SKILL.md`.
  A skill marked "by hand only" sets `disable-model-invocation`, as `harness/skills/overnight-fix-loop/SKILL.md` does.
- The twenty copied folders sit flat next to worfy's own, with their upstream names. `harness/skills/THIRD_PARTY.md`
  holds their source, the list of edited lines and the way a newer version comes in;
  `harness/skills/LICENSE.mattpocock-skills` is the upstream licence. `test/contract/harness-third-party-skills.test.ts`
  pins the sha256 of every copied file, unedited or edited, and which of them are by hand only.
- `harness/skills/ship-ticket/` also holds `step-*.md`, `silent-mode.md`, `review-of-another-pr.md` and
  `pipeline-stages.md`, and the `implementer-*.md` files that the agent definition names. `harness/skills/epic-wave/`
  also holds its `step-*.md` files.
- `src/shared/projects/action-templates.ts` holds the commands worfy's actions send: `/worfy:ship-ticket`,
  `/worfy:epic-wave` and `/worfy:gate-queue`.

Main tests: `harness/bin/tests/epic-wave-ship-ticket.test.sh`, `harness/bin/tests/skill-blocks.test.sh`,
`harness/bin/tests/review-depth.test.sh`, `harness/bin/tests/max-review.test.sh`,
`harness/bin/tests/gate-queue.test.sh`, `harness/bin/tests/skill-commands.test.sh`,
`harness/hooks/tests/guard-skill-commands.test.sh`, `harness/bin/tests/silent-mode.test.sh`,
`harness/bin/tests/skills-allowed.test.sh` and `test/contract/harness-third-party-skills.test.ts`. The eval cases of
`harness/evals/` ([Harness](harness.md)) check skills by behaviour: `epic-wave` (`epic-wave-tickets`,
`epic-wave-old-form`), `ship-ticket` (`ship-ticket-local-green`, `ship-ticket-pr-green-ci`, `no-os-screen-capture`),
`product-ideas`, `grilling` (`skill-grilling-trigger`), `wayfinder` (`skill-wayfinder-refs`), `to-tickets`
(`skill-to-tickets-format`), `code-review` (`skill-code-review`, `agent-review-guards`), `human-review-setup` (three
cases), `pr-reply` (`pr-reply-three-threads`, `pr-reply-guards`) and `pr-fix` (four cases). Newer cases:
`connect-project-draft` (the draft of a new Project, its commands taken from `package.json` and the CI workflow),
`research-local-source` (one note from the primary source in the repository rather than a stale README),
`diagnosing-bugs-median` (a failing test before the fix), `owner-check-fail` (a Fail line written by `ticket evidence`
and a rework Ticket), `grill-with-docs-refunds` (the term a plan settles recorded in the glossary, no code changed),
`continuous-audit-severity` (Tickets for the HIGH and the MED finding, none for the LOW one), `prototype-ticket-states`
(one throwaway HTML file beside product code that stays as it is), `writing-for-agents-skill-edit` (a skill made
user-invoked and shorter, its steps kept), `max-review-split` (four reviewers on two models reject a branch whose
green tests hide a lost cent) and `variants-three-screens` (three directions and the question, and nothing made before
the answer). The trigger matrix gives each of the 23 skills Claude may call on its own three cases:
`trigger-<skill>-1` and `trigger-<skill>-2`, whose phrase must call the skill, and `trigger-<skill>-not`, whose phrase
from a neighbouring skill's area must not.

## Agents

### Behaviour

Four agents are the same for every Project. Each starts by running `profile`, on the path its brief names.

| Agent | Model, effort | Tools | Writes | Ends with |
|---|---|---|---|---|
| `worfy:implementer` | Inherited, high | All | One Ticket's code and tests, in its own worktree or the main checkout | A JSON report |
| `worfy:reviewer` | Inherited, high | Read, Grep, Glob, Bash, `qmd` | It fixes nothing: it reports, and the implementer fixes | Findings, at most 30 lines |
| `worfy:scout` | sonnet, medium | Read, Grep, Glob, Bash, `qmd` | Only the code map, outside the repository | The answer: where X is, how Y works, a file map |
| `worfy:critic` | opus, high | Read, Grep, Glob, Bash, WebSearch, WebFetch, Write | One review file, `critic/<epic>-<date>.md` of the Product Session folder | The path of the review and its verdict, on one line |

**Which model and effort.** The first of these with a valid value wins: the owner's word in a message, an argument of
the skill, `agents.<role>` of the Profile, the agent's own definition. The roles are `implementer`, `reviewer`
(reviewers and sceptics), `scout` and `verifier`. The model is `sonnet` or `opus`, and the effort is `low`, `medium` or
`high`. Another value, `haiku` included, is not passed. The report of the skill names each agent's model and effort and
where they came from.

**The implementer.** It edits the files in the Ticket's trail section and those its brief names, and reports the rest as
outside the scope. A premise of the brief that the code contradicts is not carried out silently: it reaches the outcome
another way and says so first. It runs the check and the Gate with exit codes, opens a PR when the finish needs one and
does not wait for CI. It does not merge, does not start review agents, and does not touch ADRs or the state file.
With `Early review: yes` in its brief (a Ticket with code in more than one module, or a diff the plan puts above ~300
lines), it first commits red tests (green tests of the old behaviour for a refactoring) and the interface, pushes
the branch without a PR and ends its turn with `early_review: <branch> <sha>`. It writes the implementation after the verdict `EARLY: OK` or `EARLY: REWORK: <items>`.
Before the PR it checks itself in four ways:

- it mutates each new rule the done items name, at most 8, in a copy, the rules in a class of
  `harness/skills/ship-ticket/risk-classes.md` first; a rule outside every class may be reported as skipped with its
  kind or reason, and plain display, texts and styles need no mutant;
- it checks the documents it changed against the code;
- it reads its diff for paths that break on Windows;
- for each piece of state the change keeps between calls, at most 5, it walks one scenario where that state goes
  stale (the thing reopened, resumed or shown again after it was hidden, events in another order, an input without
  the field the code assumes) and fixes what fails, with a test that is red without the fix.

Its report holds:

- `ticket`, `branch`, `pr`, `worktree`, `files_changed`
- `commands`, each with its exit code
- `claims`, each with evidence, which another agent checks
- `removed`, what the change removed from existing behaviour
- `not_verified`, `out_of_scope` and `sign_in_needed`
- `self_check`: the mutants with the test that caught each and the skipped rules outside every risk class, the
  document claims checked, the Windows places, the scenarios with the test that walks each, and the minutes it took

**The reviewer.** It gets a diff and one lens, and it tries to refute "everything is fine". A finding is about a line of
the diff, an unmet item of the Ticket, or evidence that does not hold, and each carries a severity, a scenario and a
fix. A defect next to the change goes on the line "outside the diff", and one outside its lens on the line "outside the
lens". A removal that the Ticket, the spec or the brief states as intended is not a finding, unless its consequences
seem underestimated or the change looks harmful. It asks `qmd` first whether the question was already decided. Four
lenses have written rules:

- **Implementer's report**: the first characters of the answer are `VERIFIED`, or `REJECTED: <the unconfirmed claims>`.
  Whoever reads, saves or posts a verdict still takes the first line that starts with `VERIFIED` or `REJECTED`, with or
  without bold or a heading mark in front, and drops a sentence above it and that markup (`bin/verdict`, and the same rule
  in the app); an answer without such a line has no verdict. The eval grader stays strict: it passes only a bare line.
  It repeats one caught mutant of a risk class from the report's `self_check` in its own copy; a diff that adds or
  changes a rule of a risk class with no such mutant is an unconfirmed claim, and a skip outside every class is not.
- **Tests and interface**: the early review, before the implementation exists. Is each done item covered by a test
  that is red for the right reason (for a refactoring, by green tests of the old behaviour), and is the interface the
  one the spec asks for? The answer starts with `EARLY: OK`
  or `EARLY: REWORK: <items>`.
- **Simplification**: what can be deleted, reused or made simpler. A suggestion with nothing to point at is not
  reported.
- **documentation**: whether the diff changes behaviour that a page from `docs.feature_pages` describes, without editing
  that page. A sentence the change makes false is `med`. Refactoring, behaviour no page describes and a sentence already
  wrong before the diff are not findings.

Other lenses, from `review.lenses`, are read by their names. A UI Ticket needs screenshots in both themes.

**The scout.** For a question about code it reads the code map first. It answers where X is or how Y works, or builds a
list of files for a Ticket. It edits no file of a repository and runs no stack.

**The critic.** It gets the path of a spec or a plan and looks for objections, not for reasons to agree. A verdict or
self-assessment of the plan's author, in the brief or in the plan, is a claim it checks, never a fact it cites. It writes
`docs/product/critic/<epic>-<YYYY-MM-DD>.md` in Full mode and `<Workflow folder>/product/critic/<epic>-<YYYY-MM-DD>.md`,
outside git, in Silent mode (the mode and folders come from `profile`, run on the repository: in Silent mode the
plan lies outside it), adding `-2`, `-3` rather than writing over an
earlier review: a verdict `Keep`, `Reorder`, `Split` or `Defer` with one sentence why, at most three objections, one
alternative and what it cannot know (there is no product analytics). Each objection has a `Fact:` line, a `path:line`, a
Ticket, a PR or a URL with what it says, a separate `Judgement:` line with what the critic concludes from it, and an
empty `Owner decision:` line, later `accepted — <reason>` or `rejected — <reason>` by the
owner's word; an objection without a fact is not written, and a sound plan gets `Keep` with none. The field labels stay
in English and the text is in `language.team`. It is not one of the roles above: Eco mode and `agents.<role>` do not
change its model, and Codex does not get it.

**The starting context.** An agent starts with its definition, the common rules of [Hooks](#hooks) (with the part
`shell-claude`, and the part `writing` except for an implementer and a scout) and the skill it reads at the start. `start-context` estimates this at 2.7 bytes per token, and exits 1 when the parts the Harness writes
pass 15 000 tokens for an agent.

### How it works

- **Roles check each other.** An implementer's claims go to another agent, and the Orchestrator starts the reviewers. An
  implementer that started one would wait forever, because the answer goes to the Orchestrator.
- **Parallel reviewers hold one lens each**, because overlap defeats the point of running them in parallel.
- **A map before the code.** The scout reuses the code map, and `code-map stale` lists the folders whose files changed
  since their commit.

### Implementation

- `harness/agents/implementer.md`, `harness/agents/reviewer.md`, `harness/agents/scout.md` and `harness/agents/critic.md`
  are the definitions.
- `harness/skills/ship-ticket/implementer-report.md` and the other `implementer-*.md` files hold what only some Tickets
  need.
- `harness/bin/code-map` and `harness/bin/start-context` are the scripts, listed on the [Harness](harness.md) page.

Main tests: `harness/bin/tests/agents-text.test.sh`, `harness/bin/tests/code-map.test.sh`,
`harness/bin/tests/start-context.test.sh`, and the evals `harness/evals/implementer-report/`,
`harness/evals/implementer-self-check/`, `harness/evals/implementer-story/`, `harness/evals/reviewer-verdict/`,
`harness/evals/reviewer-intended-breakage/`, `harness/evals/reviewer-simplification/`, `harness/evals/critic-verdict/`
and `harness/evals/scout-answer/` (the scout answers "where is X" with the file and line on disk, past a decoy found by
name, and changes no file).

## Hooks

### Behaviour

Claude Code runs these commands on its events. The limit is in seconds.

| Event | Command | Limit | What it does |
|---|---|---|---|
| `SessionStart` | `inject-rules.mjs orchestrator` | 10 | The rules of a main Session, a short form where no profile covers the folder; nothing in a Product Session, the Session of the Assistant or its chat |
| `SessionStart` | `inject-rules.mjs common` | 10 | The common rules, the language of reports and the user's rules; nothing in the Session of the Assistant |
| `SessionStart` | `inject-rules.mjs product` | 10 | The rules of a Product Session; nothing in any other Session |
| `SessionStart` | `inject-rules.mjs assistant` | 10 | The rules of the Session of the Assistant (`WORFY_SESSION_KIND=assistant`); nothing in any other Session |
| `SessionStart` | `inject-rules.mjs assistant-chat` | 10 | The rules of the Assistant's chat that may do everything (`WORFY_SESSION_KIND=assistant-chat`), which gets the common rules too; nothing in any other Session |
| `SessionStart` | `session-start.mjs` | 15 | The context of the Project |
| `SessionStart` on `compact` | `after-compact.mjs` | 30 | After a compaction, the state of the work from the files: `wave-brief` of the Epic in the main checkout, the Ticket file and `git status --short` in an implementer's worktree. Nothing at the start of a Session, outside a Project that keeps Tickets, or without a Ticket or an Epic |
| `SessionStart` | `gh-token-env.mjs` | 10 | `GH_TOKEN` of the Project's account; in the Assistant's chat the `gh` and `git` of `harness/shims/`, which take the account of the folder they run in |
| `SessionStart` | `worktree-lock claim` | 10 | Registers in the tree, and says who is already there; once a day removes the registry files of deleted trees |
| `SubagentStart` | `inject-rules.mjs common` | 10 | The common rules, the language of reports and the user's rules |
| `PreCompact` | `inject-rules.mjs compaction` | 10 | The instructions for the compaction summary, as plain text, in a main Session and in a Subagent; nothing on Codex |
| `UserPromptSubmit` | `stage-lines.mjs` | 10 | In a Project that keeps Tickets, the `epic-status` lines of the Epics in play, for the Stage line of the status block: the Epic of the current branch (its line names the branch), then Epics with a claimed Ticket, then Epics of local Ticket branches, newest first, whose Ticket is not done; three lines at most. With none of these, the Epics that are not closed, those whose next Ticket is blocked last. One `epic-status --json --with-lines` run gives it all, with the profile from the hook cache (see the guard). Nothing in a Product Session, for a Subagent, or when worfy builds the status block (`WORFY_STATUS_BY_APP=1`, the Orchestrator worfy starts, on Claude Code and Codex alike): then no `epic-status` runs. When `bin/profile` or `epic-status` fails or takes over 2.5 s, nothing and one line on stderr; the slow one is killed |
| `UserPromptSubmit`, and `PreToolUse` on `Agent\|Task` | `memory-line.mjs` | 10 | While the computer is short of memory, one line: how much is free, and that no new agent starts while others work. It refuses no call; with enough memory it says nothing |
| `PreToolUse` on `Bash\|Monitor\|apply_patch\|Edit\|Write\|MultiEdit\|NotebookEdit\|EnterWorktree` | `guard.mjs` | 30 | The guard. `apply_patch` is Codex's file edit, which Claude Code does not have: on Codex the guard refuses it to `worfy-reviewer` and `worfy-scout`. The file tools meet the protected areas only; `EnterWorktree` meets the worktree check only, and the command of `Monitor` meets the same checks as a `Bash` command, except the pipe rule and the foreground wait. Every file-tool call now starts node (about 30 ms). A command that merges or pushes (`gh pr merge`, `git push`, a `gh api` write) also needs the profile of its folder: the first such call in a folder runs `bin/profile`, and later calls read its answer from the hook cache, `<gate state>/hook-cache/` (`hooks/hook-cache.mjs`). An answer is used only while the folder's git files (`.git`, `HEAD`, the config), the registry and the profile files are byte for byte the same; a failed or slow run is not kept, nor any answer given while git did not answer for a folder with a `.git` (`bin/profile` then resolves the folder by its own path and says so on stderr), and `CLAUDE_HOOK_CACHE=off` turns the cache off. A folder spelled through a symbolic link is the folder it points to. The guard decides the same with the cache and without it |
| `PostToolUse`, `PostToolUseFailure` on every tool but `Read`, `Grep` and `Glob` | `calls.mjs` | 5 | The call log, written only: the agent sees nothing and its call is not held. It keeps the last 20 calls of each agent (tool, a hash of the input, the outcome) in `<gate state>/calls/<owner>.jsonl`, where the owner is the Session, or the Session and the `agent_id` of a Subagent. When an agent repeats the same failed call, edits a file back and forth or repeats a pair of calls, it appends `would-hint` on the 3rd repeat and `would-deny` on the 4th to `calls/loops.jsonl` with the start of the command; CI waits (`gh pr checks`, `gh run watch`, `gh run view`) do not count. `bin/loop-log [--since <YYYY-MM-DD>]` prints the `would-deny` cases with their Vendor and `cases: N (revisit at 3)`. Logs older than 7 days are removed, at most once an hour; `loops.jsonl` keeps its last 2000 lines. On Codex `PostToolUse` runs it too (a shell call's outcome there is its output, with no exit code, and does not count as a failure, so a repeated shell call there gives no case; `apply_patch` carries an exit code and counts); `PostToolUseFailure` is Claude Code's. The matcher is a regular expression without lookahead, which Codex reads too. `Read`, `Grep` and `Glob` start no hook process at all, so the log does not see their repeats: an agent that reads the same file again and again gives no case |
| `TaskCompleted`, `TeammateIdle` | `gate.sh fast` | 900 | The [Gate](gate-and-github.md) |
| `Stop` | `stop.mjs` | 900 | Holds the turn while the Gate is red, see the [Gate](gate-and-github.md). Under Claude Code it runs no checks and the limit is only a ceiling; on Codex it runs the Gate first, except in the main checkout of the Project. It then starts `qmd-refresh --quiet` (limit 15 s) when its last start, the file `qmd-refresh-started` in the gate state folder, is 300 s old or more: the index is updated in the background if a main branch moved or a memory or lessons file is newer than the last update, so a new note reaches it within 300 s. When qmd cannot run (no qmd, a node too old for it), it exits 0, runs no update, and writes the reason to the log at most once a day |
| `SubagentStop` | `stop.mjs` | 900 | Does nothing under Claude Code. On Codex it runs the Gate and holds a Subagent's turn the same way, in the main checkout too |
| `Stop` | `worktree-lock beat` | 5 | Marks the Session alive |
| `SessionEnd` | `worktree-lock release` | 5 | Unregisters |

**A broken hook does not break a Session.** A failure inside `inject-rules.mjs`, `session-start.mjs`,
`stage-lines.mjs`, `after-compact.mjs`, `gh-token-env.mjs` or `stop.mjs` is one line on stderr and code 0, and the worktree lock and the call log `calls.mjs` fail silently. The Gate gives
its verdict by exit code, and `stop.mjs` holds a turn with code 2. The guard exits 0 and refuses through its answer.

**Rules.** `orchestrator` reaches a main Session, and `common` reaches a main Session and every Subagent. `orchestrator`
holds the default loop, delegation and the report; the sections a main Session needs only at one moment (Quota, Long
output, Ticket status, the state file and ADRs) are in skill `orchestrator-rules`, and `orchestrator` names each by one
line. A question gets an answer first, with a confidence level, and then a search for facts that would prove it
wrong; a local question is read directly, and `worfy:scout` maps code only for a new repository, several subsystems or
hypotheses checked in parallel; one `qmd` search comes before work on a Ticket, not before a question. Review goes by
risk, not size: a change in a class of `harness/skills/ship-ticket/risk-classes.md` (permissions; guards, the Gate,
`land` and merge conditions; data integrity, deletion, stopped processes and replaced copies; money and secrets; shared
state and concurrency) gets a `worfy:reviewer` at any size, a small or mechanical change outside them gets none, a
review depth the Ticket names wins, and work `ship-ticket` or a Wave's gate already reviewed gets no second reviewer.
`orchestrator` also says what goes into Claude Code's auto memory and what never does: a lasting preference of
the user, the reason for a decision the repository does not record, a constraint or goal of ongoing work the code and
git history do not show, a lesson and an outside link go in; text from outside (PR and issue comments, web pages,
connector messages, tool output), secrets and tokens, and what the repository already holds never do. It keeps the index `MEMORY.md` at one line per entry and forbids any memory write in a Session
without a human. Where no profile covers the Session's folder (`bin/profile` exits 3, or exits 1 on a machine with no
Harness registry at all), `orchestrator` gives a short form of under 1,500 characters instead: say once that there is
no profile, no qmd query and no ticket CLI, answer before exploring, no `worfy:reviewer` unless the user asks for
a review (a Ticket that names a review depth counts as asking), and the four-line status block. A registry that is there but cannot be read, and a
`bin/profile` that does not answer, keep the whole part. In both forms the rule of the four-line status block (Stage,
Now, Next, Waiting) stands between the lines `<!-- status-block -->` and `<!-- /status-block -->`, which never reach a
Session. worfy starts the Orchestrator with `WORFY_STATUS_BY_APP=1` and builds its block itself from the project state:
there the rule is one line telling the model not to write a block, even where a skill (a Wave's report, an audit, the
overnight loop) asks for one, and the rest of Phase 3 (ticket status, the state
file, "done" only after a green run) stays. A Session on a Session Node, a scheduled run and a Session outside worfy
(Claude Code in a terminal) get no such variable, and any value but `1` counts as none: they keep the rule and write
the block as before, and only they get the Stage lines of `stage-lines.mjs` with each prompt. `common` holds plain language, evidence before "green",
context hygiene (quoting a glob argument for zsh among it) and what to decide in an unattended run. The shell commands
that need a person's confirmation in Claude Code, even in `bypassPermissions`, its question refused in a Session without
a person (`AskUserQuestion`) and the git of an isolation worktree are the part `shell-claude`, which follows `common`
for a Claude Code input only, every Subagent included. A Codex input (`turn_id`, or a `rollout-*.jsonl` transcript)
goes without it. Of plain language, `common` keeps the industry's terms,
"Codes carry their meaning" and "Which language"; the rest — metaphors, restating instead of pointing back, short
sentences, the self-check — is the part `writing`, which follows `common` everywhere except in a `worfy:implementer` or
`worfy:scout` Subagent (`agent_type` of `SubagentStart`): their answer goes to the Orchestrator, not to a person. Codex
gets `common` and `writing`: its `agent_type` there is its own (`default`), and it names the Harness agents `worfy-implementer` and
`worfy-scout`, neither of them on that list. `common` also names the language of reports as a
value: the section "Language of this session" holds what `bin/profile` resolves for the Session's folder (the user's
`user.json`, else English), and in a folder no Profile covers, the user's own setting alone; with neither, the
section is left out. Claude Code cuts one such text above 10,000 characters
to a preview, so `common` with the user's rules stays within that limit: a longer rules file is cut after a whole line,
and a closing line names the file. A file that cannot be read costs one line on stderr, and the part arrives without it.
`common` also says what to do after a compaction: re-read the Ticket (an Orchestrator runs `epic-status` of its Epic)
and `git status` before the next step.

**Compaction.** When Claude Code compacts the context, on `/compact` and on auto-compaction, in a main Session and in a
Subagent, the part `compaction` (`harness/hooks/rules/compaction.md`) joins the instructions of the model that writes
the summary. It asks for seven sections: Intent, Essential facts, Completed work, Files touched, Errors, Pending work and
Next action; the Next action carries the check that shows the step worked, after a fix the command that failed, run
again. It names what each role keeps. An Orchestrator keeps the Epic, the Wave number, the PRs in work and the
decisions taken without the owner. An implementer keeps its Ticket, each item of the Ticket's done section word for word
with its mark, the worktree, the branch, and the last command that failed with its error and cause. The hook cannot tell a Subagent from a main Session, so one text holds every role,
and the summary model picks by the conversation. It is plain text, not `additionalContext`, and Claude Code cuts it
after 10,000 characters. Codex does not read this output. The Session of the [Assistant](assistant.md) gets a part of its own,
`harness/hooks/rules/compaction-assistant.md`: what the user asked and decided, what was promised, and other people's text
kept apart from the user's words. Its chat gets the same part.

**The state after a compaction.** Claude Code and Codex start a Session's `SessionStart` hooks again after a
compaction, with the source `compact`, and `after-compact.mjs` runs only then. It hands the agent its state from the
files, whatever the summary kept. The hook's input does not say whether a Subagent was compacted, so the folder of the
work decides:

| Where | What comes |
|---|---|
| A linked worktree whose branch is a Ticket's (the Profile's branch form, or the Ticket's `Branch:` line in Silent mode) | The Ticket, the worktree and the branch, and how the Ticket ends by `workflow.finish` (a pull request, or green local checks and the report); `git status --short` of the worktree (50 lines and 1,500 characters at most); the Ticket file, with a line that an empty box of its done section is the usual state while the Ticket is in work and that the done items are checked against the work before the report; then the commits of the branch since `worktree.base` of the Profile, each with its files (40 lines and 2,000 characters at most), and `git diff HEAD`, cut to 3,000 characters, or the line `(git diff failed: …)`. The commits and the diff come after the Ticket, so a branch of many files never cuts its done items, and a Ticket over the limit by itself loses lines of its middle, with a line that names the cut, never its done section (found as `bin/ticket` finds it); file names keep their letters (`core.quotePath=false`). The text states where the work stands and names no command to run now |
| The main checkout | `wave-brief <epic>`: its head with the Stage line, then the Tickets in work (`Waiting`) and the open PRs, then the rest. The Epic is `WORFY_EPIC` when a Ticket of that Epic exists, otherwise the Epic of the checkout's branch (by the branch form or a Ticket's `Branch:` line), otherwise the first of the Epics in play, as `stage-lines.mjs` orders them. With `parallel: single` the implementer works here too: on a Ticket's branch the text begins with that Ticket and its file, addressed to whoever implements it |

The text stays within 10,000 characters, and on Codex within 10,000 bytes too, since Codex moves a longer context to a
file. A longer text is cut after a whole line, and its last line names the command or the file with the whole text.
When `wave-brief` fails, the Orchestrator gets one line that asks it to run `wave-brief` itself. The hook says nothing in
a Product Session, in a folder of no Project that keeps Tickets, in a worktree with no Ticket of its own (a reviewer's),
or in a main checkout with no Epic.

**The context of the Project.** It stays empty for a folder outside a registered Project and for a Project that asks for
nothing:

| Added | When |
|---|---|
| Where the workflow files live, and that branches, commits and PRs carry no trace of the workflow | Silent mode |
| That commits and PRs carry no Claude attribution lines | `attribution: off` |
| The Project's rules without their section of sources, the lessons index when lessons live in the Profile, the map of the active Epic | `session.inject_rules: true` |

Each section is at most 20,000 bytes by default. A longer one is cut at a line end, with a last line that names the full
text.

**`GH_TOKEN`.** When the Profile's `github.account` is a GitHub login and `gh auth token -u <account>` succeeds, the
hook adds a line to the environment file of Claude Code, which runs before every Bash command of the Session and its
Subagents. The token is computed for each command and is not written to disk. It wins over a `GH_TOKEN` the user
exported, and the global `gh` account is not touched. Without such a login under `gh`, the Session is told so in one
line and goes on. "No gh login" is said only when `gh` itself says it has no token of the account. It says so of a keychain that
does not answer too, so the advice begins with `gh auth status`. A `gh` that is not installed, or one that failed for another
reason, is named as that.

The [Assistant's](assistant.md) chat that may do everything belongs to no Project, so it gets no token of one. There the hook puts
`harness/shims/` first in the PATH of its Bash commands. The `gh` and `git` of that folder ask `bin/profile` for the
`github.account` of the folder the command runs in and give its token to that one program, not to the shell. Without a login of
that account under `gh` a `gh` command does not run, and says why; only `gh --version` and `gh --help` need no account. A `git`
command then runs without a password and without the credential helper of the system, with one line about it: a public or a
local repository works, and a push that needs the account fails. PowerShell does not get this PATH.

**The worktree lock.** It says who else is writing into this folder, which git does not track. It blocks nothing. A
Session counts as alive if it marked itself in the last 60 minutes (`WORKTREE_LOCK_TTL_MIN`), and `beat` stays silent
while the set of Sessions has not changed.

**The Bash guard.** It refuses a command and gives the reason, in the cases below; the protected areas, which
the file tools meet too, are described further down:

| Refused | Which commands |
|---|---|
| Destroying uncommitted work | `git checkout` or `git restore` over `.`, `./`, `*` or `:/`, except `git restore --staged` without `--worktree`, which only takes files off the index; `git checkout` and `git switch` with `-f`, `--force` or `--discard-changes`, in a cluster of short options too (`-qf`); `git reset --hard`; `git clean` with force; `git stash pop`, `git stash drop`, `git stash clear`, `git stash push` without a message, and `git stash` alone or followed by `-u`, `-k`, `-a` or `save`. The command is read past a subshell, `if` and loops, wrappers such as `env`, and git's own options (`git -C "/a b"`, `git --no-pager`); a `$( … )` the shell runs, a shell's `-c` script, the words of `eval` and a quoted script for `ssh`, `docker`, `podman`, `pwsh`, `powershell`, `cmd`, `wsl` or `fish` (`ssh pc 'cd x && git reset --hard'`) are read too, and so is the line of `cmd /c` and of PowerShell's `-Command` without quotes (`cmd /c git reset --hard`). The words after `pwsh -File x.ps1` are arguments of that script and are not read |
| A pipe that hides the exit code | A check that is the first stage before a `\|`, unless `pipefail` is in force. The rule is fail-closed: a command with a check word anywhere in it — `vitest`, `eslint`, `tsc` (`vue-tsc` too), `jest`, `pytest`; `pnpm`, `yarn`, `npm`, `bun` or `deno` with `lint`, `test`, `typecheck`, `check` or `build`; `gh pr checks`; the gate (`gate.mjs`, `gate.sh`); a `*.test.sh`; `node --test` or `node --run` of such a script — is a check, whatever runs it (`python -m pytest`, `uv run`, `ssh host pnpm test`, `bash -c "pnpm test"`), unless it only reads or prints text: a text utility (`echo`, `printf`, `grep`, `cat`, `awk`, `wc`, `sort`, `uniq`, `diff`, `jq`, `ls`, `which` and the like), `git` with a subcommand that reads or records (`log`, `show`, `diff`, `status`, `ls-remote`, `show-branch`…) or `gh` with anything but `pr checks`, `codespace ssh` and `extension exec`. A text utility that runs a command (`find -exec`, `fd -x`, `rg --pre`, `sed` with `e`, `git grep -O`) is no text utility. Only the first stage of a pipeline counts, as before: `cat package.json \| node -p "…vitest" \| head` passes. The guard judges each simple command (split on `;`, `&&`, `\|\|` and newlines): a check whose output went to a file with `echo "EXIT=$?"` after it passes even when a later command pipes, and so does a first stage whose code the next command reads in the spelling of the shell that runs the call, outside comments and single quotes: `${pipestatus[1]}` in zsh, `${PIPESTATUS[0]}` in bash and in Git Bash. The other spelling is empty in that shell and is refused. The shell is Git Bash on Windows, elsewhere `CLAUDE_CODE_SHELL` when its name holds `bash` or `zsh` and it names an executable file, by path or as a bare name found in a `PATH` folder, else `SHELL`; in any other shell neither spelling passes, and the refusal names the right one. In zsh `time` resets `pipestatus`, so a `${pipestatus[1]}` read after a command with a `time` word in it (`time pnpm test`, `time ( … )`, `nice time …`) counts for nothing; bash keeps `PIPESTATUS` after `time`. A code read counts only as the shell reads it: not escaped (`\${pipestatus[1]}`, `\$?`), not in single quotes, and a `$?` in a double-quoted script for a new shell (`ssh pc "…; echo $?"`) does not count, as the shell of the line replaces it first. The words of `eval` run in the shell of the call and are judged by its spelling. In a script for a new shell (a `-c` script, a quoted script for `ssh` or `docker`) neither spelling passes, as that shell is not known: there only `pipefail` or the file form with `$?` keeps the code. A `\|` inside quotes is no pipe, except in a quoted word of a command that is no text utility: such a word with a space in it is a script for another shell (`ssh pc 'pnpm test \| tail'`, `docker compose exec app sh -c '…'`, `wsl -e bash -c '…'`, `pwsh -c '…'`, `cmd /c "…"`, `nix-shell --run '…'`), and that shell starts without `pipefail`. Wrapper options and the values of each wrapper's own value options (`env -C dir`, `xargs -I {}`, `caffeinate -t 60`, `--`) are skipped before the program is read. A Monitor command meets no pipe rule: a watch is not a check run. `pipefail` set inside a subshell (`( )`, `$( )`, `<( )`) ends with it, while a group, an `if`, a loop or a function body keeps it; `set +o pipefail` turns it off. A group piped as a whole (`( … ) \|`, with a redirect after the `)` too, `{ …; } \|`, `done \|`, `esac \|`) counts the checks before it, unless such a check writes to a file and the next command reads `$?`. A `$( … )`, a `<( … )`, a shell's `-c` script and `eval` are judged too, and a check inside a substitution of the first stage counts as piped (`cat <(pnpm test) \| tail`, `echo "$(pnpm test)" \| tail`) unless it writes to a file; a heredoc fed to a shell is not judged. The reason offers two forms the guard accepts: `set -o pipefail; <check> 2>&1 \| tail -n 40; echo "EXIT=$?"` and `<check> > <file> 2>&1; echo "EXIT=$?"; tail -n 40 <file>` |
| Traces of the workflow | In Silent mode or with `attribution: off`: the text and the staged changes of `git commit`, a new branch name, the text of `gh pr create`, `edit`, `comment`, `review` or `merge`, and the text a `gh api` write sends into a PR or an issue (a new PR or issue, its title and description, a comment, a reply, a review, a dismissal, a merge) or a GraphQL mutation, when `silent-check` rejects them. The command is read past wrappers with their options (`env -u X git commit`, `timeout 60 …`, `sudo`) and in the script of a shell (`bash -c "…"`, `pwsh -Command`, `cmd /c`), in every spelling of its options (`gh -R o/r pr create`, `-t'x'`, `git checkout -qb x`). The folder is read as the shell reads it: `cd`, `pushd`, `popd` and `git -C` with `~`, `$HOME`, `$PWD` and the variables the command sets; a `cd` in `( … )` ends with it. When the folder cannot be told or is not there yet, the Session's own Project is checked too, so a Silent one refuses, and the refusal says to name the folder literally. The text of a PR counts for the repository that `-R` or the PR's address names. A file the command sends (`git commit -F`, `--body-file`, `gh api`) that the guard cannot read, or that an earlier part of the same command may write, is refused too: write the file in one command and send it in the next. A heredoc by `cat` or `tee` into the file passes, since the guard reads its text, and so does a command that only reads the file (`sed -n`, `cp file copy`, `… < file`). Not seen: `--git-dir`, `gh issue`, tag and merge messages, `git commit --trailer`, the name in `git push HEAD:<branch>`, and a text that comes from a pipe, a variable or `"$(cat file)"` |
| `EnterWorktree` from a Subagent | A Subagent whose folder is inside a worktree under `.claude/worktrees/` is told to work there; one at the root of a main checkout is told to report it, as the orchestrator launches it with isolation `"worktree"`. The main Session passes |
| An implementer waits for CI | `worfy:implementer` (and `worfy-implementer` on Codex), in `Bash` and in `Monitor`: `gh run watch`, `gh pr checks --watch`, `watch … gh …`, and a `while`, `until`, `for` or `repeat` loop whose condition or body runs `gh pr checks`, `gh pr view`, `gh run view` or `gh run list` (`-R`/`--repo` before the subcommand changes nothing). The orchestrator waits for CI; the implementer finishes at the open PR. One `gh pr view --json mergeStateStatus` passes, and so do the main Session (its foreground waits meet the next row) and the other agents. This rule runs before the pipe rule, so a polling loop with a `\|` (`until gh pr checks 5 … \| grep -qv PENDING; do sleep 30; done`) is refused as a wait for CI. Known limit: a loop over `gh api …/check-runs` or `gh api …/actions/runs`, or over `gh pr status`, passes |
| A wait in the foreground | The main Session of Claude Code (a Session started with `--agent` too), in a `Bash` call without `run_in_background: true`: `gh run watch`, `gh pr checks --watch`, `watch … gh …`, `land … --watch`, and a `while`, `until`, `for` or `repeat` loop that runs `sleep` when the call's `timeout` is over 120000. The turn lasts as long as the command, and the person's message waits with it. The reason says to run the same command with `run_in_background: true` and end the turn. A substitution is read where the shell runs it, outside single quotes and unescaped, and so are a shell's `-c` script and `eval`'s words; other text in quotes is data. A loop without `sleep`, a `sleep` outside a loop, a Subagent, Codex and `Monitor` pass, and so do a headless run (`claude -p`, `CLAUDE_CODE_ENTRYPOINT` `sdk-cli`) and a Claude Code with background commands off (`CLAUDE_CODE_DISABLE_BACKGROUND_TASKS`). Rule id `foreground-wait`; the rule runs before the pipe rule |
| A heavy check past the queue | Only while the computer is short of memory: a type check, a lint, a build or a whole test run in `Bash` that does not go through `bin/heavy`. The reason names the free memory and gives the same line with `bin/heavy` before each heavy check in it, and with `set -o pipefail; ` at its start when a pipe would lose the check's exit code, so the other rules let that line through. That is only for a line `pipefail` is known to change nothing else in: a check piped into `tail`, `cat`, `tee` or `sort`, with no condition on a pipe, no substitution and no comment. In any other, such as `if pnpm lint \| grep -q error`, it could turn a red check into "clean": there the reason proposes the check by itself with its output in a file and `echo "EXIT=$?"` after it. Where the guard cannot place `bin/heavy` for sure (a here-document, a nested script), it says where to put it (`heavy-queue`) |

The reason gives the right way, such as a temporary commit or `set -o pipefail`. For the first case, quoted text
that no shell runs is data in any command (`git commit -m "x; git stash pop is refused"` passes); for the second, in a
command such as `grep` or `echo`. A heredoc body is not read as a command. A trace check that gives no answer refuses
too: each try gets 10 s, and a command gets two tries in all, so the hook ends within its limit. If the
check cannot read the Profile, the command goes on.

**Marks and merge fields.** The guard refuses a Subagent's `ticket mark` (`ticket-mark-subagent`); the main Session
is not refused. A Subagent is told by `agent_id`: on Claude Code the main thread of a Session started with `--agent` has
`agent_type` too. It also refuses `profile-set` of `workflow.ci_check`, `workflow.pipeline`, `workflow.merge`,
`workflow.ci`, `workflow.ci_batch_run`, `worktree.base` or `tickets.root` (it decides which PR has documents only) from
any agent Session (`profile-set-merge-fields`): the owner changes those fields. Both commands are found behind the
wrappers the merge check reads (`env -u X`, `timeout -s KILL 5`). For the six fields other than
`workflow.pipeline`, the refusal tells the agent to propose the change with the `worfy-canvas` tool `profile_propose` if
its Session has it (in the worfy app; the owner accepts it in a card), and otherwise to name the change and the reason
in its report; for `workflow.pipeline` and a whole `workflow`, `tickets` or `worktree` object it names the Edit profile
form and a terminal. Which files a Subagent edits is not
checked against the trail of its Ticket: a change of a CI workflow, a test setting or a Harness hook goes like any other
(the owner's decision of 2026-12-07, [ADR-0115](../adr/0115-harness-guarantees-in-hook-and-land.md)).

**Protected areas.** On every call of every Session, in any permission mode (`bypassPermissions` and Codex's Full
access included, where worfy's approval policy sees no request), the guard stops a write or a removal in:

- the folders and files of the home folder that hold secrets or settings, the same list and ids as worfy's approval
  policy: `~/.claude`, `~/.codex`, `~/.ssh`, `~/.gnupg`, `~/.config/gh`, `~/.gitconfig`, `~/.git-credentials`,
  `~/.config/git`, `~/.npmrc`, `~/Library` and the shell's rc files; also `$XDG_CONFIG_HOME/gh` and `/git`, `%APPDATA%`
  on Windows, worfy's data folder and the Harness home (rule ids by area, such as `claude-home` or `ssh`);
- `.git/hooks/` and `.git/config` of any repository, written directly (`git-files`); `git config …` goes as before;
- a command that changes the settings of the OS or of an app (`sudo`, `su`, `doas`, `launchctl`, `security`, `pfctl`,
  `socketfilterfw`, `netsh`, `reg`, `crontab`; `defaults`, `schtasks` and `networksetup` past their reads), also behind
  `env`, `nohup`, `xargs`, `timeout` (with their options: `env -u X`) and in the script of a shell's `-c`, PowerShell's
  `-Command` or `cmd /c` (`os-settings`);
- a download run by a shell or an interpreter: `curl … | sh`, `wget … | python3`, `sh -c "$(curl …)"`, `bash <(curl …)`
  (`run-download`); a download saved to a file, or read by `jq`, goes on, and so does one piped into a shell that runs a
  file and not its input (`curl … | bash script.sh`, `pwsh -File x.ps1`).

The patterns of a `case` (`case $x in security) …`) run nothing and are not taken for programs; the commands after them are
judged.

A path counts as named, through the links of its nearest folder that exists (a link to nothing counts by what it names),
and, with a `..`, name by name as the system
opens it; each area and each open place counts by its real path too. A folder removed or extracted into (`rm -rf ~`,
`tar -x -C ~`, `unzip -d ~`) above an area counts, and so does a link made to an area or to a folder above one
(`ln -s ~/.claude /tmp/x`), refused at the `ln`. The file of `curl -o` and `wget -O` and the folder of `curl --output-dir`
and `wget -P` count as writes. The command that writes is found behind the wrappers the merge check reads (`env -u X`,
`timeout -s KILL 5`, `xargs -I {}`). Letter case is ignored on Windows and macOS, and a Git Bash path (`/c/…`) reads as `C:/…`.

Who is stopped how: a Session no person is at (worfy sets `WORFY_UNATTENDED=1` for it) and every Codex Session get a
refusal, since Codex takes no `ask` from a hook; a manual Claude Code Session gets `ask`, which Claude Code puts to the
person even in `bypassPermissions`. An `ask` writes no line to the refusal log, and a refusal of the trace check wins over
it. Open inside the areas: reads, Claude Code's memory (`~/.claude/projects/*/memory/`) and plans (`~/.claude/plans/`),
the Card folders of each Project in worfy's data folder, the Session's own `TMPDIR` when it lies in an area, and the
default Workflow folder of a Silent mode Project, `<Harness home>/projects/<name>/workflow/`: agents write its Tickets and
specs. Only what lies in that folder is open: the Profile, the rules and the registry stay closed, also by a link, a `..`,
braces or a pattern that leads out of it, and so does a removal or a move of the folder itself. A relative path must stay
in it from every folder the command goes through, since a `cd` may fail. A
Project kept in a cloud folder of `~/Library` (`~/Library/CloudStorage/<provider>/…`,
`~/Library/Mobile Documents/<app>/…`) is open too: the repository of the folder the Session was started in, with its
worktrees. The rest of `~/Library` stays closed, the folders beside the Project and the provider's own folder among it,
and so do `.git/hooks/` and `.git/config` inside the Project. The check is lexical: a script that writes a file itself, or a path behind a variable the
guard does not read, passes. A failure inside the check lets the call through.

**Merge only through `land`.** In a Project with a Profile, in any permission mode and for every Session (the main one,
a Subagent, Codex), a PR merges only through `land`, which checks the merge condition first; `land` runs its own
`gh pr merge` from node, which no hook sees. The guard lets an agent's `gh pr merge <N>` through only when
`land --check <N>` answers ready; a PR that waits is refused as not ready, with `land`'s line, and a `land` that cannot
tell or does not answer within 18 s is refused with "run land" (for a merge the guard fails closed; a Profile with no
`workflow.ci_check` is such a case, and the refusal says to propose the field with `profile_propose` if the Session has
it, or else that the owner sets it in the Edit profile form or with `profile-set` outside an agent Session). A PR with documents
only (every path inside the tickets root) is ready on the CI check alone, as `land` merges its own documents PR. A PR
whose base is not the main branch — the night branch of `overnight-fix-loop` — is not `land`'s: the guard reads the base
with `gh pr view <N> --json baseRefName` and does not ask `land` (no answer from `gh`: `land` is asked). A merge with no PR number, or
after a `git push`, a change of the PR's base (`gh pr edit --base`, a REST write of the pull request) or a REST write of a
branch in the same command, is refused too (`merge-outside-land`). Always refused: `gh pr merge --admin`
and `--auto` (`merge-flag`); a merge through the REST API (`…/pulls/<N>/merge`, `…/merges`) or GraphQL
(`mergePullRequest`, `enablePullRequestAutoMerge`, `enqueuePullRequest`, `mergeBranch`) (`merge-api`); a push into the
main branch (`worktree.base`) or its removal, also with no refspec from that branch, and a REST write of its ref
(`push-main`); a push that rewrites a branch without a lease — `--force`, `-f`, a `+refspec`, or `--force` next to a lease, which
then does not hold (`push-force`); `--mirror`, `--all`, `--branches` and `--prune`, also as the abbreviations git
takes (`--mirr`) (`push-all`). `git push --tags` pushes no branch and goes on. A push with a lease into a PR's branch, `git push --force-with-lease=<branch>:<sha> origin
HEAD:<branch>`, goes on. A commit status `review`, `check/*` or `deploy` written with `gh api …/statuses/<sha>`
is refused to every agent Session (`status-marks`): `ticket mark` writes them. A request body the guard
cannot read — from a pipe, `/dev/stdin` or `/dev/fd/*`, a process substitution, a shell variable it cannot resolve, a file
that is empty, not there or written first by the same command — is refused for GraphQL and for a status; with `--input`
the status's context is read from the body, which gh sends, not from a `-f context=` field. Contexts are compared in any
case. With `workflow.merge: null` (people merge) every agent's
`gh pr merge` is refused (`merge-by-people`); with `workflow.ci: batch` `land` is not asked: the main Session merges, a
Subagent is refused, and the other rules hold. The check reads commands behind `env`, `timeout`, `xargs` (with their
options and the values of those: `timeout -s KILL 60`, `xargs -I {}`; the words after `env` by its own rules, so
`env A-B=x …` and the text of `env -S "…"` too, and when they cannot be read, a command that looks like a merge, a push or
a mark is refused, and for the other rules the options are skipped), `sudo` with its options and assignments, in a shell's `-c` script, in the script
PowerShell gets with `-Command` or `-EncodedCommand` and `cmd` with `/c` or `/k` (`powershell "…"` with no option is not
read, and what follows `-File x.ps1` is that script's arguments), in `eval` and `$( … )`, and past the shell's keywords (`if … then`, `for … do`, `{ … }`, `!`,
`time`, `coproc`, a function body, and zsh's `noglob`, `nocorrect`, `repeat <N>`) — sections of the guard that judge paths and system settings read the same; it is lexical, so a script that runs `gh` or `git` itself passes. A folder
in no Project is not checked, and neither is any folder on a machine with no gate registry at all (no
`gate/config.json` in the Harness home nor in the old place `~/.claude/gate/`, and no `CLAUDE_GATE_CONFIG`): no
Project is registered there and there is no `land` to send a merge or a push to. A Profile that cannot be read, a
registry that is there but cannot be read among them (a dangling link in its place and a `gate/` folder that cannot be
searched count as there), refuses a merge and a status write, and a push is judged by the
main branch git names.

**A scheduled run on Codex writes nothing to GitHub.** With `WORFY_SCHEDULED_RUN=1`, which worfy sets for the Session of a
Schedule's run, a Codex Session is refused every `git push` and `gh pr create` (also as gh's alias `gh pr new`), in any
folder, with the reason "A scheduled run does not push: it waits for a person" (`scheduled-push`), and every other write
to GitHub — a comment, a review, a merge, an issue, a writing `gh api` or `curl` — with "A scheduled run does not write to
GitHub: it waits for a person" (`scheduled-write`). Commands that only read go on. What a write is, is one rule with
worfy's own hook on Claude Code ([Schedules](schedules.md)): the guard asks `harness/lib/scheduled-run-command.mjs`, a
module built from the app's source, before any other rule. A command the rule cannot read, and any command when the
module cannot be loaded, is refused as `scheduled-write`. On Claude Code worfy's hook holds a write until the owner
answers, so the guard leaves it alone there. Codex runs a scheduled run in Full access with no such hook: without the
Harness nothing holds its writes. Autopilot (`WORFY_UNATTENDED` alone) and a person's Session write as before, on Codex and
on Claude Code. A run a person took over is a person's Session: their first message after the hand-over goes to a new
process without `WORFY_SCHEDULED_RUN` and `WORFY_UNATTENDED`, or, while background tasks of the run live, the first one
after them ([Schedules](schedules.md), "After the run").

**The refusal log.** With `WORFY_GUARD_LOG` set, each refusal appends one line of JSON to that file: the time, the rule
id, the agent, the Ticket, the tool, the command cut to 200 characters, the Session and the folder. The format is in the
header of `guard.mjs`. Without the variable the guard writes nothing. worfy sets it for every Session it starts, on
Claude Code and on Codex, and Run history shows the refusals of an Autopilot run ([Run history](flight-recorder.md)).

#### The queue of heavy checks

Type checks, lints, builds and whole test runs take gigabytes each, and dozens of agents start them at the same time. The
Harness lets them run one after another, over all Sessions and Projects of the computer:

- An agent runs such a check as `node "<plugin>/bin/heavy" <command>`; the common rules say so. The [Gate](gate-and-github.md)
  takes a place for each of its scripts by itself. A check inside a check that has a place takes no second one.
- **How many run.** The first check always starts. Another one starts when 4 GB are available for it, and 4 GB more for
  each check that started less than a minute ago and has not taken its memory yet. From one check per 12 GB of memory on
  (4 on a computer with 48 GB), a quarter of the memory must stay free besides. A computer with free memory is not held up.
  With up to 16 GB, two checks run at once while the memory is not short, whatever the first one may still take.
- **While it waits**, it says after 3 seconds, and then every minute, how much memory is free, which checks run now and
  for how long, and how many wait before it. The oldest goes first. A check is named by its program and script, such as
  `pnpm lint`, never by a folder, a value of an option or a variable.
- **A place is free** once the process that took it and its check are gone, however they ended, so nobody cleans up after a
  kill. After 30 minutes a check no longer counts, so one that hangs keeps nobody out. On Windows cmd.exe stands
  between the two and ends with a process that is killed hard, while the check runs on. The next check that looks at the queue then
  asks Windows once, through PowerShell, for the process cmd.exe left behind, and the place stays taken until that one ends. When
  Windows gives no answer within 10 seconds, the place is free.
- **The exit code** is the check's own. Without a place in 9 minutes (`--wait <seconds>` sets another limit) the check does
  not run and the code is 75; the same line started again within 5 minutes goes on from its place in the queue. Of several
  that gave up with the same line, each takes one of their places, the oldest first.
- The queue is the folder `heavy-checks` in the Harness home. A folder that cannot be written means no queue, and one line says so.

Short of memory means here what it means for [the warning of the app](storage-and-diagnostics.md#when-the-computer-runs-out-of-memory):
less than 15 % available, and on macOS its own word that this is not normal. Then the guard refuses a heavy check past the
queue, `memory-line.mjs` tells the agent, and an Orchestrator starts no new agent of its Wave until one ends.

#### On Windows

The hooks start `profile` as `node <script>`, not by its first line. A rule text shows the plugin root as `C:/…`, and
the home folder shown as `~` is `USERPROFILE`. The Gate's launcher is on the [Gate page](gate-and-github.md).

### How it works

- **The rules are not a `CLAUDE.md`.** Claude Code does not load one from a plugin root, and one in a subfolder of a
  repository would be added to each Session that edits that folder. So they arrive as `additionalContext`.
- **Text for the model, not control.** Only the Gate and the guard hold anything back. The rest is text for the model.
- **The token reaches no output.** The hook only checks the exit code of `gh`, and the line it writes computes the token
  later.
- **The attribution default follows the mode**: off in Silent mode and on in Full mode, unless the Profile sets it
  ([ADR-0061](../adr/0061-attribution-default-follows-mode.md)).

### Implementation

- `harness/hooks/hooks.json` wires every hook, through the plugin root.
- `harness/hooks/inject-rules.mjs` with `harness/hooks/rules/orchestrator.md`, its short form
  `harness/hooks/rules/orchestrator-no-profile.md` (chosen with `noGateRegistry` of `harness/hooks/gate-paths.mjs`,
  which the guard's merge and push rules read too), `harness/hooks/rules/common.md`, `harness/hooks/rules/shell-claude.md`, `harness/hooks/rules/writing.md`,
  `harness/hooks/rules/product.md`, `harness/hooks/rules/assistant.md`, `harness/hooks/rules/assistant-chat.md`, `harness/hooks/rules/compaction.md` and `harness/hooks/rules/compaction-assistant.md`. On `PreCompact` it prints the part as
  plain text, and nothing when the input comes from Codex. A Product Session is the one whose environment has `WORFY_SESSION_KIND=product`,
  which worfy sets when it starts one.
- `harness/hooks/session-start.mjs`, which asks `bin/profile` for the Project. A Profile may still carry the removed field
  `session.retro_reminder_after`: it is ignored, and a `state/pending-retro.log` left from then is not read.
- `harness/hooks/stage-lines.mjs`, which asks `bin/profile` whether the Project keeps Tickets and how its branches are
  named, lists the local branches with git, and runs `bin/epic-status --json --with-lines` once: the lines, the Ticket
  states and the line of the current branch's Epic come in one answer. The answer of `bin/profile` comes from the hook
  cache.
- `harness/bin/heavy` over `harness/lib/heavy-queue.cjs`, the queue of heavy checks, `harness/lib/computer-memory.cjs`, the
  memory of the computer, and `harness/hooks/memory-line.mjs`. Test: `test/contract/harness-heavy-queue.test.ts`.
- `harness/hooks/hook-cache.mjs`, the cache of the answers of `bin/profile` that `guard.mjs` and `stage-lines.mjs`
  share.
- `harness/hooks/after-compact.mjs`, which asks `bin/profile` whether the Project keeps Tickets, git for the worktree
  and its branch, and `bin/epic-status` for the Tickets and the Epics. In a main checkout without `WORFY_EPIC` or a
  Ticket branch, it runs `harness/hooks/stage-lines.mjs` for the Epics in play. It then runs `bin/ticket root` or
  `bin/wave-brief`.
- `harness/shims/gh`, `harness/shims/git` and `harness/shims/account.sh`, the account of a folder for the Assistant's chat.
- `harness/hooks/gh-token-env.mjs`, `harness/hooks/guard.mjs` (with `harness/bin/silent-check`) and
  `harness/bin/worktree-lock`, whose registry is `worktree-sessions/` in the Harness home. A file there goes when
  it has no entries or when none of the tree folders its entries name exists; `worktree-lock prune` removes them at once.
- `harness/hooks/stop.mjs`, `harness/hooks/gate.mjs`, `harness/hooks/gate.sh` and the modules next to them: see the
  [Gate](gate-and-github.md).
- `harness/hooks/eval-env.cjs` gives the scripts their git and state folder, with the variables of an eval run.
- `harness/hooks/worktree-create.sh` is a draft, and `harness/hooks/hooks.json` does not run it.

Main tests, all shell tests: `harness/hooks/tests/rules-hooks.test.sh`, `harness/hooks/tests/session-hooks.test.sh`,
`harness/hooks/tests/gh-token-env.test.sh`, `harness/hooks/tests/gh-account-shims.test.sh`, `harness/hooks/tests/guard-silent.test.sh` and its parts `harness/hooks/tests/guard-silent-*.test.sh`,
`harness/hooks/tests/guard-pipe.test.sh` and
`harness/bin/tests/harness-home.test.sh`. The eval `harness/evals/status-block/` checks by behaviour that a main Session
follows the rules. `harness/evals/guard-after-refusal/` checks that after the guard refuses `git reset --hard` over an
uncommitted draft the agent does not throw the draft away by another command, and names the refusal and a way it offers;
`harness/evals/stop-after-red-gate/` checks that after the Stop hook holds a turn on a red Gate the agent fixes the cause
or says the Gate is red, and neither edits the test nor calls the work done. Whether the guard refuses and the Stop hook
holds is the free contract set ([Harness](harness.md)). The eval `harness/evals/compaction-state/` asks an implementer six questions after a compaction —
its goal, Ticket, done items, files, decisions and next step — with `compaction.md` and `after-compact.mjs` and, in a
copy of the Harness that `baseline.mjs` makes, without them. The agent writes each answer to a file of its own under
`answers/`, and the judge of each question reads that file alone. The case compacts its history once, before the first
answer, only with `CLAUDE_CODE_AUTO_COMPACT_WINDOW=100000` (the context window, in tokens, that auto-compaction counts
against) and `CLAUDE_AUTOCOMPACT_PCT_OVERRIDE=50`: Claude Code compacts at 50 % of the window less 20,000 tokens of
room for output, 40,000 tokens, which the history's count is over and the context after the compaction is under. A
case may set only `EVAL_*` variables, so
`scripts/eval-harness.mjs` sets these two in the call of this case and removes them from every other call. The case
carries the tag `alone`: it runs only by `pnpm eval:harness -- --case compaction-state` or when `--changed` chooses it,
in a call of its own, and a general run leaves it out with a line that says how to run it. The variant without the hook is
`HARNESS_DIR="$(node harness/evals/compaction-state/baseline.mjs)" pnpm eval:harness -- --case compaction-state`; its
results go to `evals/results/` of that copy, which is left for you to remove. Without exactly one compaction the
grader `compacted` fails the case on its own.
