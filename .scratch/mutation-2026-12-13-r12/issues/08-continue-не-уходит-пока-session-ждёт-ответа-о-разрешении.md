# 08 — «continue» не уходит, пока Session Orchestrator-а ждёт ответа о разрешении

Type: task
Status: claimed 2026-12-13T12:27Z
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находка S20-M3

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `171ecb27b` Auto-continue (`OrchestratorContinue`, `src/main/agent/orchestrator-continue.ts`) после ошибки
API (529) или упора в Limits ждёт и шлёт Session Orchestrator-а «continue». Перед отправкой — по таймеру или по
кнопке «Retry now» (`retryNow`, `:208`) — `ready` (`:417`) проверяет Session: если она не `idle`
(`session.state !== 'idle'`, `:434`), ожидание снимается, ничего не уходит, а в Session пишется строка
`worfy: a turn is under way; nothing was sent, its end decides` (`:437`).

Выживший mutant S20-M3: `session.state !== 'idle'` → `session.state === 'busy'`. Если таймер retry или Limits сработал,
пока Session в `needs_permission` (ждёт ответа человека о разрешении) или `starting`, «continue» уходит. Оно встаёт в
очередь за ход человека и потом идёт ходом, которого никто не просил. Test «a turn under way when the timer fires»
(`test/contract/orchestrator-continue.test.ts:463`) проверяет только `busy`.

## Что делаем

Добавить test в `test/contract/orchestrator-continue.test.ts`, блок «Retry now, Cancel and the wait's changes for the
countdown» (`:664`), по образцу `:665` (ожидание retry после 529, `retryNow`) и `:463` (строка «a turn is under way»).

1. Ожидание retry после 529, как в `:665`: `harness({ script: 'orchestrator-continue-overloaded' })`, `h.open()`,
   `h.write(PERSON)`, дождаться таймера.
2. Session переводится в `needs_permission`. Самый узкий способ из двух: (а) новый fixture-script в
   `test/fixtures/agent-scripts/`, где ход после 529 спрашивает разрешение (по образцу
   `orchestrator-continue-permission-push.jsonl`, `:580`); (б) необязательная опция harness-а (`:165`), которая
   подменяет `state` в deps `session` так же, как `forceUnattended` (`:180`) подменяет `unattended`, по умолчанию
   поведение то же.
3. `h.continuer.retryNow(PROJECT)` → в Session не ушло «continue» (`h.messages()` — только `PERSON`), ожидание снято,
   последняя строка `h.notices()` — `worfy: a turn is under way; nothing was sent, its end decides`.

С mutant-ом на шаге 3 «continue» отправлено.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/contract/orchestrator-continue.test.ts`: с mutant-ом «`session.state !== 'idle'` →
      `session.state === 'busy'`» (`src/main/agent/orchestrator-continue.ts:434`) красный, без mutant-а — зелёный.
      Исполнитель ставит mutant в своём worktree, запускает test
      (`node scripts/vitest-electron.mjs test/contract/orchestrator-continue.test.ts`), снимает mutant
      (`git checkout -- src/main/agent/orchestrator-continue.ts`) и записывает оба exit code как evidence.
- [ ] Ни один существующий test не изменён (новый fixture-script или новая опция harness-а с прежним поведением по
      умолчанию — не изменение); остальные test-ы файла зелёные.
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/contract/orchestrator-continue.test.ts` — критерий 1 (extend: блок «Retry now, Cancel and the wait's changes for the countdown», `:664`; образцы `:665` и `:463`; harness, `:165`)

## Где в коде

- `src/main/agent/orchestrator-continue.ts` — `retryNow` (`:208`), `ready` (`:417`), проверка состояния (`:434`), строка «a turn is under way» (`:437`).
- `test/contract/orchestrator-continue.test.ts` — harness (`:165`), `forceUnattended` (`:180`), test `needs_permission` (`:580`), test «a turn under way» (`:463`), test Retry now (`:665`).
- `test/fixtures/agent-scripts/orchestrator-continue-permission-push.jsonl` — образец fixture-а с запросом разрешения.
