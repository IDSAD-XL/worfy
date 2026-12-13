# 11 — Стадии Ticket-а: headSha и marks только открытого PR; blocked Ticket остаётся в работе

Type: task
Status: claimed 2026-12-13T04:06Z
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находки M10 и M11

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `76a5016f1` Pipeline board (доска стадий Ticket-ов) читает факты каждого Ticket-а в
`src/main/workflow/stages.ts`:

- `:95` — `inWork`: Ticket в работе — `work` или `blocked` (ждёт владельца, но его PR и checks ещё живы). Только для
  таких Ticket-ов читаются репозитории (`:230`).
- `:233` — PR ветки Ticket-а; `:234` — `open`: тот же PR, только если он `OPEN`.
- `:241` — headSha берётся у открытого PR, иначе у ветки; `:243` — marks читаются по открытому PR.

Два выживших mutant-а, test-ы остаются зелёными:

- M10 — `pull?.state === 'OPEN' ? pull : null` → `pull` (`:234`): Ticket в работе, у которого прошлый PR влит или
  закрыт, а ветка ушла дальше, показывает headSha и marks старого PR. Человек видит зелёные checks и review чужого
  коммита.
- M11 — `inWork` без `'blocked'` (`:95`): Ticket, который ждёт владельца, теряет PR, checks и headSha, и на доске не
  видно, что его PR уже готов.

## Что делаем

Добавить test-ы в `test/contract/workflow-stages.test.ts` (helper `tracked`, `:472`, отдаёт PR открытым или влитым):

1. Ticket `work`, PR ветки `MERGED`, head ветки — новый коммит: headSha Ticket-а — head ветки, marks `[]`.
2. Ticket `blocked` с `OPEN` PR: у Ticket-а есть `pr` с номером этого PR и marks его head-а.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новые test-ы в `test/contract/workflow-stages.test.ts` убивают каждый свой mutant: «`open` = любой PR»
      (`src/main/workflow/stages.ts:234`) и «`inWork` без `'blocked'`» (`:95`). Исполнитель ставит каждый mutant
      отдельно в своём worktree, запускает файл (`node scripts/vitest-electron.mjs test/contract/workflow-stages.test.ts`),
      снимает mutant (`git checkout`) и записывает exit code каждого из двух прогонов с mutant-ом и прогона без
      mutant-а как evidence.
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/contract/workflow-stages.test.ts` — критерии 1 и 2 (extend: рядом с helper-ом `tracked`, `:472`)

## Где в коде

- `src/main/workflow/stages.ts` — `inWork` (`:95`), репозитории Ticket-а в работе (`:230`), PR ветки и `open` (`:233`, `:234`), headSha (`:241`), marks (`:243`).
- `test/contract/workflow-stages.test.ts` — helper `tracked` (`:472`).
