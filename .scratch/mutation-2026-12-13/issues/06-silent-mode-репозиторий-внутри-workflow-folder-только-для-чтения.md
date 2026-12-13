# 06 — Silent mode: репозиторий внутри Workflow folder остаётся только для чтения

Type: task
Status: claimed 2026-12-13T05:14Z
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находка M3

Кто: агент. Глубина review — `medium` (test охраняет запрет записи в репозиторий Project-а).

## Что происходит

На базовом коммите `9bd6ece6f` Silent mode — режим, в котором worfy ничего не пишет в репозитории Project-а, а статус
и документы Epic-ов живут в отдельной Workflow folder (ADR-0005). Правка документа решается так:

- `src/main/ipc/epic.ts:403-411` — `readOnlyReason`. В Silent mode (`:405`) список репозиториев — пути `layout.repos`
  и корень Project-а, если Workflow folder не лежит в нём (`:406`).
- `:407` — файл внутри любого из этих репозиториев только для чтения: «a file of a repository of the Project: worfy
  writes nothing there».
- `:409` — иначе файл Epic-а или документ (`DOCUMENT`) можно править.

Выживший mutant: проверка `:407` снята. Test-ы остаются зелёными: в test-ах Silent mode (`test/contract/epic-edit.test.ts:256`)
репозиторий лежит вне Workflow folder, и его файлы отсекает граница чтения раньше, чем `readOnlyReason`. Когда
репозиторий лежит внутри Workflow folder, его README попадает в границу чтения и подходит под `DOCUMENT`. С таким
mutant-ом worfy даёт править README репозитория Project-а, и Silent mode пишет в репозиторий вопреки ADR-0005.

## Что делаем

Добавить test в `test/contract/epic-edit.test.ts`, раздел «Silent mode» (`:256`): layout, где репозиторий Project-а
лежит внутри Workflow folder, в репозитории есть `README.md`. `epic.read` или `epic.material` этого файла отдаёт
`readOnly` с причиной про репозиторий Project-а; `epic.edit` этого файла отказывает и файл не меняет.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/contract/epic-edit.test.ts`: с mutant-ом «проверка репозиториев снята»
      (`src/main/ipc/epic.ts:407`) он красный, без mutant-а — зелёный. Исполнитель ставит mutant в своём worktree,
      запускает test (`node scripts/vitest-electron.mjs test/contract/epic-edit.test.ts`), снимает mutant
      (`git checkout`) и записывает оба exit code как evidence.
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/contract/epic-edit.test.ts` — критерии 1 и 2 (extend: раздел «Silent mode», `:256`)

## Где в коде

- `src/main/ipc/epic.ts` — `readOnlyReason` (`:403`), список репозиториев (`:406`), проверка (`:407`).
- `test/contract/epic-edit.test.ts` — раздел «Silent mode» и его layout (`:256`, `:260`).
