# 05 — Конец Wave: отчёт печатает готовую команду следующей Wave

Type: task
Status: done 2026-12-05T07:05Z
PR: #2651
Blocked by: —
Source: [spec.md](../spec.md), «Ticket-ы», строка 05; «Решения по реализации» («Конец Wave»); история 13; «Волны», Wave 1

Кто: агент. Глубина ревью — `medium`.

## Что происходит

Сделано частично (сверка с `main` 2026-12-04):

- `harness/bin/wave-brief:372-373` печатает раздел `## Next wave` со строкой вида `ready (…): 03, 04` (PR #941).
- В Session с человеком этот brief попадает в отчёт Wave (`harness/skills/epic-wave/step-5-report.md:113-121`).
- Готовой команды `/worfy:epic-wave tickets NN, NN of epic X` нет ни там, ни там. Без приложения Autopilot-а нет, и
  человек набирает команду сам.

## Что строить

1. Раздел `## Next wave` печатает готовую строку `/worfy:epic-wave tickets NN, NN of epic X` с номерами готовых
   Ticket-ов — в той форме, которую принимает `/worfy:epic-wave`.
2. Когда готовых Ticket-ов нет — строка говорит, чего ждать, а не печатает пустую команду.
3. Отчёт Wave (`step-5-report.md`) показывает эту строку.

## Где в коде

- `harness/bin/wave-brief` — раздел `## Next wave`
- `harness/skills/epic-wave/step-5-report.md` — отчёт Wave
- `harness/bin/tests/wave-brief.test.sh` — новые случаи

## Готово, когда

- [ ] Shell test: при готовых Ticket-ах `## Next wave` содержит строку `/worfy:epic-wave tickets 03, 04 of epic <epic>`
      ровно в форме, которую принимает `/worfy:epic-wave`.
  - evidence: test-run pass · `bash harness/bin/tests/wave-brief.test.sh` exit 0 · mac - · 8b1ae7c2241f8f760ca79417cb4ff1288703ee48
  - evidence: test-run pass · `bash harness/bin/tests/wave-brief.test.sh` exit 0 · mac - · d2136b7bdcd8edf7dd65f276526dcb3a50649f64
  - evidence: review pass · PR #2651 · - - · 1e0318c490edc5ea812e84818189992fd6519fd4
- [ ] Shell test: без готовых Ticket-ов команды нет, есть строка, чего ждать.
  - evidence: test-run pass · `bash harness/bin/tests/wave-brief.test.sh` exit 0 · mac - · 8b1ae7c2241f8f760ca79417cb4ff1288703ee48
  - evidence: test-run pass · `bash harness/bin/tests/wave-brief.test.sh` exit 0 · mac - · d2136b7bdcd8edf7dd65f276526dcb3a50649f64
  - evidence: review pass · PR #2651 · - - · 1e0318c490edc5ea812e84818189992fd6519fd4
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47474144680/job/145539304086 · ci - · 1e0318c490edc5ea812e84818189992fd6519fd4

## Итог

Раздел `## Next wave` у `wave-brief` печатает сразу после строки `ready (…)` одну строку следующей Wave:

- `harness/bin/wave-brief` — новая функция `nextLine`. При готовых Ticket-ах — команда
  `/worfy:epic-wave tickets 06, 07 of epic <epic>` в форме из `step-1-preflight.md` (номера из двух цифр и больше,
  через запятую и пробел). Без готовых — строка `no command: …` с тем, чего ждать.
- `harness/skills/epic-wave/step-5-report.md` — отчёт Wave в обоих путях (brief в файл и brief в отчёт) несёт строку
  `Next wave: <строка>` слово в слово из brief.
- `docs/features/skills-agents-and-hooks.md` — шаг 5 «Report» Wave называет строку `Next wave:`. Только английская
  страница: перевод в `docs/features/ru/` этот Ticket не называет (rules.md, ADR-0088).
- `harness/bin/tests/wave-brief.test.sh` — Epic-и fixture `h`, `f`, `d`, `c` и проверки строки в основном случае, в
  случае двух репозиториев и в большом Epic-е.

Решено по ходу, где Ticket молчит:

- **Строка — отдельная строка раздела**, без префикса: её можно скопировать целиком. Список `ready (…)` остаётся как
  был (его читают test-ы и люди).
- **Команда не обрезается** (список `ready (…)` обрезается на 400 символах): обрезанная команда — уже другая Wave.
  Номера в команде — по возрастанию (список `ready (…)` идёт в порядке имён файлов: `10, 100, 101, …, 11`).
- **В команду идут все готовые Ticket-ы.** Общие файлы в «Где в коде» `wave-brief` не проверяет: Ticket, который
  делит файл с другим, `epic-wave` не запускает и называет в отчёте (`step-1-preflight.md`).
- **Ticket, влитый `land`, чья отметка done ещё в очереди документов** (`donePending` у `epic-status --json`), —
  done для Ticket-ов, которые он блокирует: так считают `epic-status` и preflight `epic-wave` (ревью, раунд 1). Это
  меняет и строку `ready (…)`, и строки «NN waits for …».
- **Чего ждать, без готовых Ticket-ов**, в порядке проверки:
  - у Epic-а нет Ticket-ов — `no command: the epic has no tickets yet` (ревью, раунд 1);
  - все Ticket-ы done — `no command: every ticket of the epic is done`;
  - открытых Ticket-ов не в работе нет — `no command: no ticket is left to start — the epic is done when 02 is done`
    (номера всех, кто не done);
  - иначе — `no command: no ticket is ready — wait for 01, 05 to be done; fix Blocked by of 04`: блокирующие Ticket-ы,
    которые claimed, blocked или открыты, но в работе (PR или ветка). Открытый блокирующий Ticket не в работе сам
    ждёт и в строку не попадает. Ticket-ы с нечитаемым `Blocked by` — во второй части;
  - если ни одна цепочка не кончается Ticket-ом в работе или нечитаемым `Blocked by`, это цикл блокировок:
    `no command: no ticket is ready — fix Blocked by of 01, 02 (cycle)` (ревью, раунд 1).
- Список номеров в строке `no command:` обрезается на 400 символах, как `ready (…)`.

Проверки: `bash harness/bin/tests/wave-brief.test.sh` — exit 1 до правки (6 красных), exit 0 после; в раунде 1 ревью
exit 1 до правки (4 красных: цикл, Epic без Ticket-ов, очередь документов, 110 готовых), exit 0 после (53 проверки).
`agents-text.test.sh` — exit 1 до проверки текста раздела 5 с `not in work` (1 красная), exit 0 после;
`epic-wave-ship-ticket.test.sh`, `rules-hooks.test.sh`, `session-hooks.test.sh` — exit 0; `pnpm typecheck`,
`pnpm lint` — exit 0. Мутанты красные: пять `nextLine` в первом раунде; в раунде 1 ревью — без `donePending`, без
ветки «нет Ticket-ов», без `(cycle)`, без сортировки номеров, метка `Upcoming:` вместо `Next wave:` в отчёте. `pnpm test` целиком и `ci-ok` — в CI,
пункт 3 без Evidence до зелёного `ci-ok`.
Code story: [05-команда-следующей-wave.md](../stories/05-команда-следующей-wave.md).
