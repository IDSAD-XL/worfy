# 05 — Схема `epic.edit` отклоняет чужое имя Epic-а и blob, который не SHA

Type: task
Status: done 2026-12-13T04:15Z
PR: #2919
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/epic-edit.test.ts` with M1 (regex EPIC_NAME removed) exit 1, without exit 0; with M2 (OBJECT_ID /^.+$/u) exit 1, without exit 0 · mac - · 19979406a04c90cd5dd08e81ea2389663e7f884e
  - evidence: review pass · PR #2919 · - - · 87a1e7e0b1955e7b55fcec182b5f841df8162991
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/epic-edit.test.ts` exit 0 (19 of 19); git diff of the file adds two tests only · mac - · 19979406a04c90cd5dd08e81ea2389663e7f884e
  - evidence: review pass · PR #2919 · - - · 87a1e7e0b1955e7b55fcec182b5f841df8162991
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/49058267405/job/150910591467 · ci - · 87a1e7e0b1955e7b55fcec182b5f841df8162991

## Тесты

- `test/contract/epic-edit.test.ts` — критерии 1 и 2 (extend: раздел «the edit channels», `:134`)

## Где в коде

- `src/shared/ipc/epic-edit.ts` — `OBJECT_ID` (`:17`), `version.blob` (`:24`), `target.epic` (`:60`), `epicEdit` (`:73`).
- `src/main/ipc/epic-edit.ts` — `blobText` (`:99`), вызов (`:121`).
- `src/main/ipc/epic.ts` — `readOnlyReason` (`:403`), файл Epic-а (`:409`).
- `test/contract/epic-edit.test.ts` — раздел «the edit channels» (`:134`).

## Итог

- Код не менялся: схема `epic.edit` и `epic.undo` уже отклоняет оба случая. Добавлены два test-а в
  `test/contract/epic-edit.test.ts`; существующие test-ы не тронуты.
- Test 1 (`:368`, раздел «Silent mode»): файл `product/sync/run.sh` в Workflow folder, вне папки Epic-а. С Epic
  `demo-sync` правка отклонена как product code; с Epic `'../..'` и `'..'` `epic.edit` и `epic.undo` отклонены схемой
  (`invalid input`, поле `epic`), файл и Workflow folder не изменены, в data folder ничего не записано. С mutant-ом
  M1 test красный (exit 1): правка с `'../..'` проходит (`ok: true`) и переписывает файл кода.
- Test 2 (`:248`, раздел «Full mode»): blob `--batch` и `HEAD:src/app.ts` отклонены схемой (`invalid input`, поле
  `version`); git-runner, подставленный в `deps.git`, ни разу не получил этот blob аргументом; в data folder ничего
  нет. С mutant-ом M2 test красный (exit 1): `--batch` уходит в `git cat-file blob`, ответ — «the version --batch is
  no blob of the repository».
- Без mutant-ов файл зелёный: 19 из 19, exit 0.
- Test-ы лежат в разделах «Full mode» и «Silent mode», а не в «the edit channels», как предлагал Ticket: у того
  раздела нет fixture-а — ни git-репозитория с main, где blob доходит до git, ни Workflow folder Silent mode, где
  правка пишет файл на диск. Без них test 1 не мог бы показать, что файл не тронут, а test 2 — что git не запущен.
