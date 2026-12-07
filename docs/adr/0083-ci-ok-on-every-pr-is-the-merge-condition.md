# 0083 — CI на GitHub-hosted runner-ах на каждый PR и push в `main`; зелёный check `ci-ok` на head — условие merge вместо локального gate full; заменяет ADR-0068
Дата: 2026-10-28. Статус: принят. Вступает в силу с первым зелёным `ci-ok` на `main` — в run-е на push в
`main` после merge PR #870 (CI на каждый PR, `worfy-throughput` 35). До этого момента каждый PR с кодом
вливается по локальному gate full (ADR-0065), даже если у самого PR `ci-ok` уже зелёный, и действуют
ADR-0068, ADR-0069 и ADR-0081.

**Контекст.** Условие merge PR с кодом сейчас — `GATE_SCOPE=all` gate full на Mac: lint, typecheck, весь
`pnpm test`, весь `test:e2e` и `test:package` (около 12 min; `[gate] time (full)` 732,7 s на #860, из них
`test:e2e` 398 s и `test:package` 117 s). Его гоняет Orchestrator на нагруженном Mac (load average 30–60 от
параллельных агентов) под общим замком e2e, по одному набору на Wave (`workflow.merge_gate: "wave"`,
ADR-0065); gate full красный в 13 % run-ов, часть — flaky test-ы под нагрузкой. PR Session на Windows-ПК
с общим кодом ждут своего gate full на Mac в очереди `needs-mac-gate` (ADR-0069). GitHub CI на PR не идёт:
`ci.yml` запускается только вручную, один batch CI run на `main` после Wave (ADR-0068, `workflow.ci:
"batch"`). Вердикт Windows для платформенного PR — run `windows-tests.yml` в режиме `full`, который
Orchestrator запускает руками (ADR-0071), или gate full на ПК владельца (ADR-0056, пункт 2).

Все эти правила держались на цене минут Actions: 2026-10-17 бюджет кончился (ADR-0068), минута macOS-runner-а
в десять раз дороже Linux (ADR-0081, Q4). С 2026-10-27 репозиторий `IDSAD-XL/worfy` публичный, и
GitHub-hosted runner-ы для него бесплатны, в том числе macOS и Windows. Довод цены больше не действует.

PR #870 (`worfy-throughput` 35, ветка `ci/runners-on-every-pr`) запускает `ci.yml` на каждый
`pull_request` и каждый push в `main`: job `changes` (`scripts/ci-scope.mjs` — какие job-ы нужны run-у),
`lint-typecheck` на Linux, `linux-tests` — `pnpm test` в 4 shard-ах на Linux, `macos-tests` и `macos-e2e` —
по 2 shard-а на macOS, `macos-package` — `test:package` на macOS, `windows / full-suite` — весь `pnpm test`
на Windows (`windows-tests.yml` через `workflow_call`), и итоговый job `ci-ok` (`scripts/ci-ok.mjs`). `ci-ok`
зелёный, только когда каждый нужный run-у job зелёный, а каждый ненужный — `skipped`. PR только с
документами получает только `lint-typecheck` и `ci-ok`. Wall time одного run-а — около 25 min (run
40602360006); состав закрепляет `test/contract/ci-workflow.test.ts`.

**Решение** (владелец, 2026-10-28: «Переходим на CI раннеры это приоритет»; тем же днём о Windows — «Full на
каждый PR автоматически»; момент перехода, gate fast и gate full после него, branch protection, вердикт
Windows, очередь `needs-mac-gate`, карантин e2e и предел job-ов macOS — ответ владельца «со всем согласен»
на вопросы Orchestrator-а 2026-10-28).

1. **CI идёт на каждый PR и на каждый push в `main`** на GitHub-hosted runner-ах трёх ОС, в составе PR #870.
   Никогда `pull_request_target`; права токена — только чтение; secrets нет. `workflow.ci` Profile-а worfy —
   `"pr"`, поле `workflow.ci_batch_run` снимается. Ручной запуск `ci.yml` (`job` = `check` или
   `full-macos`) остаётся, но Wave его не запускает.
2. **Условие merge PR — зелёный `ci-ok` на head-коммите PR и отметка агента `review` `success` на том же
   head** (ADR-0067; PR только с документами ревью агентами не проходит — правило глубины ревью в `rules.md`).
   Если база с этого run-а ушла вперёд кодом — rebase, push и новый зелёный `ci-ok`; если только
   документами — нового run-а не нужно (правило владельца 2026-10-20). Красный или отменённый `ci-ok` — merge
   нет.
