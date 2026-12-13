# 11 — Стадии Ticket-а: headSha и marks только открытого PR; blocked Ticket остаётся в работе

Type: task
Status: done 2026-12-13T08:51Z
PR: #3027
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/workflow-stages.test.ts` exit 1 with M10 (open = any PR, closed-PR test red), exit 1 with M11 (inWork without blocked, blocked-Ticket test red), exit 0 without a mutant (37 of 37) · mac - · 0a6759d2047df9ffdad999ce7dbfbce13d6a8574
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/workflow-stages.test.ts` exit 0, 37 of 37; the diff only adds two tests after the last one of their describe · mac - · 0a6759d2047df9ffdad999ce7dbfbce13d6a8574
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/contract/workflow-stages.test.ts` — критерии 1 и 2 (extend: рядом с helper-ом `tracked`, `:472`)

## Где в коде

- `src/main/workflow/stages.ts` — `inWork` (`:95`), репозитории Ticket-а в работе (`:230`), PR ветки и `open` (`:233`, `:234`), headSha (`:241`), marks (`:243`).
- `test/contract/workflow-stages.test.ts` — helper `tracked` (`:472`).

## Итог

- Код не менялся: оба test-а подтвердили, что `src/main/workflow/stages.ts` верен и сейчас. PR добавляет только два
  test-а в `test/contract/workflow-stages.test.ts`.
- Критерий 1 сделан с `CLOSED` PR, а не с `MERGED`, как написано в «Что делаем». Причина: у влитого PR
  `stageOfOne` (`src/shared/workflow/pipeline.ts`) засчитывает все Stage-и до merge, а marks и headSha читаются только
  этими Stage-ами. Поэтому с `MERGED` PR mutant M10 не меняет ничего, что видно в snapshot-е, и test с ним остаётся
  зелёным. У закрытого PR `stageOfOne` не берёт PR вовсе, и Stage зависит только от headSha и marks: без mutant-а
  Ticket на Implementing, с M10 он проходит Implementing по review-mark-у старого head-а и встаёт на CI.
- Критерий 2: snapshot не отдаёт поля `pr` Ticket-а одного репозитория, поэтому test смотрит на Stage: открытый PR с
  зелёным CI и review-mark-ом на head-е ставит blocked Ticket на `check/windows`. С M11 PR не читается вовсе
  (`asked` пуст), и Ticket стоит на Implementing.
- Mutant-ы: M10 — exit 1 (красный test закрытого PR); M11 — exit 1 (красный test blocked Ticket-а); без mutant-а —
  exit 0, 37 из 37.
