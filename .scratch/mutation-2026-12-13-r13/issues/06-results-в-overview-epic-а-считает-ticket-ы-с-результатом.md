# 06 — «Results» в Overview Epic-а считает Ticket-ы с результатом, а не все

Type: task
Status: done 2026-12-13T13:03Z
PR: #3086
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находка S22-M8

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `cbfce7c84` вкладка Overview экрана Epic-а показывает сводку «Work» (`WorkSummary`,
`src/renderer/epic-overview/EpicOverview.tsx:279`): число PR и число результатов. Результат есть у Ticket-а с разделом
Result: `const results = overview.tickets.filter((ticket) => ticket.result !== null).length` (`:281`); значение стоит
после «Results» (`:290`–`:291`), ноль — «none yet».

Выживший mutant S22-M8: `tickets.filter((t) => t.result !== null).length` → `tickets.length`. «Results» показывает
число всех Ticket-ов, и человек думает, что результатов больше, чем есть. Test Overview
(`test/unit/epic-overview-view.test.tsx:240`) проверяет другие сводки, а сводку «Work» — нет.

## Что делаем

Добавить test в `test/unit/epic-overview-view.test.tsx`, блок «the tabs» (`:218`), рядом с test-ом Overview (`:240`).
Проверка — через текст на экране.

1. `view()` (`:169`) с фикстурой по умолчанию: три Ticket-а (`readOf`, `:105`), раздел Result только у первого
   (`:86`).
2. В `screen.getByTestId('epic-overview-work-summary')` значение (`dd`) сразу после `dt` «Results» — `1`.
3. `view(readOf({ tickets: [] }))` (в отдельном `it` или после `cleanup`) → там же «none yet».

С mutant-ом на шаге 2 там `3`.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/unit/epic-overview-view.test.tsx`: с mutant-ом «`tickets.filter((t) => t.result !== null).length`
      → `tickets.length`» (`src/renderer/epic-overview/EpicOverview.tsx:281`) красный, без mutant-а — зелёный.
      Исполнитель ставит mutant в своём worktree, запускает test
      (`node scripts/vitest-electron.mjs test/unit/epic-overview-view.test.tsx`), снимает mutant
      (`git checkout -- src/renderer/epic-overview/EpicOverview.tsx`) и записывает оба exit code как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/epic-overview-view.test.tsx` exit 0 clean; exit 1 with mutant S22-M8 (Received "3") · mac - · f334a8ff9dc4543a88a1563365b667e9032b6e0d
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/epic-overview-view.test.tsx` exit 0, 27 of 27 · mac - · f334a8ff9dc4543a88a1563365b667e9032b6e0d
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/unit/epic-overview-view.test.tsx` — критерий 1 (extend: блок «the tabs», `:218`; образец — `:240`)

## Где в коде

- `src/renderer/epic-overview/EpicOverview.tsx` — `WorkSummary` (`:279`, счёт на `:281`, «Results» на `:290`–`:291`).
- `test/unit/epic-overview-view.test.tsx` — файл Ticket-а с Result (`:86`), `readOf` (`:100`), `view` (`:169`), блок «the tabs» (`:218`), test Overview (`:240`).

## Итог

- Код верен: правки в `src/renderer/epic-overview/EpicOverview.tsx` нет, PR добавляет только test.
- Новый test `test/unit/epic-overview-view.test.tsx:255-267` (блок «the tabs») берёт в сводке «Work» значение сразу
  после `dt` «Results»: с фикстурой по умолчанию (три Ticket-а, раздел Result только у первого) там `1`, у Epic-а
  без Ticket-ов — «none yet». Существующие test-ы не менялись.
- Mutant-ы: S22-M8 «`tickets.filter((t) => t.result !== null).length` → `tickets.length`» (`:281`) — test красный,
  exit 1 (получено `3`); «`results === 0 ? 'none yet' : results` → `results`» (`:291`) — красный, exit 1
  (получено `0`). Без mutant-ов — exit 0, 27 test-ов.
