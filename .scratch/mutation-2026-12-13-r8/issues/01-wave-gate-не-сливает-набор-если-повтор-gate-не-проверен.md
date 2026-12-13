# 01 — wave-gate не сливает набор PR, если повтор gate не проверен

Type: task
Status: claimed 2026-12-13T07:28Z
Branch: mutation-2026-12-13-r8/01
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — HIGH», находка H1

Кто: агент. Глубина review — `medium`.

## Что происходит

На коммите `a0102fac3` `harness/bin/wave-gate check` (`check`, `:473`) проверяет набор PR одним `gate full` на дереве
всего набора (`:515`). Если первый run не red, его исход и есть исход набора (`:516`). Если red, gate запускается ещё
раз (повтор, `:517`): повтор «unverified» (gate ответил exit 3 или «nothing ran») делает весь набор `unverified`
(`:518`), повтор green делает набор green, а провалы первого run-а записываются в `st.flaky` (`:519`–`:521`).
`wave-gate merge` сливает только набор со статусом green; у `unverified` код выхода 3 (`codeOf`, `:649`).

Выживший mutant: строки `:518`–`:519` заменены одной проверкой `if (again.outcome !== "red")` с телом ветки green.
Test-ы остаются зелёными: случай «повтор green» (`harness/bin/tests/wave-gate.test.sh:112`) и случаи «exit 3» и
«nothing ran» (`:119`) есть, но во втором stub gate отвечает exit 3 уже на первом run-е, и до повтора дело не
доходит. Сочетания «первый run red, повтор exit 3» нет ни в одном test-е. С таким кодом набор, чей первый run красный, а
повтор не смог ничего проверить, помечается green с flaky-тестами, и `merge` сливает PR, которые никто не проверил.

## Что делаем

1. В stub gate (`harness/bin/tests/wave-gate-world.sh:39`) дописать новый режим: первый run red, каждый следующий —
   exit 3 со строкой «not verified». Например, файл `$GATE_DIR/redthen3`: первый run удаляет его, создаёт
   `$GATE_DIR/code3` и отвечает red, как `redonce` (`:104`); строку режима поставить перед проверкой `code3` (`:102`).
   Существующие режимы не меняются; комментарий к stub-у (`:30`–`:38`) называет новый режим.
2. Добавить test в `harness/bin/tests/wave-gate.test.sh`, рядом с разделом «could not verify» (`:119`): набор из двух
   PR, режим `redthen3`, `wave-gate check` → exit 3, `s.status` равно `unverified`, gate запускался два раза; потом
   `wave-gate merge` → exit не 0 и `gh` не вызван (как в `:125`–`:126`).

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

Это изменение скриптов Harness: кроме `ci-ok`, должен быть зелёным CI job Windows harness-scripts. Если новому test-у
нужна ветка по платформе (darwin, win32), он подставляет платформу сам, а не зависит от runner-а.

## Готово, когда

- [ ] Новый test в `harness/bin/tests/wave-gate.test.sh`: с mutant-ом «`:518`–`:519` → одна проверка
      `again.outcome !== "red"` с веткой green» (`harness/bin/wave-gate`) он красный, без mutant-а — зелёный.
      Исполнитель ставит mutant в своём worktree, запускает файл (`bash harness/bin/tests/wave-gate.test.sh`),
      снимает mutant (`git checkout -- harness/bin/wave-gate`) и записывает оба exit code как evidence.
- [ ] Ни один существующий test не изменён (в `wave-gate-world.sh` только дописан новый режим stub-а); остальные
      test-ы файла зелёные.
- [ ] CI job Windows harness-scripts зелёный на head PR.
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `harness/bin/tests/wave-gate.test.sh` — критерии 1 и 2 (extend: рядом с разделом «could not verify», `:119`)

## Где в коде

- `harness/bin/wave-gate` — `check` (`:473`), первый run (`:515`), повтор (`:517`), проверки повтора (`:518`–`:521`), `codeOf` (`:649`).
- `harness/bin/tests/wave-gate.test.sh` — повтор green (`:112`), раздел «could not verify» (`:119`), `merge` без `gh` (`:125`).
- `harness/bin/tests/wave-gate-world.sh` — stub gate (`:39`), его комментарий (`:30`), `code3` (`:102`), `redonce` (`:104`).
