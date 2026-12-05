# Critic: worfy-epic-overview — 2026-12-04

Plan: `docs/product/epic-overview/drafts/worfy-epic-overview.md`
Verdict: Split — the reading part is sound and correctly ordered, but Ticket 7 and Ticket 10 each carry a second, independent change: Ticket 7 has a live-prototype host that the accepted Epic `worfy-results` is designing differently, and Ticket 10 has the Full-mode save path, whose base version is undefined against a checkout that lags main.

Code, ADRs and harness were read at `origin/main` `25e426465`. The draft, the topic notes and the `worfy-results` draft were read from disk. "The draft" below is the file on the Plan line.

## Objections

### 1. Full mode writes the edit into a checkout that lags main, while the draft compares it with a version read from main: the base of the edit is undefined

Fact: The draft reads Full mode from one commit of main (line 118, ADR-0107), writes into "checkout Project-а" (line 77) and "сверяет файл с прочитанной версией" (line 82); `src/main/product/save-signal.ts:11-12` says the checkout's HEAD "may lag behind" main; right now the checkout is at `9a86156d4`, `origin/main` is 4 commits ahead and 10 files under `.scratch/` differ, among them `.scratch/worfy-schedules/spec.md`; `docs/adr/0107-workflow-read-from-main-branch.md:79-81` rejected writing into the working tree because "основной checkout занят Orchestrator-ом" and such a write "нарушает ADR-0005 сильнее, чем fetch".

Judgement: For every file main changed since the checkout's HEAD — exactly the spec and Tickets of the Epic in work — the check either refuses each edit (checkout copy differs from the version shown) or writes main's text into an older tree that the Orchestrator then has to reconcile; the draft says neither, and the reason ADR-0107 gave against touching that tree still holds. Keeping a Full-mode edit in worfy's data folder as "path, main blob SHA, new text", and having "Save" hand the Orchestrator that text to commit on a branch from main, removes the lag problem and leaves ADR-0005 and ADR-0107 unchanged for Full mode; only Silent mode then needs the write exception.

Owner decision: accepted — принимаем

### 2. Ticket 7 builds a live-prototype host with Card rights, while the accepted `worfy-results` gives a prototype fewer rights than a Card and spikes how to host it

Fact: The draft serves a prototype with "тот же sandbox, что у Card" (line 193; Ticket 7, lines 259-260, Blocked by: 1, 5); the Card protocol injects the Card API into every HTML file it serves (`src/main/cards/protocol.ts:19-21`), which gives `data.set`, `ask` and `workflow.get` (`src/card-runtime/worfy-card.ts:22-36`) and https network (`docs/features/cards.md:43`); the `worfy-results` draft, accepted 2026-12-04, says "Прототип получает ещё меньше: ни API, ни хранилища" (`docs/product/claude-projects-parity/drafts/worfy-results.md:134`), opens a prototype "в программе по умолчанию" (`:122`) and leaves the way to host the page to its spike, Ticket 2, with an ADR (`:83-84`, `:274-279`).

Judgement: Two Epics would build two different hosts for the same kind of file, with opposite rules about what the page may do; whichever comes second has to undo the first. Cutting "prototype live" out of Ticket 7 into its own ticket that waits for the hosting ADR of `worfy-results` Ticket 2 (or makes that ADR here, once, for both) costs one ticket and lets the Materials list, Markdown, images and code ship without it.

Owner decision: accepted — да

### 3. Ticket 10 joins the editor UI with a rewrite of the save signal, which today is pinned to `docs/product/`

Fact: Ticket 10 (draft lines 264-270) carries the editor in three tabs and "Full mode: … «Save» → Orchestrator", while Ticket 9 (lines 262-263) does not name Save; in `src/main/product/save-signal.ts` the `git status` arguments (`:89`), the `ls-tree` against main (`:143`) and the checkout script the Orchestrator runs after the merge (`:240-254`) are all limited to `PRODUCT_PATH`, `docs/product`.

Judgement: Widening the save signal to `.scratch/`, `docs/adr/` and other folders is a main-process change with its own contract tests and a shell script that runs on the Orchestrator's checkout; it shares nothing with the renderer editor except the button. As one ticket it is the largest of the Epic and its review spans both; as two, "Save in Full mode" (Blocked by: 9) and "editor in the tabs" (Blocked by: 1, 6, 7, 9) run in the same wave.

Owner decision: accepted — да

## Alternative

Keep Tickets 1–6, 8, 9, 11–13 as they are. Split Ticket 7 into "Materials: list, in-place Markdown, images, text, code, two columns, Ask about this, PDF" (Blocked by: 1, 5) and "prototype live" (blocked by the hosting ADR of `worfy-results` Ticket 2, or the place where that ADR is written for both Epics). Split Ticket 10 into "editor in the tabs" and "Save in Full mode". In Full mode keep unsaved edits in worfy's data folder against the main blob they were made on, and let "Save" give the Orchestrator the text to commit on a branch from main; Ticket 3 then amends ADR-0005 only for the Silent-mode write and the backup copies, and ADR-0107 needs no amendment for edits.

## What the critic cannot know

- There is no product analytics: how often the owner would edit a spec or a Ticket in place, versus only read, is not known.
- The editor and PDF spike has not run; its bundle cost and whether Chromium's PDF viewer turns on in this Electron are unknown.
- How often the main checkout lags main was measured once, today; the size of the lag on other days is not known.
- The app was not started; behaviour was taken from code, ADRs and feature pages.
