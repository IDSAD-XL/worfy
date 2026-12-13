# 13: Job-ы `windows` (unit и contract test-ы на Windows) не держат code run PR дольше 12 min

Type: task
Status: blocked 2026-12-13T02:13Z
Blocked reason: item 3: median of the longest windows-family job over 20 PR code runs after merge of #2908 (re-measure when 20 runs exist)
Waits: agent
PR: #2908
Blocked by: —
Source: [Ticket 10](10-повторный-замер.md), «Итог», метрика «Медиана wall time code run-а CI на PR» (17.4 min при цели
≤ 15 min) и «Job, который чаще всего critical path» (`windows`, 185 из 365); [spec.md](../spec.md), «Цель и числа»

Кто: агент. Глубина review — `medium`. Платформенный PR (workflow CI): Windows verdict до merge (ADR-0056).

## Что сделать

Замер Ticket-а 10 (окно 2026-11-30 … 12-07): медиана code run-а CI на PR — 17.4 min, цель ≤ 15 min. Critical path чаще
всего — семейство `windows` (185 из 365 code run-ов): job-ы `windows (<i>/3) / full-suite` и `windows (harness-scripts
<i>/2) / full-suite` из `.github/workflows/windows-tests.yml`, то есть unit и contract test-ы на Windows. Не `windows-e2e`:
его самый долгий shard — 9.4 min, конец последнего shard-а — 10.2 min от старта run-а. Пример — PR run 47091514478
(2026-12-03): `windows (harness-scripts 1/2)` 15.4 min, `(harness-scripts 2/2)` 11.7 min, `windows (<i>/3)` 5.7–8.4 min,
`windows-e2e (1/1)` 7.6 min, `macos-e2e (1/1)` 7.8 min. Job shell test-ов Harness на PR запускает свою часть всех shell
test-ов, когда список PR содержит хоть один файл `test/contract/harness-scripts-<n>.test.ts` (шапка `windows-tests.yml`,
шаг «Run the unit and contract suite»).

1. **Замер по job-у.** По code run-ам PR окна, где critical path — `windows`: какой job кончился последним (полное имя),
   сколько из его времени — очередь, установка (checkout, `pnpm install`, Electron) и test-ы. Таблица — в «Итог».
2. **Сократить тот job, что держит.** Вариант (а), без потери покрытия: больше частей shell test-ов, поделённых по
   измеренному времени (`test/harness-scripts-suite.ts`, `MEASURED`), так, чтобы run просил не больше 20 Linux и
   Windows job-ов (шапка `ci.yml`: общий предел 20). Вариант (б): на PR — только shell test-ы изменённых скриптов
   Harness, полный набор — на push в `main`; (б) меняет покрытие PR на Windows — перед ним вопрос владельцу с ценой
   (сколько регрессий станут красным `main`, а не красным PR). Выбор и числа — в «Итог».
3. Шапки `ci.yml` и `windows-tests.yml`; feature page о job-ах CI, если она называет части shell test-ов.

## Где в коде

- `.github/workflows/windows-tests.yml` (шаг «Run the unit and contract suite, or a part of it», `HARNESS_SCRIPTS`),
  `.github/workflows/ci.yml` (job `windows`, шапка)
- `test/harness-shell-tests.ts`, `test/harness-scripts-suite.ts`
- `scripts/ci-scope.mjs`, `scripts/affected-tests.mjs`, `scripts/windows-test-list.mjs`
- `test/contract/ci-workflow.test.ts`, `test/contract/ci-scope-e2e.test.ts`
- `docs/features/gate-and-github.md`

## Готово, когда

- [ ] Таблица п. 1 в «Итог»: job, очередь, установка, test-ы — по code run-ам окна Ticket-а 10 с critical path `windows`.
  - evidence: commit pass · worfy-dev-speed/13: the measure of the windows jobs and the code story · - - · 939782d217385e3b048d2944aa92d6e81e8e9d89
  - evidence: review pass · PR #2908 · - - · e89ed41dab50c3dd0bff8ab6857793ad0f46273c