3. **Flaky test, который краснит `ci-ok`, — в карантин, а не в повтор.** e2e получают тот же карантин, что
   unit- и contract-test-ы (`worfy-throughput` 20): запись с владельцем и сроком не дальше 14 дней, общий
   предел — 15 записей на все виды test-ов. Ручной повтор упавшего job-а — не путь к merge; это заменяет
   для CI правило владельца 2026-10-20 «известный flaky — повторить только упавший шаг». Карантин e2e
   делает отдельный PR.
4. **Локальный gate full не нужен ни одному PR.** `workflow.merge_gate` Profile-а — `null`: `wave-gate` и
   набор Wave (ADR-0065, пункты 1–3 и 5) — не путь по умолчанию. Даёт ли проверка общего дерева набора
   что-то сверх `ci-ok`, оценивает Ticket `worfy-throughput` 07; вернуть набор может только его ADR.
   Implementer по-прежнему гоняет gate fast до PR. gate full и e2e на Mac остаются инструментом
   implementer-а и разбора сбоя — под общим замком e2e и с проверкой экрана, как раньше, — но не условием
   merge и не шагом Orchestrator-а перед merge.
5. **Очереди `needs-mac-gate` больше нет (меняет ADR-0069, пункты 1–4).** Поле `cross_machine_gate`
   снимается из Profile-а worfy на Mac. PR Session на Windows-ПК вливается по зелёному `ci-ok` и отметке
   `review`, как любой другой PR: без gate full на Mac, без раздела «Mac checks» и отчёта по нему. То, что
   проверял gate full на Mac, проверяют job-ы `ci-ok` на macOS. Вливает такой PR по-прежнему Session на Mac
   (ADR-0069, пункт 1).
6. **Вердикт Windows — job `windows / full-suite` в составе `ci-ok` у каждого PR** (меняет ADR-0056, пункты
   1 и 2, и ADR-0071, пункты 2 и 3), в том числе у PR, который меняет сами workflow-ы CI: его run идёт уже с
   изменённым workflow. Отметка `check/windows` (ADR-0067) — `success` на head, где `ci-ok` зелёный. ПК
   нужен только платформенному PR (определение — ADR-0056, пункт 2), для которого
   `node scripts/windows-verdict-scope.mjs <base> <head>` из checkout-а `main` печатает `pc`: такой PR ждёт
   gate full на Windows-ПК владельца на том же head, потому что runner не проверяет Terminal, окна, меню и
   уведомления, e2e и упаковку на Windows. Какие пути дают `pc`, решает список скрипта, а не этот ADR. В PR этого ADR из списка
   ушли `.github/workflows/windows-tests.yml`, сам скрипт и настройка vitest: их проверяет run самого PR
   (скрипт запускается из `main`, настройку vitest runner и ПК гоняют одинаково); остался
   `test/windows-runner.ts` — он называет test-ы, которые runner пропускает, а ПК гоняет.
   Как отметка ставится из run-а автоматически — Ticket `worfy-throughput` 24; gate full на ПК раз в Wave
   вместо каждого PR — Ticket 30 и его ADR. Ручной dispatch `windows-tests.yml` (режимы `files` и `full`)
   Orchestrator больше не запускает: run приходит с `ci-ok`. Ручные режимы остаются для владельца.
7. **Push в `main` заменяет batch CI run** (ADR-0068, пункты 2 и 4; ADR-0081, пункт 4; ADR-0071, run
   `windows-full` на `main` из пункта 2; ADR-0071, пункт 6 — красный run на `main` чинится только вперёд,
   без revert, — заменён последним предложением этого пункта). Каждый merge запускает свой run, и виноватый PR красного `main` виден по run-у
   без деления пополам. Красный `ci-ok` на `main` — новые merge PR с кодом стоят, пока `main` не зелёный;
   исправление — revert виноватого PR или PR с исправлением, по выбору Orchestrator-а, со своим зелёным
   `ci-ok`.
8. **Branch protection у `main`.** Обязательный status check — `ci-ok`. Обязательного ревью GitHub нет:
   ревью — отметка агента `review` (commit status, ADR-0067). Администраторы репозитория могут в аварийном
   случае push-ить в `main` мимо проверки. Включает Orchestrator в момент перехода.

