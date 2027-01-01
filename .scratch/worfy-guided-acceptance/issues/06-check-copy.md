# 06: Check copy — worfy открывает второй экземпляр себя на выдуманных данных

Type: task
Status: done 2027-01-01T01:47Z
PR: #3734
Blocked by: 05
Source: [spec.md](../spec.md), «Как открывается место», `app`; «Ответ "Something is wrong"»; «Риски»; «Решения Orchestrator-а», 1 и 4

**Строится, только если Ticket 01 насчитал не меньше десяти пунктов с исходом «Глаза».** Меньше — Orchestrator закрывает этот Ticket без кода, с числом в
«Итоге», а пункты остаются в сегодняшнем виде.

**Ticket 01, 2026-12-28: «Глаза» — 15, Ticket строится.** Целиком в копии без Codex и без Linked machine видны десять из них ([«Итог»](01-сверка-и-trial.md#итог), раздел 2).

Кто: агент. Глубина review — `max`: вторая копия работает рядом с настоящими данными владельца. Номера строк — по main `71e350647`.

## Что получает человек

Для пункта об экране worfy открывается второе окно worfy с полосой «Check copy», уже на нужном месте. Панель с шагами — в нём же. Ответ сразу виден в подходе, и
окно открывает следующую проверку. В конце подхода оно закрывается само.

## Что строить

### 1. Запуск

- `src/main/acceptance/check-copy.ts` запускает `process.execPath` ещё раз. Одна копия на подход; следующая проверка с другими данными запускает её заново, а
  готовится, пока человек смотрит текущую.
- Папка копии — `<Project data folder>/check-copy/<id>/`. Там её `WORFY_DATA_DIR`, `WORFY_CLAUDE_HOME`, `CODEX_HOME` и Project из `data` recipe-а. `git init` и
  первый commit делает worfy своим git; из репозитория ничего не запускается.
- `data/<имя>/`: `project/` — файлы Project-а, `agent/*.jsonl` — сценарии stub-а, `sessions.json` — какие Session открыть, с заголовком и сценарием.
- Окружение копии собирается **с нуля, перечнем**: системные переменные и строки таблицы. Ни токенов, ни `CLAUDE*`, ни `ANTHROPIC*`, ни прокси.

### 2. Что в копии выключено

| Что | Как |
|---|---|
| Update | новый признак `WORFY_CHECK_COPY`: `updateEnabled` отвечает «нет» раньше остальных правил (`src/main/update/stable-copy.ts:59`), `runsFromStableCopy` — тоже: иначе копия писала бы историю Ticket-а 08 |
| Harness после Update | уходит с `updateEnabled` (`src/main/index.ts:549`) |
| Claude Code | `WORFY_AGENT=fake`, `WORFY_AGENT_SCRIPTS` (`src/main/vendors/claude/query.ts:587`, `:612`). Нет папки сценариев — копия не стартует |
| Codex | `WORFY_CODEX=absent` (`src/main/vendors/codex/launch.ts:28`) |
| GitHub | `WORFY_GH` — путь к файлу, которого нет; PR inbox и трекер не стартуют (`src/main/index.ts:258`) |
| Link, Bonjour, Tailscale | служба не стартует (`src/main/index.ts:406`) |
| Уведомления | нет (`src/main/notify.ts:970`) |
| Schedules, Assistant, Autopilot, проверки Jira и Slack | не стартуют |
| Terminal | открывается в папке копии, но с настоящим shell: в `not_real` recipe-а это сказано |

Признак читает одна функция `src/main/check-copy-mode.ts`. Сам по себе, без `WORFY_DATA_DIR` и `WORFY_AGENT=fake`, он — отказ старта, а не обычная worfy.
Для одного нужного пункту раздела исключений нет: такой пункт — `cannot: live`.

### 3. Разговор двух копий

Два файла в папке копии, пишутся через `src/main/storage/json-file.ts`: `ask.json` (проверка, вид, шаги) и `answer.json` (`ready`, `yes`, `wrong` со словами и
именем снимка, `skip`, `error`). Файлы, а не порт: порт открыл бы копию другим процессам. Каждая сторона следит за файлом и сверяет номер
проверки.

- Окно копии открывает `open.view` через `setView` (`src/renderer/session/navigation.ts:78`) и говорит `ready`, когда вид нарисован. Не сказало за 60 с —
  «Could not be prepared» с последними 20 строками её stderr, без путей домашней папки.
- Панель с шагами и полосу рисует копия. Заголовок окна — «worfy — check copy».
- Окно закрыли — ответа нет, подход стоит на той же проверке с кнопкой **Open it again**.
- Первая worfy закрылась — копия видит это по pid и завершается за 10 с. Осталась после сбоя — следующий старт завершает её и удаляет папку. pid сверяется с
  путём программы, чтобы не убить чужой процесс. Завершение — `killTree` (`src/main/workflow/profile.ts:312`).

### 4. Снимок при «Something is wrong»

- Копия снимает своё окно `capturePage` в момент нажатия. Не screenshot системы: разрешение Screen Recording не нужно.
- `<Project data folder>/acceptance-pictures/<id>.png`; галочка «Attach this picture» снята — файла нет. Агент получает путь в сообщении, в Ticket идёт только имя.
- Удаляется, когда у rework-а есть Pass, или через 30 дней. Поправка к ADR-0005: оба места и срок.

### 5. Доказательство и recipe-ы

- «Yes» — `owner-check pass`, `copy` — той сборки, что запущена. Слова: `yes (prepared data: session-half-full)`. Правило «Check copy закрывает `needs: mac
  stable`» — в `harness/bin/TICKETS.md`: только вид и поведение экрана.
- Recipe-ы `app` для пунктов с исходом «Глаза». Данные общие, где можно: цель — не больше четырёх папок `data`.

## Чего здесь нет

- Живой модели, аккаунтов, второй машины. Сайтов, CLI и чужих приложений — часть 2. Окна Linked machine.

## Где в коде

- `src/main/acceptance/check-copy.ts`, `src/main/check-copy-mode.ts`, `src/renderer/check-copy/` (новые); `.scratch/<epic>/checks/`
- `src/main/index.ts`, `src/main/update/stable-copy.ts`, `src/main/notify.ts`, `src/main/acceptance/sitting.ts`, `src/renderer/acceptance/Sitting.tsx`
- `harness/bin/check-recipe`, `src/shared/acceptance/recipe.ts` — папка `data`; `docs/features/acceptance.md`, `updates.md` и `ru/`; ADR-0005

## Готово, когда

Каждый test красный без своего изменения; в «Итог» — какой mutant это показал.

- [ ] Unit test: окружение копии — ровно перечень; токен, `CLAUDE_CONFIG_DIR` и `ANTHROPIC_BASE_URL` родителя в него не попали.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/check-copy-env.test.ts` exit 0 · mac - · b798377c5ea2cd76977adbdc4c57e8b398f48028
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/check-copy-env.test.ts` exit 0 · mac - · 56e8436f33482b4a4bc581d4f8a27f39bc9ea30b
  - evidence: review pass · PR #3733 · - - · b88a481d8a4978cee05b6e37519f135a49d1e15f
- [ ] Contract test: с признаком `updateEnabled` и `runsFromStableCopy` — «нет» даже по пути Stable copy и при `WORFY_UPDATE=1`.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/check-copy-mode.test.ts` exit 0 · mac - · b798377c5ea2cd76977adbdc4c57e8b398f48028
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/check-copy-mode.test.ts` exit 0 · mac - · 56e8436f33482b4a4bc581d4f8a27f39bc9ea30b
  - evidence: review pass · PR #3733 · - - · b88a481d8a4978cee05b6e37519f135a49d1e15f
- [ ] Contract test: каждая служба таблицы не стартовала; новая служба без строки в таблице делает test красным.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/check-copy-services.test.ts` exit 0 · mac - · b798377c5ea2cd76977adbdc4c57e8b398f48028
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/check-copy-services.test.ts` exit 0 · mac - · 56e8436f33482b4a4bc581d4f8a27f39bc9ea30b
  - evidence: review pass · PR #3733 · - - · b88a481d8a4978cee05b6e37519f135a49d1e15f
- [ ] e2e на упакованной сборке: рядом работает «настоящая» worfy; за всю проверку её папка данных, её Claude home и файл рядом со Stable copy не изменились.
  - evidence: test-run pass · `pnpm exec playwright test test/e2e/check-copy.spec.ts --grep @packaged` exit 0 · mac dev · 0daf24b42827e8e077b4590fd42b86fa597727c8
  - evidence: review pass · PR #3733 · - - · b88a481d8a4978cee05b6e37519f135a49d1e15f
- [ ] e2e: копия открыла вид, ответ дошёл, папка удалена, процессов не осталось — на macOS и на Windows.
  - evidence: test-run pass · `pnpm exec playwright test test/e2e/check-copy.spec.ts` exit 0 · mac dev · 0daf24b42827e8e077b4590fd42b86fa597727c8
  - evidence: review pass · PR #3733 · - - · b88a481d8a4978cee05b6e37519f135a49d1e15f
- [ ] Contract test: `ready` не пришёл; окно закрыто; родитель убит; pid занят чужой программой.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/check-copy-process.test.ts test/contract/check-copy-side.test.ts test/contract/check-copy-driver.test.ts` exit 0 · mac - · b798377c5ea2cd76977adbdc4c57e8b398f48028
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/check-copy-process.test.ts test/contract/check-copy-side.test.ts test/contract/check-copy-driver.test.ts` exit 0 · mac - · 56e8436f33482b4a4bc581d4f8a27f39bc9ea30b
  - evidence: review pass · PR #3733 · - - · b88a481d8a4978cee05b6e37519f135a49d1e15f
- [ ] Contract test: снимок удалён после Pass и через 30 дней; в Ticket-е нет пути.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/acceptance-pictures.test.ts test/contract/acceptance-sitting.test.ts test/contract/actions-owner-check.test.ts` exit 0 · mac - · b798377c5ea2cd76977adbdc4c57e8b398f48028
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/acceptance-pictures.test.ts test/contract/acceptance-sitting.test.ts test/contract/actions-owner-check.test.ts` exit 0 · mac - · 56e8436f33482b4a4bc581d4f8a27f39bc9ea30b
  - evidence: review pass · PR #3733 · - - · b88a481d8a4978cee05b6e37519f135a49d1e15f
- [ ] Каждый recipe `app` открыт агентом; `check-recipe` — exit 0; снимки обеих тем посмотрены.
  - evidence: test-run pass · `WORFY_APP_RECIPES=1 pnpm exec playwright test test/e2e/check-copy.spec.ts` exit 0, five recipes, pictures of both themes looked at · mac dev · 0daf24b42827e8e077b4590fd42b86fa597727c8
  - evidence: review pass · PR #3733 · - - · b88a481d8a4978cee05b6e37519f135a49d1e15f
- [ ] (вручную) Сделай: в Stable worfy пройди один пункт об экране → Должно быть: открылось второе окно с полосой «Check copy», после ответа твоя worfy
      показывает его в подходе, в конце второе окно закрылось само; macOS ничего не спросила.
  - needs: mac stable
  - check: ../checks/06-9.json
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0.
  - evidence: review pass · PR #3733 · - - · b88a481d8a4978cee05b6e37519f135a49d1e15f
- [ ] `ci-ok` зелёный на head PR.
  - evidence: review pass · PR #3733 · - - · b88a481d8a4978cee05b6e37519f135a49d1e15f
- [ ] Полоса копии и её место во вкладке Acceptance сняты с настоящих компонентов в 1280 и 700 px в обеих темах и посмотрены (дописан при работе: пункт 8 ждёт сборки, а
      снимкам нужна строка).
  - evidence: screenshot pass · `../evidence/06-strip-1280-light.png` · mac dev · b798377c5ea2cd76977adbdc4c57e8b398f48028 · scrub: 2026-12-31
  - evidence: screenshot pass · `../evidence/06-wrong-700-dark.png` · mac dev · b798377c5ea2cd76977adbdc4c57e8b398f48028 · scrub: 2026-12-31
  - evidence: screenshot pass · `../evidence/06-tab-700-dark.png` · mac dev · b798377c5ea2cd76977adbdc4c57e8b398f48028 · scrub: 2026-12-31
  - evidence: screenshot pass · `../evidence/06-settings-700-light.png` · mac dev · b798377c5ea2cd76977adbdc4c57e8b398f48028 · scrub: 2026-12-31
  - evidence: screenshot pass · ../evidence/06-strip-1280-light.png · mac dev · 56e8436f33482b4a4bc581d4f8a27f39bc9ea30b · scrub: 2027-01-01
  - evidence: screenshot pass · ../evidence/06-wrong-700-dark.png · mac dev · 56e8436f33482b4a4bc581d4f8a27f39bc9ea30b · scrub: 2027-01-01
  - evidence: screenshot pass · ../evidence/06-tab-700-dark.png · mac dev · 56e8436f33482b4a4bc581d4f8a27f39bc9ea30b · scrub: 2027-01-01
  - evidence: screenshot pass · ../evidence/06-settings-700-light.png · mac dev · 56e8436f33482b4a4bc581d4f8a27f39bc9ea30b · scrub: 2027-01-01
  - evidence: review pass · PR #3733 · - - · b88a481d8a4978cee05b6e37519f135a49d1e15f

## Итог

У проверки экрана во вкладке Acceptance есть кнопка **Open the check window**: открывается вторая worfy на выдуманных данных, сразу на нужном месте. Внизу её окна полоса «Check copy» с
шагами и теми же ответами. Ответ, данный в любом из двух окон, сразу виден в другом; окно закрывается, и следующая проверка экрана сама открывается в новом. При «Something is wrong» с ответом
идёт снимок окна.

**Что проверено на настоящей worfy** (macOS, Orchestrator, 2027-01-01, после доработки). Второе окно открывается, оба ответа доходят, отправка доходит до агента, процессов и папок не остаётся. Рядом с упакованной
сборкой на месте Stable copy её данные, Claude home и файл рядом с ней не изменились. Все пять recipe-ов `app` открыты, снимки посмотрены. На Windows то же проверяет CI.

**Сколько открывается окно.** Папка, репозиторий и разговоры готовы меньше чем за полсекунды (замер в contract test-е); остальное — старт worfy. Следующая проверка
появляется через 2,9 с после ответа, на упакованной сборке через 2,1 с (печатает первый e2e). Заранее копия не готовится.

### Что поменялось против текста Ticket-а

Владелец решил 2026-12-31: список, шаги и ответы остаются во вкладке, копия показывает полосу. Значит, весь подход в копию не переезжает.

- **Новая копия на каждую проверку, заранее не готовится.** Так решил Orchestrator после review: если у двух проверок данные одни, в той же копии вторая видела бы следы первой (`agent-turn` 13.2 пишет
  агенту, а 13.3 смотрит на последний ход). Одна копия за раз: нечего завершать, если человек ушёл.
- **Recipe-ов `app` пять, папок данных две.** Семь из десяти проверок, которые назвал Ticket 01, владелец уже закрыл: `agent-turn` 3.4 и 5.4, `polish` 75.10, 191.3, 206.5 и 221.6,
  `product-session` 26.5. Открываются `agent-turn` 13.2 и 13.3, `product-session` 27.6 и 27.8, `ui` 3.4. `habits` 10.2 и `auth-check` 10.34 оказались `cannot: live`: им нужна настоящая модель. У
  `product-session` 26.6 и 27.9 уже записан Fail.
- **Виды одного Epic-а** (`story`, `changes`, `epic-overview`) в копии не открываются: у выдуманного Project-а нет Epic-а. Это сказано в `TICKETS.md`.
- **Пункт 12 дописан**, чтобы у снимков была строка: под пункт 8 её ставить нельзя, он ждёт открытых recipe-ов.

### Почему настоящие данные в безопасности

- **Окружение** пишется с нуля, перечнем. Из родителя берётся только нужное системе; домашняя папка у копии своя.
- **Отказ старта.** С признаком worfy стартует, только если названы все папки и все stand-in и ни одна папка не настоящая. Проверка стоит в первом загруженном модуле, до хранилищ и до
  single-instance lock. Причина идёт в stderr, exit code 1, без окна.
- **Службы** — таблица `CHECK_COPY_SERVICES`: 27 выключены, 21 работает с причиной. Ticket называл не все: добавлены отчёт об ошибках, Limits, login item Windows, предупреждения о памяти, перенос Assistant-а,
  дни использования Stable copy и другие. Служба без строки не компилируется, а запущенная мимо таблицы делает test красным: он смотрит
  и функции рядом со стартом, и то, что делают модули `src/main/ipc` при загрузке.
- **macOS.** Имя программы у копии то же, поэтому macOS открыла бы в ней окна настоящей worfy, а после сбоя настоящая спросила бы о чужих окнах. Копия получает `-ApplePersistenceIgnoreState YES`.
- **Сценарий stand-in-а** не называет файлов компьютера. `check-recipe` и приложение принимают только перечисленные строки: `writes`, `fixture` и сценарий, который крутится без ожидания, — отказ. Кроме того,
  под признаком копии stand-in не пишет и не читает вне её папки, а в папку кладётся только сценарий, который назвал `sessions.json`.
- **После сбоя.** Копия видит, что родителя нет, и выходит; остальное завершает следующий старт. Чужой процесс не тронут: копию узнают по command line, а не по pid.
- **Может ли признак навредить пользователю?** Нет. Он только выключает службы и не даёт ни права, ни канала, ни пути. Кто может задать worfy окружение, получит worfy, которая не стартует или сразу
  выходит: без `ask.json` копия завершается на первом же чтении.

### Решено без владельца

- **`copy` у ответа** — какая worfy открыла проверку: `stable`, `installed` или `dev`; commit — её сборки. Yes закрывает `needs: mac stable`, только если это Stable copy и пункт о виде или поведении экрана.
  Это worfy, которая работала при ответе, даже если отправили его уже из другой.
- **Проверка, чьей правки ещё нет в запущенной сборке**, ждёт Update и не предлагается, в какой бы группе ни стояла.
- **После копии, которая не открылась,** следующая сама не открывается: иначе окна мелькали бы одно за другим.
- **Не дал macOS снимка за 3 секунды** — поле для слов всё равно появляется, и полоса говорит, что снимка нет. Отмечен, но до первой worfy не дошёл — ответ не взят, слова остаются в полосе с причиной.
- **«Bring it to the front»** только поднимает окно. Если проверка тем временем изменилась, полоса просит закрыть окно и открыть заново.
- **Update ждёт открытого окна проверки,** и список того, чего ждёт «Restart when idle», его называет. Выход из worfy закрывает окно без вопроса.
- **Время сна компьютера** в 60 секунд не входит.
- **Поправка к ADR-0005** записана: оба места и срок. Новый ADR не нужен.
- **qmd** (один запрос до работы) привёл к ADR-0005, ADR-0023, `storage-and-diagnostics.md` и `worfy-daily/03`; запрета второй worfy над другой папкой там нет.

### Что остаётся, и это известно

- Пока в копии открыты Settings или другой dialog, клавиша Tab остаётся внутри него: до полосы тогда можно дойти только мышью.
- Временная папка Chromium может остаться после `SIGKILL`; её убирает система.
- На Windows `taskkill` не ждут при выходе worfy: папка копии может дожить до следующего старта. Если pid родителя за секунду занял другой процесс, копию тоже закроет следующий старт.
- Terminal в копии — настоящий shell человека, в папке копии. Link можно включить в Settings копии руками: он останется на этом компьютере.
- Путь снимка виден в разговоре с Orchestrator-ом, в том числе с Linked machine и телефона; сам снимок им никто не отдаёт. Агент, прочитавший снимок, кладёт его в свой transcript.
- Codex, старый Harness и свой шаблон получают ответы по одному, без снимка.
- Предупреждение «репозиторий публичный» стоит только во вкладке; полоса говорит «Your words go into the Ticket».

### Найдено при самопроверке

На снимках полосы: вопрос «Is it as the steps say?» стоял над полем для слов, отказ не отличался от обычной строки, у обрезанного названия не было tooltip-а. Среди test-ов всего
репозитория было пять красных: три читают `src/main/index.ts` или имена `WORFY_*`, у recipe-ов trial-а данные были в старом виде, а два процесса в моих test-ах шли на Electron вместо node. В
документации было неточно сказано, когда удаляется снимок. Всё исправлено.

### Полный запуск test-ов

После доработки по слову Orchestrator-а запускались только test-ы изменённых модулей, lint и типы; весь набор test-ов запускает CI.

До неё `gate fast` запускался четыре раза, зелёным не был ни разу. Lint и типы — exit 0. Первый запуск нашёл одно моё: `e2e-gh-stub.test.ts` не знал, как test подменяет `spawn`; это исправлено. Остальное красное
этих файлов не касается: `wave-gate-lock.test.sh` падает сам около Нового года, другие test-ы были красными только на загруженном Mac-е, а отдельно проходят. Среди них `epic-read` упал дважды: git ещё писал
в папку, которую test удалял.

### Mutant-ы

Каждое изменение потом восстановлено; `git status` чист. До review 20 из 20 красные, после доработки ещё 16 из 16.

| Что сломано | Красный test |
|---|---|
| в окружение попал `CLAUDE_CONFIG_DIR` | `check-copy-env`, «on macOS is this list and nothing else» |
| `runsFromStableCopy`, `updateEnabled` не смотрят на признак | `check-copy-mode`, «looks for no Update and is not the Stable copy…» |
| `WORFY_AGENT` не требуется | `check-copy-mode`, «refuses without WORFY_AGENT, and names it» |
| настоящая папка разрешена | `check-copy-mode`, «refuses the real folder of the account…» |
| `startPrInbox` запущен мимо таблицы | `check-copy-services`, «starts not one service that the table has off…» |
| нет срока в 60 секунд | `check-copy-process`, «that never says it shows the check is late once 60 seconds were waited…» |
| программа в command line не сверяется | `check-copy-process`, «another program with the mark» |
| папка удалена, хотя процесс не ушёл | `check-copy-process`, «stays when the processes could not be listed…» |
| копия не замечает смерть родителя: вообще; только на Windows | `check-copy-side`, «ends when the worfy that started it was killed…» |
| закрытое окно считается поломкой recipe-а | `check-copy-driver`, «a window closed while it opens is no fault of the recipe» |
| окно, закрытое с ответом, открывается снова | `check-copy-driver`, «a window that is closed right after the answer…» |
| права 0600 сняты: у копии; у worfy | `check-copy-side`, «is a file only when it goes with the words…»; `acceptance-pictures`, «is for its user alone…» |
| снимок не уходит: после Pass; через 30 дней; с Project-ом; когда ответ не принят | `acceptance-pictures`, `acceptance-sitting` |
| в Ticket идёт путь, а не имя | `acceptance-sitting`, «its path goes to the agent below the decisions…» |
| **После доработки:** копия запущена без своей группы процессов | `check-copy-process`, «is killed with the processes it started…» |
| при выходе worfy копию не завершают | `check-copy-process`, «goes at once when this worfy quits» |
| время сна входит в 60 секунд | `check-copy-process`, «is not late for the time the computer slept» |
| git копии читает настройки системы; в папку кладётся каждый сценарий из `agent/` | `check-copy-process`, «has the Project in a repository worfy made…» |
| ответ после удаления создаёт папку заново | `check-copy-side`, «does not make its folder again…» |
| «Bring it to the front» открывает проверку заново | `check-copy-driver`, «"Bring it to the front" of the check it shows…» |
| не дошедший снимок молча пропущен | `check-copy-driver`, «says that a picture asked for did not come…» |
| отказ не записался, и об этом никто не узнал | `check-copy-driver`, «and cannot say so in the strip…» |
| снятая галочка оставляет прежний снимок: в окне; в подходе | `check-copy-driver`, «the picture of the window comes with what is wrong…»; `acceptance-sitting`, «stays when only the words change…» |
| Update не ждёт окна проверки | `update-idle`, «is false while a check window is open…» |
| домашняя папка читается и без признака | `check-copy-mode`, «asks the system for the account under the mark alone…» |
| второй click снимает выбор шага | `check-strip`, «a double click on a step picks it…» |
| к проверке экрана не записано, какая worfy её открыла | `acceptance-sitting`, «a screen was looked at in the worfy that ran at the answer…» |
