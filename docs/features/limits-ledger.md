# Limits ledger

The Limits ledger answers where the Limits of the week went. It takes every model response of this Machine with its
tokens, sums them by Session, role, Ticket, round, model and Vendor, finds the responses that lost the prompt cache, and
turns tokens into an estimate of the share of the 7-day Limits window they took. It counts when a screen asks and stores
nothing. The screens that show it are described on their own pages; this page says what the ledger counts, how, and what
it leaves out. The Limits window itself is in [Transcripts and usage](transcripts-and-usage.md), section Limits. New to
the terms: start with [Concepts](concepts.md).

## Limits ledger

### Behaviour

#### Where it shows

| Where | What it shows | Page |
|---|---|---|
| Run history | The block **Where the Limits went** under the summary: the run's estimate beside the journal's actual share, **Not counted (journal − estimate)**, the tabs Tickets, Roles, Rounds, Models and Cache losses | [Flight Recorder](flight-recorder.md) |
| Work track | **Limits by Epic** beside Hours by Epic and the period's total with its cache losses; a click opens Where the Limits went for the period, with a Vendors tab too; the Span panel's Tokens, Read from cache and Share of the week | [Work track](work-track.md) |
| The Canvas | A chip such as `≈3% · 91% cached` on a Ticket card and on a Session Node; the Orchestrator's Node shows the chip where its dollars were | [Transcripts and usage](transcripts-and-usage.md), "The share of the week on the Canvas" |
| Session view | The header field **Week**: the Session's share of the week, where Cost was | [Sessions](sessions.md) |
| Before a cache loss | The model list, the line over the input field and the Auto-continue countdown say what the next request reads again; the Orchestrator's line offers "New Orchestrator Session" with what a new start reads, unless background tasks live | [Sessions](sessions.md), "Lines before a cache loss" |
| Assistant | Its section and Settings → Assistant take the share of the 7-day window from the ledger while the ledger has an estimate | [Assistant](assistant.md) |
| The command line | `node scripts/agent-cost.mjs --calibrate` prints the calibration: U, the window's start, W by source, k and its spread | `scripts/agent-cost.mjs` |

#### The unit

