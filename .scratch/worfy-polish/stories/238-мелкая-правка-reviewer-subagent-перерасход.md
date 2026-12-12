# Code story — worfy-polish 238: Мелкая правка: worfy зовёт subagent-а `worfy:reviewer`, где Claude Code без plugin-а справляется без него

Kind: pr · Epic: worfy-polish · Ticket: 238 · PR: - · Language: ru

## 1. Что было не так

В замере расхода четыре мелкие правки Express (`cost-e1` … `cost-e4`). В каждой worfy один run из трёх
запускал `worfy:reviewer`. Такой run стоил примерно вдвое дороже, а reviewer ничего не находил. Skill-ов в
этих run-ах нет: reviewer-а зовут правила `harness/hooks/rules/orchestrator.md`, которые hook даёт главной
Session-и. Phase 2 начиналась с приказа звать reviewer-а, освобождение было одной оговоркой: «one file and
under ~20 lines». Каждый prompt замера просит исправление и test-ы рядом с существующими. Это два файла,
так что освобождение не подходило ни разу.

- Требование: [Что происходит](../issues/238-мелкая-правка-reviewer-subagent-перерасход.md#что-происходит)

## 2. Phase 2 сначала меряет правку без новых test case-ов

Code: `harness/hooks/rules/orchestrator.md:97-109` · key lines: 97, 98, 99, 103, 105

```md
First size the diff without the test cases it adds: new test cases (it/test blocks, in a new or an
existing test file) that only exercise this change are left out of the count. Every other test edit
counts like code: a changed, deleted or skipped assertion or test, a helper, fixture, mock or test
config.

- **Small change — no reviewer.** What is left is one file and under ~20 lines: report without a
  `worfy:reviewer` agent. A reviewer there doubles the cost of the turn. A ticket that names a
  review depth is reviewed at that depth, whatever its size.
- **Anything larger — a reviewer.** Run a `worfy:reviewer` agent over the whole diff, tests
  included, before reporting to the user. Give it one lens — from the profile's `review.lenses`;
  with no profile, one of correctness, module boundaries, leaked secrets, test coverage — and the
  subagent contract. Several lenses in parallel when the change is large. Do not substitute your
  own self-check for this.
```

- Что делает: решение о review принимается первым шагом. Из счёта выпадают только новые блоки `it`/`test`,
  которые проверяют эту правку, в новом или существующем test-файле. Изменённая, удалённая или пропущенная
  проверка, helper, fixture, mock и конфигурация test-ов считаются как код. Остаток в один файл меньше ~20
  строк — без reviewer-а, если Ticket не называет глубину review. Всё крупнее — reviewer по всему diff-у,
  test-ы включены.
- Почему здесь: тикет называет `harness/` с правилами orchestrator-а в «Где в коде». Эти правила hook
  `SessionStart` даёт главной Session-и. Счёт по test case-ам, а не по файлам, и правило о глубине review —
  из review первого раунда PR. Почему порог именно ~20 строк — не записано.
- Без него: исправление с test-ом во втором файле по букве правила требует reviewer-а. Session-и то звали его,
  то нет, и такой run стоил вдвое дороже. Счёт по целым test-файлам оставил бы существующий test-файл в
  счёте или выпустил бы из него ослабленную проверку.
- Требование: [Что строить, пункт 2](../issues/238-мелкая-правка-reviewer-subagent-перерасход.md#что-строить)
- Риски и пробелы test-ов: test проверяет текст, не поведение модели. Пойдёт ли Session без reviewer-а,
  покажет только повтор замера (пункт 3, Orchestrator). Различать новый test case и изменённый будет сама
  модель.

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

Code: `harness/hooks/tests/rules-hooks.test.sh:724-734` · key lines: 726, 729, 732

```sh
phase2="$(awk '/^## Phase 2/ { on = 1; next } on && /^## / { exit } on' "$RULES/orchestrator.md" 2>/dev/null | tr '\n' ' ' | tr -s ' ')"
phase2="${phase2# }"
[[ "$phase2" == 'First size the diff without the test cases it adds: new test cases (it/test blocks, in a new or an existing test file) that only exercise this change are left out of the count. Every other test edit counts like code: a changed, deleted or skipped assertion or test, a helper, fixture, mock or test config.'* ]] \
    && ok "orchestrator.md Phase 2: sizing the diff without the test cases it adds comes first; every other test edit counts" \
    || bad "orchestrator.md Phase 2: does not open with sizing the diff without the new test cases, or does not count every other test edit like code"
[[ "$phase2" == *'A ticket that names a review depth is reviewed at that depth, whatever its size.'* ]] \
    && ok "orchestrator.md Phase 2: a review depth a ticket names wins over the size" \
    || bad "orchestrator.md Phase 2: no rule that a ticket naming a review depth is reviewed at that depth"
[[ "$phase2" != *'since running them checks them'* ]] \
    && ok "orchestrator.md Phase 2: no claim that running the tests checks them" \
    || bad "orchestrator.md Phase 2: still says running the tests checks them"
```

- Что делает: проверяет, что Phase 2 открывается размером без новых test case-ов и считает прочие правки
  test-ов как код, что глубина review из Ticket-а главнее размера и что фразы «since running them checks them»
  больше нет. Следующие строки блока проверяют маленькую и крупную правку и шаг 4.
- Почему здесь: правила orchestrator-а проверяет этот файл; тикет просит test, если правило проверяется кодом.
- Без него: правку текста можно откатить, и ни один test этого не заметит.
- Требование: [Готово, когда, пункт 2](../issues/238-мелкая-правка-reviewer-subagent-перерасход.md#готово-когда)
- Риски и пробелы test-ов: сравнение по точным фразам. Другая формулировка того же правила тоже даст FAIL.

## 5. Что сознательно не меняли

- Порог «one file and under ~20 lines» остался тем же: test-ы его проверяют в списке тем правил.
- Линзы, параллельные линзы и запрет заменять review своей проверкой — без изменений.
- `harness/hooks/rules/common.md`, skill-ы и hook-и — reviewer-а в run-ах замера звали не они.

## 6. Как проверено

- `bash harness/hooks/tests/rules-hooks.test.sh`: первый раунд — до правки 4 FAIL, exit 1, после 390 passed;
  rework — до правки 3 FAIL, exit 1, после 392 passed, exit 0.
- Пять mutant-ов, каждый красный: шаг 4 без освобождения, счёт с test-ами, reviewer крупной правки только по
  коду, нет предложения о прочих правках test-ов, нет правила о глубине review.
- `bash harness/bin/tests/plugin-neutral.test.sh` — exit 0; `bash harness/bin/tests/agents-text.test.sh` —
  exit 0.
- `node scripts/vitest-electron.mjs` на семи test-файлах, которые читают правила orchestrator-а, — exit 0
  (первый раунд).
- `pnpm typecheck` — exit 0 (первый раунд), `pnpm lint` — exit 0.

## Проверить себя

1. Почему простое уточнение старого освобождения не уменьшило бы расход?
   Ответ: каждая правка замера — код и test-ы, два файла. По букве старого правила reviewer нужен всегда.
   Строки: `harness/hooks/rules/orchestrator.md:97-98`
2. Исправление в две строки и изменённая проверка в существующем test-е — нужен ли reviewer?
   Ответ: изменённая проверка считается как код, так что это два файла — reviewer нужен.
   Строки: `harness/hooks/rules/orchestrator.md:98-100`
3. Что ревьюит reviewer, когда правка крупная, — код или и test-ы?
   Ответ: весь diff, test-ы включены. Новые test case-ы выпадают только из счёта размера.
   Строки: `harness/hooks/rules/orchestrator.md:105-106`

## 7. Что нашёл review и что осталось

> VERIFIED
>
> Narrow round 2 of PR #2889 (head aa48a34d2e829ba504f6e9ac8ff1e10f64d12b38), checked by the Orchestrator against the three findings of round 1:
>
> 1. Test cases, not test files: Phase 2 now leaves out of the size only new test cases (it/test blocks) that exercise the change; every other test edit (changed, deleted or skipped assertion or test, helper, fixture, mock, test config) counts like code. harness/hooks/rules/orchestrator.md:97-100. Fixed.
> 2. The clause "since running them checks them" is removed, and rules-hooks.test.sh fails if it returns. Fixed.
> 3. "A ticket that names a review depth is reviewed at that depth, whatever its size." added under the small-change bullet (orchestrator.md:104-105), checked by rules-hooks.test.sh. Fixed.
>
> Commands on the head:
> - bash harness/hooks/tests/rules-hooks.test.sh — EXIT=0, passed 392, failed 0
> - bash harness/bin/tests/plugin-neutral.test.sh — EXIT=0, 38 passed, 0 failed
>
> The merge waits for the owner's decision on the rule (the change applies to every worfy Session).
>
> Review depth: medium — ticket worfy-polish 238
> Review tokens: not measured

Code: `harness/hooks/rules/orchestrator.md:97-100` · key lines: 97

```md
First size the diff without the test cases it adds: new test cases (it/test blocks, in a new or an
existing test file) that only exercise this change are left out of the count. Every other test edit
counts like code: a changed, deleted or skipped assertion or test, a helper, fixture, mock or test
config.
```
