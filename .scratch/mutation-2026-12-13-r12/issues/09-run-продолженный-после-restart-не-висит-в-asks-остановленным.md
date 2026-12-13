# 09 — Run, продолженный после restart, не висит в Asks остановленным

Type: task
Status: done 2026-12-13T13:03Z
PR: #3086
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находка S23-M4

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `171ecb27b` Asks hub (список того, что ждёт человека: вопросы Session-ов, упавшие Run-ы, PR, Schedule-ы)
держит последний Run Autopilot каждого Project-а и его остановку. Строку journal он применяет через `runAfter`
(`src/main/asks/sources.ts:166`): `run-stopped` ставит остановку, `run-continued` (Run, продолженный после перезапуска
worfy) её снимает — `{ ...run, stop: null }` (`:167`). Живые строки journal идут через `onLine` (`:419`, `runAfter` на
`:423`), чтение journal целиком — через `runOf` (`:174`).

Выживший mutant S23-M4: на `run-continued` `runAfter` возвращает `run` как есть. После restart, продолжившего Run, Asks
hub продолжает показывать его остановленным: Ask «run-failed» просит человека разобраться с Run-ом, который идёт. Test
«a Session question, an Autopilot journal line, a Schedule and a PR inbox change each reach the window»
(`test/contract/asks-hub.test.ts:620`) шлёт `run-started` и `run-stopped`, но не `run-continued`.

## Что делаем

Добавить test в `test/contract/asks-hub.test.ts`, блок «the hub's sources (src/main/asks/sources.ts) over stand-in
parts of the app» (`:489`), по образцу `:620`.

1. `const h = standIns()`, `const { window } = await start(h)` (`start`, `:608`).
2. `h.line(...)` (`:537`): `run-started`, затем `run-stopped` с `reason: 'main-red'`, как на `:632`–`:633`;
   `await pass(SECOND)` (`pass`, `:145`) → в последнем списке окна есть Ask `run-failed`.
3. `h.line({ kind: 'run-continued', run: 'run-9', project: ALPHA, epic: 'worfy-memory', at: …, after: 'update' })`;
   `await pass(SECOND)` → в последнем списке окна нет Ask `run-failed`.

С mutant-ом на шаге 3 Ask `run-failed` остаётся.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/contract/asks-hub.test.ts`: с mutant-ом «на `run-continued` `runAfter` возвращает `run`»
      (`src/main/asks/sources.ts:167`) красный, без mutant-а — зелёный. Исполнитель ставит mutant в своём worktree,
      запускает test (`node scripts/vitest-electron.mjs test/contract/asks-hub.test.ts`), снимает mutant
      (`git checkout -- src/main/asks/sources.ts`) и записывает оба exit code как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/asks-hub.test.ts` exit 1 with mutant S23-M4 (run-continued returns run), exit 0 without it · mac - · a4592fbfd7ceebcdb5530d742099f930484caaa2
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/asks-hub.test.ts` exit 0, 27 passed, only an added test in the diff · mac - · a4592fbfd7ceebcdb5530d742099f930484caaa2
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/contract/asks-hub.test.ts` — критерий 1 (extend: блок «the hub's sources …», `:489`; образец `:620`)

## Где в коде

- `src/main/asks/sources.ts` — `runAfter` (`:166`, `run-continued` на `:167`), `runOf` (`:174`), `onLine` (`:419`).
- `test/contract/asks-hub.test.ts` — `pass` (`:145`), `h.line` (`:537`), `start` (`:608`), test источников (`:620`, строки journal на `:632`–`:633`).

## Итог

- Новый test «a Run continued after a restart takes its stop back: the window's run-failed Ask goes»
  (`test/contract/asks-hub.test.ts:661`) шлёт через `h.line` `run-started` и `run-stopped` (`main-red`) — в последнем
  списке окна ровно `['run-failed']`; затем `run-continued` того же Run-а (`after: 'update'`) — список пуст.
- Код верен и сейчас: правки в `src/main/asks/sources.ts` нет. Существующие test-ы файла не тронуты, все 27 зелёные.
- Mutant-ы в своём worktree (`node scripts/vitest-electron.mjs test/contract/asks-hub.test.ts`): S23-M4 — на
  `run-continued` `runAfter` возвращает `run` (`:167`) — exit 1, красный только новый test; `onLine` применяет только
  `run-stopped`, а `run-continued` пропускает, и Run в памяти hub-а остаётся остановленным (`:421`) — exit 1, тот же test. Без mutant-а — exit 0.
