# Critic: worfy-perf — 2026-12-01

Plan: `.scratch/worfy-perf/spec.md`
Verdict: Keep — the order, the waves and the cut into 14 tickets hold; the three objections fix the content of tickets 01, 03 and 09, not their place.

## Objections

### 1. Ticket 09 rebuilds the shared ledger read and the live-Run tailing that worfy-polish 192 already merged

Fact: `src/main/usage/service.ts` at `3526fb7cc` (the commit the spec says it checked against) already has both: `:246` `pending` map "a read of the same while one goes on gets its answer", `read()` `:255` goes through `once()` `:265` keyed by Project and scope; `:244` keeps "the live Runs whose transcripts are tailed" with `TailLines` (`runTranscripts`, `:551-557`). The file header (`:33-36`) credits worfy-polish 192 (#2477) for this. PR #2482 keeps `once` and the tails. Yet spec `:47-48` says "Чтения идут внахлёст. Transcript-ы живого Run-а перечитываются на каждом чтении", and `worfy-perf/09` `:22-23` says "в main чтения одного Project-а и периода идут внахлёст", with item 1 "Одно чтение в полёте на Project и период в main" and a test of 5 concurrent `ledger.read` giving one build.

Judgement: item 1 of ticket 09 and its first contract test are already true on main, so an implementer either builds a second single-flight layer or "fixes" nothing and gets reviewed against a wrong premise; the same stale reading may inflate the ledger scenario that ticket 01 will record as a known violation. Ticket 09 should be rewritten from the current code: what is left is the 20 s throttle in `refreshLimits`, Binding signals from the ticket 04 worker, one copy of the Run records, and moving the existing main-thread `TailLines` tail into the worker — and the spec's "Проблема" lines 47-48 corrected.

Owner decision:

### 2. The "known violation must still exist" check turns a PR red when it fixes a scenario owned by another ticket

Fact: `worfy-perf/01` `:47`: for a scenario with a file in `test/perf/known/`, "test проверяет, что нарушение ещё есть … Если нарушения уже нет, test красный"; spec `:154-156` gives each file to exactly one fixing ticket "чтобы Ticket-ы одной Wave не правили общий файл". But the auto-archive tick (ticket 11's scenario) runs three tickets' code: `src/main/index.ts:404-412` calls `registry.sessions` (ticket 11), `workflowHub.open` per Project (ticket 07's reader) and the shared `BindingSignalReader` (`:394`, `reader.file`), which ticket 04 moves into the worker; ticket 11 `:33` itself says its signals come "из worker-а (Ticket 04)". The ledger scenario (ticket 09) also reads Binding signals.

Judgement: when ticket 04 or 07 (Wave 2) happens to bring the auto-archive or ledger scenario under budget, their PR goes red on a file that belongs to ticket 11 or 09 (Wave 3), and either they delete another ticket's file — against the one-file-per-ticket rule — or the wave stalls; with a noisy runner a scenario near 200 ms will also flip between "violates" and "does not" on reruns. A ratchet (the known file holds the measured maximum; red only when it grows, a printed notice when it drops under budget) keeps `ci-ok` green and still forces the file's removal at the owning ticket.

Owner decision:

### 3. The watchdog's task label cannot name the kind of block that motivated the Epic

Fact: spec `:18` — the 6 s block "начался из callback-а `fs.stat`"; spec `:157-158` and `worfy-perf/03` `:25-27` — timers, IPC handlers and file-event handlers get a name "через одну обёртку", a block outside a labelled task is `unknown`; the only label test (`worfy-perf/03` `:54`, "Готово, когда") is a block inside an IPC handler.

Judgement: a wrapper that sets a current label on entry and clears it on return covers only the synchronous part of a handler; the work after `await stat(...)` runs in a promise continuation outside that frame, so the very block of the problem statement would be logged as `unknown`, and story 13 ("по метке … найти задачу") would pass its unit test and fail in use. Ticket 03 should name the mechanism that carries the label across `await` (for example Node's `AsyncLocalStorage`, with its measured cost against the 1 ms limit of item 4) and add a test with a block after an `await` of a file call.

Owner decision:

## Alternative

Fold what is left of ticket 09 into ticket 04 (Binding signals for the ledger from the worker) and into a small renderer change (the 20 s throttle in `refreshLimits`), drop ticket 09, and let ticket 10 take the live-Run tail from the existing `TailLines` or the ticket 04 worker: ticket 10 then needs only 01 and 04 and moves to Wave 3, one wave earlier. The plan as written is still better on one point: ticket 04 stays one change (Subagents and Binding signals into the worker) and the worker files are edited by one ticket per wave, which keeps the PR of 04, already a high-depth review, from growing.

## What the critic cannot know

- There is no product analytics: how many users have a history the size of the fixture (a 142 MB transcript, ~1700 Subagent files), and how often the pauses happen outside the owner's machine, is not known.
- The load map the spec cites (`<home>/Stuff/worfy-orch/perf/load-map-2026-12-01.md`) is outside the repository and was not read; its ranking of sources was not checked, only the code lines the spec quotes.
- PR #2482 (worfy-polish 193) is open; its final shape after review, and so the line numbers tickets 04 and 09 will build on, is not known.
- Whether the Linux and macOS CI runners are quiet enough for the 50 ms and 16 ms limits is left to the measurement of tickets 01 and 02 and was not checked.
