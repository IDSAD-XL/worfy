# Critic: worfy-agent-turn — 2026-12-04

Plan: `docs/product/affectui/drafts/worfy-agent-turn.md`
Verdict: Reorder — the tickets are the right ones, but the live turn and the turn model rebuild what open Ticket `worfy-agent-activity/05` builds and fixes, with no `Blocked by:` on it, and Ticket 1 carries a parallel rule that this Project's own transcripts contradict.

Code, ADRs and other Epics were read at `origin/main` `61deb6aec`; the draft cites main `ed2d9ecff`, and since then `worfy-agent-activity` 01 (spike: where Subagent steps come from), 02 (status-line module) and 07 (context breakdown) have merged. "The draft" below is the file on the Plan line. Line numbers of the draft are of the file on disk.

## Objections

### 1. The live turn and the turn model need open Ticket `worfy-agent-activity/05`, but no ticket of the draft is blocked by it

Fact: `.scratch/worfy-agent-activity/issues/05-шаги-subagent-а-в-session-view.md` (status open, on `origin/main`) builds "Store Session держит для каждого Subagent-а свой короткий список последних шагов" outside `KEEP_EVENTS`, takes the steps of background Subagents from the Session stream, and fixes that a `task_type: local_bash` task (a Subagent's Bash call of ~3 s or more) becomes a `subagent` event — `src/shared/vendors/claude/events.ts:267-284` on main maps every `task_started` to `type: 'subagent'` with no check of `taskType`; the draft's Ticket 5 (line 238) builds "шаги background Subagent-ов из потока" with "свой предел ... отдельно от окна в 5000 событий" (line 187-188), Ticket 1 (line 230-231) builds "запуск и отчёт Subagent-а" from `AgentEvent`, both with `Blocked by:` inside this Epic only, and the draft's link to that Epic names only its Ticket 02 (line 278-279), citing the owner's rule "связь добавляет тот Epic, что пойдёт вторым" (`docs/product/epic-overview/для-orchestrator-а-worfy-epic-overview.md:19`).

Judgement: `worfy-agent-activity` is already running (three tickets merged today), so this Epic is the second one and, by the owner's rule, must carry the link itself; as drafted, two per-Subagent step stores get built in parallel and the turn model's fixtures can encode `local_bash` tasks as Subagent lifelines that 05 then removes. Ticket 1 and Ticket 5 should name `worfy-agent-activity/05` in `Blocked by:` (or Ticket 5 should state it extends 05's store, not a second one), which moves Ticket 5 no earlier than Wave 4 as it is now and costs nothing else.

Owner decision: accepted — да

### 2. "Parallel = calls of one answer by shared `messageId`" frames mostly sequential calls as `parallel ×N`

Fact: Over the 44 main transcripts of this Project in `~/.claude/projects/<this Project>/*.jsonl`, 2677 of 3591 answers with two or more `tool_use` blocks have a call whose `tool_result` is written more than 1 s before a later `tool_use` of the same `message.id`; e.g. `3e4ee5e6-c0d8-4f81-930b-c4fe9f4d2fb6.jsonl` lines 1551-1553: `Bash` at 18:46:21.528, its result at 18:46:22.673, the next `Bash` of the same answer at 18:46:54.434 — and lines 3209-3211: `Read` done at 13:45:46.911, the `Write` of the same answer only at 13:47:00.504; the draft (line 120-122, "Решено советником", Parallel) makes the shared `messageId` the rule and interval overlap only "запасной способ, для Codex", following `docs/product/affectui/notes/fit-agent-turn.md:100`.

Judgement: Claude Code starts a call while the model is still writing the next one, so a shared `messageId` says "one answer", not "ran at the same time"; the 30-70 s gaps between such calls are model time, and a `parallel ×3` frame over them misleads exactly the "where did the time go" question the Epic exists for (story 8, the "Where time went" bar). Ticket 1 should group by `messageId` but call a group parallel only where the intervals `tool_use` → `tool_result` overlap — the rule the draft keeps for Codex — and its unit fixtures should include a sequential same-answer pair like the one above.

Owner decision: accepted — да

### 3. Ticket 4 carries a refactor of the existing Transcript that nothing else needs to wait for

Fact: The draft's Ticket 4 (line 236-237) holds the switch, turn selector, sections, lifelines, chip and argument, compact answers, frames, step panel, "Show in Transcript" and the row window, and "Решения по реализации" (line 189-190) adds moving the row-height measurement out of `Transcript.tsx` "в общий модуль: сейчас оно наружу не вынесено" — on main it is a `useRef(new Map<string, number>())` inside the Transcript component (`src/renderer/session/Transcript.tsx:864`); Ticket 4 is alone in Wave 3 and Tickets 5, 6 and 7 are blocked by it (waves table, line 256-264).

Judgement: The extraction changes the view every Session uses, needs its own regression review of the Transcript, and does not depend on the turn model or the worker read; inside Ticket 4 it sits on the critical path of the whole second half of the Epic. A Ticket "row measurement as a shared module, Transcript unchanged" with `Blocked by: —` in Wave 1 shrinks Ticket 4 and lets the risky part land and settle early.

Owner decision: accepted — да

## Alternative

Keep the twelve tickets and their waves, with three edits: Ticket 1 and Ticket 5 get `Blocked by: worfy-agent-activity/05`, and Ticket 5 extends 05's per-Subagent store instead of adding its own; Ticket 1's parallel rule becomes "same `messageId` and overlapping intervals"; a new Wave 1 ticket extracts the row measurement from `Transcript.tsx`. The closer alternative — wait for `worfy-agent-activity` to finish before starting anything here — is worse: Tickets 2, 3 and 8 (state journal, worker read of an old turn, live Work track service) do not touch that Epic and can run now.

## What the critic cannot know

- There is no product analytics: how often the owner opens old turns versus live ones, and so how much the old-turn half (worker read, journal) is worth against the live half, is not known.
- The parallel count covers only the main transcripts of this Project on this machine, not Subagent files or other Projects; whether calls of one answer that do overlap really ran concurrently (Claude Code's scheduling of tools inside one answer is undocumented) is not checked.
- The prototype `docs/product/affectui/prototype-agent-turn.html` was not opened in a browser; nothing here judges its look.