Что остаётся в силе: ADR-0056, пункты 3–6 (ручной job, общение Session-й через репозиторий, merge по одному
с rebase — проверки после rebase теперь `ci-ok`); ADR-0067 (отметки агентов на SHA); ADR-0069, пункт 1 в
части «PR Session на Windows-ПК вливает Session на Mac»; ADR-0071, пункты 1, 4 и 5 (режим `full`, PR со
scope `pc` ждёт ПК, scope решает скрипт); ADR-0081, пункты 5–7 (метрика, бюджет 15/30 min, аудит test-ов); замок e2e `workflow.e2e_lock` и
проверка экрана для локальных run-ов.

**Последствия.**

- Mac больше не держит merge: условие merge проверяют runner-ы, без общего замка e2e и без нагрузки от
  параллельных агентов. Цена — около 25 min wall time run-а на каждый push в PR против около 12 min gate full
  на набор; ответ приходит без участия Orchestrator-а.
- Пока на runner-ах есть красные test-ы, которых нет на Mac (на #870: 27 e2e на macOS из-за экрана runner-а
  1024×768, 7 shell test-ов Harness на Windows из-за `/tmp`, flaky test-ы трёх ОС), `ci-ok` красный у каждого
  PR с кодом. Поэтому решение вступает в силу только с первым зелёным `ci-ok` на `main`; до этого — gate full
  на Mac по ADR-0065, очередь `needs-mac-gate` по ADR-0069 и batch CI по ADR-0068.
- Переход нельзя растянуть: `ci.yml` действует на все PR в момент merge #870, а поля Profile-а — когда их
  прочтёт Harness. Порядок: merge #870; первый зелёный `ci-ok` на push в `main`; затем Orchestrator меняет в
  Profile-е worfy на Mac `workflow.ci` на `"pr"`, снимает `workflow.ci_batch_run` и `cross_machine_gate`,
  ставит `workflow.merge_gate: null`, правит `rules.md` (тексты — в PR этого ADR) и включает branch
  protection у `main` (пункт 8).
- Тексты Harness, которые требуют gate full перед merge (`harness/skills/epic-wave/SKILL.md`,
  `harness/skills/ship-ticket/SKILL.md`, `harness/agents/implementer.md`), читают поля Profile-а: с `ci: "pr"`
  и `merge_gate: null` они уже ждут CI на head и не требуют gate; skill `gate-queue` без `cross_machine_gate`
  не находит очереди. Слова о `ci-ok` в них — отдельная правка Harness (`worfy-throughput` 35, раздел «Где в
  коде»), с платным eval только по «да» владельца.
- На бесплатном плане GitHub одновременно идут не больше 5 job-ов macOS; владелец это принял: неделю после
  перехода меряем ожидание job-ов macOS в очереди, и если медиана больше 10 min, shard-ы `macos-tests`
  сливаются в один job.
- Сбой, который виден только на одной ОС, ловится до merge, а не после Wave.
- Вердикт Windows без ПК получает каждый PR, а не только платформенный: регрессия Windows из PR, который не
  сочли платформенным (ADR-0056, «Последствия»), теперь видна до merge в пределах unit- и contract-test-ов.

## Considered Options

- **Оставить gate full на Mac и batch CI (ADR-0065, ADR-0068, ADR-0081).** Отвергнуто: довод цены ушёл с
  публичным репозиторием, а gate full на нагруженном Mac — самый долгий и самый нестабильный шаг до merge.
- **CI на каждый PR и gate full на Mac перед merge.** Двойная проверка одного и того же; Mac остаётся узким
  местом. Отвергнуто.
- **`ci-ok` на каждый PR как условие merge (выбрано).** Один check на head; Mac и ПК нужны только для того,
  что runner не проверяет (scope `pc`).
- **Merge queue GitHub.** Проверяет дерево после соседних merge-ей, но удлиняет путь каждого PR ещё на один
  run. Не сейчас: если `ci-ok` на `main` будет краснеть от сочетания PR, вопрос вернётся вместе с оценкой
  Ticket-а 07.

## Amendments

