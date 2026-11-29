# worfy-dev-speed: разработка идёт быстрее — CI до 15 min, implementer не ждёт CI, меньше кругов review, отметки done пачкой, меньше flaky test-ов

Status: черновик, ждёт приёмки владельцем
Critic: —
Source: ретроспектива месяца 2026-10-30 … 2026-11-29 (пять срезов: CI, транскрипты Session-ов, PR на GitHub, корпус
Ticket-ов, журналы Harness; лежит в рабочей папке Orchestrator-а вне репозитория, вместе со скриптами, которые дали
числа); решения владельца 2026-11-29 (раздел «Решения владельца 2026-11-29»); досчёт Orchestrator-а 2026-11-29 по тем
же транскриптам и логам CI (помечен «досчёт»). [CONTEXT.md](../../CONTEXT.md) — термины Harness, Profile, Session,
Subagent, Orchestrator, Wave, Ticket, Epic, Gate, Quarantine, Pipeline, Run, Autopilot.
Зависит от: [worfy-throughput](../worfy-throughput/spec.md) (67 Ticket-ов, 66 `done`) — Linux shard-ы на PR, test-ы по
diff, e2e по путям, `ci-ok` на каждом PR, `land`, Quarantine; [worfy-harness-guarantees](../worfy-harness-guarantees/spec.md)
— guard по `agent_id`, строка отказа в `WORFY_GUARD_LOG` (Ticket-ы 03 и 10 `done`; Ticket 05 «merge только через
`land`» ещё open и правит тот же `harness/hooks/guard.mjs`).
Связан с: [worfy-continuity](../worfy-continuity/spec.md) (ADR-0108, работа после перезапуска worfy — вопрос Q3);
[worfy-acceptance](../worfy-acceptance/spec.md) (вид приёмки владельца — Ticket 07).
Приоритет: верхний (решение владельца 2026-11-29, пункт 8).
Ticket-ы: Epic `worfy-dev-speed`, 10 Ticket-ов, `issues/01`–`issues/10`.

## Откуда

Числа ретроспективы; как посчитано — в её срезах. «Code run» — run CI, где выполнились test-ы (не только документы).

**CI.**
- Медиана code run-а на PR — **27,6 min** (n = 1182), p90 60,6 min; не дольше 15 min — только 21 % run-ов. По неделям:
  20,9 → 27,0 → 32,0 → 40,5 → 32,6 min. Цель владельца «≤ 15 min» (решение 2026-10-29) не выполнена ни в одну неделю.
- На merged PR с кодом — 2,4 run-а и **50 min** суммарного wall time CI (p90 144 min).
- Critical path (job, который закончился последним): `macos-e2e` — **970 из 1194** попыток PR (81 %); на push в `main`
  — 69 %. Бесплатный план даёт 5 macOS job-ов одновременно (шапка `.github/workflows/ci.yml`); job-ов macOS, ждавших
  runner дольше 10 min: на PR до 45 % (W4), на push в `main` до 54 % (W5). У Linux и Windows очередь ≈ 0.
- `windows-e2e` уже гоняет те же spec-файлы, что `macos-e2e`, в 4 shard-ах: медиана shard-а 8,6–12,2 min, очередь ≈ 0.
  Spec-файлы, значит, уже не привязаны к macOS, кроме проверок Dock, меню и упаковки (`process.platform === 'darwin'`
  есть в 14 файлах `test/e2e/`).
