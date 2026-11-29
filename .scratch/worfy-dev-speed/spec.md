# worfy-dev-speed: разработка идёт быстрее — CI до 15 min, implementer не ждёт CI, меньше кругов review, отметки done пачкой, меньше flaky test-ов

Status: принят владельцем 2026-11-29 (ответы Q1–Q3 и вердикт critic-а через AskUserQuestion)
Critic: [docs/product/critic/worfy-dev-speed-2026-11-29.md](../../docs/product/critic/worfy-dev-speed-2026-11-29.md) — Split — принят:
Alternative critic-а (macOS e2e на PR — smoke и пути macOS, `windows-e2e` по времени; Linux e2e — позже и по замеру)
и возражение 3 (Ticket-ы, которые правят `implementer.md` и `land`, ждут worfy-harness-guarantees 05, PR #2398).
Source: ретроспектива месяца 2026-10-30 … 2026-11-29 (пять срезов: CI, транскрипты Session-ов, PR на GitHub, корпус
Ticket-ов, журналы Harness; лежит в рабочей папке Orchestrator-а вне репозитория, вместе со скриптами, которые дали
числа); решения владельца 2026-11-29 (раздел «Решения владельца 2026-11-29»); досчёт Orchestrator-а 2026-11-29 по тем
же транскриптам и логам CI (помечен «досчёт»). [CONTEXT.md](../../CONTEXT.md) — термины Harness, Profile, Session,
Subagent, Orchestrator, Wave, Ticket, Epic, Gate, Quarantine, Pipeline, Run, Autopilot.
Зависит от: [worfy-throughput](../worfy-throughput/spec.md) (67 Ticket-ов, 66 `done`) — Linux shard-ы на PR, test-ы по
diff, e2e по путям, `ci-ok` на каждом PR, `land`, Quarantine; [worfy-harness-guarantees](../worfy-harness-guarantees/spec.md)
— guard по `agent_id`, строка отказа в `WORFY_GUARD_LOG` (Ticket-ы 03 и 10 `done`; Ticket 05 «merge только через
`land`» ещё open, PR #2398 правит `harness/hooks/guard.mjs`, `harness/agents/implementer.md` и `harness/bin/land` —
Ticket-ы 02–06 этого Epic-а ждут его merge).
Связан с: [worfy-continuity](../worfy-continuity/spec.md) (ADR-0108, работа после перезапуска worfy — Ticket 07);
[worfy-acceptance](../worfy-acceptance/spec.md) (вид приёмки владельца — Ticket 07).
Приоритет: верхний (решение владельца 2026-11-29, пункт 8).
Ticket-ы: Epic `worfy-dev-speed`, 12 Ticket-ов, `issues/01`–`issues/12`; Ticket 12 — условный, по замеру 10.

## Откуда

Числа ретроспективы; как посчитано — в её срезах. «Code run» — run CI, где выполнились test-ы (не только документы).

**CI.**
- Медиана code run-а на PR — **27,6 min** (n = 1182), p90 60,6 min; не дольше 15 min — только 21 % run-ов. По неделям:
  20,9 → 27,0 → 32,0 → 40,5 → 32,6 min. Цель владельца «≤ 15 min» (решение 2026-10-29) не выполнена ни в одну неделю.
- На merged PR с кодом — 2,4 run-а и **50 min** суммарного wall time CI (p90 144 min).
- Critical path (job, который закончился последним): `macos-e2e` — **970 из 1194** попыток PR (81 %); на push в `main`
  — 69 %. Бесплатный план даёт 5 macOS job-ов одновременно (шапка `.github/workflows/ci.yml`); job-ов macOS, ждавших
  runner дольше 10 min: на PR до 45 % (W4), на push в `main` до 54 % (W5). У Linux и Windows очередь ≈ 0.
- `windows-e2e` уже гоняет те же spec-файлы, что `macos-e2e`, в 4 shard-ах, без очереди, и входит в `ci-ok`. Медиана
  shard-а — 8,6–12,2 min, но делит его Playwright `--shard` по числу test-ов, не по времени
  (`scripts/ci-scope.mjs:218-222`). Critic (2026-11-29): в 15 из 19 последних зелёных run-ов PR последний shard
  `windows-e2e` кончался через 16–22 min после старта run-а; в run-е PR #2398 shard 3/4 шёл 19,7 min, shard 4/4 — 8,4 min.
  **Когда macOS на PR станет коротким, critical path — `windows-e2e`**; без деления по времени цель 15 min не взять.
- Linux-сборки приложения нет: `electron-builder.yml` знает только `mac:` и `win:`.
- Скачивание Electron (`HTTPError 504`) — 109 упавших job-ов, около 80 % infra-падений. Досчёт по датам этих log-ов:
  4 — 2026-11-05, 105 — 2026-11-08. С 2026-11-08 Electron берётся из `actions/cache` (worfy-polish 74, #1668), и после
  этого ни одного такого падения. **Кэш уже сделан** (worfy-polish 74); в этом Epic-е его делать не нужно.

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

Этот Epic строит на этом: убирает полный macOS e2e с PR и делит `windows-e2e` по времени, делает правило «implementer не ждёт CI»
исполнимым (бриф его больше не перебивает, guard не пускает опрос), сокращает число PR и кругов, убирает ложные
отказы guard-а.


## Цель и числа

| Метрика | База (ретроспектива) | Цель | Где проверяется |
| --- | --- | --- | --- |
| Медиана wall time code run-а CI на PR | 27,6 min (W5 32,6) | ≤ 15 min | 10 |
| Доля code run-ов PR, где macOS job — critical path | 81 % | ≤ 20 % | 10 |
| Самый долгий shard `windows-e2e` вместе с установкой | 16–22 min (critic, 15 из 19 run-ов) | ≤ 10 min | 01, 10 |
| Ожидание CI внутри implementer-а (`gh` в цикле, `gh run watch`) | 38 h за месяц | 0 (guard отказывает) | 06, 10 |
| Доля ожидания в wall-времени implementer-а (определение среза) | 35 % | ≤ 20 % | 10 |
| Запусков gate fast на один implementer | 2,4 (1636 / 686) | ≤ 1,3 | 10 |
| Доля documents PR среди merged PR | 47 % | ≤ 20 % | 10 |
| Первый круг review REJECTED (verdict-файлы) | 41 % | ≤ 25 % | 10 |
| Отказы guard на 1000 tool-вызовов Subagent-ов | 26 | ≤ 5 | 10 |
| Merge-и с кодом поверх красного push-run-а | 5 подряд 2026-11-28 | ≤ 1 на эпизод | 05, 10 |
| Часы красного `main` в неделю | 7,7 h (W4) | замер | 10 |
| Ticket-ы `blocked` на «взгляде в Stable» | 16 | 0 | 08 |
| Обновления Stable, после которых Wave продолжилась без владельца | 0 из ≥ 21 | все с включённой настройкой | 07, 10 |
| Четыре flaky-файла: падения вне Quarantine | 61 job за месяц | 0 за 14 дней | 09, 10 |

## Решения владельца 2026-11-29

1. **CI ≤ 15 min медиана для PR с кодом.** На PR `macos-e2e` гоняет малый smoke набор и spec-и изменённых путей
   macOS; полный macOS e2e остаётся на push в `main`. Кэш скачивания Electron уже есть (worfy-polish 74). Как именно —
   решение 9. Ticket 01.
2. **Implementer заканчивает на открытом PR и зелёных локальных test-ах затронутых модулей** и CI не опрашивает. CI
   ждёт только `land` / Orchestrator; при красном CI Orchestrator продолжает того же implementer-а через `SendMessage`.
   Gate fast — один раз в конце, а не после каждого шага. Меняются `harness/agents/implementer.md`, skill-ы
   `ship-ticket` и `epic-wave`, контракт Profile-а и брифа. Ticket 02; отказ guard-а на опрос CI — Ticket 06.
3. **Трение guard-а.** Один готовый шаблон команды, который сохраняет exit code, и guard его принимает;
   `EnterWorktree` агенту, который уже в worktree, отказан или не нужен; glob в zsh — в кавычках. Ticket-ы 06 и 02.
4. **Самопроверка implementer-а перед PR** по трём главным видам находок review: mutation своих новых правил и
   веток, feature docs / «Итог» / ADR против кода, пути Windows. Ticket 03.
5. **Отметки done пачкой:** один documents PR на Wave или раз в час. Ticket 04.
6. **Ticket не блокируется на «взгляде в Stable после обновления»:** Ticket закрывается, ручной пункт ждёт
   еженедельной сессии владельца по одной Card. Ticket 08.
7. **Quarantine с deadline** по правилу проекта (`test/quarantine.ts`: owner, срок ≤ 14 дней, ≤ 15 записей) для
   `harness-scripts-1.test.ts`, `autopilot-faults.spec.ts`, `limits-vendors.spec.ts`, `evidence-capture.spec.ts`.
   Ticket 09.
8. **Epic — верхний приоритет.**
9. **Вердикт critic-а Split — по critic-у** (его Alternative). Вместо Linux e2e сейчас: на PR `macos-e2e` — smoke и
   пути macOS, `windows-e2e` переходит с Playwright `--shard` на `scripts/e2e-shard.mjs` по `test/e2e/timings.json` с
   таким числом shard-ов, чтобы самый долгий был ≤ 10 min; Amendment ADR-0083 (Ticket 01). Linux e2e job — Ticket 12,
   и он начинается, только если замер (Ticket 10) покажет, что `windows-e2e` не уходит под 15 min. Возражение 3:
   Ticket-ы, которые правят `harness/agents/implementer.md` или `harness/bin/land` (02–06), ждут
   worfy-harness-guarantees 05 (PR #2398).
10. **Q1 — объём кода на review без жёсткого предела строк: (а) ранний review test-ов и интерфейса.** Implementer
    пушит ветку без PR с красными test-ами и интерфейсом; один reviewer `low` смотрит их; потом полная реализация.
    Отклонены: (б) review по срезам одного PR, (в) деление по оценке размера при планировании. Ticket 03.
11. **Q2 — красный `main`: (б) следующий PR с кодом ждёт, пока push-run предыдущего пройдёт `lint-typecheck` и
    `linux-tests`.** Отклонены: (а) весь набор на PR, (в) merge queue (недоступна репозиторию пользователя).
    Ticket 05.
12. **Q3 — работа после обновления Stable: (а) обновление на границе Wave.** Настройка «Install updates at a Wave
    boundary»: Wave доводится до конца, worfy перезапускается, Session Orchestrator-а получает продолжение с
    `wave-brief`. Отклонены: (б) Wave-ы через Run Autopilot-а, (в) окно обновления по расписанию. Ticket 07.

## Решение

Epic делает шесть вещей.

1. **macOS уходит с critical path PR, Windows делится по времени.** На PR `macos-e2e` — один smoke shard и spec-и
   путей macOS, полный набор — на push в `main`; `windows-e2e` — shard-ы по измеренному времени, самый долгий
   ≤ 10 min (01). Кэш Electron уже есть. Linux e2e — только если замер покажет, что этого мало (12).
2. **CI ждёт один участник.** Implementer открывает PR после зелёных test-ов своих модулей и одного gate fast и
   заканчивает работу. `land` ждёт `ci-ok`; на красный CI Orchestrator шлёт тому же implementer-у `SendMessage`, пока его
   prompt cache жив (1 h, `harness/agents/implementer.md:6-7`), иначе — свежий implementer. Бриф не может велеть ждать
   CI; guard не пускает цикл опроса CI от implementer-а (02, 06).
3. **Review с первого раза.** Test-ы и интерфейс смотрит reviewer до полной реализации, а три частые находки
   implementer ловит сам до PR (03).
4. **Меньше PR и короче красный `main`.** `land` копит отметки done и открывает один documents PR на Wave или раз в
   час (04); следующий PR с кодом ждёт, пока push-run предыдущего пройдёт стадию unit + contract на Linux (05).
5. **Работа не стоит из-за владельца.** Обновление Stable — на границе Wave, после него Orchestrator продолжает сам
   (07); Ticket с ручным пунктом «посмотреть в Stable» закрывается после merge (08).
6. **Меньше лишних ходов.** guard перестаёт отказывать командам, которые exit code не теряют; шаблоны команд для
   isolation и zsh (06); четыре flaky-файла — в Quarantine с deadline и починка (09).

Замер до и после — Ticket 10, скриптом в репозитории; приёмка — 11.

## Не в этом Epic-е

- Жёсткий предел строк на PR — владелец отказал (больше PR и больше CI); вместо него — ранний review (03).
- Linux e2e job сейчас — по вердикту critic-а; Ticket 12 ждёт замера 10.
- Перенос репозитория в организацию GitHub ради merge queue.
- Платные runner-ы и self-hosted runner — правило проекта: только бесплатные runner-ы GitHub.
- `windows / full-suite` на каждом PR и полный набор spec-ов `windows-e2e` на PR — остаются (решение владельца
  2026-10-27/28); меняется только деление на shard-ы.

## Ticket-ы

01. **macOS e2e на PR — smoke и пути macOS; `windows-e2e` делится по времени** — smoke набор (один shard) и spec-и путей
    macOS на PR, полный macOS e2e на push в `main`; `windows-e2e` через `scripts/e2e-shard.mjs`, самый долгий shard
    ≤ 10 min; Amendment ADR-0083. Агент, review high. `Risk: high`. Blocked by: —.
02. **Implementer заканчивает на открытом PR** — test-ы затронутых модулей во время работы, gate fast один раз перед
    PR, без отдельного `commands.verify`; никакого ожидания CI; строка брифа «ждать CI» не действует; Orchestrator ждёт
    `ci-ok`, красный CI — `SendMessage` тому же implementer-у в пределах 1 h; первый круг тоже с `isolation:
    "worktree"`, без `EnterWorktree`. Агент, review medium. Blocked by: — плюс worfy-harness-guarantees 05.
03. **Review с первого раза** — ранний review красных test-ов и интерфейса на ветке без PR (reviewer `low`), файл шагов
    самопроверки (mutation новых правил, docs против кода, пути Windows), поле отчёта `self_check`, линзы verifier-а.
    Агент, review medium. Blocked by: 02 плюс worfy-harness-guarantees 05.
04. **Отметки done пачкой** — очередь отметок в `land`, `land --docs-flush` — один documents PR на Wave, `--watch`
    сбрасывает очередь старше 60 min; `epic-status` показывает `merged (done pending)`. Агент, review high.
    `Risk: high`. Blocked by: — плюс worfy-harness-guarantees 05.
05. **Следующий PR с кодом ждёт push-run предыдущего** — `land` не вливает PR с кодом, пока push-run на `main` не прошёл
    `lint-typecheck` и `linux-tests`; поле Profile-а `workflow.main_stage_jobs`; Amendment ADR-0083. Агент, review high.
    `Risk: high`. Blocked by: — плюс worfy-harness-guarantees 05.
06. **guard без лишних отказов** — раздел pipe судит каждую простую команду; шаблоны команд в правилах common;
    `EnterWorktree` от Subagent-а — отказ со следующим шагом; цикл опроса CI от implementer-а — отказ; кавычки для
    glob. Агент, review high. `Risk: high`. Blocked by: 02 плюс worfy-harness-guarantees 05.
07. **Обновление Stable на границе Wave** — настройка «Install updates at a Wave boundary»; сообщение Orchestrator-у
    «finish this Wave»; перезапуск по «Restart when idle»; продолжение Session Orchestrator-а с `wave-brief`; Amendment
    ADR-0108. Агент, review high. Blocked by: —.
08. **Ticket не ждёт «взгляда в Stable»** — правило `epic-wave`; `epic-status --manual-open` для еженедельной Card;
    разовый перевод 16 таких Ticket-ов в `done`. Агент, review low. Blocked by: —.
09. **Quarantine четырёх flaky-файлов и починка** — записи с owner-ом `worfy-dev-speed 09` и сроком ≤ 14 дней; причина
    и исправление до срока или удаление по правилу проекта. Агент, review high. `Risk: high`. Blocked by: —.
10. **Повторный замер** — `scripts/dev-speed.mjs` в репозитории; все метрики «Цели и чисел» за 7 дней после Wave 4;
    строка решения о Ticket-е 12. Агент, review low. Blocked by: 01–09.
11. **Приёмка владельцем** — (вручную) Владелец. Blocked by: 01–10.
12. **e2e на Linux runner-е — только если `windows-e2e` не уложился в 15 min** — начинается по строке «Ticket 12:
    start» в «Итоге» 10, иначе снимается после приёмки. Агент, review high. `Risk: high`. Blocked by: 10.

## Волны

| Wave | Ticket-ы | Почему так |
| --- | --- | --- |
| 1 | 01, 02, 07, 09 | 02 — после merge PR #2398; CI (`ci.yml`, `scripts/ci-scope.mjs`, `scripts/e2e-shard.mjs`), implementer (`implementer.md`, файлы `ship-ticket`, `epic-wave` разделы 2–3), Update (`src/main/update/`, `continuity.ts`, `rules/orchestrator.md`), Quarantine (`test/quarantine/`, четыре test-файла) — общих файлов нет |
| 2 | 04, 06 | 04 — `land`, `epic-status`, `epic-wave` разделы 1, 4, 5 (после 02); 06 — `guard.mjs`, `hooks.json`, `rules/common.md` (после 02) |
| 3 | 03, 05 | 03 — файлы implementer-а, `reviewer.md`, `epic-wave` (после 04); 05 — `land` (после 04) |
| 4 | 08 | `epic-wave` после 03 |
| 5 | 10 | через 7 дней после последнего merge Wave 4 |
| 6 | 11 | приёмка |
| — | 12 | только по строке «Ticket 12: start» в «Итоге» 10 |

Wave в работе Orchestrator считает заново по Blocked by и общим файлам (skill `epic-wave`); таблица — план.
worfy-harness-guarantees 05 (PR #2398) `epic-status` не видит: Orchestrator сверяет его merge перед claim 02–06.
Платформенный PR (скрипт Harness, hook, workflow CI, перезапуск worfy) ждёт Windows verdict до merge (ADR-0056): 01, 04,
05, 06, 07, 08, 12.

## Риски

- **macOS-регрессия видна только после merge.** На PR macOS гоняет smoke и пути macOS; остальное — push в `main`.
  Регрессия станет красным `main`, а не красным PR; число таких эпизодов считает 10.
- **`windows-e2e` может не уйти под 10 min.** Подъём job-а на Windows (checkout, install, кэш Electron) задаёт нижний
  предел (critic, «What the critic cannot know»); тогда больше shard-ов, а если и так мало — Ticket 12.
- **Больше shard-ов Windows — больше job-ов в общем пуле 20 Linux и Windows job-ов.** Число job-ов одного run-а — в
  «Итоге» 01.
- **`SendMessage` старому implementer-у дорог, если cache умер.** Правило 1 h берёт TTL cache implementer-а; старше —
  свежий агент с коротким брифом (worfy-throughput 26). `SendMessage` Workflow-агенту запускает вторую копию — правило
  только для агентов, запущенных инструментом Agent.
- **Без опроса CI implementer не видит e2e до своего ухода.** Красный e2e приходит Orchestrator-у; круг доработки
  дороже на один бриф, но implementer не держит часы ожидания. Доля таких кругов — в 10.
- **Ранний review — лишний шаг на малом Ticket-е.** Шаг только для Ticket-ов больше одного модуля или ~300 строк;
  reviewer `low` (медиана 5 min), без CI.
- **Самопроверка удлиняет работу implementer-а.** Предел — 8 мутантов и только правила из пунктов Ticket-а; время — в
  отчёте, 10 сравнивает с выигрышем на кругах.
- **Отметка done приходит позже.** Между merge и сбросом очереди Ticket на `main` — `claimed`. `epic-status` и Autopilot
  читают очередь; Orchestrator сбрасывает её до расчёта следующей Wave.
- **Пауза на push-run режет число merge-ей.** Стадия unit + contract — около 6–8 min: не больше 7–8 merge-ей с кодом в
  час; PR с документами и `main_fix` не ждут.
- **Перезапуск без нажатия.** Настройка 07 выключена по умолчанию; включение — согласие владельца; предел 3 h и правило
  часа worfy-continuity не дают перезапускам идти по кругу.
- **guard пропускает больше.** Новые формы должны и правда сохранять exit code: mutation testing reviewer-а и case-ы
  «настоящий pipe без `pipefail` — отказ».
- **Quarantine прячет настоящую поломку.** Запись с owner-ом и сроком, причина в «Итоге», удаление test-а только по
  правилу проекта.
- **Число из выборки, не из всего месяца.** Разбор 665 отказов guard-а, деление «опроса CI» и 15 из 19 run-ов critic-а —
  досчёты по части данных; 10 считает то же скриптом по всему окну.
- **PR #2398 затягивается.** Пять Ticket-ов ждут его; 01, 07, 09 и 08 от него не зависят и идут раньше.

## Готово, когда

- [ ] Медиана wall time code run-а CI на PR — ≤ 15 min за 7 дней после Wave 4; macOS job — critical path не больше чем
      в 20 % code run-ов; самый долгий shard `windows-e2e` ≤ 10 min (Ticket-ы 01, 10).
- [ ] Implementer не опрашивает CI: в транскриптах окна 0 циклов `gh pr checks` / `gh run watch` от implementer-а;
      красный CI продолжается `SendMessage`-ом или свежим implementer-ом по правилу 1 h (Ticket-ы 02, 06, 10).
- [ ] Доля ожидания в wall-времени implementer-а ≤ 20 %, gate fast ≤ 1,3 запуска на implementer (Ticket 10).
- [ ] Первый круг review REJECTED ≤ 25 % по verdict-файлам ticket PR окна (Ticket-ы 03, 10).
- [ ] Documents PR — ≤ 20 % merged PR окна; один documents PR на Wave (Ticket-ы 04, 10).
- [ ] Ни одного merge-а с кодом поверх push-run-а, не прошедшего стадию unit + contract (Ticket-ы 05, 10).
- [ ] Отказы guard ≤ 5 на 1000 tool-вызовов Subagent-ов (Ticket-ы 06, 10).
- [ ] Обновление Stable с включённой настройкой проходит на границе Wave, и следующая Wave начинается без владельца
      (Ticket-ы 07, 11).
- [ ] 0 Ticket-ов `blocked` на «взгляде в Stable»; открытые ручные пункты закрытых Ticket-ов видны одной командой
      (Ticket 08).
- [ ] Четыре flaky-файла: каждая запись Quarantine снята до срока, 0 падений вне Quarantine за 14 дней (Ticket 09).
- [ ] (вручную) Владелец принял Epic (Ticket 11).