Every share is an estimate of the share of the week and carries `≈`, with the tokens beside it. A heading names the
window's share the estimate is counted from: `estimate from tokens at this window's rate (week at 58%)`. API dollars
appear only in tooltips, marked `API-equivalent` (`$25.00 API-equivalent`): they are the unit the ledger weighs in, not
what the subscription costs.

There is no estimate while the window's share or its reset is unknown, or the share was read outside its window (after it
reset), while the week is used less than 5 %, or while no response of this Machine weighs anything since the window
began. Then the screens show tokens and `not enough data yet`, and say why: for example `the week is at 2%`. The first
hours after the window resets usually look like this.

#### The slices

- **Tickets.** A row per Ticket. The Orchestrator is a row of its Epic, `Orchestrator · <epic>`, and its weight is never
  shared out among the Tickets of a Wave. A response the ledger cannot place on a Ticket goes to **No Ticket**: a wrong
  Ticket would move weight between Tickets, **No Ticket** only shows it was not placed.
- **Roles.** Orchestrator, Other Session, Implementer, Verifier (the implementer's report check, `verify-<NN>`), Reviewer
  (the other reviewers and sceptics), Scout, Assistant, Other Subagent. A hint about Eco mode follows, with a **Modes**
  link to the Orchestrator's Modes menu.
- **Rounds.** First pass, `Rework · <cause>` and Not by round. The Orchestrator is not cut by rounds.
- **Models**, and in Work track **Vendors**.
- **Cache losses**, below.

The other Projects of this Machine are one row in every slice, **Other Projects on this Machine**, with no names, no
Sessions and no models of theirs. Every slice adds up to the total.

#### Cache losses

A cache loss is a response, not the first of its conversation, that wrote more than half of its context into the prompt
cache: the cache the conversation had built was gone, and the response paid to write it again. Each Session and each
Subagent is a conversation of its own. The first response of a period or of a run is judged by the last one of its
conversation before it, whatever day that was: a Session that writes its context again in the morning is a loss of that
morning, and the evening's response goes into no total of the day. A loss has the first cause that fits, in this order:

| Cause on screen | When |
|---|---|
| `compaction` | The conversation was compacted just before it |
| `model switch` | The response before it ran on another model |
| `after a Limits wait` | A Limits refusal came between the two responses, or, in a run, the pause covers the run's wait for the Limits |
| `pause > cache life` | The pause outlived the cache the last write went to: 5 minutes, or an hour when that write went only to the 1-hour cache |
| `tools changed` | The Session's tools changed in the pause. The ledger does not read tool changes yet, so no loss gets this cause today |
| `unknown` | None of the above |

A loss costs the tokens written again, weighed as a cache write less a cache read: what would not have gone had the
cache lived. The tab lists each cause with its losses, the tokens written again and their share of the week.

#### Codex

Codex work shows tokens and the share of its context read from the cache, side by side with Claude Code, but never a
share of the week and never dollars: its responses weigh nothing in Claude's window. A row of Codex work in Work track
shows `—` for its share, a run on Codex in Run history shows its tokens with no share and no `Not counted`, and a Codex
Session gets no line before a cache loss. The ledger counts only the Codex responses of turns worfy ran while it was
open: Codex keeps per-thread sums with no time of each response, and those cannot be put in a period.

#### What it does not count

The ledger reads this Machine's transcripts and the Assistant's usage, so it cannot see:

- work on other Machines, a Linked machine included;
- claude.ai;
- the Live summary and Terminal AI, which run without a transcript;
- a response whose transcript line has no token counts.

Run history names the difference: **Not counted (journal − estimate)** is the run journal's actual share less the
estimate. It can be negative when the estimate is higher. The estimate is of the whole 7-day window; the per-model
windows are not estimated.

#### What it never reads and never keeps

- **No text.** Of each response the readers keep its id, its model and the numbers of its token counts. The text of a
  turn never reaches the ledger.
- **No names of other Projects.** Of the other folders of the Claude home, only the time, the model, the Session and the
  counts of each response go on. Their folder names and working directories never leave the reader, and a file the
  reader may not open is passed over without its path.
- **Nothing written.** The ledger is counted when a screen asks and lives in memory, with the readers' caches
  ([ADR-0092](../adr/0092-run-history.md), [ADR-0005](../adr/0005-worfy-own-state-inventory.md)). No past calibration is
  kept, so a period before the window's start is counted at this window's rate.

### How it works

**One response, counted once.** A response written as several lines, or in a Subagent's transcript and the main
Session's, counts once, by its message id: the earliest time and the largest value of each count. A `<synthetic>` line is
not a model call and is skipped. Cache writes to the 5-minute and the 1-hour cache stay apart, since they weigh
differently.

**Weight.** A response's weight is its tokens at the API's prices for its model, twice that in fast mode. The
subscription does not publish its own weights, and the ratios of the API's prices stand in for them. The unit is the API
dollar, the same unit as the Agent SDK's `total_cost_usd` and the Assistant's `costUsd`.

**Calibration by the current window.** worfy knows only the share of the whole 7-day window, U, as a whole percent, never
one response's part. So:

- the window starts at its reset time less 7 days;
- W is the weight of every Claude response of this Machine from the window's start to the moment U was read: this
  Project's, the other folders' and the Assistant's calls;
- k = U / W is the share of the window per API dollar, and a slice's share is k times its weight;
- the spread comes from rounding U to a whole percent: (U ± 0.5 point) / W.

For example, with the week at 30 % and W of $600, k is 0.05 % of the week per API dollar, and a Ticket that weighs $40
took ≈2 % (between 1.97 % and 2.03 %). Under 5 points the rounding alone errs by more than 10 %, so there is no estimate.
Codex has no weight, so it is in neither W nor any share.

**Where a response goes.** The first that holds it by Session and time wins: an agent's work or the Orchestrator's turn
in a run of Autopilot; then the Subagent or the turn of Work track, whose Ticket is the first one up its chain of parents;
then the Binding of its Session or Subagent on the Canvas. Otherwise it is **No Ticket**.

**Rounds.** In a run, attempt 1 of a Ticket is the first pass, and attempt 2 or later is rework. Its cause is the run's
own word (`narrow-round`, `ticket-continued`, `session-error`), else the outcome of the attempt it repeats (`rejected`,
`stopped`, `failed`), else `retry`. Outside a run, an implementer of a Ticket is rework, `rejected`, when a Subagent of the same Ticket
ended REJECTED before it began. Other roles outside a run are Not by round.

**After a Limits wait in a run.** The run's journal marks the wait for the Limits and the resume. A loss counts as after a
Limits wait only in a conversation of a Session that took one of the run's Waves; a Session the user ran by hand in the
same pause counts as a pause.

**Before a cache loss.** The lines in the Session view take k and the Session's last response from the ledger and count in
the window: k times the whole context at the cache-write weight of the model that will read it (the new model after a
switch). That is the full re-write of the context, unlike the cost of a loss, which counts only the write less the read.
What a new Orchestrator Session starts with is the context of the first response of the Orchestrator's latest Session,
else of the Project's latest Session.

**Not the Epic forecast.** The Epic forecast of [Run planning](run-planning.md) estimates the share of Waves still to
come from the growth of the week's share over past Waves. The ledger is another calibration, of work already done, and
the forecast does not use it.

### Implementation

#### Modules

| Path | What it holds |
|---|---|
| `src/shared/usage/response.mjs`, `src/shared/usage/response.d.mts` | The rule of a response: one per message id, the counts, the context, a rewrite, the API prices and the weight. Plain JavaScript, shared with `scripts/agent-cost.mjs`. |
| `src/shared/usage/share-estimate.mjs`, `src/shared/usage/share-estimate.d.mts` | The calibration: `estimateShare` (k, its spread, or the reason there is none), `shareOf`, the 5-point minimum. Plain JavaScript. |
| `src/shared/usage/ledger.ts` | `buildLedger`: where a response goes, the roles and rounds, the slices and the total. Pure. |
| `src/shared/usage/cache-loss.ts` | The cache losses with their cause and cost, the cache lifetime, and the estimates of a re-read and of a new start. Pure. |
| `src/main/usage/transcript-responses.ts` | What the readers keep of a response: id, model and counts, the compaction and Limits refusal marks, no text. |
| `src/main/usage/other-projects.ts` | The responses of the other folders of the Claude home: numbers only, no names. |
| `src/main/usage/live.ts` | The Codex responses worfy saw live, in memory for 8 days. |
| `src/main/usage/service.ts` | `LedgerService`: the sources only the main process reads (the Canvas, the runs' journals, `limits.json`, `usage.json`, the Bindings), sent as a question. |
| `src/main/usage/run-reads.ts` | The transcripts of the runs, read where the ledger is counted: a live run's tailed, a run that is over read whole once, the answers of the last 64 of them, and of those a question still needs, kept. |
| `src/main/usage/ledger-view.ts` | The scopes (a period, a run, a Ticket, a Session), the calibration and the data of the lines before a cache loss, counted from a question and the transcripts: in the transcript index's worker in the app. |
| `src/shared/ipc/ledger.ts`, `src/main/ipc/ledger.ts` | The channels `ledger.read` and `ledger.cache`, and the shape of their answers. |
| `src/renderer/flight-recorder/LimitsBlock.tsx` | Where the Limits went in Run history. |
| `src/renderer/work-track/SummaryRow.tsx`, `src/renderer/work-track/LimitsPanel.tsx`, `src/renderer/work-track/SpanPanel.tsx` | Limits by Epic, the period's panel and the Span's Limits in Work track. |
| `src/renderer/session/cache-lines.ts`, `src/renderer/session/CacheLine.tsx` | The lines before a cache loss. |
| `scripts/agent-cost.mjs` | The report of a folder's transcripts, and `--calibrate`. |

The chip on the Canvas (`src/renderer/canvas/badges/limits-share.ts`, `src/renderer/canvas/badges/LimitsShare.tsx`), the
Week field and the Assistant's share by the ledger (`src/main/usage/last-calibration.ts`) are described with their
modules on the pages they belong to.

#### Data flow

1. A screen asks `ledger.read` for a scope: a period of Work track, a run, a Ticket in a period or a Session in a period.
2. The service gathers the sources, all of this Machine and all only read: the Project's transcripts with the Work track
   facts they fall in, the runs' journals with their transcripts, the Bindings on the Canvas, the other folders of the
   Claude home from the window's start, the live Codex responses, the Assistant's `usage.json` and the 7-day window of
   `limits.json`.
3. `buildLedger` makes the slices, `cacheLosses` the losses of each conversation, and `estimateShare` the calibration.
   The answer holds the slices, the losses by cause, the calibration or the reason there is none, and the share of the
   total; for a run, the journal's actual share and Not counted too.
4. The window works out each row's share as k times its weight.
5. `ledger.cache` gives a Session's lines k, the Session's last response and what a new start reads. They ask again after
   each response.

A read costs what the transcripts grew by since the last one, not their size. The Project's transcripts and the other
folders of the Claude home are read by the transcript index (`src/main/usage/transcript-index/`), which runs in a worker
thread of its own. The list of the Claude Code folders is asked before each question: the index goes on with a list that
changed — an account added, a folder the login shell named late —, reads the files of the new folder only, and keeps what
it has of the others. A finished run is read again then only when the transcript of one of its Waves was missing, or
the new folder has a copy of one of its Sessions: the newest copy is the one read. The ledger is counted there too (`src/main/usage/ledger-view.ts`): the main process sends what only it
reads — the Canvas, `limits.json`, `usage.json`, the runs' journals, the live Codex responses, the Codex threads' facts
and the Bindings — and gets the finished view back, a few KB; it parses no line of a transcript for the ledger, counts
none of its responses and sends none: a Claude run is named in the question, and its transcripts are read in the worker
(`src/main/usage/run-reads.ts`), each run by a question of its own before the view. A run on Codex is read through
Codex's history in the main process, its facts sent once. A finished run with a thread Codex did not give is read again
once Codex gives that thread: a read of the ledger asks for one thread, and for the next run's only when that one came;
after one that did not come it asks for none for a minute.
With Bindings on the Canvas the main process first asks which Sessions the scope's responses are of and where their transcripts are, asks the same worker for the Binding signals of
those, then asks for the view. Work track gets the facts with no responses. A worker that works says so once a second. One that
says nothing for 30 seconds while a question waits hangs: the question fails, the worker is stopped, and the next question starts a new
one. A question may take longer while the worker works, 5 minutes at most: then it fails alone and the worker goes on. The main
process first reads the answers that came, so its own pause makes no answer late. After a pause of more than 3 seconds, such as a
sleep of the computer, the worker gets 3 seconds to be heard, and the pause does not count for the question. A worker that
never started leaves the index to the main process, with one warning. The index keeps the names of each folder, the stamp of each file and the parse of each
file. One recursive watch of `<Claude home>/projects` (`fs.watch`: FSEvents on macOS, ReadDirectoryChangesW on Windows,
inotify on Linux) tells it which files changed; only those, and one whose last stat or listing failed, are stated and
read again. A sweep that states every file catches an event that was lost: at the first question, when the watch starts
again, and then at most every 15 minutes; with no watch running, every question sweeps. A transcript file that only grew is read on from where the last read
stopped, at a whole line, and the kept parse takes the new lines; a file replaced, cut shorter or written anew in place
is read again from its start. A file last written before the period or the window asked is never read.

The index keeps what it read in `<WORFY_DATA_DIR>/usage-index/` (one file per transcript, with the cut-down records and
no text), so the first read after a start reads only what changed while the app was closed. It is saved 5 seconds after
the changes stop, at least every 10 seconds while they go on, and when the app quits: a worker that is stopped or dies in a
long first read leaves what it read to the next one. The file `usage-index/loading` names the saved file being loaded;
if a worker dies in that load, the next one sets the file aside instead of dying on it too. A load that worfy itself stopped, or that the app's
quit cut off, says nothing against the file: it stays, and is set aside only when the next load is stopped in it as well. A saved file is trusted only while
its transcript is the same file (`dev:ino`); one that does not parse is moved to `usage-index/set-aside/` and built
again. Files last written more than 35 days ago are not kept; files set aside, and temporary files a write left behind,
are removed at a start once older than 3 days. A file that cannot be removed (no permission, or open in another program on
Windows) does not stop the read: a warning goes to the log, the other files are loaded, and the next start tries again.
A file that cannot be saved does not stop the save of the others: it waits for the next save, with one line in the log
until it is saved.
Nothing is written in the Claude home.

A last line with no line end is being written: it waits for its line end. When its file has not changed for a minute and
the line is a whole JSON object, it is taken as final; should the file then go on, it is read again from its start.

A live run's transcripts are read on the same way, in the worker, by one tail that Run history's timeline shares
([Flight Recorder](flight-recorder.md)): the cursors of its files, their lines and their parses are kept together. A
transcript read to its end (`.jsonl`) and the small `.meta.json` of each Subagent are opened again only when their stamp
changed; with no file of the run changed its transcripts are not read again. They are kept while the run goes on, even
through reads of a period it is not in, and let go when the run stops, when its journal is deleted or when its read
fails. A worker that dies takes them with it, and the next read starts over from the files' start, so no line is lost or
counted twice. A run that is over is read whole once, each line cut down to what the ledger needs as it is read, and that
answer is kept while its journal stays the same, the worker lives and the run is among the last 64 finished ones asked
for. The runs of a question still being answered are kept however many they are, so a period with more of them reads each
one once. Reads of several scopes at once read a live run at most once each. A live run with a Wave that names no
Session is tailed too; for such a Wave of any run the prompt is searched near the Wave's start, and no transcript
without it is read whole. A read of a scope asked again while it is still being counted, and so `ledger.cache`
for one Session, waits for that read and gets its answer.

Run history reads the ledger when a run opens and again when it stops on screen, Work track when the period loads. The
chips on the Canvas and the Session views read one snapshot per Project: at the first of them, every 2 minutes while the
window has focus, and after the turns of the Orchestrator, as its cost moves. Those last reads are no sooner than 20
seconds after the read before ended: a turn that ends during a read or sooner after one sets a single read for the end
of the 20 seconds. The details of a chip under the pointer, the 2-minute read and the other screens read with no such
limit.

#### Tests

| Test | What it covers |
|---|---|
| `test/unit/usage-response.test.ts` | One response once across files, `<synthetic>` skipped, 5-minute and 1-hour writes apart. |
| `test/unit/usage-share-estimate.test.ts` | k = U / W, the spread, no estimate below 5 points, without the window or with W of 0, responses before the window's start left out. |
| `test/unit/usage-ledger.test.ts` | The Orchestrator as a row of its Epic, the Assistant's role, rounds, No Ticket, Other Projects. |
| `test/unit/usage-cache-loss.test.ts` | Each cause, their order, the cost, the estimates of a re-read and a new start. |
| `test/unit/agent-cost.test.ts` | The script's report unchanged, and `--calibrate`. |
| `test/contract/work-track-transcripts.test.ts`, `test/contract/flight-recorder-transcripts.test.ts`, `test/contract/usage-other-projects.test.ts` | The counts and marks reach the ledger; no text and no other Project's name does. |
| `test/contract/codex-usage.test.ts` | Codex's live counts and its per-thread history. |
| `test/contract/transcript-index-new-account.test.ts` | A Claude Code folder added while the index runs: Work track, the other Projects and a run see it at the next question, in the worker and without one; nothing read before is read again. |
| `test/contract/usage-service.test.ts` | The scopes, the sources, the calibration, a Project that moved to another account, a loss right at the start of a period, the Limits wait of a run, the channel of the lines; two reads of one scope at once share one pass, a live run's transcripts are read on from the last read. |
| `test/contract/ledger-live-run.test.ts` | A live run over a real worker: the main process opens no transcript and sends no record; the same numbers and the same Work track as before, while the run's files grow, are cut shorter, are replaced and the run ends; a worker that dies between reads or in the middle of one loses and doubles no line; a transcript with no change is not opened; two scopes read at once count each line once. A run that is over: only the transcript with its Wave's prompt is read whole, it is cut down while it is streamed, a transcript the index was told nothing of is found, and a question about more runs than the limit reads each of them once. |
| `test/contract/ledger-app-signals.test.ts` | The app's ledger reads the Binding signals of the transcript the worker named, and looks none up. |
| `test/contract/main-thread-budget.test.ts` | The ledger of the heavy user with a live run, through the worker, within the main-thread budget ([ADR-0116](../adr/0116-main-thread-budget.md)). |
| `test/unit/limits-share.test.tsx` | The chips' words, and how often a turn's end reads the snapshot. |
| `test/contract/transcript-grow.test.ts` | A transcript that only grew: 1 KB appended reads 1 KB, the parse read on equals a parse from the start at any split point (inside a line or a UTF-8 character), a file replaced or cut shorter is read from its start, two reads at once read a file once, a cold read goes in steps with the event loop turning between them; a read in small chunks and one that fails after its first chunk give what a read from the start gives; a last line with no line end waits, and is final after a minute. |
| `test/contract/transcript-index.test.ts` | The transcript index answers as the readers from the start on the Work track and ledger fixtures, and the ledger's views through it are those without it; an appended line marks only its file and the next read reads only its new bytes; a lost event is caught by the sweep. |
| `test/contract/transcript-index-store.test.ts` | The index on disk: a start reads 0 bytes of unchanged files; a file grown, written anew, replaced or cut shorter is read on or from its start; a broken or older saved file is set aside and built again; one that cannot be removed keeps no other from loading. |
| `test/contract/transcript-index-worker.test.ts` | The worker bundled as the app bundles it loads no Electron module, answers the same in a real worker thread, and saves on quit; a worker that hung or died after it loaded is replaced by another one, never by the main process, and goes on from what the one before saved. |
| `test/contract/sdk-compat.test.ts` | The fields of the SDK's hooks the lines read. |
| `test/unit/flight-recorder-view.test.tsx`, `test/unit/work-track-panel.test.tsx` | The blocks of Run history and Work track, with and without an estimate, and Codex. |
| `test/unit/pickers-captions.test.tsx`, `test/unit/message-input-cache-line.test.tsx`, `test/unit/continue-countdown.test.tsx`, `test/unit/claude-cache-hooks.test.ts` | The lines before a cache loss and the hooks behind them. |
| `test/e2e/flight-recorder.spec.ts`, `test/e2e/work-track.spec.ts`, `test/e2e/context-meter.spec.ts` | The built app with fixture transcripts and `limits.json`: Run history's block, Limits by Epic and its panel, the line in the model list. |