- **2026-10-28, один автоматический повтор упавшего test-а в CI** (PR #912). Решено оркестратором без
  владельца 2026-10-28, ждёт подтверждения. Причина: после перехода на runner-ы `ci-ok` зелёный примерно в
  одном CI run-е из трёх, и каждый красный run с 04:33 UTC — flaky test, не связанный с PR; ручной повтор
  job-а не путь к merge, поэтому ничего не вливалось. В CI упавший test повторяется один раз: vitest
  `retry` (`vitest.config.ts`) и Playwright `retries` (`playwright.config.ts`) равны 1, когда задана
  переменная `CI`; локально, в gate fast и gate full, повторов нет. Test, прошедший только со второй
  попытки, — flaky test, и он виден: в логе job-а строка `FLAKY <runner> <файл>:<строка> > <test>` в начале
  строки, `<runner>` — `vitest` или `playwright` (`test/flaky-reporter.ts`, `test/e2e/flaky-reporter.ts`), так
  что `grep '^FLAKY '` по логу job-а находит каждый такой test; в сводке job-а — раздел «Flaky Tests» vitest и
  раздел «Flaky tests (playwright)». Такой test по-прежнему подпадает под правила карантина; 3 строки FLAKY
  одного test-а за неделю — ticket на причину. Ручные повторы job-ов по-прежнему запрещены. Цена: test,
  упавший по пределу времени, в CI идёт дважды — shell test Harness до 120 s лишних на Linux и macOS и до
  900 s на Windows.
- **2026-10-28, job `windows-e2e` — в `ci-ok`, но пока не блокирует** (`worfy-throughput` 44). `pnpm test:e2e` на
  Windows в 4 shard-ах идёт там же, где `macos-e2e`; `ci-ok` печатает его результат, а не зелёный результат
  нужного run-у `windows-e2e` — строка `::warning::` в сводке run-а, не красный `ci-ok` (`NON_BLOCKING` в
  `scripts/ci-ok.mjs`). Ненужный run-у `windows-e2e` по-прежнему должен быть `skipped`. Блокирующим job
  делает отдельный PR после пяти зелёных push-run-ов подряд на `main`.
- **2026-10-29, job `windows-e2e` блокирует** (`worfy-throughput` 44). Решение оркестратора: «зелёный» run — все
  shard-ы `success`; test, прошедший со второй попытки (FLAKY), не мешает — то же правило, что у любого job-а
  при одном повторе. Десять push-run-ов `main` подряд с `windows-e2e` 4/4 `success` (40802610050 …
  40818299601), поэтому `NON_BLOCKING` в `scripts/ci-ok.mjs` пуст: красный, отменённый или пропущенный нужный
  run-у `windows-e2e` краснит `ci-ok`, как любой другой job.
- **2026-10-28, macOS job-ы PR — по путям diff** (`worfy-throughput` 13, CI-половина; PR #927). Причина:
  зелёные run-ы PR шли 57–81 минуту при самом долгом job-е 19 минут — macOS job-ы ждали 26–67 минут одного
  из 5 macOS runner-ов бесплатного плана. Теперь на PR (`scripts/ci-scope.mjs`): `macos-e2e` — только когда
  diff трогает приложение (`src/`, `harness/` кроме того, что сборка не несёт, `test/e2e/`, то, что e2e
  импортирует или читает, конфиги сборки, `package.json`, lockfile, workflow-ы); `macos-tests` — тогда же, при
  правке `scripts/` или `harness/` или test-файла с проверкой только для macOS, и гоняет только такие файлы
  (18 из 462, 179 s из 1131 s); `macos-package` — как раньше, по входам сборки. PR только с unit/contract
  test-ами не просит ни одного macOS job-а. Push в `main` гоняет все job-ы, весь набор в каждом. Красный run
  push-а в `main` чинится первым, по правилу этого ADR для красного `ci-ok` на `main`.
- **2026-10-29:** поправка «один автоматический повтор» подтверждена владельцем (`.scratch/worfy-throughput/spec.md`,
  раздел «Ответы владельца 2026-10-29», Q7).
- **2026-10-29, красный `main` после merge** (решение владельца 2026-10-29, Q2; `.scratch/worfy-throughput/spec.md`,
  раздел «Ответы владельца 2026-10-29»). Красный `ci-ok` на `main` после merge — сначала исправление вперёд, не
  дольше 1 h от красного run-а; не успели — revert виноватого PR. Пока `main` красный, PR с кодом не вливаются;
  PR только с документами — вливаются. Уточняет пункт 7: выбор между revert и исправлением теперь ограничен
  временем. Причина: с e2e по путям diff (`worfy-throughput` 13) и выбором test-ов по diff (`worfy-throughput` 21
  и 11) PR гоняет не весь набор, и часть регрессий видна только в run-е push-а в `main`; такой красный `main`
  будет чаще, и он не должен стоять долго.
- **2026-10-29, ADR-0086** (`worfy-throughput` 30). Пункт 6 в части «PR со scope `pc` ждёт gate full на Windows-ПК на том же head» заменён: такой PR вливается по `ci-ok` и отметке `review`, `check/windows` — `success`, в отчёте Wave пометка «ПК — после Wave». ПК гоняет `GATE_SCOPE=all` gate full на `main` после merge такого PR: раз в Wave, а вне Wave — сразу после merge. Красный `main` на ПК — открытый issue с меткой `pc-main-red`: пока он открыт, PR со scope `pc` не вливаются, кроме PR, который его чинит. e2e на Windows с #958 проверяет job `windows-e2e` в составе `ci-ok`; на ПК остаются Terminal, окна, меню, уведомления и упаковка.
- **2026-11-09, частично заменён ADR-0103** (`worfy-throughput` 62, решение владельца 2026-11-09, Q1, Q4, Q5, Q6).
  Пункт 2 в части «база ушла вперёд кодом — rebase, push и новый зелёный `ci-ok`» заменён: PR с зелёным `ci-ok` и
  `review` на своём head вливается без rebase ради свежей базы, rebase — только при конфликте; сочетание PR проверяет
  push-run на `main`. Зелёный `ci-ok` на head каждого PR остаётся условием merge. Пункт 7 уточнён: виноватый — первый
  красный push-run, повтор упавших job-ов отделяет flaky test от вины PR.
- **Amendment 2026-11-17, исключение из правила красного `main`: test, который revert не чинит** (решение владельца
  2026-11-17; `worfy-throughput` 66, «Итог», часть 5). Правило красного `main` (amendment 2026-10-29: исправление
  вперёд не дольше 1 h от красного run-а, потом revert виноватого PR) получает исключение. Если причина красного `main`
  — test, который revert не исправит, потому что он зависит от даты или от внешнего сервиса, то через 1 h этот test
  уходит в quarantine со сроком, а revert не делается. Quarantine — существующий механизм пункта 3: запись
  `test/quarantine/<id>.json` с Ticket-ом-владельцем и сроком не дальше 14 дней, общий предел 15 записей; правила — в
  комментарии в начале `test/quarantine.ts`, для e2e — `test/e2e/quarantine.ts`, термин — «Quarantine» в
  `CONTEXT.md`. Ticket-владелец записи чинит сам test. Причина: в 2026-11-09…16 два таких эпизода нарушили правило 1 h
  — `test/e2e/new-product-session.spec.ts` (fixture с фиксированной датой попал под автоархив, 134 min паузы merge) и
  `test/e2e/limits-vendors.spec.ts` (ширина секции зависела от дня недели, 1 417 min), — и revert виноватого по
  правилу PR ничего бы не изменил: test упал бы на любом commit-е.
- **Amendment 2026-11-17, `macos-package` на PR — ещё и по путям, код которых гоняют только `@packaged` test-ы**
  (`worfy-throughput` 67, решение владельца 2026-11-17). Amendment 2026-10-28 («macOS job-ы PR — по путям diff»)
  оставлял `macos-package` на PR «как раньше, по входам сборки». Теперь PR просит его и тогда, когда diff трогает путь
  таблицы `PACKAGED_PATHS` в `scripts/ci-scope.mjs`: код приложения, ветку упакованной сборки которого (`app.isPackaged`,
  `process.resourcesPath`, `app.asar.unpacked`) проходят только `@packaged` test-ы, — `src/main/workflow/`, чип
  Harness-а на действии Autopilot, копия Harness-а в `.app`, папка данных, окно, node-pty из `app.asar.unpacked`,
  `harness/.claude-plugin/`. У каждой строки — причина (`why`); contract test в `test/contract/ci-workflow.test.ts`
  держит список путей таблицы, существование каждого пути и решение `macos-package` для каждого. Push в `main` по-прежнему
  гоняет все job-ы. Причина: PR #1898 менял `src/main/workflow/` без входа сборки и шёл без `macos-package`; после merge
  `@packaged` test чипа Harness-а упал на push-run-е `main`, merge-и стояли 70 min до исправления #1912. Цена (окно
  2026-11-09…16, 167 PR с кодом): `macos-package` шёл бы на 26 PR вместо 11 (16 % вместо 7 %), +15 run-ов по ~5 min
  (медиана 22 push-run-ов) — около 75 macOS-минут за 8 дней, ~9 min в день, считая один run на PR. Runner-ы
  бесплатные (репозиторий публичный); цена — место в очереди из 5 одновременных macOS job-ов.
- **2026-11-29, `land` читает пути проверок и draft** (Epic `worfy-harness-guarantees`, Ticket-ы 04, 05 и 10, PR #2380,
  #2398 и #2391; [ADR-0115](0115-harness-guarantees-in-hook-and-land.md)). К условию merge пункта 2 `land` добавляет:
  draft не сливается (`#N waits: draft`); PR с путём проверки (список `harness/lib/verification-paths.cjs` и поле
  Profile-а `verification.paths`) вне trail-а своего Ticket-а на вершине base branch ждёт; PR, который дописывает путь
  проверки в trail, и PR без Ticket-а с путём проверки ждут commit status `owner` на head. Итоговый check — поле
  Profile-а `workflow.ci_check` (`ci-ok` у worfy); state file с другим именем `land` отказывает. Hook guard пропускает
  `gh pr merge <N>` агента, только когда `land --check <N>` говорит «готов», и всегда отказывает `--admin`, `--auto`,
  merge через API и push в `main`. Пункт 8 не меняется (Q5 (а) spec-а): branch protection требует только `ci-ok`,
  администратор по-прежнему может сделать push в `main` в аварии, обязательного статуса `review` или `owner` на GitHub
  нет.
- **Amendment 2026-11-29, macOS e2e на PR — smoke и пути macOS; `windows-e2e` — по времени** (`worfy-dev-speed` 01,
  решения владельца 2026-11-29, 1 и 9). Amendment 2026-10-28 («macOS job-ы PR — по путям diff») гонял на PR в
  `macos-e2e` те же spec-и, что выбирает diff, в трёх shard-ах. Теперь `macos-e2e` на PR с кодом приложения гоняет
  smoke набор — список `smoke` в `scripts/e2e-specs.table.json`: первое окно (`launch`, `window`), меню приложения
  (`shortcuts`), Dock (`quiet-windows`), уведомления (`linked-notify`), упаковка (`packaged`, `terminal` с node-pty),
  около 160 s test-ов в одном shard-е, — и рядом spec-и, которые та же таблица даёт путям macOS diff-а (`isMacosPath`
  в `scripts/ci-scope.mjs`, вывод `macos-e2e-files`). Путь macOS, который таблица не сужает (зависимость, вход
  сборки, `src/main/menu.ts`), гоняет все spec-и. Push в `main` — полный `macos-e2e` в трёх shard-ах, как раньше;
  регрессия, видная только на macOS в прочих spec-ах, краснит `main`, а не PR, и чинится по правилу красного `main`.
  `windows-e2e` гоняет на PR те же spec-и, что выбирает diff (вывод `e2e-files`), но делит их не Playwright
  `--shard` по числу test-ов, а `scripts/e2e-shard.mjs --system windows` по временам Windows — колонке `windows` в
  `test/e2e/timings.json` (пять push-run-ов `main` 2026-11-28…29). Времена macOS делили Windows плохо: 8 shard-ов
  по 331–427 s, на 29 % врозь; времена Windows — 362–364 s. Shard-ов 8 (`E2E_SHARDS['windows-e2e']`): самый долгий
  в пяти run-ах — 433 s test-ов плюс до 137 s установки, ≤ 10 min; при 4 shard-ах Playwright последний кончался
  через 16–22 min после старта run-а. Причина: `macos-e2e` — critical path в 81 % run-ов PR, а за ним сразу шёл
  бы `windows-e2e`. Spec-и, у которых на Windows пропущен каждый test (0 s в колонке Windows: `terminal-ai-*`,
  `finder-path`, `epics-reading`, `health-harness-claude`, `update-toolbar`), и изменённые spec-файлы PR тоже идут в
  `macos-e2e` рядом со smoke набором, если diff их выбрал; когда каждый выбранный spec на Windows пропущен,
  `windows-e2e` не стартует (review round 1, PR #2401). Исключение: если PR меняет такой spec-файл, `windows-e2e`
  стартует — правка могла снять его пропуск на Windows, а 0 s взяты из run-ов `main` до неё (review round 2). Цена: регрессия, видная только на macOS, в spec-е, который
  идёт и на Windows и не изменён в PR, всплывает на push-run-е `main`, а не на PR. Run просит до 18 Linux и Windows
  job-ов одновременно (lint-typecheck, 4 `linux-tests`,
  5 `windows`, 8 `windows-e2e`) из общего предела 20; два run-а PR сразу ждут runner-ов.
- **2026-11-29, следующий PR с кодом ждёт стадию unit + contract push-run-а перед ним** (Epic `worfy-dev-speed`,
  Ticket 05; решение владельца 2026-11-29, Q2 (б) spec-а; меняет Amendment 2026-10-29 «красный `main` после merge»).
  `land` больше не пропускает push-run с кодом, который ещё идёт, когда Profile называет поле
  `workflow.main_stage_jobs` (у worfy — `lint-typecheck` и `linux-tests`). Пока job этой стадии в самом новом
  push-run-е с кодом стоит в очереди или идёт, PR с кодом ждёт с причиной `main push run <URL> of #<PR> has not passed
  lint-typecheck and linux-tests yet`; стадия зелёная — PR вливается, job-ы macOS и Windows этого run-а не ждутся
  (стадия, где у элемента нет ни одного зелёного job-а — `linux-tests` пропущен целиком, — вердикта не даёт и старый
  run не покрывает, и в законченном run-е тоже); job стадии красный — `main` красный сразу, как при красном run-е (виноватый PR, час на исправление
  от конца первого красного job-а стадии, и после конца run-а тоже, потом revert). Коммит с кодом на `main` без
  push-run-а (merge минуту назад) тоже держит следующий PR с кодом. Не ждут: PR с `main_fix`, PR только с документами и push-run коммита только с документами. Стадия, не
  закончившаяся за 30 min после начала run-а, — PR ждёт как непроверенный (`stage did not finish in 30 min`). Причина:
  55 эпизодов красного `main` за месяц, красный виден через 0,5–2,5 h, а за это время вливались следующие PR
  (2026-11-28 — 5 merge-ей с кодом за 40 min, все красные). Цена: стадия идёт около 6–8 min, так что merge-ей с кодом
  не больше 7–8 в час.
- **Amendment 2026-12-02, полный набор `macos-tests` — в трёх частях** (`worfy-polish` 195; меняет слияние shard-ов
  `macos-tests` в один job — только для полного набора). Причина: весь набор одним job-ом шёл на `main` 2026-12-02
  40:40, 43:31, 43:53 и 44:53 при `timeout-minutes: 45`, а run 46869624041 упёрся в лимит и был отменён без упавшего
  test-а; отменённый job краснит `ci-ok`. Лимит не поднимается. Теперь `macos-tests` берёт matrix из вывода
  `macos-tests-shards` (`scripts/ci-scope.mjs`): полный набор — push в `main`, ручной `full-macos`, нечитаемый diff,
  PR, для которого список не составлен, — в трёх частях (`MACOS_TESTS_SHARDS`), список PR (`macos-tests-files`) — в
  одной части `1/1`: PR со списком по-прежнему занимает один runner macOS под `macos-tests`. Часть `i/n` гоняет
  `vitest --shard` без файлов Harness shell test-ов, а затем только их, свою долю (`HARNESS_SCRIPTS_PART`), как
  `linux-tests`: каждый shell test идёт ровно в одной части. Почему три, а не две: `vitest --shard` делит по хешу
  пути, не по времени. По временам test-файлов полного run-а на Mac владельца (2026-12-02, без Harness shell test-ов,
  3815 s в сумме) две части получают 64 % и 36 % работы, три — 45 %, 29 % и 26 %; большая из двух частей на медленном
  runner-е вышла бы к 30 min. `ci-ok` ждёт job `macos-tests`: у matrix-job-а один итог, красный от любой части. Цена:
  push в `main` просит 7 macOS job-ов при пределе 5 одновременно, два ждут первого освободившегося runner-а; у каждой
  лишней части своя подготовка (checkout, install, Electron), около 2 min. Что каждая часть короче 30 min, проверяет
  только run на `main` после merge.
- **2026-12-07, `land` больше не читает пути проверок** (решение владельца 2026-12-07, `worfy-polish` 231): из поправки
  2026-11-29 «`land` читает пути проверок и draft» остаётся только draft; ожидания пути проверки вне trail-а и commit
  status `owner` нет. Подробно — [Amendment 2026-12-07 ADR-0115](0115-harness-guarantees-in-hook-and-land.md#amendments).
