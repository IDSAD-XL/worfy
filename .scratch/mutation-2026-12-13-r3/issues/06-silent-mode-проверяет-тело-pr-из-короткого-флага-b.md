# 06 — В проекте Silent mode guard проверяет тело PR, переданное коротким флагом `-b`

Type: task
Status: done 2026-12-21T02:47Z
PR: #3193
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находка M13

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `76a5016f1` раздел 3 hook-а guard (`harness/hooks/guard.mjs:801`, «Traces of the workflow») в проекте
Silent mode (проект, где следы workflow — номера Ticket-ов, имена Epic-ов, ADR — не должны попадать в git и GitHub)
отказывает командам `gh pr create/edit/comment/review/merge`, чей текст несёт такие следы. Тексты команды собираются в
`:1236`–`:1246`: `:1243` берёт значение после `-t`, `--title`, `-b`, `--body`, `--subject`.

Выживший mutant: из списка на `:1243` убран `-b`. Test-ы остаются зелёными: test-ы Silent mode пишут тело только
длинным флагом `--body` (`harness/hooks/tests/guard-silent.test.sh:74`, `:81`). С таким кодом
`gh pr comment 5 -b "<epic>/03"` проходит, и имя Epic-а с номером Ticket-а уходит в комментарий PR проекта, который
просил их не показывать.

## Что делаем

Добавить test в `harness/hooks/tests/guard-silent.test.sh`, рядом с `gh pr comment --body` (`:81`; проект Silent mode
`$R`): `gh pr comment 5 -b "checkout-flow/03"` → deny. И то же для `gh pr create --title "Fix" -b "Follows ADR-0042"`
→ deny с причиной про ADR number.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

Это изменение скриптов Harness: кроме `ci-ok`, должен быть зелёным CI job Windows harness-scripts.

## Готово, когда

- [ ] Новые test-ы в `harness/hooks/tests/guard-silent.test.sh`: с mutant-ом «убрать `-b` из списка флагов текста»
      (`harness/hooks/guard.mjs:1243`) хотя бы один из них красный, без mutant-а все зелёные. Исполнитель ставит mutant
      в своём worktree, запускает файл (`bash harness/hooks/tests/guard-silent.test.sh`), снимает mutant
      (`git checkout -- harness/hooks/guard.mjs`) и записывает оба exit code как evidence.
  - evidence: test-run pass · `bash harness/hooks/tests/guard-silent.test.sh` exit 0 without the mutant, exit 1 with -b dropped from the text flags of guard.mjs (2 new cases red) · mac - · f2a0bdb3e0903200bf4ad6c629c758bd8d13a841
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `bash harness/hooks/tests/guard-silent.test.sh` exit 0 (passed 207, failed 0); the diff only adds two cases and a comment · mac - · f2a0bdb3e0903200bf4ad6c629c758bd8d13a841
- [ ] CI job Windows harness-scripts зелёный на head PR.
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: test-run pass · `pnpm lint` exit 0, `pnpm typecheck` exit 0 · mac - · f2a0bdb3e0903200bf4ad6c629c758bd8d13a841

## Тесты

- `harness/hooks/tests/guard-silent.test.sh` — критерии 1 и 2 (extend: рядом с `gh pr comment --body`, `:81`)

## Где в коде

- `harness/hooks/guard.mjs` — раздел 3 (`:801`), тексты `gh pr …` (`:1236`), флаги текста (`:1243`).
- `harness/hooks/tests/guard-silent.test.sh` — `gh pr create --body` (`:74`), `gh pr comment --body` (`:81`).

## Итог

- Два новых test-а в `harness/hooks/tests/guard-silent.test.sh:83-84`, сразу после `gh pr comment --body`, в проекте
  Silent mode `$R`: `gh pr comment 5 -b "checkout-flow/03"` → deny с причиной `epic/NN "checkout-flow/03"`,
  `gh pr create --title "Fix" -b "Follows ADR-0042"` → deny с причиной про ADR number.
- Код верен и сейчас: правки в `harness/hooks/guard.mjs` нет. Существующие test-ы не тронуты; файл — 207 passed, 0 failed.
- Mutant 1 (убран `-b` из списка флагов текста, `guard.mjs:1243`) — exit 1, красные оба новых test-а. Mutant 2 (`-b`
  перенесён из списка флагов текста в ветку файла `-F`/`--body-file`, `guard.mjs:1243-1244`) — exit 1, красные оба
  новых test-а. Без mutant-а — exit 0.
