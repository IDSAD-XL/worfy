# 10 — Turn, который после Stop всё же закончился нормально, не помечается прерванным

Type: task
Status: claimed 2026-12-13T04:01Z
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находка M8

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `76a5016f1` Session отдаёт в окно событие `result` в конце каждого turn-а
(`src/main/agent/session.ts:1366`). Поле `interrupted` (`:1369`) — `true`, если Vendor сам назвал turn прерванным, или
если человек нажал Stop (`agent.interrupt`) и turn кончился ошибкой. Turn, который закончился нормально, хотя Stop был
нажат, прерванным не считается (комментарий `:1367`).

Выживший mutant: `(this.interrupted && event.isError)` → `this.interrupted`. Test-ы остаются зелёными: test Stop
(`test/contract/agent-session.test.ts:257`) проверяет только turn, который Stop действительно оборвал (`isError: true`).
С таким кодом turn, который успел закончиться нормально, помечен прерванным: полный ответ выглядит для окна и для всех, кто
читает `interrupted`, как оборванный.

## Что делаем

Добавить test в `test/contract/agent-session.test.ts`, рядом с test-ом Stop (`:257`): fake agent на `interrupt`
отвечает обычным концом turn-а (`result` с `isError: false`). Для этого нужен свой сценарий fake agent-а в
`test/fixtures/agent-scripts/` (образец — `interrupt.jsonl`). Ожидается: `result` с `isError: false` и
`interrupted: false`, Session `idle`.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/contract/agent-session.test.ts`: с mutant-ом «`(this.interrupted && event.isError)` →
      `this.interrupted`» (`src/main/agent/session.ts:1369`) он красный, без mutant-а — зелёный. Исполнитель ставит
      mutant в своём worktree, запускает test (`node scripts/vitest-electron.mjs test/contract/agent-session.test.ts`),
      снимает mutant (`git checkout`) и записывает оба exit code как evidence.
- [ ] Ни один существующий test и ни один существующий сценарий fake agent-а не изменён; остальные test-ы файла зелёные.
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/contract/agent-session.test.ts` — критерии 1 и 2 (extend: рядом с test-ом Stop, `:257`)

## Где в коде

- `src/main/agent/session.ts` — событие `result` (`:1366`), правило `interrupted` (`:1367`, `:1369`).
- `test/contract/agent-session.test.ts` — test Stop посреди turn-а (`:257`).
- `test/fixtures/agent-scripts/` — сценарии fake agent-а, образец `interrupt.jsonl`.
