# 09 — запрос разрешения на вызов главного потока не попадает на строку Subagent-а

Type: task
Status: done 2026-12-21T02:47Z
PR: #3193
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находка S25-M1

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `d2e77091b` строки статуса Session (что сейчас делает агент и каждый его Subagent) строит `agentStatusLines`
(`src/renderer/session/agent-status.ts`). Для каждого работающего потока Subagent-а он берёт только те ожидающие запросы
разрешения, чей вызов принадлежит этому потоку:
`status.waiting.filter((each) => each.toolUseId !== null && calls.has(each.toolUseId))` (`:427`); забранные запросы
(`claimed`, `:428`) на главной строке уже не показываются.

Выживший mutant S25-M1: `&& calls.has(each.toolUseId)` удалено. Запрос разрешения на вызов главного потока, сделанный
пока работает Subagent, показывает «Waiting for your permission» на строке Subagent-а, а главная строка остаётся
«Running …»: человек ищет, кто ждёт ответа, не там.

## Что делаем

Добавить test в `test/unit/agent-status.test.tsx`, блок «the lines of Subagents, by parentToolUseId» (`:148`). Helper-ы
файла: `prompt` (`:20`), `call` (`:21`), `permission` (`:38`), `main` (`:66`), `sub` (`:67`); вызов Subagent-а `task`
(`:149`).

1. `events = [prompt(), task, call('b1', 'Bash', { command: 'ls' }, AT + 1200), permission('r1', 'b1', AT + 1600)]` —
   `b1` вызван главным потоком (без `parentToolUseId`), пока Subagent работает.
2. `main(events)` равно `{ key: 'wait:r1', text: 'Waiting for your permission', since: AT + 1600 }`.
3. `sub(events, 'task')?.text` — не «Waiting for your permission».

С mutant-ом главная строка — про вызов, а «Waiting for your permission» — на строке Subagent-а.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/unit/agent-status.test.tsx`: с mutant-ом «`each.toolUseId !== null && calls.has(each.toolUseId)`
      → `each.toolUseId !== null`» (`src/renderer/session/agent-status.ts:427`) красный, без mutant-а — зелёный.
      Исполнитель ставит mutant в своём worktree, запускает test
      (`node scripts/vitest-electron.mjs test/unit/agent-status.test.tsx`), снимает mutant
      (`git checkout -- src/renderer/session/agent-status.ts`) и записывает оба exit code как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/agent-status.test.tsx` exit 1 with mutant S25-M1 (calls.has removed), exit 0 without it · mac - · 19f32a2e48d4266220f2ed0705c7cc5c9a8d75ea
- [ ] Test проверяет текст строк, который видит человек; ни один существующий test не изменён; остальные test-ы файла,
      `test/unit/subagent-steps.test.tsx` и `test/unit/session-status-line.test.tsx` зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/agent-status.test.tsx test/unit/subagent-steps.test.tsx test/unit/session-status-line.test.tsx` exit 0 · mac - · 19f32a2e48d4266220f2ed0705c7cc5c9a8d75ea
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/unit/agent-status.test.tsx` — критерий 1 (extend: блок «the lines of Subagents, by parentToolUseId», `:148`)
- `test/unit/subagent-steps.test.tsx`, `test/unit/session-status-line.test.tsx` — критерий 2 (без изменений)

## Где в коде

- `src/renderer/session/agent-status.ts` — отбор ожиданий потока (`:427`), `claimed` (`:428`).
- `test/unit/agent-status.test.tsx` — `call` (`:21`), `permission` (`:38`), `main` (`:66`), `sub` (`:67`), блок `:148`.

## Итог

- Новый test «a permission request of a main-thread call made while a Subagent runs shows on the main line, not the
  Subagent’s» в `test/unit/agent-status.test.tsx:199-203`, в блоке «the lines of Subagents, by parentToolUseId»: главная
  строка — `{ key: 'wait:r1', text: 'Waiting for your permission', since: AT + 1600 }`, строка Subagent-а `task` — не
  «Waiting for your permission».
- Код верен и сейчас: правки в `src/renderer/session/agent-status.ts` нет. Существующие test-ы не тронуты; файл — 59
  passed; вместе с `subagent-steps` и `session-status-line` — 79 passed, exit 0.
- Mutant S25-M1 (`:427`, `&& calls.has(each.toolUseId)` удалено) — exit 1, красный только новый test (главная строка
  `tool:b1`). Mutant «отбор потока → `each !== null`» — exit 1, красный только новый test. Mutant «главная строка без
  фильтра `claimed`» (`:434`) новый test не ловит (его ловят два существующих). Без mutant-а — exit 0.
- `pnpm typecheck`, `pnpm lint` — exit 0. Code story — `../stories/09-запрос-разрешения-главного-потока-не-попадает-на-строку-subagent-а.md`.
