# 01 — push guard доходит до настоящего Claude Code: `git push` запуска по расписанию ждёт владельца

Type: task
Status: claimed 2026-12-13T09:21Z
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — HIGH», находка S19-H1

Кто: агент. Глубина review — `medium`.

## Что происходит

На коммите `7aa0b65d9` Session на настоящем Claude Code (не fake agent) собирает `sdkQueryFactory`
(`src/main/vendors/claude/query.ts:423`). Её настройки дают `sessionOptions`, и в вызов передаётся push guard запуска по
расписанию: `...(request.pushGuard === undefined ? {} : { pushGuard: request.pushGuard })` (`:510`). Push guard —
проверка в PreToolUse hook (до запуска инструмента): `git push` Session без человека ждёт одобрения владельца
(worfy-schedules ticket 06). В `sessionOptions` он встаёт последним в цепочку guard-ов
(`src/main/vendors/claude/options.ts:967`).

Выживший mutant S19-H1: строка `:510` удалена. Session по расписанию на настоящем Claude Code остаётся без push guard-а,
и её `git push` уходит без одобрения владельца. Все 17 test-файлов, которые импортируют `query.ts`, зелёные:
`test/contract/schedule-claude-push.test.ts:83` идёт через fake agent и зовёт `sessionOptions` сам, минуя
`sdkQueryFactory`, а `test/unit/agent-query-factory.test.ts` проверяет hook-и memory guard-а и Product Session, но не
push guard.

## Что делаем

Добавить test в `test/unit/agent-query-factory.test.ts`. Ближайший образец — блок «the memory guard of a Session that
starts without a person» (`:157`): `hooksOf` (`:166`) зовёт `sdkQueryFactory()` и отдаёт PreToolUse hook через
`fakePreToolUse`, `call` (`:171`) строит вызов инструмента. Test ставится в этот блок или в новый рядом с тем же
окружением (`beforeEach` блока, `:159`).

1. `hooksOf({ ...request(), cwd: join(home, 'repo'), pushGuard: () => ({ allow: false, reason: 'push waits' }) })`.
   Guard имеет тип `ToolUseGuard` (`src/main/vendors/claude/options.ts:472`): отказ — `{ allow: false, reason }`
   (`ProductToolDecision`, `src/main/agent/product-guard.ts:49`); отчёт прогона писал `{ decision: 'deny', … }`, это
   уже форма ответа hook-а.
2. Hook на `call('Bash', { command: 'git push origin main' })` → `toMatchObject({ decision: 'deny', reason: 'push waits' })`.
3. Контроль: тот же запрос без `pushGuard` hook-а не даёт (как test «adds no hook and no variable to a Session without
   them», `:223`), чтобы отказ точно шёл от переданного guard-а.

С mutant-ом `hooksOf` возвращает `undefined`: hook-а нет, и вызов на шаге 2 падает.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/unit/agent-query-factory.test.ts`: с mutant-ом «строка
      `...(request.pushGuard === undefined ? {} : { pushGuard: request.pushGuard })` удалена»
      (`src/main/vendors/claude/query.ts:510`) красный, без mutant-а — зелёный. Исполнитель ставит mutant в своём
      worktree, запускает test (`node scripts/vitest-electron.mjs test/unit/agent-query-factory.test.ts`), снимает
      mutant (`git checkout -- src/main/vendors/claude/query.ts`) и записывает оба exit code как evidence.
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/unit/agent-query-factory.test.ts` — критерий 1 (extend: блок memory guard-а, `:157`; `hooksOf`, `:166`; `call`, `:171`)

## Где в коде

- `src/main/vendors/claude/query.ts` — `sdkQueryFactory` (`:423`), push guard в `sessionOptions` (`:510`), `fakePreToolUse` (`:362`).
- `src/main/vendors/claude/options.ts` — `ToolUseGuard` (`:472`), push guard последним в цепочке (`:967`).
- `test/unit/agent-query-factory.test.ts` — `request` (`:32`), блок memory guard-а (`:157`), `hooksOf` (`:166`), `call` (`:171`).
