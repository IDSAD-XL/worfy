# Critic: worfy-live-blocks — 2026-12-28

Plan: `.scratch/worfy-live-blocks/spec.md`
Verdict: Reorder — the tickets are mostly right, but neither stop blocks anything a tool can read, and the acceptance of the Epic waits only for Ticket 02.

## Objections

### 1. The two stops exist only as words in brackets, so Tickets 02, 05 and 06 become free without the owner's answer

Fact: The lines are `Blocked by: 01 (и остановка 1)` in `worfy-live-blocks/02:5`, `01 (остановка 1)` in `05:5` and `05 (и остановка 2)` in `06:5`; `epic-status --json` reads them as `blockedNums` [1], [1] and [5]; the stops themselves are unticked manual items inside Tickets 01 (`:98`) and 05 (`:51`, "через две недели"), and `harness/bin/TICKETS.md`, "Evidence", lets a ticket be `done` with manual items open (`epic-status --manual-open` lists them); the neighbouring Epic already made its stop a ticket, `worfy-variants/08`, with 02 blocked by 08, and says there that `epic-status` and Autopilot read neither `Type:` nor `Who:`, so the stop must be set to `blocked` with `--waits owner`.

Judgement: Once the PR of 01 is merged and the ticket is closed, 02 and 05 look free to Autopilot and to any Orchestrator that goes by the list, although the spec may still say "stop" or "remove the instruction". The other way out, keeping 01 and 05 open until the owner answers, leaves finished code in an open ticket, for two weeks in the case of 05. Make each stop a ticket of the owner, as `worfy-variants/08` does: 02 and 05 blocked by stop 1, 06 blocked by stop 2.

Owner decision:

### 2. The instruction, its reminder line, the compaction repeat and the Codex ticket are all paid for option buttons, and nobody has counted how often a round has options

Fact: The skill already fixes a readable round, `❓ **Q1** - **<title>**: <body>` and `➡️ <recommended answer>`, and says "Word each question so "yes" accepts your recommended answer" (`harness/skills/grilling/SKILL.md:12-24`), and the evals `grill-with-docs-refunds` and `skill-grilling-trigger` already have graders for that round; the spec rejects drawing from this format because only a "Yes" button would come out, and keeps it as the fallback (`spec.md:212-213`), while it lists as not checked how often the owner gets rounds with options and how often open questions (`spec.md:257`).

Judgement: A card per question with the advice, "Yes", a field for own words, "Yes to all advice" and one "Send answers" removes the scrolling and the numbers kept in the head, which is the problem the spec names. Drawn from the skill's own format it needs no hook, no line in every message, no repeat after compaction and no separate instruction for Codex, and the terminal stays as it is by construction; that is most of section 2, part 5 of Ticket 02 and most of Ticket 04. Option buttons may still be worth it, but the check at the start of Ticket 01 should compare both forms and count the questions with options, not try the fallback only after the instruction has failed twice.

Owner decision:

### 3. Ticket 07 accepts the whole Epic but waits only for Ticket 02, and Ticket 04 counts on the result of 03 without naming it

Fact: `worfy-live-blocks/07:5` is `Blocked by: 02`, while the same ticket holds "Приёмка Epic-а" and the manual item "Владелец принял Epic" (`07:66`), and its other manual items (`07:63-65`) cover `/grill-me`, the terminal and the Assistant, not Needs you (03), Codex (04) or tables (05); `worfy-live-blocks/04:12` says "Чат, ответ и Needs you уже общие: здесь только инструкция", but 04 is blocked by 02 only (`04:5`) and the Needs you entry of an ordinary Session is built in 03.

Judgement: By its own line the acceptance can be done before 03, 04 and 05 start, and the owner would accept an Epic with parts nobody asked him to look at. The two halves of 07 are independent: tasks and polls in the Assistant's chat need only 02, the acceptance needs every ticket that ships. Cut the acceptance into its own last ticket, blocked by 03, 04, 05 and 07 and by the decision of stop 2, with one manual item for each of the missing parts; block 04 by 03, or drop Needs you from what 04 promises.

Owner decision:

## Alternative

The same scope, with the decisions placed before the code that depends on them:

1. 01, the check on models, no app code. Two forms of a round: the skill's own format, and the `worfy-ui` block with the instruction. Count the questions with options, and the rounds that can be read. The terminal check and the compaction check of Ticket 02 move here if the block wins: they decide whether the instruction can be delivered at all.
2. 02, the poll in the chat, from the form that won: parsing, component, one message with answers.
3. 03, stop 1, a ticket of the owner.
4. Then the rest of today's 02, and the tables of today's 05 beside it. After that Needs you, then Codex (nearly free with the skill's own format), and the Assistant's chat.
5. Stop 2 as a ticket of the owner, then the key numbers or nothing.
6. The acceptance of the Epic, blocked by all that shipped.

The spec as written is better on one point: the block keeps options, several answers and the text of a question apart without guessing, and Tickets 06 and 07 use the same notation. If most rounds have options, its form should win the check.

## What the critic cannot know

- How many questions of real rounds have options: there is no product analytics, and private transcripts were not read.
- Whether models keep the skill's format closely enough for a parser: the existing evals look only for the first question and its advice.
- The measurement of 150 answers: its numbers were taken from the spec, and its raw data was not found named there. No model was called for this review.
- Whether `PostToolUse` for the tool `Skill` and `UserPromptExpansion` deliver `additionalContext` in a real run: the SDK types installed here (0.3.332, older than the 0.3.354 the spec names) have the field for both, nothing was started.
- The prototype Card was not opened. No web sources were needed.
