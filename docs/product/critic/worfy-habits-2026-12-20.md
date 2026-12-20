# Critic: worfy-habits — 2026-12-20

Plan: `.scratch/worfy-habits/spec.md`
Verdict: Reorder — the tickets are mostly right, but the delivery mechanism is fixed before Ticket 01 (the experiment) has compared places, and Ticket 08 (proposals from repeats) runs before any measurement of benefit, which the recorded plan made a condition.

## Objections

### 1. The place of a Habit is fixed before Ticket 01 compares places, although the repository already has a per-message channel that leaves the user's text intact

Fact: `.scratch/worfy-habits/spec.md:42` says the places and wordings of a Habit were compared "(результаты — Ticket 01, раздел «Итог»)", and `evals-history/habits-2026-12/` does not exist on this branch; `harness/hooks/hooks.json:79-84` already runs `harness/hooks/stage-lines.mjs` on every `UserPromptSubmit`, which prints `{"hookSpecificOutput":{"hookEventName":"<event>","additionalContext":…}}` (`stage-lines.mjs:7-8`), and its header says "Codex runs the same hooks.json and has the event too (UserPromptSubmit, with additionalContext)" (`stage-lines.mjs:29-30`).

Judgement: Appending to the user's text is what makes Tickets 04 and 05 necessary — a strip in the Claude parser, the Codex history, the live echo, search, titles, Run history, turns and the Linked machine masker — while a per-prompt `additionalContext` never enters the user's text and needs none of them. If Ticket 01's comparison (with the hook as one of the places) shows the hook works as well on the "port is busy" scenario, about two tickets of work disappear; if it does not, the owner's choice stands with evidence. Ticket 03 should name Ticket 01 in `Blocked by:` and the spec should say which result keeps the current design.

Owner decision:

### 2. Ticket 08 builds proposals from history before any measurement, which the recorded experiment plan made conditional

Fact: The analysis of RFC #3180 (https://github.com/IDSAD-XL/worfy/issues/3180#issuecomment-7889411759, section "Минимальный эксперимент") orders "0. Базовая линия … остановки на задачу по типам", "1. Фразы руками … Сравниваются остановки на задачу до и после", "2. Только при пользе — кандидаты из истории с подтверждением владельцем"; the spec has no baseline or measurement ticket, and Ticket 08 (`spec.md:66`) is unconditional in wave 4.

Judgement: The epic's goal ("работа агента встаёт реже") is never measured: Ticket 10 is an acceptance by the owner, not a count of stops per task before and after. Ticket 08 is the most speculative part (thresholds 3 messages / 2 Sessions, phrase matching, a "No" list) and the one the earlier decision deferred until benefit is shown; the reason for that deferral still holds. Move 08 after a short measurement following Tickets 03 and 06, or record that the owner reverses the earlier condition.

Owner decision:

### 3. The record of appended Habits is per Session, but "Fork from here" copies the transcript to a new Session id

Fact: `src/main/vendors/claude/fork-copy.ts:1-9` makes a copy of a Claude Code transcript as a new Session file under a new id ("The store writes one file, the new Session's, next to the source") and does not touch Masking; the Masking store the spec takes as its model keys records by the Vendor's Session id, `table:<vendor>:<id>` (`src/main/masking/store.ts:7`); the spec's readers (`spec.md:55-58`) do not name the fork.

Judgement: A forked Session's transcript carries the Habits of its source, but its id has no record, so the chat and history of the fork show them — against the spec's own rule that "все читатели transcript-а показывают текст владельца без Habit-ов" (`spec.md:26`). It is cheap to fix — Ticket 03 copies the record on fork — but it has to be named, or it will surface at acceptance as a bug.

Owner decision:

## Alternative

Wave 1: Ticket 01 with the `UserPromptSubmit` hook as one of the compared places and a one-week baseline of stops per task read from transcripts; Ticket 02 (store). Wave 2: Ticket 03 in the place Ticket 01 chose (blocked by 01) and Ticket 06 (chip). Then Ticket 04/05 only if the place is the user's text, Ticket 07 (Habit at a stop), and a measurement of stops per task; Ticket 08 only after that measurement shows fewer stops. The spec's plan is still better if Ticket 01 confirms that only text in the user's message makes the model stop asking: then the strip tickets are the price of the one place that works.

## What the critic cannot know

The results of Ticket 01's comparison of places are not in the repository, so the critic cannot tell whether a hook's `additionalContext` was tested or how it performed. There is no product analytics: how often the owner and testers are stopped per task, and how often they fork a Session, is not known. The owner's decisions of 2026-12-20 in conversation with the Orchestrator are known only as the spec states them. The epic has no ticket files yet (`epic-status worfy-habits`: no tickets), so `Blocked by:` lines could not be checked; the order was read from the waves table.
