# 09 — Закрытый человеком fail не открывает first-run screen снова

Type: task
Status: done 2026-12-13T08:51Z
PR: #3027
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находка M4

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `7e9837745` на старте приложения handler `firstRunStartup` (`src/main/ipc/first-run.ts:392`) решает,
открывать ли first-run screen. Когда человек закрывает screen, файл-mark (`first-run.json`) запоминает строки, которые
тогда были в fail (`failing`). На старте screen открывается только из-за нового fail: `:404` —
`local.checks.some((check) => opensAtStart(check) && !mark.failing.includes(check.id))`.

Выживший mutant: убрано `&& !mark.failing.includes(check.id)`. Test-ы остаются зелёными: test-ы блока
`the first-run screen at start` (`test/contract/first-run-checks.test.ts:1270`) пишут mark с `failing: []`. С таким
кодом screen открывается на каждом старте из-за fail, который человек уже видел и закрыл.

## Что делаем

Добавить test в `test/contract/first-run-checks.test.ts`, в блок `the first-run screen at start` (`:1270`), по образцу
`:1364`: mark `{ closedAt, failing: ['harness'] }`, строка `harness` в fail (`handlers(() => 'fail')`, helper на `:1294`), у неё
`opensFirstRun` не `false` → `startup()` отвечает `show: false`; та же строка при mark с `failing: []` → `show: true`.

Test-ы first-run зависают, когда идут вместе (spec.md, «Заметки прогона»): запускать только этот блок через `-t`.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/contract/first-run-checks.test.ts`: с mutant-ом «убрать `!mark.failing.includes(check.id)`»
      (`src/main/ipc/first-run.ts:404`) он красный, без mutant-а — зелёный. Исполнитель ставит mutant в своём
      worktree, запускает test (`node scripts/vitest-electron.mjs test/contract/first-run-checks.test.ts -t "the
      first-run screen at start"`), снимает mutant (`git checkout -- src/main/ipc/first-run.ts`) и записывает оба exit
      code как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/first-run-checks.test.ts -t "the first-run screen at start"` exit 1 with the mutant (drop !mark.failing.includes(check.id)), exit 0 without it · mac - · a97f0e24bfecd5016e85554a43c6a685ee49f04a
- [ ] Ни один существующий test не изменён; остальные test-ы блока зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/first-run-checks.test.ts` exit 0 (114 passed); the diff only adds a test · mac - · a97f0e24bfecd5016e85554a43c6a685ee49f04a
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: test-run pass · `pnpm lint` exit 0, `pnpm typecheck` exit 0 · mac - · a97f0e24bfecd5016e85554a43c6a685ee49f04a

## Тесты

- `test/contract/first-run-checks.test.ts` — критерии 1 и 2 (extend: блок `the first-run screen at start`, `:1270`)

## Где в коде

- `src/main/ipc/first-run.ts` — `firstRunStartup` (`:392`), новый fail (`:404`).
- `test/contract/first-run-checks.test.ts` — блок `the first-run screen at start` (`:1270`), образец со строками `rows` (`:1364`).

## Итог

- Новый test `test/contract/first-run-checks.test.ts:1466` («a fail the user already saw and closed does not open the
  screen again…»): строка `harness` в fail, mark `failing: ['harness']` → `startup()` отвечает `show: false`; та же
  строка при mark `failing: []` → `show: true`.
- Код верен и сейчас: test без mutant-а зелёный (exit 0), код не менялся.
- Mutant «убрать `&& !mark.failing.includes(check.id)`» (`src/main/ipc/first-run.ts:404`) — exit 1, красный только
  новый test.
- Mutant «`readMark` теряет `failing`» (`:286`, `failing: []`) до этого тоже выживал — exit 1, красный только новый test.
- Mutant «`&&` → `||`» (`:404`) — exit 1, красные новый test и четыре прежних.
- Весь файл `test/contract/first-run-checks.test.ts` одним запуском — exit 0, 114 test-ов, не завис.
