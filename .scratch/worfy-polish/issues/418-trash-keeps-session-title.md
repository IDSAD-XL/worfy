# 418 — Trash называет удалённую Session её именем, а не id

Type: task
Status: claimed 2026-12-25T01:04Z
Branch: worfy-polish/418
Blocked by: 412
Source: review 407 и 412, 2026-12-25; прочитано в коде

Кто: агент. Глубина review — `low`.

## Что происходит

`titleOfNode` (`src/main/layout/trash.ts`) берёт имя из `data.text` или `data.title` Node-а. У Session Node этих полей нет, поэтому в Trash строка Session стоит под id. Две удалённые Session не отличить, и Restore жмут наугад. То же с Terminal, если его имя хранится не в Node.

## Что делаем

- При удалении main записывает в запись Trash имя, которое Session показывает на Canvas в этот момент (заданное человеком, иначе то, что видно в заголовке). Возьми место, откуда имя берёт сам Session Node; второго правила не заводи.
- Запись без этого поля (прежняя версия worfy) читается, как сейчас. Прежняя версия читает новую запись.
- Имени нет — слова вместо id: `Session` и время удаления уже видны; id остаётся в tooltip.
- Имя Session может содержать личное: оно остаётся в папке данных worfy, как и сам Layout, и уходит на Linked machine по тем же правилам, что имя Session на Canvas (Masking). Проверь это и назови место.
- Отказ отмены удаления (toast) называет Session тем же именем (`trashReason`, `src/renderer/canvas/history.ts`).

## Готово, когда

- [ ] Test-ы: Session с именем и без, Terminal, прежняя запись, Linked machine; красные без исправления.
- [ ] Прежние test-ы Trash зелёные, mutant-ы красные. `docs/features` о Trash говорит то же, что код.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/layout/trash.ts` — `titleOfNode`, `summaryOf`
- `src/shared/ipc/trash.ts` — `trashEntrySchema`
- `src/renderer/canvas/overlays/TrashPopover.tsx`
