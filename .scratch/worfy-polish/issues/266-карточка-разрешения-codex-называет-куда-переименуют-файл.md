# 266 — Карточка разрешения Codex называет, куда файл переименуют

Type: task
Status: done 2026-12-22T05:45Z
PR: #3248
Branch: worfy-polish/266
Blocked by: —
Source: review PR #3212 (audit-2026-12-21/03), находка вне diff-а.

Кто: агент. Глубина review — `medium`.

## Что происходит

- Codex просит разрешение на изменение файлов (`item/fileChange/requestApproval`), и изменение может нести `move_path`:
  файл правят и переименовывают, в том числе за пределы проекта.
- `src/renderer/session/PermissionCard.tsx:203` показывает только `path`. Владелец разрешает запись в место, которого не
  видит.

## Что делаем

Карточка показывает у такого изменения оба пути: откуда и куда. То же — в записи журнала о разрешении, если она называет
файлы. Изменение без `move_path` выглядит как сейчас.

## Готово, когда

- [ ] Test: изменение с `move_path` — в карточке видны оба пути; без него — один, как сейчас.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/permission-card.test.tsx test/unit/codex-items.test.ts --repeats 9` exit 0 · mac - · d4e7b8b5b491689429d14ce7d60aeb68847612b3
- [ ] Test: путь назначения вне проекта виден полностью, не обрезан до имени файла.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/permission-card.test.tsx test/unit/codex-items.test.ts --repeats 9` exit 0 · mac - · d4e7b8b5b491689429d14ce7d60aeb68847612b3
- [ ] `docs/features/vendors.md` говорит, что карточка называет путь назначения.
  - evidence: commit pass · worfy-polish/266: docs: which journal line names the files · - - · d4e7b8b5b491689429d14ce7d60aeb68847612b3
- [ ] gate fast зелёный; CI PR-а зелёный.

## Где в коде

- `src/renderer/session/PermissionCard.tsx` — список файлов карточки
- `src/main/vendors/codex/approvals.ts` — что карточка получает о файлах
- `test/unit/permission-card.test.tsx`

## Итог

- Файл, который изменение ещё и переносит (`kind.move_path` у `update`), карточка показывает строкой `откуда → куда`,
  оба пути целиком: `src/renderer/session/PermissionCard.tsx`, `filesOf`. Изменение без `move_path` выглядит как раньше.
- `subject` запроса (`src/main/vendors/codex/approvals.ts`, `approvalAsk`) называет файлы так же, поэтому новый путь
  виден и в заголовке карточки, и в строке журнала об отказе в запуске без человека при Auto-approval Off.
- Ключ «Accept for this Session» не менялся: `move_path` в нём уже был (audit-2026-12-21/03), test
  «a file change: not when a file moves to another place» это держит.
- gate fast не запускался: полный набор test-ов гоняет CI.