- Скачивание Electron (`HTTPError 504`) — 109 упавших job-ов, около 80 % infra-падений. Досчёт по датам этих log-ов:
  4 — 2026-11-05, 105 — 2026-11-08. С 2026-11-08 Electron берётся из `actions/cache` (worfy-polish 74, #1668), и после
  этого ни одного такого падения. Кэш уже сделан; новый Linux job берёт те же четыре шага (Ticket 01).

**Ожидание агентов.**
- Implementer — 686 агентов, 580 агент-часов из 765 (76 %); 1109 wall-часов. В срезе: опрос CI 180 h, `gate.mjs`
  107 h (1636 запусков, в среднем 3,9 min), unit и contract test-ы 105 h — вместе **35 %** wall-времени.
- Досчёт той же категории «опрос CI»: в ней все команды со `sleep`/`until`. Собственно CI — 38 h: циклы над
  `gh pr checks`/`gh run view` 27,8 h (742 вызова), `gh run watch` 2,7 h, одиночные чтения 7,3 h. Ещё 98 h — ожидание
  своих же фоновых run-ов (`until grep -q EXIT= <log>; do sleep 10; done` после `pnpm test` или gate в фоне), 49 h —
  прочие `sleep`, 6,5 h — замок e2e. Значит, кроме CI, implementer ждёт свои локальные проверки: step 5 гоняет
  `commands.verify` (`pnpm lint && pnpm typecheck && pnpm test`), а потом gate fast, который гоняет то же самое
  (`fast = lint typecheck test` в registry gate-а).
- Текст агента уже говорит «после PR не жди ничего» (`harness/skills/ship-ticket/implementer-finish.md:33-39`, с
  worfy-throughput 25). Досчёт по брифам implementer-ов, опрашивавших CI дольше 5 min после 2026-11-15: брифы
  Orchestrator-а вне шаблона skill-а `epic-wave` пишут «to an open PR with green CI», «wait for PR CI green, then
  stop», «poll gh pr checks; do not end your turn while checks are pending» (самые долгие опросы — 223, 193 и 164 min).
  Причина — локальный e2e запрещён владельцем, и e2e implementer видит только в CI. Бриф перебивает текст агента.
- Orchestrator: фоновые `land` — 530 запусков, 215 h; `gh run watch`/`gh pr checks` в фоне — 269 запусков, 103 h. Один и
  тот же CI ждут implementer и Orchestrator.

**Круги review.**
- Ticket PR с verdict-комментарием — 579: один круг — 65 %, два и больше — 35 %. По verdict-файлам первый круг
  REJECTED у 41 % PR (89 из 218), до 57 %, если считать PR без файла первого круга.
- Размер решает: < 100 строк — 86 % с первого раза, 100–299 — 84 %, 300–999 — 70 %, **1000+ — 52 %**; PR в 1000+
  строк — 39 % ticket PR. Каждый круг — новый CI (~30 min) и review; от первого REJECTED до следующего VERIFIED —
  медиана 0,6 h.
- 522 блокирующих пункта REJECTED: нет test-а / mutant выжил — 120, docs drift (страница, перевод, «Итог», ADR не
  совпадают с кодом) — 117, логическая ошибка — 117 (три первых — около 68 %), UI/e2e — 36, обработка ошибок — 35,
  Windows / пути / shell — 32.

**Documents PR.**
- 630 из 1349 merged PR (47 %) — только документы; из них 366 — `land-docs/` (отметка «Ticket done» после merge).
  Суммарно 35 h CI и 117 h открытого PR. Свои сбои: 7 зависших documents PR, 5 запусков `land` unverified из-за
  documents PR, 6 Ticket-ов с Evidence на неверный пункт.
- `land` открывает один documents PR на запуск (`harness/bin/land:95-117`), а Orchestrator запускает `land` на каждый
  PR (328 state-файлов `land`, в каждом ровно один PR) — отсюда documents PR на каждый merge.

**Ожидание владельца.**
- 24 Ticket-а `blocked`, из них 23 — `Waits: owner`, медиана возраста 19 дней; 16 из 24 ждут «owner's look in Mac Stable
  after the next update»: код влит, ждёт только взгляд.
- 92 ручных пункта на закрытых Ticket-ах без проверки, медиана 40 дней. Обновление Stable copy останавливало работу
  не меньше 21 раза; 31 запись resume/pause в памяти Orchestrator-а.

**Красный `main`.**
- 55 эпизодов, 111,6 h — около 15,5 % из 721 h периода (верхняя оценка: конец эпизода — следующий зелёный code run);
  медиана 0,9 h, p90 3,7 h, максимум 23,6 h (`limits-vendors.spec.ts`, 2026-11-13). По неделям: 18 / 18 / 8 / 8 / 3.
- Push-run с кодом на `main` — медиана 37,1 min, p90 112,4 min; красный `main` виден через 0,5–2,5 h после merge.
  2026-11-28: 5 merge-ей с кодом за 40 min, все красные на `harness-evals-run.test.ts`. Revert за месяц — один (#2324).
- Merge queue GitHub этому репозиторию недоступна: он принадлежит пользователю, а не организации (worfy-throughput 62,
  «Итог»).

**Трение инструментов.**
- 6890 ошибок tool у Subagent-ов на 147 тыс. вызовов (4,7 %). Отказ guard «The pipe eats the exit code» — **3861**
  (3738 у Subagent-ов и 123 в main) = 56 % ошибок Subagent-ов.
- Досчёт выборки 665 таких отказов (транскрипты 2026-11-17 … 11-29, разбор по тексту команды): 426 (64 %) — exit code
  уже сохранён до первого `|` (`… > log 2>&1; echo "EXIT=$?"; grep … log | tail`); 73 (11 %) — `|` только внутри
  кавычек (`pgrep -fl "vitest|pnpm test"`, `--jq '…|…'`); 79 (12 %) — слово `vitest`, `eslint`, `pnpm test` стоит
  аргументом команды чтения (`grep`, `sed`, `ls`); 70 (11 %) — настоящая проверка в pipe без `pipefail`; 17 — прочее.
  Около 87 % отказов — команды, которые exit code не теряют.
- Worktree — 1133 ошибки: 574 — отказы Claude Code агенту в isolation («names git in a form too complex to verify»,
  «too complex to verify that it stays inside the worktree»), 539 — `EnterWorktree` «Cannot enter worktree: the current
  working directory … is the repository root». Implementer-у текст велит создать дерево и войти в него
  (`harness/agents/implementer.md:51-56`), а Claude Code отказывает в `EnterWorktree` Subagent-у, запущенному в корне
  репозитория (`harness/skills/epic-wave/SKILL.md:866`).
- zsh «no matches found: --include=*.ts» (glob без кавычек) — 117; «Blocked: sleep N followed by …» — 149.

**Flaky test-ы** (падения job-ов вне массовых поломок, ветки — несвязанные PR):
`test/contract/harness-scripts-1.test.ts` — 27 job-ов на 17 ветках; `test/e2e/autopilot-faults.spec.ts` — 13 на 8;
`test/e2e/limits-vendors.spec.ts` — 12 на 8 (и самый длинный красный `main`); `test/e2e/evidence-capture.spec.ts` —
9 на 7, два раза flaky на той же SHA. Quarantine сейчас: 1 запись из 15 (`test/quarantine/`).

## Что уже сделано и не повторяется

worfy-throughput (2026-10-16 … 11-17) уже сделал: CI на GitHub на каждый PR и push в `main`, `ci-ok` — условие merge
(Ticket 35, ADR-0083); Linux shard-ы на PR и test-ы по diff (12, 11, 21, ADR-0081); e2e и `macos-package` до merge только
по путям diff (13, 54, 58, 67); три shard-а macOS e2e по времени (48, worfy-polish 168); `macos-tests` на PR только по
путям macOS (61); один gate full на Wave, потом без локального gate full вовсе (01, 07, 30); `land` — merge одним
скриптом (27); implementer не ждёт замок e2e и CI — в тексте агента (25); доработка свежим implementer-ом (26);
Quarantine с deadline (20, 34, 55); пауза merge PR с кодом при красном `main` (64); замер critical path и стоимости
агентов (05, 19, 66). Кэш Electron в CI — worfy-polish 74.

Этот Epic строит на этом: переносит самый долгий job на runner без очереди, делает правило «implementer не ждёт CI»
исполнимым (бриф его больше не перебивает, guard не пускает опрос), сокращает число PR и кругов, убирает ложные
отказы guard-а.

## Цель и числа

| Метрика | База (ретроспектива) | Цель | Где проверяется |
| --- | --- | --- | --- |
| Медиана wall time code run-а CI на PR | 27,6 min (W5 32,6) | ≤ 15 min | 09 |
| Доля code run-ов PR, где macOS job — critical path | 81 % | ≤ 20 % | 09 |
| Ожидание CI внутри implementer-а (`gh` в цикле, `gh run watch`) | 38 h за месяц | 0 (guard отказывает) | 06, 09 |
| Доля ожидания в wall-времени implementer-а (определение среза) | 35 % | ≤ 20 % | 09 |
| Запусков gate fast на один implementer | 2,4 (1636 / 686) | ≤ 1,3 | 09 |
| Доля documents PR среди merged PR | 47 % | ≤ 20 % | 09 |
| Первый круг review REJECTED (verdict-файлы) | 41 % | ≤ 25 % | 09 |
| Отказы guard на 1000 tool-вызовов Subagent-ов | 26 | ≤ 5 | 09 |
| Ticket-ы `blocked` на «взгляде в Stable» | 16 | 0 | 07 |
| Четыре flaky-файла: падения вне Quarantine | 61 job за месяц | 0 за 14 дней | 08, 09 |
| Часы красного `main` в неделю | 7,7 h (W4) | замер; цель — после ответа на Q2 | 09 |

## Решения владельца 2026-11-29

1. **CI ≤ 15 min медиана для PR с кодом.** Основной набор e2e переезжает на Linux (xvfb); macOS на PR — малый smoke
   набор и spec-и по изменённым путям macOS; полный macOS e2e остаётся на push в `main`. Кэш скачивания Electron — уже
   есть (worfy-polish 74); новый job берёт его же. Ticket-ы 01, 02.
2. **Implementer заканчивает на открытом PR и зелёных локальных test-ах затронутых модулей** и CI не опрашивает. CI
   ждёт только `land` / Orchestrator; при красном CI Orchestrator продолжает того же implementer-а через `SendMessage`.
   Gate fast — один раз в конце, а не после каждого шага. Меняются `harness/agents/implementer.md`, skill-ы
   `ship-ticket` и `epic-wave`, контракт Profile-а и брифа. Ticket 03; отказ guard-а на опрос CI — Ticket 06.
3. **Трение guard-а.** Агенты получают один готовый шаблон команды, который сохраняет exit code, и guard его
   принимает; `EnterWorktree` агенту, который уже в worktree, отказан или не нужен; glob в zsh — в кавычках. Ticket 06
   (guard и шаблоны), Ticket 03 (запуск implementer-а сразу в своём worktree).
4. **Самопроверка implementer-а перед PR** по трём главным видам находок review: mutation своих новых правил и
   веток, feature docs / «Итог» / ADR против кода, пути Windows. Ticket 04.
5. **Отметки done пачкой:** один documents PR на Wave или раз в час вместо documents PR после каждого merge.
   Ticket 05.
6. **Ticket не блокируется на «взгляде в Stable после обновления»:** Ticket закрывается, ручной пункт остаётся
   открытым до еженедельной сессии владельца по одной Card. Ticket 07.
7. **Quarantine с deadline** по правилу проекта (`test/quarantine.ts`: запись с owner-ом и сроком не дальше 14 дней,
   не больше 15 записей; `rules-merge.md` Profile-а) — для `harness-scripts-1.test.ts`, `autopilot-faults.spec.ts`,
   `limits-vendors.spec.ts`, `evidence-capture.spec.ts`. Ticket 08.
8. **Epic — верхний приоритет.**

## Решение

Epic делает пять вещей.

1. **Самый долгий job уходит с очереди macOS.** Весь набор e2e идёт на Linux runner-е под xvfb в shard-ах; на PR
   macOS гоняет smoke набор и spec-и путей macOS; полный macOS e2e — на push в `main`. Сначала Linux job идёт рядом,
   не влияя на `ci-ok` (01), потом решает `ci-ok` (02).
2. **CI ждёт один участник.** Implementer открывает PR после зелёных test-ов своих модулей и одного gate fast и
   заканчивает работу. `land` ждёт `ci-ok`; на красный CI Orchestrator шлёт тому же implementer-у `SendMessage`, пока его
   prompt cache жив (1 h, `harness/agents/implementer.md:6-7`), иначе — свежий implementer, как сейчас. Бриф не может
   велеть ждать CI; guard не пускает цикл опроса CI от implementer-а (03, 06).
3. **Меньше кругов review.** Implementer перед PR сам делает три проверки, которые чаще всего находит review, и пишет
   их в отчёт; verifier проверяет отчёт (04). Как держать объём кода на review без жёсткого предела строк — вопрос Q1.
4. **Меньше PR и меньше ожидания владельца.** `land` копит отметки done и открывает один documents PR на Wave или раз
   в час (05). Ticket с ручным пунктом «посмотреть в Stable» закрывается после merge (07).
5. **Меньше лишних ходов.** guard перестаёт отказывать командам, которые exit code не теряют; шаблоны команд для
   isolation и zsh (06); четыре flaky-файла — в Quarantine с deadline и починка (08).

Замер до и после — Ticket 09, скриптом в репозитории; приёмка — 10.

## Не в этом Epic-е

- Жёсткий предел строк на PR — владелец отказал (больше PR и больше CI); вопрос Q1 — другие способы.
- Правило красного `main` сверх нынешнего (пауза merge при красном push-run, 1 h на исправление, потом revert) —
  вопрос Q2; Ticket появится после ответа.
- Автоматическое продолжение работы Orchestrator-а после обновления Stable copy — вопрос Q3; Ticket появится после
  ответа.
- Перенос репозитория в организацию GitHub ради merge queue — вариант (в) вопроса Q2, не план.
- Платные runner-ы и self-hosted runner — правило проекта: только бесплатные runner-ы GitHub.
- Windows e2e и `windows / full-suite` на каждом PR — остаются как есть (решение владельца 2026-10-27/28).

## Ticket-ы

01. **e2e на Linux runner-е рядом с macOS** — job `linux-e2e` под xvfb на `ubuntu-26.04`, shard-ы по времени
    (`scripts/e2e-shard.mjs`), те же spec-и, что выбирает `changes`; четыре шага кэша Electron; в `ci-ok` не входит;
    список spec-ов только для macOS с причиной; первые run-ы и разбор красных на Linux. Агент, review high.
    `Risk: high`. Blocked by: —.
02. **e2e на Linux решает `ci-ok`; macOS на PR — smoke и пути macOS** — после ≥ 20 run-ов `linux-e2e`; `ci-ok` ждёт
    `linux-e2e`; `macos-e2e` на PR — smoke набор (один shard) и spec-и путей macOS; полный macOS e2e — на push в `main`;
    Amendment ADR-0083. Агент, review high. `Risk: high`. Blocked by: 01.
03. **Implementer заканчивает на открытом PR** — test-ы затронутых модулей во время работы, gate fast один раз перед
    PR, без отдельного `commands.verify`; никакого ожидания CI; строка брифа «ждать CI» не действует; Orchestrator ждёт
    `ci-ok`, красный CI — `SendMessage` тому же implementer-у в пределах 1 h; первый круг тоже запускается с
    `isolation: "worktree"`, без `EnterWorktree`. Агент, review medium. Blocked by: —.
04. **Самопроверка implementer-а перед PR** — файл шагов `implementer-self-check.md`: mutation новых правил и веток
    в копии, сверка feature page / «Итог» / ADR Amendment с diff-ом, пути Windows; поле отчёта `self_check`; линза
    verifier-а проверяет его. Агент, review medium. Blocked by: 03.
05. **Отметки done пачкой** — `land` кладёт отметки в очередь и не открывает documents PR на каждый запуск;
    `land --docs-flush` — один documents PR на Wave, `--watch` сам сбрасывает очередь старше 60 min; `epic-status`
    показывает влитый Ticket как `merged (done pending)`, Autopilot не считает его застрявшим. Агент, review high.
    `Risk: high`. Blocked by: —.
06. **guard без лишних отказов** — раздел pipe guard-а судит каждую простую команду: сохранённый exit code, `|` в
    кавычках и команды чтения проходят; шаблоны команд в правилах common; `EnterWorktree` от Subagent-а — отказ со
    следующим шагом; цикл опроса CI от implementer-а — отказ; кавычки для glob. Агент, review high. `Risk: high`.
    Blocked by: 03.
07. **Ticket не ждёт «взгляда в Stable»** — правило skill-а `epic-wave`: ручной пункт «после обновления Stable» не
    блокирует Ticket, Ticket `done` после merge; `epic-status --manual-open` — список открытых ручных пунктов
    закрытых Ticket-ов для еженедельной Card владельца; разовый перевод 16 таких Ticket-ов в `done`. Агент, review low.
    Blocked by: —.
08. **Quarantine четырёх flaky-файлов и починка** — упавшие test-ы по log-ам CI; записи Quarantine с owner-ом
    `worfy-dev-speed 08` и сроком ≤ 14 дней; причина и исправление каждого до срока или удаление по правилу проекта.
    Агент, review high. `Risk: high`. Blocked by: —.
09. **Повторный замер** — `scripts/dev-speed.mjs` в репозитории: медиана CI на PR с кодом, critical path, доля
    ожидания implementer-а, gate fast на implementer, доля documents PR, первый круг REJECTED, отказы guard, часы
    красного `main` — за 7 дней после Wave 3 против базы. Агент, review low. Blocked by: 01–08.
10. **Приёмка владельцем** — (вручную) Владелец. Blocked by: 01–09.

## Волны

| Wave | Ticket-ы | Почему так |
| --- | --- | --- |
| 1 | 01, 03, 08 | самый большой эффект: CI (`.github/workflows/ci.yml`, `scripts/e2e-shard.mjs`, `test/contract/ci-workflow.test.ts`) и implementer (`harness/agents/implementer.md`, файлы `ship-ticket`, skill `epic-wave`); Quarantine (`test/quarantine/`, четыре test-файла) — общих файлов нет; если 01 помечает spec-и только для macOS в тех же e2e-файлах, что чинит 08, Orchestrator разводит их по Wave |
| 2 | 02, 04, 05, 06 | 02 — после ≥ 20 run-ов `linux-e2e`; 04 и 06 — после текста 03; 05 (`harness/bin/land`, `harness/bin/epic-status`, раздел 4 `epic-wave`); 04 правит файлы implementer-а и `reviewer.md`, 06 — `guard.mjs`, `hooks.json`, `rules/common.md`: общих файлов нет |
| 3 | 07 | `epic-wave` после 03 и 05 (тот же файл) |
| 4 | 09 | через 7 дней после последнего merge Wave 3 |
| 5 | 10 | приёмка |

Wave в работе Orchestrator считает заново по Blocked by и общим файлам (skill `epic-wave`); таблица — план. 06 ещё
делит `guard.mjs` с worfy-harness-guarantees 05: тот, что начат вторым, ждёт merge первого. Платформенный PR (скрипт
Harness, hook, workflow CI) ждёт Windows verdict до merge (ADR-0056): 01, 02, 05, 06, 07.

## Риски

- **Linux не ловит то, что ловит macOS.** Окна, фокус, меню, Dock, уведомления, упаковка. Smoke набор и spec-и путей
  macOS на PR, полный macOS e2e на push в `main`; macOS-регрессия станет красным `main` после merge, а не красным PR.
  Это цена; число таких эпизодов считает 09.
- **xvfb даёт свои flaky.** Первые run-ы 01 идут вне `ci-ok`; 02 включает Linux в `ci-ok` только после ≥ 20 run-ов с
  долей зелёных ≥ 95 %; flaky — в Quarantine по общему правилу.
- **`SendMessage` старому implementer-у дорог, если cache умер.** Правило 1 h берёт TTL cache implementer-а; старше —
  свежий агент с коротким брифом (worfy-throughput 26). `SendMessage` Workflow-агенту запускает вторую копию — правило
  только для агентов, запущенных инструментом Agent.
- **Без опроса CI implementer не видит e2e до своего ухода.** Красный e2e приходит Orchestrator-у; круг доработки
  дороже на один бриф, но implementer не держит часы ожидания. Доля таких кругов — в 09.
- **Отметка done приходит позже.** Между merge и сбросом очереди Ticket на `main` — `claimed`. `epic-status` и Autopilot
  читают очередь; Orchestrator сбрасывает её до расчёта следующей Wave, иначе `Blocked by` следующей Wave ждёт.
- **guard пропускает больше.** Новые формы, которые guard принимает, должны и правда сохранять exit code. Mutation
  testing reviewer-а (`Risk: high` → max-review) и case-ы «настоящий pipe без `pipefail` — отказ» держат это.
- **Самопроверка удлиняет работу implementer-а.** Предел — не больше 8 мутантов и только правила, которые называют
  пункты Ticket-а; время самопроверки — в отчёте, 09 сравнивает с выигрышем на кругах.
- **Quarantine прячет настоящую поломку.** Запись с owner-ом и сроком, причина в «Итоге», удаление test-а только по
  правилу проекта (не меньше двух попыток или дня, покрыт в другом месте, не про разрушающее действие).
- **Число из выборки, не из всего месяца.** Разбор 665 отказов guard-а и деление «опроса CI» — досчёт по части
  транскриптов; 09 считает то же скриптом по всему окну.

## Вопросы владельцу

1. **Q1. Как держать объём кода на один review без жёсткого предела строк.** PR ≤ 300 строк проходят review с
   первого раза в 84–86 %, PR ≥ 1000 строк — в 52 %, и таких PR 39 %. Жёсткий предел владелец отклонил: больше PR —
   больше CI.
   (а) **Ранний review test-ов и интерфейса.** Implementer сначала коммитит красные test-ы на пункты «Готово, когда» и
   сигнатуры (типы, экспорт, IPC), пушит ветку без PR — CI на push ветки не запускается (`on: push` — только `main`) —
   и Orchestrator даёт одному reviewer-у уровня low вопрос «каждый ли пункт покрыт test-ом, тот ли интерфейс».
   Потом полная реализация и обычный review. Бьёт по первой категории находок (нет test-а / mutant выжил, 120 из 522)
   и по логике интерфейса до того, как написаны 1000 строк; стоит один короткий review (медиана reviewer-а 5 min) и
   ни одного CI run-а. **Рекомендация.**
   (б) **Review по срезам одного PR.** PR один, CI один; reviewer-ы получают срезы diff-а по модулю или по commit-у,
   у каждого среза свой verdict, доработка трогает только красный срез. Меньше перечитывания при доработке; но
   следующий круг всё равно новый CI на весь PR.
   (в) **Оценка размера при планировании Wave.** Orchestrator оценивает diff Ticket-а по «Где в коде»; больше ~1000
   строк — делит только на независимые срезы (разные модули, нет общих файлов, каждый с своими test-ами), иначе
   оставляет целым и ставит глубину review выше. PR больше, только когда срезы и так независимы; оценка заранее
   неточна.
2. **Q2. Красный `main`: 55 эпизодов, около 15 % месяца, виден через 0,5–2,5 h, пачки merge-ей красные.** Сейчас
   `land` не сливает PR с кодом, пока последний push-run с вердиктом красный, но run в работе пропускает
   (`harness/bin/land`, шапка: «A run still queued or in progress is passed over»).
   (а) **Тот же набор на PR, что на `main`.** На PR — весь `pnpm test` на Linux shard-ах вместо test-ов по diff
   (ADR-0081). Ловит test-ы, которые на PR не шли (так было с #2317), но не ловит сочетание двух PR, каждый
   зелёный сам по себе. Плюс несколько минут к Linux shard-ам каждого PR.
   (б) **Следующий PR с кодом ждёт, пока push-run предыдущего пройдёт стадию unit + contract на Linux**
   (`lint-typecheck` и `linux-tests`, около 6–8 min после merge). `land` перестаёт пропускать run в работе для этой
   стадии. Пачка из 5 красных merge-ей превращается в один; красный виден через минуты, а не через 0,5–2,5 h. Цена —
   не больше 7–8 merge-ей с кодом в час (`land` сам — медиана 5,5 min). **Рекомендация.**
   (в) **Merge queue GitHub.** Недоступна для репозитория пользователя (worfy-throughput 62); нужен перенос в
   организацию — новые URL, токены, настройки branch protection; шаг владельца.
3. **Q3. Обновление Stable copy останавливает работу, а ночью её никто не продолжает.** Что уже есть:
   «Restart when idle» сам перезапускает worfy, когда ничего не работает (`docs/features/updates.md`, «The restart»);
   после старта Session, оборванная меньше часа назад, получает сообщение-продолжение, Run Autopilot-а идёт тем же id
   (worfy-continuity, ADR-0108). Чего нет: (1) установка обновления всегда ждёт нажатия владельца; (2) Orchestrator,
   который ведёт Wave-ы вручную подряд, никогда не простаивает (фоновые `land` и implementer-ы), и «Restart when idle»
   не наступает; (3) Session Orchestrator-а, которая простаивала между Wave-ами, после перезапуска продолжения не
   получает — его получает только Session с turn-ом или очередью; implementer-ы, оборванные перезапуском, приходят
   Interrupted, и Orchestrator раздаёт их заново вручную по «How to resume a wave» (`epic-wave`); (4) Autopilot, который
   это умеет, почти не используется (10 из 43 Run-ов периода; остановки на API 500, отказ `autopilot_start` как
   unattended).
   (а) **Обновление на границе Wave.** Настройка «Install updates at a Wave boundary» (согласие владельца один раз):
   готовое обновление — Orchestrator доводит текущую Wave, новых агентов не запускает, worfy перезапускается, как только
   стало тихо, и шлёт Session Orchestrator-а продолжение «worfy updated to <version>; continue <epic>» с `wave-brief`;
   Session продолжает по «How to resume a wave» и берёт следующую Wave. **Рекомендация:** нужен один новый переход
   (граница Wave) и одно сообщение; остальное уже есть.
   (б) **Wave-ы снова через Run Autopilot-а** — он уже переживает перезапуск (ADR-0108); сначала убрать причины, по
   которым Autopilot перестали запускать. Больше работы и не решает (1).
   (в) **Окно обновления по расписанию** (например, 07:00): «Restart now» в это время, оборванное продолжает правило
   часа worfy-continuity. Просто, но обрывает работающих implementer-ов.

## Готово, когда

- [ ] Медиана wall time code run-а CI на PR — ≤ 15 min за 7 дней после Wave 3; macOS job — critical path не больше чем
      в 20 % code run-ов (Ticket 09, вывод скрипта).
- [ ] Implementer не опрашивает CI: в транскриптах окна 0 циклов `gh pr checks` / `gh run watch` от implementer-а;
      красный CI продолжается `SendMessage`-ом или свежим implementer-ом по правилу 1 h (Ticket-ы 03, 06, 09).
- [ ] Доля ожидания в wall-времени implementer-а ≤ 20 %, gate fast ≤ 1,3 запуска на implementer (Ticket 09).
- [ ] Первый круг review REJECTED ≤ 25 % по verdict-файлам ticket PR окна (Ticket 09).
- [ ] Documents PR — ≤ 20 % merged PR окна; один documents PR на Wave (Ticket-ы 05, 09).
- [ ] Отказы guard ≤ 5 на 1000 tool-вызовов Subagent-ов (Ticket-ы 06, 09).
- [ ] 0 Ticket-ов `blocked` на «взгляде в Stable»; открытые ручные пункты закрытых Ticket-ов видны одной командой
      (Ticket 07).
- [ ] Четыре flaky-файла: каждая запись Quarantine снята до срока, 0 падений вне Quarantine за 14 дней (Ticket 08).
- [ ] (вручную) Владелец принял Epic (Ticket 10).
