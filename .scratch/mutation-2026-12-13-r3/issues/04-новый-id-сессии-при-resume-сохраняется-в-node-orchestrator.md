# 04 — Новый id сессии, который пришёл при resume, сохраняется в данных Node Orchestrator-а

Type: task
Status: done 2026-12-13T08:51Z
PR: #3027
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — HIGH», находка H1

Кто: агент. Глубина review — `medium`.

## Что происходит

На коммите `76a5016f1` Node Orchestrator-а хранит в своих данных id сессии Claude Code (`sessionId`), чтобы после
перезапуска приложения продолжить тот же разговор. Событие `init` Session обрабатывается в
`src/main/agent/orchestrator.ts:856`:

- `:858` — новая сессия (первый `init` нового run-а, смена Vendor-а или account-а) записывает свой id и считает
  стоимость с нуля.
- `:872` — resume сохранённой сессии: если `init` пришёл с другим id, чем сохранённый (`entry.savedSessionId`), новый id
  записывается в данные Node (`this.patch`, `:874`); иначе дописываются только account и отпечаток входа.

Выживший mutant: `event.sdkSessionId !== entry.savedSessionId` → `entry.savedSessionId === null`. Test-ы остаются
зелёными: test перезапуска (`test/contract/orchestrator.test.ts:263`) проверяет resume, где id не меняется. С таким
кодом resume, который получил новый id, оставляет в данных Node старый. После следующего перезапуска приложения
открывается старый разговор, и последние turn-ы молча пропадают из Orchestrator-а.

## Что делаем

Добавить test в `test/contract/orchestrator.test.ts`, рядом с test-ом перезапуска (`:263`): в данных Node сохранён id
`a`; при открытии Orchestrator делает resume `a`, а fake agent в `init` отвечает id `b`. Ожидается: в данных Node
(`data()`) `sessionId` — `b`, стоимость не обнулена.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/contract/orchestrator.test.ts`: с mutant-ом «`event.sdkSessionId !== entry.savedSessionId` →
      `entry.savedSessionId === null`» (`src/main/agent/orchestrator.ts:872`) он красный, без mutant-а — зелёный.
      Исполнитель ставит mutant в своём worktree, запускает test
      (`node scripts/vitest-electron.mjs test/contract/orchestrator.test.ts`), снимает mutant (`git checkout`) и
      записывает оба exit code как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/orchestrator.test.ts` exit 1 with mutant event.sdkSessionId !== entry.savedSessionId -> entry.savedSessionId === null at orchestrator.ts:872, exit 0 without it · mac - · cc17f8f0428c342791acaeec22aeac844afb282f
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/orchestrator.test.ts` exit 0, 49 of 49 passed; git diff shows only an added test · mac - · cc17f8f0428c342791acaeec22aeac844afb282f
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/contract/orchestrator.test.ts` — критерии 1 и 2 (extend: рядом с test-ом перезапуска, `:263`)

## Где в коде

- `src/main/agent/orchestrator.ts` — событие `init` (`:856`), новая сессия (`:858`), сравнение id при resume (`:872`), запись id (`:874`).
- `test/contract/orchestrator.test.ts` — test перезапуска с resume (`:263`).

## Итог

- Новый test «after a restart keeps the new session id that the resumed session reports, and its cost»
  (`test/contract/orchestrator.test.ts:291`): в данных Node сохранён id `sdk-a` и стоимость 1; обёртка фабрики
  подменяет для fake agent-а resume `sdk-a` на `sdk-b`, Orchestrator просит resume `sdk-a`, а `init` приходит с
  `sdk-b`. После первого ответа данные Node — ровно `{ sessionId: 'sdk-b', costUsd: 1 }`.
- Код верен и сейчас: правки в `src/main/agent/orchestrator.ts` нет. Существующие test-ы не тронуты.
- Mutant-ы в своём worktree (`node scripts/vitest-electron.mjs test/contract/orchestrator.test.ts`, каждый снят
  `git checkout`): mutant Ticket-а «`event.sdkSessionId !== entry.savedSessionId` → `entry.savedSessionId === null`»
  (`:872`) — exit 1, красный только новый test; «ветка resume пишет ещё `costUsd: 0`» — exit 1, красный новый test;
  «строка `this.patch` ветки resume удалена» — exit 1, красные 7 test-ов. Без mutant-а — exit 0, 49 из 49.
- Code story: [stories/04](../stories/04-новый-id-сессии-при-resume-сохраняется-в-node-orchestrator.md).
