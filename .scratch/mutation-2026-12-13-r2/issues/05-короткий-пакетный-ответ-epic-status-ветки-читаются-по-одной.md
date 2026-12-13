# 05 — Короткий пакетный ответ `epic-status`: ветки worktree-ов читаются по одной

Type: task
Status: done 2026-12-13T06:45Z
PR: #2931
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находка M6

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `9bd6ece6f` workflow reader (чтение статуса Epic-ов и Ticket-ов для окна worfy) читает ветки worktree-ов
Ticket-ов, у которых статус устарел:

- `src/main/workflow/reader.ts:861` — `readBranches` (с `:825`) при двух и более ветках спрашивает их одним запуском
  `epic-status` (скрипт Harness, печатает статус Epic-а; `run.refs`, `:190`). Ответ `null` — чтение по одной ветке
  (`inPool`, `:865`).
- `:208` — `refAnswersOf` разбирает ответ `{"refs":[…]}`. `:216` — `null`, если списка нет или в нём не столько записей,
  сколько спрошено ref-ов.

Выживший mutant: убрано `list.length !== refs.length` (`:216`). Test-ы остаются зелёными: пакетный test
(`test/contract/workflow-reader.test.ts:2835`) отвечает на все ref-ы, test старого скрипта (`:2857`) печатает объект
одной ветки без `refs`. С таким кодом ответ с меньшим числом записей принимается: `together[n]` для недостающей ветки —
`undefined` (`:864`), и по чтению `settle` (`:846`) берёт `answer.ok` у `undefined` и бросает `TypeError`. Падает
всё чтение веток `readBranches`, а не одна ветка: статусы Ticket-ов из всех веток worktree-ов в окне worfy не
обновляются, пока `epic-status` отвечает коротким списком.

## Что делаем

Добавить test в `test/contract/workflow-reader.test.ts`, рядом с `:2857`: две ветки (`demo/02`, `demo/03`), stub
`epic-status` на запуск с двумя ref-ами печатает `{"refs":[<одна ветка>]}`. Ожидается: в `STUB_RUNS` запуск с обоими
ref-ами, потом по одному на ветку; `branchErrors` пуст; оба Ticket-а в `work` со своей ветки.

У stub-а (`test/fixtures/workflow-stub/epic-status.mjs:108-115`) такого ответа нет: ему добавляется новый `STUB_MODE`
(например `short`), который отдаёт `refs` только первой ветки. Существующие режимы не меняются.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/contract/workflow-reader.test.ts`: с mutant-ом «убрать `list.length !== refs.length`»
      (`src/main/workflow/reader.ts:216`) он красный, без mutant-а — зелёный. Исполнитель ставит mutant в своём
      worktree, запускает test (`node scripts/vitest-electron.mjs test/contract/workflow-reader.test.ts`), снимает
      mutant (`git checkout`) и записывает оба exit code как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/workflow-reader.test.ts -t "fewer entries"` exit 1 with the mutant (no list.length !== refs.length), `node scripts/vitest-electron.mjs test/contract/workflow-reader.test.ts` exit 0 without it · mac - · 55ab6c107399f7f3d8c58c3772e44a14e3fa6715
  - evidence: review pass · PR #2931 · - - · 4385a41072368131ac4f2b0925ce9b930a8200f4
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/workflow-reader.test.ts` exit 0 (111 passed, 1 skipped) · mac - · 55ab6c107399f7f3d8c58c3772e44a14e3fa6715
  - evidence: review pass · PR #2931 · - - · 4385a41072368131ac4f2b0925ce9b930a8200f4
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/49058283355/job/150909678310 · ci - · 4385a41072368131ac4f2b0925ce9b930a8200f4

## Тесты

- `test/contract/workflow-reader.test.ts` — критерии 1 и 2 (extend: рядом с test-ом старого скрипта, `:2857`)

## Где в коде

- `src/main/workflow/reader.ts` — `run.refs` (`:190`), `refAnswersOf` (`:208`, условие `:216`), `readBranches` (`:825`, `settle` `:846`, пакетное чтение `:861`).
- `test/contract/workflow-reader.test.ts` — пакетный test (`:2835`), test старого скрипта (`:2857`).
- `test/fixtures/workflow-stub/epic-status.mjs` — режимы `STUB_MODE` (`:108-115`).

## Итог

Код не менялся: test показал, что `refAnswersOf` уже отвергает короткий список, и чтение уходит по одной ветке.

- Stub `epic-status` получил режим `STUB_MODE=short` (`test/fixtures/workflow-stub/epic-status.mjs:109-115`): запуск
  с двумя и более ref-ами печатает `{"refs":[…]}` только с первым ref-ом. Режимы `single`, `fail`, `garbage` и ответ
  по умолчанию не изменились.
- Новый test `reads the branches one run each when the run with several refs answers with fewer entries than refs
  asked` (`test/contract/workflow-reader.test.ts:2885`): ветки `demo/02` и `demo/03`, в `STUB_RUNS` — запуск с обоими
  ref-ами, потом по одному на ветку; `branchErrors` пуст; оба Ticket-а в `work` со своей ветки.
- Mutant-ы в `src/main/workflow/reader.ts:216`, оба сняты через `git checkout`:
  - убрано `list.length !== refs.length` — новый test красный (exit 1, `TypeError: Cannot read properties of
    undefined (reading 'ok')`);
  - `list.length !== refs.length` заменено на `list.length > refs.length` — новый test красный (exit 1, тот же `TypeError`).
- Без mutant-а весь файл зелёный: exit 0, 111 passed, 1 skipped. Существующие test-ы не менялись.
