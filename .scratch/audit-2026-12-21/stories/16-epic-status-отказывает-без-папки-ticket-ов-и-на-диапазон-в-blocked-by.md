# Code story — audit-2026-12-21 16: `epic-status <epic>` отказывает без папки Ticket-ов и на диапазон в `Blocked by`

Kind: pr · Epic: audit-2026-12-21 · Ticket: 16 · PR: - · Language: ru

## 1. Что было не так

`epic-status some-epic` в проекте без папки Ticket-ов печатал «outside tickets» с exit 0, и `preflight --epic some-epic` принимал
это за ответ об Epic-е и говорил GO. Кроме того, `Blocked by: 02-05` читался как один blocker 02: 03–05 терялись, а разбор
считался удачным.

- Требование: [Что происходит](../issues/16-epic-status-отказывает-без-папки-ticket-ов-и-на-диапазон-в-blocked-by.md#что-происходит)

## 2. С именем Epic-а отсутствие папки — отказ

Code: `harness/bin/epic-status:886-890` · key lines: 887, 889

```js
        // An epic was asked for: exit 0 here would read as an answer about it (preflight --epic said GO).
        if (!isDir(scratch)) {
            out(B(`no epic "${epic}": no tickets folder ${scratch}`) + "\n")
            finish(1)
        }
```

- Что делает: когда Epic назван, а папки Ticket-ов нет, печатает причину в stdout и выходит с кодом 1.
- Почему здесь: место названо в Ticket-е; рядом стоит такой же отказ для Epic-а, которого нет в существующей папке.
- Без него: `preflight --epic` говорил бы GO для Epic-а, которого нет.
- Требование: [Что делаем, п. 1](../issues/16-epic-status-отказывает-без-папки-ticket-ов-и-на-диапазон-в-blocked-by.md#что-делаем)
- Риски и пробелы test-ов: запуск без имени по-прежнему даёт exit 0, это держит прежний test; `--json` эту ветку не проходит.

## 3. Диапазон в Blocked by — не список

Code: `harness/bin/epic-status:302-304` · key lines: 304

```js
// A range of ticket numbers: two numbers joined by a dash, with spaces around it only when nothing follows. A slug
// ("02-two-phase", "02-3d-view") and a note ("02 — 2 moves") are not one.
const RANGE = re("^[0-9]+(?:(?:-|–|—)[0-9]+(?![0-9A-Za-z_-])|[ \\t]*(?:-|–|—)[ \\t]*[0-9]+[ \\t]*$)")
```

- Что делает: узнаёт два числа через дефис или тире; такой элемент списка делает всю строку неразобранной (`blockedParsed: false`).
- Почему здесь: разбор `Blocked by` в `harness/bin/epic-status` назван в «Где в коде» Ticket-а.
- Без него: Ticket с `02-05` считался бы свободным, как только сделан 02.
- Требование: [Что делаем, п. 2](../issues/16-epic-status-отказывает-без-папки-ticket-ов-и-на-диапазон-в-blocked-by.md#что-делаем)
- Риски и пробелы test-ов: `02..05` и «02 to 05» по-прежнему читаются как 02; `02 — 5` без слов после числа теперь диапазон.

## 4. preflight отвечает BLOCKED

Code: `harness/bin/tests/preflight.test.sh:112-114` · key lines: 113

```bash
out="$(cd "$T/empty" && CLAUDE_GATE_CONFIG="$T/empty.json" CLAUDE_SESSION_ID= node "$PF" --no-fetch --epic some-epic 2>&1)"; rc=$?
[ ! -e "$T/empty/.scratch" ] && [ "$rc" -eq 1 ] && [[ "$(printf '%s\n' "$out" | tail -1)" == 'BLOCKED: epic-status some-epic: no epic "some-epic": no tickets folder '* ]] \
    && ok "--epic without a tickets folder -> BLOCKED by epic-status, exit 1" || bad "--epic without a tickets folder: exit $rc, out: ${out:0:600}"
```

- Что делает: в зарегистрированном проекте без папки Ticket-ов ждёт от `preflight --epic` exit 1 и причину от `epic-status`.
- Почему здесь: test назван в разделе «Тесты» Ticket-а.
- Без него: смена кода выхода `epic-status` снова прошла бы мимо `preflight`.
- Требование: [Готово, когда](../issues/16-epic-status-отказывает-без-папки-ticket-ов-и-на-диапазон-в-blocked-by.md#готово-когда)
- Риски и пробелы test-ов: соседний test держит GO для запуска без `--epic` в том же проекте.

## 5. Проект без Ticket-ов запускает preflight без --epic

Code: `harness/skills/ship-ticket/SKILL.md:129-130` · key lines: 129, 130

```md
The preflight is the Harness's own, the same for every project. A project that keeps no tickets runs it
without `--epic`: with a name the answer is `BLOCKED`.
```

- Что делает: до команды говорит, что проекту без Ticket-ов имя Epic-а не нужно, и чем кончится запуск с именем.
- Почему здесь: шаг 1 этого же skill-а допускает проект без Ticket-ов, а шаг 2 показывал только команду с `--epic`; правку назначил Orchestrator.
- Без него: Session в таком проекте подставила бы имя, получила BLOCKED и остановилась.
- Требование: [Что делаем, п. 1](../issues/16-epic-status-отказывает-без-папки-ticket-ов-и-на-диапазон-в-blocked-by.md#что-делаем)
- Риски и пробелы test-ов: test сверяет фразу и её место до команды, а не поведение модели; платный eval не запускался.

## 6. Правило Blocked by в TICKETS.md

Code: `harness/bin/TICKETS.md:460-461` · key lines: 460, 461

```md
immediately"). Otherwise the value is declared unparsed. A range ("02-05") is unparsed too: write every
number, "02, 03, 04, 05".
```

- Что делает: называет диапазон неразобранным и показывает, как записать те же номера.
- Почему здесь: раздел описывает разбор `Blocked by`, который меняет шаг 3; правку назначил Orchestrator.
- Без него: по прежнему тексту `02-05` начинается с цифр и считался бы разобранным.
- Требование: [Что делаем, п. 2](../issues/16-epic-status-отказывает-без-папки-ticket-ов-и-на-диапазон-в-blocked-by.md#что-делаем)
- Риски и пробелы test-ов: сам текст test не сверяет; поведение держит `epic-status.test.sh`.

## 7. Что сознательно не меняли

`preflight` не тронут: он уже считает любой ненулевой код с `--epic` причиной остановки. `--json` без папки Ticket-ов
по-прежнему даёт пустой ответ с exit 0: так его читают приложение worfy, `epic-board`, `wave-brief` и hook-и.

## 8. Как проверено

`bash harness/bin/tests/epic-status.test.sh` и `bash harness/bin/tests/preflight.test.sh` — до правки exit 1, после exit 0. Четыре
mutant-а красные. `epic-status --json` на Ticket-ах этого репозитория до и после правки совпал байт в байт.
`bash harness/bin/tests/epic-wave-ship-ticket.test.sh` — на прежнем тексте шага 2 exit 1, на новом exit 0.

## Проверить себя

1. Почему без имени Epic-а код остался 0?
   - Ответ: проект без Ticket-ов — обычный случай; отказ нужен, только когда спросили о конкретном Epic-е.
   - Строки: `harness/bin/epic-status:878`, `harness/bin/epic-status:886`
2. Почему `02-two-phase` остаётся blocker-ом 02, а `02-05` не разобран?
   - Ответ: после дефиса в первом стоит slug, а не число; диапазон — это два числа, и чтение первого потеряло бы остальные.
   - Строки: `harness/bin/epic-status:304`, `harness/bin/epic-status:445`
