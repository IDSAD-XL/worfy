# 05 — После `run-suspended` journal run-а Autopilot не берёт строк

Type: task
Status: done 2026-12-13T08:51Z
PR: #3027
Branch: mutation-2026-12-13-r3/05
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — HIGH», находка H2

Кто: агент. Глубина review — `medium`.

## Что происходит

На коммите `76a5016f1` при выходе из приложения каждый идущий run Autopilot пишет в свой journal строку
`run-suspended` — последнюю, пока следующий старт приложения не продолжит run:

- `src/main/autopilot/run.ts:2600` — `recordQuit` (шаг 4 выхода) зовёт `suspendEnd` (`:2605`): тот пишет
  `run-suspended` (`:2609`) и ставит `run.sealed = true` (`:2610`).
- `:4387` — `write` (с `:4385`), через который идут все строки journal, ничего не пишет, если `run.sealed`.

Выживший mutant: из условия `:4387` убрано `|| run.sealed`. Test-ы остаются зелёными: test-ы выхода
(`test/contract/autopilot-faults-restart.test.ts:114` и соседние) читают journal сразу после `recordQuit`. По чтению
`write` — единственная защита: события Session (закрытие на выходе, конец turn-а) идут в `write` и после
`suspendEnd`. С таким кодом за `run-suspended` встаёт, например, `run-stopped` с `orchestrator-returned`. После
перезапуска приложения Run читается как остановленный, а не прерванный выходом, и сам не продолжается: человек теряет
автоматическое продолжение Волны и должен заметить это сам.

## Что делаем

Добавить test в `test/contract/autopilot-faults-restart.test.ts`, рядом с test-ом выхода в середине Волны (`:114`;
helper `quitRun`, `:45`): run в Волне 1 (`inWave1`, `:63`), выход с `recordQuit('quit')`, потом Session Orchestrator-а
закрывается (или её turn заканчивается). Ожидается: последняя строка journal — всё ещё `run-suspended`, и следующий
старт продолжает Run (`run-continued`).

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/contract/autopilot-faults-restart.test.ts`: с mutant-ом «убрать `|| run.sealed`»
      (`src/main/autopilot/run.ts:4387`) он красный, без mutant-а — зелёный. Исполнитель ставит mutant в своём
      worktree, запускает test (`node scripts/vitest-electron.mjs test/contract/autopilot-faults-restart.test.ts`),
      снимает mutant (`git checkout`) и записывает оба exit code как evidence.
  - evidence: test-run pass · with the mutant (no || run.sealed in write) `node scripts/vitest-electron.mjs test/contract/autopilot-faults-restart.test.ts -t "nothing follows run-suspended"` exit 1 (last line guard-deny, not run-suspended); without it the whole file exit 0 · mac - · b05db2d07bee18be7cd2fda9bb94b2af00e2bde4
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/autopilot-faults-restart.test.ts` exit 0 (19 passed; the diff only adds one test) · mac - · b05db2d07bee18be7cd2fda9bb94b2af00e2bde4
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: test-run pass · `pnpm lint` exit 0 and `pnpm typecheck` exit 0; ci-ok on the PR head not awaited by the implementer · mac - · b05db2d07bee18be7cd2fda9bb94b2af00e2bde4

## Тесты

- `test/contract/autopilot-faults-restart.test.ts` — критерии 1 и 2 (extend: рядом с test-ом выхода в середине Волны, `:114`)

## Где в коде

- `src/main/autopilot/run.ts` — `recordQuit` (`:2600`), `suspendEnd` (`:2605`), `run-suspended` и `sealed` (`:2609`, `:2610`), `write` (`:4385`, `:4387`).
- `test/contract/autopilot-faults-restart.test.ts` — `quitRun` (`:45`), `inWave1` (`:63`), test выхода в середине Волны (`:114`).

## Итог

- Сценарий тикета («после `recordQuit` Session закрывается или её turn кончается») строку после `run-suspended` не
  даёт: `release` внутри `suspendEnd` снимает observer Session (`unobserveSession`) раньше, чем эти события могут
  прийти, а cycle после `suspend` игнорирует всё. Строку после `run-suspended` пишет cleanup `readGuardLogs` того же
  `release`: он дочитывает файл отказов guard-а Session уже после `run.sealed = true`.
- Новый test «nothing follows run-suspended…» (`test/contract/autopilot-faults-restart.test.ts:143`): run в Волне 1,
  у Session есть файл guard-а (папка задана на `h.registry` через `Object.assign`, `:146`, — у `faultRun` нет своей
  опции, а `autopilot-faults-setup.ts` не в следе тикета); шаги выхода, после `haltAll` guard дописывает отказ
  (`:159`), потом `recordQuit('quit')`. Ожидается: последняя строка journal — `run-suspended`, следующий старт
  продолжает Run (`run-continued` с `after: 'quit'`, затем `wave-started`).
- Код верен и сейчас: `src/main/autopilot/run.ts` не правился. Существующие test-ы файла не тронуты.
- Mutant-ы в своём worktree: убрано `|| run.sealed` в `write` — exit 1, последняя строка `guard-deny`;
  `run.sealed = true` перенесено после `await this.release(run, false)` в `suspendEnd` — exit 1, то же. Без mutant-а
  весь файл — exit 0 (19 test-ов).