- [ ] `test/contract/ci-workflow.test.ts`: каждый shell test Harness по-прежнему идёт ровно в одном job-е; run просит не
      больше 20 Linux и Windows job-ов — красный до правки там, где правка меняет число частей, exit 0 после.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/ci-workflow.test.ts` exit 0 (325 passed); before the fix exit 1 (7 failed) · mac - · e35ba3da017252e25b14ee6b99fdaa060f41dc4e
  - evidence: review pass · PR #2908 · - - · e89ed41dab50c3dd0bff8ab6857793ad0f46273c
- [ ] Самый долгий job семейства `windows` на PR — медиана ≤ 12 min по 20 code run-ам PR после merge (`node
      scripts/dev-speed.mjs` или выборка run-ов); число в «Итог».
  - evidence: review pass · PR #2908 · - - · e89ed41dab50c3dd0bff8ab6857793ad0f46273c
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR, включая Windows verdict.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/49048659701/job/150876938740 · ci - · e89ed41dab50c3dd0bff8ab6857793ad0f46273c

## Итог

**Замер (п. 1), 2026-12-13, ветка `worfy-dev-speed/13`.** Окно Ticket-а 10: run-ы `ci.yml` с событием `pull_request`,
созданные 2026-11-30T00:00Z … 2026-12-08T00:00Z, попытка 1, без отменённых; code run — run, где отработал job с test-ами
(правило `attemptOne` из `scripts/dev-speed.mjs`). Источник — GitHub jobs API (`actions/runs/<id>/attempts/1/jobs`, шаги
job-а с их временем), 574 вызова `gh api`, только чтение; одноразовый скрипт в `test-results/` (gitignored), в репозиторий
не входит. Прочитано 566 run-ов PR, из них 365 code run-ов; critical path (job, кончившийся последним) — семейство
`windows` в 185, как в замере Ticket-а 10.

Столбцы — медианы в минутах: «до создания job-а» — от создания run-а до создания job-а (ждёт job `changes`); «очередь» —
от создания job-а до его старта на runner-е; «установка» — от старта job-а до шага «Run the unit and contract suite, or a
part of it» (checkout, Node, `corepack`, `pnpm install`, Electron из cache, `affected-tests.mjs`); «test-ы» — этот шаг.

| Job, кончившийся последним | Code run-ов | Wall run-а | До создания job-а | Очередь | Установка | Test-ы | После test-ов | Job целиком |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `windows (harness-scripts 1/2) / full-suite` | 84 | 14.6 | 0.3 | 0.0 | 1.6 | 12.1 | 0.1 | 13.8 |
| `windows (1/3) / full-suite` | 44 | 17.2 | 0.3 | 0.0 | 1.6 | 14.8 | 0.1 | 16.5 |
| `windows (harness-scripts 2/2) / full-suite` | 33 | 13.2 | 0.3 | 0.0 | 1.6 | 10.8 | 0.1 | 12.4 |
| `windows (2/3) / full-suite` | 22 | 17.3 | 0.4 | 0.0 | 1.6 | 14.8 | 0.1 | 16.4 |
| `windows (3/3) / full-suite` | 2 | 10.1 | 0.7 | 1.8 | 1.6 | 5.9 | 0.1 | 7.6 |
| все 185 | 185 | 14.9 | 0.3 | 0.0 | 1.6 | 12.3 | 0.1 | 13.9 |

Вывод: очереди нет, установка — 1.6 min, всё остальное — test-ы. Две части shell test-ов Harness держат run в 117 из 185;
vitest shard-ы `1/3` и `2/3` — в 66: это PR, которые гоняют весь набор (список `affected-tests.mjs` — все файлы), там
шаг test-ов — около 15 min. Метрика п. 3 до правки, по тем же 365 code run-ам: самый долгий job семейства `windows` —
медиана 13.3 min, p90 17.1, ≤ 12 min — в 128 из 365. Shell test-ы на Windows шли в 284 из 365 code run-ов, сумма шагов
test-ов обеих частей — медиана 20.4 min.

**Выбор (п. 2): вариант (а), без потери покрытия.** Прикидка на тех же run-ах (сумма шагов shell test-ов поделена поровну,
плюс 1.7 min установки, vitest shard-ы как были): 2 части — медиана самого долгого job-а 12.4 min; 3 части — 10.1 min
(≤ 12 min в 222 из 365); 4 части — тоже 10.1: дальше держат vitest shard-ы и `land.test.sh` (345 s на Windows по
`MEASURED_SECONDS`), который одна часть гонит целиком. Вариант (б) не нужен, вопрос владельцу не задавался.

- `.github/workflows/ci.yml`: матрица `windows` — `harness-scripts 1/3` … `3/3` вместо `1/2`, `2/2`; шапка и комментарий
  job-а.
- `test/harness-shell-tests.ts`: `inPart` делит по измеренным секундам (`measured`, третий аргумент), как `inFile` —
  самый долгий первым в часть, которая с ним кончится раньше, пять за раз в каждой части; раньше — каждое n-е имя по
  алфавиту. По `MEASURED_SECONDS.windows` две части по алфавиту кончались на 314 и 457 s, три по секундам — 345, 345,
  345; по `other` (Linux, macOS) три части — 97, 97, 97 s. Общий код с `inFile` — `splitBySeconds`.
- Цена — предел 20 Linux и Windows job-ов на run (шапка `ci.yml`): было 1 `lint-typecheck` + 4 `linux-tests` + 5 `windows`
  + 8 `windows-e2e` + 2 `harness-standalone` = 20, шестой job `windows` дал бы 21. `linux-tests` — 3 shard-а вместо 4:
  в окне shard занимал 4.0–5.3 min (медиана job-а, p90 6.6–8.5), из них shell test-ы — 1.4 min; по прикидке с тремя
  shard-ами медиана около 6.5 min — меньше самого долгого shard-а `windows-e2e` (9.4). Стало 1 + 3 + 6 + 8 + 2 = 20.
  `windows-e2e` (8 shard-ов, цель ≤ 10 min Ticket-а 01) не тронут: семь shard-ов вернули бы его выше 10 min.
- `test/contract/ci-workflow.test.ts`: новый test «asks for at most 20 Linux and Windows jobs in one run» считает job-ы
  каждого job-а `ci.yml` (macOS — 0, `windows-e2e` — `E2E_SHARDS`, `harness-standalone` — не-macOS строки `os`); число
  частей — 3 у `linux-tests` и у shell test-ов `windows`; test-ы `inPart` — на делении по секундам; новый test: части
  реальных shell test-ов кончаются не дальше друг от друга, чем самый долгий shell test, ни одна не пуста, и три части
  Windows кончаются раньше двух.
- `scripts/ci-scope.mjs` (комментарий о пределе 20), `.github/workflows/windows-tests.yml` (шапка: шесть вызовов,
  `harness-scripts 1/3` … `3/3`), `docs/features/gate-and-github.md` (пример суффикса матрицы `linux-tests (2/3)`).
  Feature page частей shell test-ов не называет.

**Проверки.** Красный test сначала: `node scripts/vitest-electron.mjs test/contract/ci-workflow.test.ts` до правки —
exit 1, 7 failed (число частей, предел 20, имена job-ов, деление `inPart`); после — exit 0, 325 passed, 5 skipped.
Мутанты: (1) `linux-tests` снова 4 shard-а при 6 job-ах `windows` — красные «at most 20 …» и «splits the tests into
shards …»; (2) `inPart` снова по алфавиту — красные test-ы деления по секундам и `shareOf`; (3) часть `harness-scripts
3/3` убрана из матрицы — 8 красных, среди них «runs each test file in exactly one Windows job, and each Harness shell test
in exactly one». Остальные test-ы затронутых модулей — `ci-scope-e2e`, `windows-tests-workflow`, `affected-tests`,
`dev-speed`, `e2e-shard`, `auto-approve-shell-sh`, `cards-watch-edits` вместе с `ci-workflow` — exit 0, 682 passed;
четыре файла `harness-scripts-<n>.test.ts` на Mac — exit 0, 105 passed (461 s), и с `HARNESS_SCRIPTS_PART=3/3` — exit 0,
37 passed (98 s, по модели 97). `pnpm typecheck` — exit 0, `pnpm lint` (с `evidence-check --changed`) — exit 0. Gate fast
не запускался: по брифу он зависает на этом Mac; весь `pnpm test` не запускался — по брифу.

**Не проверено.** П. 3 — медиана самого долгого job-а `windows` по 20 code run-ам PR после merge — считается после
merge, не раньше; прикидка — 10.1 min. П. 4 — `ci-ok` на head PR, включая Windows verdict, ждёт Orchestrator; весь
`pnpm test` — в CI. Деление на три части — по модели `MEASURED_SECONDS.windows` (снимок 2026-11-16, `land` и `land-stage` на
Windows — оценка, `land-docs-hold` и `land-docs-queue` — 20 s по умолчанию); по модели части `1/2` и `2/2` кончаются на 314
и 457 s. В медианах окна дольше часть `1/2` (12.1 против 10.8 min в таблице), но в четырёх последних code run-ах окна
(2026-12-07, run-ы 47828562287 … 47935924142) дольше `2/2`: job-ы 8.5–9.2 и 11.0–13.7 min, как говорит модель, и
настоящий шаг (job без 1.7 min установки) в 1.2–1.6 раза дольше модельного. По этому отношению часть из трёх (345 s по
модели) — 6.9–9.2 min test-ов, 8.6–10.9 min job-а.
Если после merge три части кончатся дальше друг от друга, чем самый долгий shell test, — переснять
`MEASURED_SECONDS.windows` (условие `shortcut:` в `test/harness-shell-tests.ts`).
