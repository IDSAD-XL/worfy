# Code story — worfy-polish 238: Мелкая правка: worfy зовёт subagent-а `worfy:reviewer`, где Claude Code без plugin-а справляется без него

Kind: pr · Epic: worfy-polish · Ticket: 238 · PR: - · Language: ru

## 1. Что было не так

В замере расхода четыре мелкие правки Express (`cost-e1` … `cost-e4`). В каждой worfy один run из трёх
запускал `worfy:reviewer`. Такой run стоил примерно вдвое дороже, а reviewer ничего не находил. Skill-ов в
этих run-ах нет: reviewer-а зовут правила `harness/hooks/rules/orchestrator.md`, которые hook даёт главной
Session-и. Phase 2 начиналась с приказа звать reviewer-а, освобождение было одной оговоркой: «one file and
under ~20 lines». Каждый prompt замера просит исправление и test-ы рядом. Это два файла, так что
освобождение не подходило ни разу.

- Требование: [Что происходит](../issues/238-мелкая-правка-reviewer-subagent-перерасход.md#что-происходит)

## 2. Phase 2 сначала меряет правку без test-ов

Code: `harness/hooks/rules/orchestrator.md:97-106` · key lines: 97, 100, 102

```md
First size the diff, without the tests: test files that only cover this change are left out of the
count, since running them checks them.

- **Small change — no reviewer.** What is left is one file and under ~20 lines: report without a
  `worfy:reviewer` agent. A reviewer there doubles the cost of the turn.
- **Anything larger — a reviewer.** Run a `worfy:reviewer` agent over the whole diff, tests
  included, before reporting to the user. Give it one lens — from the profile's `review.lenses`;
  with no profile, one of correctness, module boundaries, leaked secrets, test coverage — and the
  subagent contract. Several lenses in parallel when the change is large. Do not substitute your
  own self-check for this.
```

- Что делает: решение о review принимается первым шагом. Test-файлы, которые только покрывают правку, в счёт
  не идут. Остаток в один файл меньше ~20 строк — без reviewer-а. Всё крупнее — reviewer по всему diff-у,
  test-ы включены.
- Почему здесь: тикет называет `harness/` с правилами orchestrator-а в «Где в коде». Эти правила hook
  `SessionStart` даёт главной Session-и. Почему порог именно ~20 строк — не записано.
- Без него: исправление с test-ом во втором файле по букве правила требует reviewer-а. Session-и то звали его,
  то нет, и такой run стоил вдвое дороже.
- Требование: [Что строить, пункт 2](../issues/238-мелкая-правка-reviewer-subagent-перерасход.md#что-строить)
- Риски и пробелы test-ов: test проверяет текст, не поведение модели. Пойдёт ли Session без reviewer-а,
  покажет только повтор замера (пункт 3, Orchestrator). Правка из одного файла меньше ~20 строк с большим
  test-ом теперь тоже идёт без reviewer-а.

## 3. Шаг 4 «Default loop» называет освобождение

Code: `harness/hooks/rules/orchestrator.md:29-29` · key lines: 29

```md
4. Review before reporting (Phase 2), unless the change is small enough to skip it there.
```

- Что делает: шаг цикла по умолчанию больше не приказывает review без условий.
- Почему здесь: не записано; в тикете — правила orchestrator-а целиком.
- Без него: безусловный шаг 4 спорит с освобождением Phase 2.
- Требование: [Что строить, пункт 2](../issues/238-мелкая-правка-reviewer-subagent-перерасход.md#что-строить)
- Риски и пробелы test-ов: нет.

## 4. Test на текст правила

Code: `harness/hooks/tests/rules-hooks.test.sh:721-734` · key lines: 723, 726, 729, 732

```sh
phase2="$(awk '/^## Phase 2/ { on = 1; next } on && /^## / { exit } on' "$RULES/orchestrator.md" 2>/dev/null | tr '\n' ' ' | tr -s ' ')"
phase2="${phase2# }"
[[ "$phase2" == 'First size the diff, without the tests: test files that only cover this change are left out of the count, since running them checks them.'* ]] \
    && ok "orchestrator.md Phase 2: sizing the diff without its tests comes first" \
    || bad "orchestrator.md Phase 2: does not open with sizing the diff without the tests that cover it"
[[ "$phase2" == *'**Small change — no reviewer.** What is left is one file and under ~20 lines: report without a `worfy:reviewer` agent.'* ]] \
    && ok "orchestrator.md Phase 2: a small change is reported without a reviewer" \
    || bad "orchestrator.md Phase 2: no rule that a small change (one file and under ~20 lines, tests left out) goes without a reviewer"
[[ "$phase2" == *'**Anything larger — a reviewer.** Run a `worfy:reviewer` agent over the whole diff, tests included, before reporting to the user.'* ]] \
    && ok "orchestrator.md Phase 2: a larger change gets a reviewer over the whole diff" \
    || bad "orchestrator.md Phase 2: no rule that a larger change gets a reviewer over the whole diff, tests included"
grep -qxF '4. Review before reporting (Phase 2), unless the change is small enough to skip it there.' "$RULES/orchestrator.md" 2>/dev/null \
    && ok "orchestrator.md Default loop: the review step names the small-change exemption" \
    || bad "orchestrator.md Default loop: step 4 orders a review with no word of the small-change exemption"
```

- Что делает: проверяет, что Phase 2 открывается размером без test-ов, что маленькая правка идёт без
  reviewer-а, что крупная — с reviewer-ом по всему diff-у, и что шаг 4 называет освобождение.
- Почему здесь: правила orchestrator-а проверяет этот файл; тикет просит test, если правило проверяется кодом.
- Без него: правку текста можно откатить, и ни один test этого не заметит.
- Требование: [Готово, когда, пункт 2](../issues/238-мелкая-правка-reviewer-subagent-перерасход.md#готово-когда)
- Риски и пробелы test-ов: сравнение по точным фразам. Другая формулировка того же правила тоже даст FAIL.

## 5. Что сознательно не меняли

- Порог «one file and under ~20 lines» остался тем же: test-ы его проверяют в списке тем правил.
- Линзы, параллельные линзы и запрет заменять review своей проверкой — без изменений.
- `harness/hooks/rules/common.md`, skill-ы и hook-и — reviewer-а в run-ах замера звали не они.

## 6. Как проверено

- `bash harness/hooks/tests/rules-hooks.test.sh`: до правки текста 4 FAIL, exit 1; после — 390 passed, exit 0.
- Mutant-ы, каждый красный: шаг 4 без освобождения, счёт с test-ами, reviewer крупной правки только по коду.
- `bash harness/bin/tests/plugin-neutral.test.sh` — exit 0; `bash harness/bin/tests/agents-text.test.sh` —
  exit 0.
- `node scripts/vitest-electron.mjs` на семи test-файлах, которые читают правила orchestrator-а, — exit 0.
- `pnpm typecheck` — exit 0, `pnpm lint` — exit 0.

## Проверить себя

1. Почему простое уточнение старого освобождения не уменьшило бы расход?
   Ответ: каждая правка замера — код и test-ы, два файла. По букве старого правила reviewer нужен всегда.
   Строки: `harness/hooks/rules/orchestrator.md:97-98`
2. Что ревьюит reviewer, когда правка крупная, — код или и test-ы?
   Ответ: весь diff, test-ы включены. Test-ы выпадают только из счёта размера.
   Строки: `harness/hooks/rules/orchestrator.md:102-103`
