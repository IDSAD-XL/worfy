# 02 — Start без «Start anyway» не проходит мимо Run на другой Machine

Type: task
Status: done 2026-12-13T08:51Z
PR: #3027
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — HIGH», находка H2

Кто: агент. Глубина review — `medium`.

## Что происходит

На коммите `7e9837745` IPC handler `autopilotStart` (`src/main/ipc/autopilot.ts:115`) передаёт запуск в
`Autopilot.start`; `:118` — `override: override === true`. Поле `override` в схеме канала необязательное
(`src/shared/ipc/autopilot.ts:234`); `true` в нём значит «Start anyway»: запуск идёт, даже если тот же Epic уже
выполняет Run на другой Machine. Без него `Autopilot.start` отказывает с `RunningElsewhere`
(`src/main/autopilot/run.ts:1372`), и окно показывает, где идёт тот Run.

Выживший mutant: `override === true` → `override !== false`. Test-ы остаются зелёными: stub `start` в блоке
`the autopilot channels` (`test/contract/autopilot.test.ts:1103`) не записывает `override`. С таким кодом обычный
Start без «Start anyway» (поле не передано) идёт как «Start anyway»: два Run-а одного Epic-а на двух Machine
работают с одними Ticket-ами и PR одновременно.

## Что делаем

Добавить test в `test/contract/autopilot.test.ts`, в блок `the autopilot channels` (`:1103`): `autopilotHandlers`
со своим stub-ом `start`, который записывает опции; вызов `autopilot.start` без `override` → stub получил
`override: false`; вызов с `override: true` → `override: true`. Существующий `register()` (`:1106`) не менять.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/contract/autopilot.test.ts`: с mutant-ом «`override === true` → `override !== false`»
      (`src/main/ipc/autopilot.ts:118`) он красный, без mutant-а — зелёный. Исполнитель ставит mutant в своём
      worktree, запускает test (`node scripts/vitest-electron.mjs test/contract/autopilot.test.ts`), снимает mutant
      (`git checkout -- src/main/ipc/autopilot.ts`) и записывает оба exit code как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/autopilot.test.ts` exit 1 with mutant override !== false at src/main/ipc/autopilot.ts:118, exit 0 without it · mac - · 8daf065c60d2dbbd4ad3b1de3188ff808bcc6426
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/autopilot.test.ts` exit 0, 60 of 60; the diff adds one it block and two imports only · mac - · 8daf065c60d2dbbd4ad3b1de3188ff808bcc6426
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/contract/autopilot.test.ts` — критерии 1 и 2 (extend: блок `the autopilot channels`, `:1103`)

## Где в коде

- `src/main/ipc/autopilot.ts` — handler `autopilotStart` (`:115`), `override` (`:118`).
- `src/main/autopilot/run.ts` — отказ `RunningElsewhere` без `override` (`:1372`).
- `test/contract/autopilot.test.ts` — блок `the autopilot channels` (`:1103`), `register()` (`:1106`).

## Итог

- Только test: код и так был верен, новый test без mutant-а зелёный.
- `test/contract/autopilot.test.ts:1204` — свой stub `start` записывает `options.override` и, как `Autopilot.start`,
  отказывает `RunningElsewhere`, когда запуск не «Start anyway». Вызов без `override` и с `override: false` → ответ
  `runningElsewhere` (Epic, Machine и текст отказа), stub получил `false`; с `override: true` → состояние Run-а, stub
  получил `true`.
- С mutant-ом «`override === true` → `override !== false`» (`src/main/ipc/autopilot.ts:118`) — exit 1, красный только
  новый test; с mutant-ом «`override: true`» — exit 1, красный только новый test; без mutant-ов — exit 0, 60 из 60.
  Каждый mutant снят `git checkout -- src/main/ipc/autopilot.ts`.
- `register()` и остальные test-ы не менялись; в import из `src/main/autopilot/run` добавлены `RunningElsewhere` и
  `runningElsewhere`.
