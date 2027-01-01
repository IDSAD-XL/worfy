# Third-party skills

Twenty folders of `skills/` are a copy of Matt Pocock's skills, not skills written for worfy.

## Source

- Upstream: <https://github.com/mattpocock/skills>, plugin `mattpocock-skills` of the
  `claude-plugins-official` marketplace.
- Version: upstream commit `558baad362af1352fb24c7998d758ba15ed8d581` of 2026-12-28, on `main` after release
  1.3.2. Before it the copy was 1.3.1, commit `49dd158d1076134a641b33efb035946536778336`.
- Author: Matt Pocock (<https://www.aihero.dev>).
- Licence: MIT. The licence text is [`LICENSE.mattpocock-skills`](LICENSE.mattpocock-skills), the
  `LICENSE` of that commit byte for byte.

## Copied skills

Each folder is copied whole (`SKILL.md`, the files next to it, `agents/openai.yaml`, `scripts/`),
flat under `skills/<name>/`, with the upstream name. Upstream keeps them in `skills/engineering/` and
`skills/productivity/`:

- engineering: `code-review`, `codebase-design`, `diagnosing-bugs`, `domain-modeling`,
  `grill-with-docs`, `improve-codebase-architecture`, `prototype`, `research`, `retro`, `tdd`,
  `to-spec`, `to-tickets`, `wayfinder`;
- productivity: `grill-me`, `grilling`, `handoff`, `teach`, `to-questionnaire`, `wait-what`,
  `writing-for-agents`.

`retro` took the folder of worfy's own skill of that name, which is gone, together with the
reminder about it.

The skill-folder check of `bin/tests/start-context.test.sh` reads the names of this section to leave
these folders alone: upstream links the files of a skill relatively, not through the plugin root.

## Not copied

`ask-matt`, the upstream setup skill (its work, where a project keeps tickets, belongs to
`connect-project`), `pr`, `wizard`, `triage`, `implement`, `implement-spec`, and everything under
`misc/`, `in-progress/` and `deprecated/`.

## Reference edits

Every file is the file of that commit byte for byte, except the references, the ticket header, the two
pointers to the profile, the Agent review section of `code-review` and one sentence of its step 4, the manual-item rule of `to-tickets`, the Waves section of
`to-spec` and `to-tickets`, the place of the ticket files of `to-tickets`, the two kinds of questions of `grilling`, the ADR format of `domain-modeling` and the `description` of five skills below. Nothing else in the text changed: words such as issue, label,
`resolved` and `GLOSSARY.md` stay upstream's, and `bin/TICKETS.md`, section "Wayfinding operations", reads them in worfy's terms.

- A call of the Skill tool names the skill `worfy:<name>` instead of `<name>`.
- A skill named as a slash command is `/worfy:<name>` instead of `/<name>`.
- "The issue tracker should have been provided to you. If not, tell the user to run" the upstream
  setup skill becomes: the tracker is the ticket folder of the worfy project profile
  (`bin/profile --field tickets.root`), its format and operations are in `bin/TICKETS.md`, section
  "Wayfinding operations", and a project without a profile is pointed to `/worfy:connect-project`.
- worfy tickets carry no labels, and `bin/ticket` and `epic-status` read only the header of
  `bin/TICKETS.md`. So `to-spec` and `to-tickets` no longer apply the `ready-for-agent` triage
  label, and the local ticket template of `to-tickets` has the header `Type: task`, `Status: open`,
  `Blocked by: None — can start immediately` instead of `**Blocked by:**` and
  `**Status:** ready-for-agent`.
- `domain-modeling` says, under "File structure", that the glossary of a worfy project is the file
  `docs.context` of the profile and its ADRs live in `docs.adr_dir`, so it does not create a
  `GLOSSARY.md` at the root of a project that names another file.
- `domain-modeling/ADR-FORMAT.md` stays the 1.3.1 file. Upstream now deletes an ADR whose decision changed and drops its
  Status line; a worfy project keeps an accepted ADR as written and changes it by a new ADR or a dated amendment.
- The local ticket template of `to-tickets` puts its acceptance criteria under `## Done when`, the
  heading `tickets.done_section` of the profile: Evidence (`bin/ticket evidence`) attaches only to
  the items of that section.
- `to-tickets` says how a manual item is written: one step for the owner, `Do: … → Expect: …`, with its
  `needs:` line, and what the orchestrator prepares as items of the same ticket without the manual
  mark; its local ticket template shows such an item. The Acceptance view of worfy reads the steps
  from the ticket itself. A step that will get a Check recipe is an item of its own.
- The spec template of `to-spec` has a section `## Waves`, a table `| Wave | Tickets | Why |`, and step 4 of its
  process says how to fill it: ticket numbers joined by a comma and a space, no `Blocked by:` edge and no shared file
  of the trail section inside one wave, waves in the order of dependencies; step 3 publishes the spec after step 4.
  When the tickets are not cut yet, the section goes out with the header and separator rows only, and `to-tickets`,
  once it has written the local ticket files, fills the table of the spec at `<tickets root>/<epic>/spec.md` from
  their `Blocked by:` lines. `/worfy:epic-wave` takes row N of
  that table on "run wave N of epic X" (`bin/tests/to-spec-waves.test.sh`).
- `to-tickets` writes the local ticket files under the tickets root, `<tickets root>/<epic>/issues/<NN>-<slug>.md`
  (`bin/ticket root` prints it; in Silent mode the Workflow folder outside the repository), instead of upstream's
  `.scratch/<feature-slug>/issues/`, so `/worfy:epic-wave` and the app find them (`bin/tests/to-spec-waves.test.sh`).
- `code-review` has a section of worfy's own, "When worfy runs you for Agent review", before "Why
  two axes": run over a pull request for worfy's Agent review, it writes its findings as a review
  draft through `bin/pr-review-draft`, suggests the verdict only, and posts nothing to GitHub.
- `code-review` says in step 4 that both sub-agents run for a diff of any size: with the 1.3.1 text
  `claude-sonnet-5-5` reviewed a diff of three lines itself (`skill-code-review`, 6 runs of 6).
- `grilling` shows a filled-in round in place of the one with placeholders, and names two kinds of questions: a choice,
  with every option on a line of its own and an advice that starts with the letter of one, and a question of yes or no.
  With the 1.3.1 text the model left the alternative inside a sentence, and the user saw no option to pick. The marks of a
  round are upstream's. The titles of the example are ones no real plan is likely to have: worfy takes a question whose
  number and title the session has read for a copy, and draws no poll.
- `diagnosing-bugs` has another `description`, short and trigger first: it names the complaints about slow
  work ("got slower", "takes longer since", "find out why"), because with the 1.3.1 text the model did not
  call the skill on a request to find a performance regression. The text below the frontmatter is upstream's.
- `codebase-design`, `diagnosing-bugs`, `domain-modeling`, `research` and `to-tickets` have a `description`
  that is trigger first: what the user asks or when the skill is needed comes first, then one sentence of what
  the skill does. `codebase-design`, `research` and `to-tickets` were longer than 200 characters;
  `domain-modeling` and `diagnosing-bugs` missed a phrase of their own in the trigger cases on main `efc8c8ec5`.
  The descriptions of all skills share the limit of the skill list of Claude Code and Codex. Only line 3 of each
  `SKILL.md` changed. `code-review` and `writing-for-agents` keep their text: with a trigger-first one their eval
  cases failed (`skill-code-review`, `trigger-writing-for-agents-1`).

| File | Line | Edit |
| --- | --- | --- |
| `skills/code-review/SKILL.md` | 13 | tracker sentence |
| `skills/code-review/SKILL.md` | 60 | both sub-agents for a diff of any size |
| `skills/code-review/SKILL.md` | 82-138 | the section "When worfy runs you for Agent review" |
| `skills/codebase-design/SKILL.md` | 3 | the `description` |
| `skills/diagnosing-bugs/SKILL.md` | 3 | the `description` |
| `skills/domain-modeling/ADR-FORMAT.md` | 21, 24-25 | the Status line; no section "When a decision changes" |
| `skills/domain-modeling/SKILL.md` | 3 | the `description` |
| `skills/domain-modeling/SKILL.md` | 12 | the glossary and the ADR folder of the profile |
| `skills/grill-me/SKILL.md` | 7 | Skill tool: `"worfy:grilling"` |
| `skills/grill-with-docs/SKILL.md` | 7 | Skill tool: `"worfy:grilling"`, `"worfy:domain-modeling"` |
| `skills/grilling/SKILL.md` | 13-30 | the example round; the two kinds of questions |
| `skills/improve-codebase-architecture/SKILL.md` | 13, 71 | Skill tool: `"worfy:codebase-design"` |
| `skills/improve-codebase-architecture/SKILL.md` | 54 | the `worfy:codebase-design` skill |
| `skills/improve-codebase-architecture/SKILL.md` | 64 | Skill tool: `"worfy:grilling"`, `"worfy:domain-modeling"` |
| `skills/improve-codebase-architecture/HTML-REPORT.md` | 42, 108, 123 | the `worfy:codebase-design` skill |
| `skills/research/SKILL.md` | 3 | the `description` |
| `skills/retro/SKILL.md` | 11 | Skill tool: `worfy:writing-for-agents` |
| `skills/retro/SKILL.md` | 44 | the `worfy:writing-for-agents` skill |
| `skills/tdd/SKILL.md` | 26 | Skill tool: `"worfy:codebase-design"` |
| `skills/tdd/SKILL.md` | 39 | the `worfy:code-review` skill |
| `skills/teach/SKILL.md` | 12 | `/worfy:teach` |
| `skills/to-spec/SKILL.md` | 9 | tracker sentence |
| `skills/to-spec/SKILL.md` | 19 | no triage label; publish after the Waves section of step 4 |
| `skills/to-spec/SKILL.md` | 21 | step 4: the rule that fills the Waves section |
| `skills/to-spec/SKILL.md` | 73-80 | the Waves section of the spec template |
| `skills/to-tickets/SKILL.md` | 3 | the `description` |
| `skills/to-tickets/SKILL.md` | 11 | tracker sentence |
| `skills/to-tickets/SKILL.md` | 60 | the tracker `/worfy:connect-project` configured |
| `skills/to-tickets/SKILL.md` | 62 | the ticket files under the tickets root; the `Blocked by:` line of the header; the `## Done when` heading; the `## Waves` table of the spec |
| `skills/to-tickets/SKILL.md` | 63 | no triage label |
| `skills/to-tickets/SKILL.md` | 65-76 | the rule for a manual item: one owner step, `needs:`, preparation without the mark, a step that gets a Check recipe in an item of its own |
| `skills/to-tickets/SKILL.md` | 86-90 | ticket header: `Type: task`, `Status: open`, `Blocked by:` |
| `skills/to-tickets/SKILL.md` | 92 | `## Done when` above the acceptance criteria |
| `skills/to-tickets/SKILL.md` | 96-97 | a manual item with its `needs:` line in the template |
| `skills/wayfinder/SKILL.md` | 25 | tracker sentence |
| `skills/wayfinder/SKILL.md` | 77, 115 | Skill tool: `"worfy:research"` |
| `skills/wayfinder/SKILL.md` | 78 | Skill tool: `"worfy:prototype"` |
| `skills/wayfinder/SKILL.md` | 79, 111, 124 | Skill tool: `"worfy:grilling"`, `"worfy:domain-modeling"` |
`test/contract/harness-third-party-skills.test.ts` pins the sha256 of every file of that commit: a file not
in this table must match it, a file in the table must differ from it and match the hash the test
pins for the edited file.

## Updates

There is no synchronisation with upstream, automatic or scheduled. A new upstream version comes in
only by the owner's word, as a pull request of its own: read the upstream diff between the two
versions by hand, copy the changed files, apply the reference edits above again, and update this
file and the hashes of the test.
