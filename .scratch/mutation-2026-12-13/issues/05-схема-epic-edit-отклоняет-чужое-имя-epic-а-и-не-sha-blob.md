# 05 — Схема `epic.edit` отклоняет чужое имя Epic-а и blob, который не SHA

Type: task
Status: claimed 2026-12-13T01:12Z
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находки M1 и M2

Кто: агент. Глубина review — `medium` (test охраняет путь записи и аргумент git).

## Что происходит

На базовом коммите `9bd6ece6f` правка документа Epic-а в worfy идёт по IPC-каналу `epic.edit` (и `epic.undo`); схема
запроса проверяет имя Epic-а и версию файла:

- `src/shared/ipc/epic-edit.ts:60` — `epic: z.string().min(1).max(255).regex(EPIC_NAME)` (`EPIC_NAME` —
  `src/shared/ipc/tickets.ts:11`, имя без `/`, `\` и не `.` или `..`).
- `src/main/ipc/epic.ts:409` — `readOnlyReason` разрешает правку файла под `<ticketsRoot>/<epic>`.
- `src/shared/ipc/epic-edit.ts:17` — `OBJECT_ID = /^[0-9a-f]{40,64}$/u`; им проверяется `version.blob` (`:24`).
- `src/main/ipc/epic-edit.ts:100` — `blobText` отдаёт этот blob в `git cat-file blob <blob>` (зовётся с `:121`).

Выжившие mutant-ы, test-ы с ними зелёные:

- M1: без `.regex(EPIC_NAME)` (`:60`) Epic `'../..'` проходит схему. Для `readOnlyReason` «папка Epic-а» становится
  папкой выше `.scratch`, и код продукта открывается для правки в обход Ticket-а и gate.
- M2: ослабленный `OBJECT_ID` (`:17`) пускает в `git cat-file blob` значения вроде `HEAD:src/x` (любой файл
  репозитория) или `--batch` (флаг вместо объекта).

## Что делаем

Добавить test-ы в `test/contract/epic-edit.test.ts`, раздел «the edit channels» (`:134`):

1. `epic.edit` с Epic `'../..'` отклонён схемой; файл на диске не изменён.
2. `epic.edit` с `version: { kind: 'main', blob: '--batch' }` и с `blob: 'HEAD:src/x'` отклонён схемой; git с этим
   blob-ом не запускался.

Если test-ы покажут, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Test 1: с mutant-ом M1 (`.regex(EPIC_NAME)` снят, `src/shared/ipc/epic-edit.ts:60`) он красный, без mutant-а —
      зелёный. Test 2: с mutant-ом M2 (`OBJECT_ID` ослаблен до `/^.+$/u`, `:17`) он красный, без mutant-а — зелёный.
      Исполнитель ставит каждый mutant отдельно в своём worktree, запускает test
      (`node scripts/vitest-electron.mjs test/contract/epic-edit.test.ts`), снимает mutant (`git checkout`) и
      записывает оба exit code каждого как evidence.
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/contract/epic-edit.test.ts` — критерии 1 и 2 (extend: раздел «the edit channels», `:134`)

## Где в коде

- `src/shared/ipc/epic-edit.ts` — `OBJECT_ID` (`:17`), `version.blob` (`:24`), `target.epic` (`:60`), `epicEdit` (`:73`).
- `src/main/ipc/epic-edit.ts` — `blobText` (`:99`), вызов (`:121`).
- `src/main/ipc/epic.ts` — `readOnlyReason` (`:403`), файл Epic-а (`:409`).
- `test/contract/epic-edit.test.ts` — раздел «the edit channels» (`:134`).
