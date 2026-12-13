# 06 — Silent mode: репозиторий внутри Workflow folder остаётся только для чтения

Type: task
Status: done 2026-12-13T08:51Z
PR: #3027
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/epic-edit.test.ts` exit 1 with the mutant (check of src/main/ipc/epic.ts:407 removed), exit 0 without it · mac - · 0d00dc3d0c7d38deeba40e1ad8e17a09d42113bb
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/epic-edit.test.ts` exit 0, 20 of 20 passed; no existing test changed · mac - · 0d00dc3d0c7d38deeba40e1ad8e17a09d42113bb
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/contract/epic-edit.test.ts` — критерии 1 и 2 (extend: раздел «Silent mode», `:256`)

## Где в коде

- `src/main/ipc/epic.ts` — `readOnlyReason` (`:403`), список репозиториев (`:406`), проверка (`:407`).
- `test/contract/epic-edit.test.ts` — раздел «Silent mode» и его layout (`:256`, `:260`).

## Итог

- Код не менялся: `readOnlyReason` (`src/main/ipc/epic.ts:403-411`, на `origin/main` строки те же) уже отказывает.
  Добавлен один test в `test/contract/epic-edit.test.ts:396` (раздел «Silent mode», на `origin/main` начинается с
  `:270`); существующие test-ы не тронуты.
- Layout test-а: корень Project-а `<Workflow folder>/app` и репозиторий `layout.repos` `<Workflow folder>/lib`, в
  каждом `README.md`. Документ Workflow folder вне репозиториев (`product/sync/notes.md`) открыт для правки
  (`readOnly: null`). README обоих репозиториев `epic.material` отдаёт с `readOnly` «a file of a repository of the
  Project» и без версии; `epic.edit` с настоящей версией файла на диске отказывает с той же причиной; оба README,
  Workflow folder и data folder не изменены.
- Mutant-ы, каждый снят `git checkout`, запуск `node scripts/vitest-electron.mjs test/contract/epic-edit.test.ts`:
  - проверка `:407` снята (`if (false && …)`) — exit 1;
  - из списка `:406` убраны пути `layout.repos` (остаётся корень) — exit 1, существующие test-ы этот mutant не ловили:
    в них корень и репозиторий — одна папка;
  - из списка `:406` убран корень Project-а (остаются `layout.repos`) — exit 1.
- Без mutant-ов — exit 0, 20 из 20. `pnpm typecheck` — exit 0, `pnpm lint` — exit 0.
