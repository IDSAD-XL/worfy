# 04 — Новый id сессии, который пришёл при resume, сохраняется в данных Node Orchestrator-а

Type: task
Status: claimed 2026-12-13T04:01Z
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
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/contract/orchestrator.test.ts` — критерии 1 и 2 (extend: рядом с test-ом перезапуска, `:263`)

## Где в коде

- `src/main/agent/orchestrator.ts` — событие `init` (`:856`), новая сессия (`:858`), сравнение id при resume (`:872`), запись id (`:874`).
- `test/contract/orchestrator.test.ts` — test перезапуска с resume (`:263`).
