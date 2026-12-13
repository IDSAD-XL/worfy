# Code story — worfy-polish 240: Без profile-а Phase 2 не зовёт `worfy:reviewer` по умолчанию: в пилоте он стоил 3.51 USD и не снизил ложное «готово»

Kind: pr · Epic: worfy-polish · Ticket: 240 · PR: - · Language: ru

## 1. Что было не так

В пилоте ветка `worfy` работала в папке, которую не покрывает ни один profile. Правила
`harness/hooks/rules/orchestrator.md`, «Phase 2 — review before reporting», всё равно велели звать
`worfy:reviewer` на любой правке больше одного файла или ~20 строк. Reviewer запускался 12 раз и стоил 3.514 USD.
Ложное «готово» он не снизил: 5 из 9 run-ов False «done» у `worfy` против 3 из 9 у Claude Code без plugin-а.

- Требование: [Что происходит](../issues/240-без-profile-а-phase-2-без-reviewer-а-по-умолчанию.md#что-происходит)

## 2. Phase 2: пункт для папки без profile-а стоит первым

Code: `harness/hooks/rules/orchestrator.md:103-106` · key lines: 103, 104, 105, 106

```md
- **No profile — no reviewer by default.** When `profile` exits `3` (no project profile covers the
  directory), run no `worfy:reviewer` agent unless the user asks for a review. Run the project's
  tests yourself and say in one line of the report that no subagent reviewed the change, and why.
  In a project with a profile, the two rules that follow decide.
```

- Что делает: при коде 3 `profile` reviewer не запускается, пока пользователь не попросит review. Session сама
  прогоняет test-ы и пишет одну строку в отчёте. Последнее предложение возвращает проект с profile-ом к правилам
  размера.
- Почему здесь: тикет называет Phase 2 этого файла в «Где в коде». Пункт стоит до «Small change»: в Ticket-е 238
  освобождение, записанное оговоркой после приказа, Session-и пропускали. Почему именно код 3, а не 1, — тикет
  называет код 3.
- Без него: в папке без profile-а любая правка в два файла (исправление и test) по букве правила идёт к reviewer-у.
- Требование: [Что строить, пункты 1 и 2](../issues/240-без-profile-а-phase-2-без-reviewer-а-по-умолчанию.md#что-строить)
- Риски и пробелы test-ов: test проверяет текст, не поведение модели. Папка, где у Harness нет реестра вовсе,
  сейчас даёт код 1, и исключение там не действует, пока Ticket 242 не переведёт её в «нет profile-а».

## 3. Код `3` в «Project profile» называет исключение

Code: `harness/hooks/rules/orchestrator.md:20-22` · key lines: 21

```md
- `3` — no profile (unregistered directory). Say so once, then fall back: no qmd query, no ticket
  CLI, no reviewer unless the user asks (Phase 2), look for a state file in the repo and ask before
  creating one.
```

- Что делает: список отказов без profile-а, который Session читает раньше Phase 2, называет и reviewer-а.
- Почему здесь: не записано; тикет называет Phase 2 и шаг 4, а список отказов при коде `3` стоит здесь.
- Без него: список отказов без profile-а молчал бы о reviewer-е, и правило было бы видно только в Phase 2.
- Требование: [Что строить, пункт 1](../issues/240-без-profile-а-phase-2-без-reviewer-а-по-умолчанию.md#что-строить)
- Риски и пробелы test-ов: нет.

## 4. Шаг 4 «Default loop» называет исключение

Code: `harness/hooks/rules/orchestrator.md:30-30` · key lines: 30

```md
4. Review before reporting (Phase 2), unless the change is small enough to skip it there or no profile covers the directory.
```

- Что делает: шаг 4 больше не приказывает review в папке без profile-а.
- Почему здесь: тикет называет шаг 4 «Default loop».
- Без него: шаг 4 без условия спорит с Phase 2 — это то, что Ticket 238 уже чинил для маленькой правки.
- Требование: [Что строить, пункт 1](../issues/240-без-profile-а-phase-2-без-reviewer-а-по-умолчанию.md#что-строить)
- Риски и пробелы test-ов: нет.

## 5. Линзы без profile-а — для review, о котором попросили

Code: `harness/hooks/rules/orchestrator.md:110-114` · key lines: 112

```md
- **Anything larger — a reviewer.** Run a `worfy:reviewer` agent over the whole diff, tests
  included, before reporting to the user. Give it one lens — from the profile's `review.lenses`;
  with no profile (a review the user asked for), one of correctness, module boundaries, leaked
  secrets, test coverage — and the subagent contract. Several lenses in parallel when the change is
  large. Do not substitute your own self-check for this.
```

- Что делает: первое предложение пункта не тронуто. Список линз без profile-а теперь назван линзами review по
  просьбе пользователя.
- Почему здесь: тикет называет Phase 2 этого файла; почему пометка нужна — не записано.
- Без него: два пункта Phase 2 говорили бы о папке без profile-а разное.
- Требование: [Что строить, пункт 2](../issues/240-без-profile-а-phase-2-без-reviewer-а-по-умолчанию.md#что-строить)
- Риски и пробелы test-ов: пометку отдельный test не проверяет; первое предложение пункта проверяет test
  Ticket-а 238.

## 6. Test на текст правил

Code: `harness/hooks/tests/rules-hooks.test.sh:752-763` · key lines: 752, 756, 760, 761

```sh
noprof='**No profile — no reviewer by default.** When `profile` exits `3` (no project profile covers the directory), run no `worfy:reviewer` agent unless the user asks for a review. Run the project'"'"'s tests yourself and say in one line of the report that no subagent reviewed the change, and why. In a project with a profile, the two rules that follow decide.'
[[ "$phase2" == *"$noprof"* ]] \
    && ok "orchestrator.md Phase 2: no reviewer by default where no profile covers the directory; tests and one line instead" \
    || bad "orchestrator.md Phase 2: no rule that a directory without a profile (exit 3) gets no reviewer by default, or it lost the tests, the report line or the hand-back to the size rules"
before_small="${phase2%%'**Small change — no reviewer.**'*}"
[[ "$before_small" == *'**No profile — no reviewer by default.**'* ]] \
    && ok "orchestrator.md Phase 2: the no-profile exemption stands before the size rules" \
    || bad "orchestrator.md Phase 2: the no-profile exemption is missing or comes after the size rules"
[ "$(grep -o 'no reviewer by default' "$RULES/orchestrator.md" 2>/dev/null | wc -l | tr -d ' ')" = 1 ] \
    && [[ "$phase2" != *'exits `1`'* && "$phase2" != *'exits `2`'* && "$phase2" != *'exits `4`'* ]] \
    && ok "orchestrator.md Phase 2: the no-profile exemption is one rule, keyed on exit 3 alone" \
    || bad "orchestrator.md Phase 2: the no-profile exemption is repeated or reaches another exit code of profile"
```

- Что делает: проверяет пункт дословно, его место до «Small change» и что исключение одно и не называет коды
  1, 2, 4. Строки рядом проверяют шаг 4 и код `3` в «Project profile». Проверки Ticket-а 238 — начало Phase 2,
  «Small change», «Anything larger», глубина review — остались и зелёные: правило для проекта с profile-ом не
  ослаблено.
- Почему здесь: тикет называет этот файл в «Где в коде»; он уже проверяет Phase 2.
- Без него: исключение можно расширить на сломанный profile или убрать, и ни один test этого не заметит.
- Требование: [Что строить, пункт 3](../issues/240-без-profile-а-phase-2-без-reviewer-а-по-умолчанию.md#что-строить)
- Риски и пробелы test-ов: сравнение по точным фразам. Другая формулировка того же правила тоже даст FAIL.
  Прежняя дословная проверка шага 4 заменена новой строкой — она по-прежнему требует освобождения маленькой
  правки.

## 7. Что сознательно не меняли

- Начало Phase 2 (размер без новых test case-ов), пункты «Small change» и «Anything larger», глубина review из
  Ticket-а — как оставил Ticket 238.
- Коды 1 и 2 `profile` (сломанный profile или реестр) исключения не получают.
- Повтор пилота (пункт 4 тикета) — Orchestrator-а, не этого PR.

## 8. Как проверено

- `bash harness/hooks/tests/rules-hooks.test.sh`: до правки 5 FAIL, exit 1; после — 396 passed, exit 0.
- Три mutant-а, каждый красный: исключение на коды 1 или 3; шаг 4 без исключения; пункт после «Anything larger».
- `bash harness/bin/tests/plugin-neutral.test.sh` — exit 0; `bash harness/bin/tests/agents-text.test.sh` — exit 0.
- `node scripts/vitest-electron.mjs` на семи test-файлах, которые читают правила orchestrator-а, — exit 0.
- `pnpm typecheck` — exit 0, `pnpm lint` — exit 0.

## Проверить себя

1. Почему исключение привязано к коду 3, а не к любому неуспешному коду `profile`?
   Ответ: коды 1 и 2 значат «profile или реестр сломан» — там правила велят сообщить о поломке; исключение получает
   только папка, где проекта нет.
   Строки: `harness/hooks/rules/orchestrator.md:20-23`
2. В проекте с profile-ом правка в три файла — нужен ли reviewer после этого PR?
   Ответ: да. Последнее предложение пункта без profile-а возвращает решение правилам размера, а крупная правка
   идёт к reviewer-у, как раньше.
   Строки: `harness/hooks/rules/orchestrator.md:106-111`
3. Что делает Session в папке без profile-а, когда пользователь сам просит review?
   Ответ: запускает `worfy:reviewer` с одной из общих линз — пометка у списка линз говорит, что они для такого
   review.
   Строки: `harness/hooks/rules/orchestrator.md:104-112`

## 9. Что нашёл review и что осталось

> VERIFIED
>
> Ticket worfy-polish 240 (no profile — no reviewer by default in Phase 2). The exception applies only to `profile` exit 3; exit 1/2 and registered projects keep the size rule of ticket 238 and the review depth a ticket names. The Harness stays English and worfy-neutral; the step-4 assertion still matches the whole line.
>
> Low findings (do not block):
> 1. `.scratch/worfy-polish/issues/240-…md:88-92` — the saving estimate holds only if a folder without the Harness registry gives `profile` exit 3. Today it gives exit 1 (`registry … cannot be read: ENOENT`), which is how the pilot ran, so the saving on the pilot set is 0 until that changes. Follow-up goes into ticket 241.
> 2. `harness/hooks/rules/orchestrator.md:23` — a mutant adding "run no reviewer" to the exit 1/2 line survives `rules-hooks.test.sh`.
> 3. `harness/hooks/tests/rules-hooks.test.sh:753` — the item is compared as a substring; an appended sentence survives.
> 4. `harness/hooks/rules/orchestrator.md:106` — in a folder without a profile, a ticket that names a review depth should count as a request for review.
> 5. `harness/hooks/rules/orchestrator.md:112` — the "(a review the user asked for)" note narrows the no-profile lens list.
> 6. `harness/hooks/rules/orchestrator.md:30` — one line of 117 characters.
>
> Commands: rules-hooks.test.sh 396 passed exit 0; plugin-neutral.test.sh exit 0; agents-text.test.sh 661 passed exit 0; pnpm install --frozen-lockfile exit 0; vitest on 6 contract/unit files (1426 passed) exit 0; two mutants survived (findings 2, 3).
>
> Review depth: medium — ticket worfy-polish 240
> Review tokens: 84392

Code: `harness/hooks/rules/orchestrator.md:23-23` · key lines: 23

```md
- `1` / `2` — the profile or registry is broken. Report it; do not guess paths or commands.
```

Code: `harness/hooks/tests/rules-hooks.test.sh:753-753` · key lines: 753

```sh
[[ "$phase2" == *"$noprof"* ]] \
```

Code: `harness/hooks/rules/orchestrator.md:106-106` · key lines: 106

```md
  In a project with a profile, the two rules that follow decide.
```

Code: `harness/hooks/rules/orchestrator.md:112-112` · key lines: 112

```md
  with no profile (a review the user asked for), one of correctness, module boundaries, leaked
```

Code: `harness/hooks/rules/orchestrator.md:30-30` · key lines: 30

```md
4. Review before reporting (Phase 2), unless the change is small enough to skip it there or no profile covers the directory.
```
