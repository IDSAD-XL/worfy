# 03 — Wave boundary не пишет Orchestrator-у, которого берёт стартующий Autopilot run

Type: task
Status: claimed 2026-12-13T06:52Z
Branch: mutation-2026-12-13-r7/03
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — HIGH», находка H4

Кто: агент. Глубина review — `medium`.

## Что происходит

На коммите `1d8ef591b` настройка «Install updates at a Wave boundary» ждёт конца Wave у Orchestrator-ов, которые ведёт
человек. `appWaveBoundary` (`src/main/ipc/update.ts:375`) собирает для `WaveBoundary` (`src/main/update/wave-boundary.ts:85`)
список Project-ов (`projects`, `:380`): открытый Orchestrator, Epic в работе. Этим Orchestrator-ам `WaveBoundary` пишет
«finish this Wave, start no new one». `:392` пропускает Project, если Orchestrator не открыт, работает unattended
(`isUnattended`, `src/main/agent/orchestrator.ts:616`) или им владеет Autopilot run (`sharedAutopilot().running(project.id)`).

Третья проверка нужна сама по себе: Autopilot run ставит себя в `starting` (`src/main/autopilot/run.ts:1364`) и только
потом ждёт, пока Orchestrator станет unattended (`setUnattended`, `:1412`; оно ждёт конца хода человека). В этом окне
`running()` (`:1335`) уже true, а `isUnattended` ещё false.

Выживший mutant: `|| sharedAutopilot().running(project.id)` убрано (`:392`). Test-ы остаются зелёными: у
`appWaveBoundary` нет test-ов. `test/contract/update-wave-boundary.test.ts` проверяет класс `WaveBoundary` со своим
`projects`, а `test/contract/update-wiring.test.ts` — только опции `Restarts`. С таким кодом Orchestrator, которого
берёт стартующий Run, получает сообщение Wave boundary, Run продолжает ту же SDK session и молча останавливается после
первой Wave.

## Что делаем

Добавить test в `test/contract/update-wiring.test.ts`, новым блоком. Файл уже подменяет `sharedAutopilot` с `running`
по `seen.runs` (`:49`) и `projectStore` (`:57`). Добавить:

- mock `../../src/main/update/wave-boundary` с `importOriginal`, где подкласс `WaveBoundary` запоминает свои опции, как
  это делает `NotedRestarts` для `Restarts` (`:34`);
- mock `../../src/main/agent/app-orchestrators`: `sharedOrchestrators()` с `liveSession` не `null` и
  `isUnattended` → `false` для обоих Project-ов;
- mock `../../src/main/workflow/reader`: `readWorkflow` отдаёт модель с Epic в работе (её узнаёт `epicInWork`,
  `src/main/update/wave-boundary.ts:51`); `projectStore().list()` даёт Project-ам `path`, если его нет.

Test: `appUpdate()`, опции `WaveBoundary` → `seen.runs.set('alpha', …)` → `await options.projects()` содержит `beta` и не
содержит `alpha`. Без run-ов — оба Project-а.

Файл не перемешивается (`shuffle: false`, `:76`), модули грузятся один раз на файл: новый блок не должен менять то, что
видят старые test-ы (mock-и с `importOriginal`, состояние `seen` чистится после test-а).

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/contract/update-wiring.test.ts`: с mutant-ом «убрано `|| sharedAutopilot().running(project.id)`»
      (`src/main/ipc/update.ts:392`) он красный, без mutant-а — зелёный. Исполнитель ставит mutant в своём worktree,
      запускает test (`node scripts/vitest-electron.mjs test/contract/update-wiring.test.ts`), снимает mutant
      (`git checkout -- src/main/ipc/update.ts`) и записывает оба exit code как evidence.
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/contract/update-wiring.test.ts` — критерий 1 (extend: новый блок; mock-и `:34`, `:49`, `:57`)

## Где в коде

- `src/main/ipc/update.ts` — `appWaveBoundary` (`:375`), `projects` (`:380`), пропуск Project-а (`:392`), создание в `appUpdate` (`:438`).
- `src/main/update/wave-boundary.ts` — `epicInWork` (`:51`), `WaveBoundary` (`:85`).
- `src/main/autopilot/run.ts` — `running` (`:1335`), `starting` (`:1364`), `setUnattended` при старте (`:1412`).
- `src/main/agent/orchestrator.ts` — `isUnattended` (`:616`).
- `test/contract/update-wiring.test.ts` — `NotedRestarts` (`:34`), mock Autopilot (`:49`), mock store (`:57`), блок (`:76`).
