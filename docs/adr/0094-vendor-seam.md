# 0094 — Граница Vendor-а: свой driver на Vendor, нейтральная модель worfy, Codex через app-server
Дата: 2026-11-02. Статус: принят. Epic `worfy-multi-vendor`; карта — `.scratch/worfy-multi-vendor/map.md`, решения
06–10 в её Ticket-ах; spec — `.scratch/worfy-multi-vendor/spec.md`. Решения 06–09 принял Orchestrator по поручению
владельца («да, можешь работать над этим эпиком полностью на автопилоте»); владелец 2026-11-02 ответил на вопросы
Q1–Q11 к spec (раздел «Решения владельца» spec-а) — его ответы вошли сюда; остальное он подтверждает при приёмке.
Ticket 10 (третий Vendor на бумаге: Gemini CLI, OpenCode) потребовал правок account, limits и capabilities — они
вошли в п. 2.

**Контекст.** worfy ведёт Session-ы только Claude Code. Граница агента — `QueryFactory` / `QueryHandle`
(`src/main/agent/session/types.ts:39`, `:91`), но её методы — методы `Query` Agent SDK (`accountInfo`,
`setPermissionMode`, `applyFlagSettings`, `supportedCommands`), а поток — сообщения SDK. Мимо неё к SDK идут Limits probe
(`src/main/agent/limits-usage.ts:281`), черновик профиля Project (`src/main/ipc/projects.ts:90`), Terminal AI
(`src/main/terminal-ai/assist.ts:105`) и MCP-серверы `worfy-canvas` и `worfy-browser` (`createSdkMcpServer`,
`src/main/mcp/canvas-server.ts:318`, `src/main/mcp/browser-server.ts:426`). SDK импортируют 15 файлов `src`. Limits —
окна `five_hour` / `seven_day` (`src/shared/agent/limits.ts:24`), на них стоят budget Autopilot и прогноз Resource
Planner. Harness — plugin Claude Code (ADR-0019, ADR-0040).

Владелец 2026-11-02 попросил второго Vendor-а — Codex (OpenAI, вход по подписке ChatGPT) — и архитектуру, куда
третий добавляется новой реализацией границы, а не правкой всего приложения (Ticket 01 карты). У Codex свой протокол
(app-server, JSON-RPC по stdio), свой набор окон Limits по плану, своё хранение истории и свой механизм доверия к
hook-ам (Ticket-ы 02–05).

При этом своя модель событий у worfy уже есть: `AgentEvent` (`src/shared/agent/events.ts:67`). Renderer не видит
ни одного сообщения SDK — main переводит их функцией `sdkMessageToEvents` (`events.ts:645`).

**Решение.**

1. **Нейтральная модель worfy.** Остальной worfy говорит только в типах worfy: `AgentEvent`, записи транскрипта
   (`src/shared/transcript`), `LimitWindow`, capabilities. Каждый Vendor переводится в них своим адаптером. Перевод
   сообщений Agent SDK живёт в `src/shared/vendors/claude/events.ts`: чистый модуль без импорта SDK, в shared —
   потому что разбор транскриптов Claude (`src/shared/transcript/parse.ts`) зовёт его helper-ы.
2. **Driver на каждого Vendor-а** в `src/main/vendors/<id>/`. Части:
   - **capabilities** — статическое описание плюс описание по версии: Subagent-ы, hook-и, MCP в процессе, steer во
     время хода, resume, список Session-ов (`historyList`), стабильная смена Model, `oneShot` без tool-ов, полнота
     slash-команд, источник Limits (`windows`, `errorOnly`, `none`), permission presets (список вариантов самого
     Vendor-а с подписями), уровни effort. Интерфейс читает только эти флаги, проверок `vendor === 'claude'` нет.
   - **session** — `start(opts)` и `resume(id)` дают SessionHandle: `send(message)` (в очередь или steer, если
     capability есть), `interrupt()`, `close()`, `setModel()`, `setEffort()`, `setPermissionPreset()`,
     `events: AsyncIterable<AgentEvent>`. Запрос подтверждения — одно событие `permission_request`, варианты ответа
     даёт Vendor; в него переводятся `canUseTool` Claude и approval-ы Codex на команду и правку файлов.
   - **account** — `check()` даёт список подключений `{provider, signedIn, email, plan}` (у Claude и Codex — одно;
     у Vendor-а вроде OpenCode — несколько). `startLogin()` даёт один из трёх результатов: `{url}` — worfy открывает
     URL (Codex); `{vendorOpensBrowser}` — Vendor открывает браузер сам; `{terminal}` — вход только в TUI Vendor-а.
     Токены — в домашней папке Vendor-а (`~/.claude`, `~/.codex`); ADR-0009 в силе.
   - **limits** — `read()` даёт `LimitWindow[]` `{vendor, provider?, id, label, usedPercent, windowMinutes,
     resetsAt, state}`; `usedPercent`, `windowMinutes` и `resetsAt` могут быть `null` (не известно); `state` — `ok`,
     `warning`, `reached` или `null`. Обновления — событием `limits`; отказ по лимиту — нейтральным событием
     `limit_reached` с причиной `window` (есть окно и сброс — можно ждать) или `quota` (ждать нечего). `five_hour` и
     `seven_day` Claude — два окна списка, `allowed_warning` — `warning`.
   - **history** — `list(cwd)` и `read(id)` дают записи транскрипта worfy. Claude читает свои JSONL; Codex —
     `thread/list` / `thread/read` app-server, а не rollout-файлы.
   - **commands** — список slash-меню.
   - **mcp** — как MCP-серверы worfy доходят до агента. Claude — SDK-сервер в процессе, как сейчас. Codex —
     streamable-HTTP MCP endpoint worfy main на `127.0.0.1` с token-ом на Session — в первом выпуске (владелец, Q1).
   - **oneShot(prompt, opts)** — разовый запрос: Terminal AI и Limits probe — без tool-ов; черновик профиля Project
     — с read-only tool-ами и structured output через `opts`, как сейчас.
3. **Codex — через `codex app-server`.** worfy поставляет закреплённую версию бинарника Codex (Apache-2.0,
   npm-сборки по платформам), как ADR-0008 поставляет native binary Claude. Типы протокола генерируются для этой
   версии (`codex app-server generate-ts`) и лежат в репозитории. Experimental-методов по возможности нет.
   Compatibility suite — по каждой версии Codex. Один процесс app-server на Session.
4. **Только `src/main/vendors/claude/` импортирует `@anthropic-ai/claude-agent-sdk`.** `SessionRegistry`, first-run,
   черновик профиля, Limits probe, Terminal AI и MCP-серверы идут через driver. Contract test держит правило, как
   `test/contract/harness-node-only.test.ts` держит своё.
5. **Harness на Codex — тот же `harness/`** (решение 08): установка через локальный marketplace Codex, TOML агентов
   `worfy-implementer`, `worfy-reviewer`, `worfy-scout` при установке — только в `~/.codex/agents/` пользователя (в
   папку Project-а worfy не пишет, ADR-0005), зависимость `mattpocock-skills` — отдельным plugin-ом.
6. **Гарантии workflow на Codex — те же, что на Claude** (владелец, Q5: «нужен полный функционал неизменный от
   выбора вендора что бы сохранить поведение ворфи»). Ничего не остаётся «только советом»:

   | Гарантия | Claude | Codex |
   |---|---|---|
   | gate до конца работы | `TaskCompleted`, `TeammateIdle`, `Stop` | `Stop` и `SubagentStop` блокируют конец хода, пока gate красный; `TeammateIdle` охранять нечего — agent teams у Codex нет |
   | read-only reviewer и scout | список `tools` агента без `Edit` / `Write`; `Bash` есть | `PreToolUse` отказывает в `apply_patch` по `agent_type`, shell разрешён; если закреплённая версия не даёт `agent_type` — отдельный thread Codex с sandbox `read-only` |
   | guard Bash и записи | `PreToolUse` `guard.mjs` | тот же `guard.mjs` с matcher-ами Codex; ввод в открытую exec Session (его hook не видит) для агентов Harness запрещён |
   | verdict-ы review | скрипты `bin/` и `gh` | те же; `GH_TOKEN` — env процесса app-server, если `SessionStart` не может его выставить |
   | правила в начале Session и Subagent-а | `SessionStart`, `SubagentStart` | те же события |
   | учёт Session | `SessionEnd` | `SessionEnd` не дольше 3 s: долгие шаги — в следующий `SessionStart` |

   Паритет — ровно те гарантии, что у Claude сейчас, не строже. Каждую доказывает parity suite: сценарий на фейке
   app-server, который исполняет hook-и по правилам Codex, сверяется с таблицей гарантий; каждая строка называет
   test, который доказывает ту же гарантию у Claude. Фейк Claude hook-и не исполняет. Run Autopilot на Codex без этого suite не начинается.
   «Недоступно с причиной» остаётся только для функций интерфейса, которых у Codex действительно нет (владелец, Q2).
7. **ACP** (Agent Client Protocol) — не замена границы: он годится как общая реализация частей session,
   `permission_request`, commands и mcp для третьего Vendor-а и дальше (Ticket 10), но не даёт Limits подписки,
   плана аккаунта и MCP в процессе. Claude и Codex — свои driver-ы.

**Что отменяет.** `.scratch/worfy-mvp/spec.md:120` выносил «Другие провайдеры моделей (Codex, OpenRouter, Grok)» за
рамки. Codex теперь в рамках; OpenRouter и любой вход по API-ключу — по-прежнему нет (Ticket 01, п. 8). Grok и другие
— третий Vendor, отдельное решение после Codex.

**Последствия.**

- Слой Session (`src/main/agent/session.ts`) перестаёт читать сообщения SDK: он получает `AgentEvent` от
  SessionHandle. Перевод SDK → `AgentEvent` и `canUseTool` → `permission_request` живут в driver Claude.
- Limits — список окон с Vendor-ом. Budget Autopilot и прогноз Resource Planner берут окна Vendor-а Orchestrator-а
  Run (решение 09).
- В приложении два бинарника агентов; размер сборки растёт на бинарник Codex платформы.
- Codex добавляет Vendor-а, которого нельзя проверить в CI живьём: test-ы идут на фейке app-server
  (`WORFY_CODEX=fake`), живой Codex — только при приёмке владельцем.
- Гарантии Harness на Codex держатся другими механизмами (п. 6), и эти механизмы зависят от поведения hook-ов
  Codex. Фейк app-server повторяет его по исходникам закреплённой версии; живой Codex проверяет приёмка владельца.
- Hook-и после обновления Harness выключены в Codex, пока пользователь не подтвердит их в `/hooks` (риск 3); Run
  Autopilot на Codex в это время не начинается.

**Риски.**

1. **Условия OpenAI неизвестны.** Документация не разрешает и не запрещает стороннему desktop-приложению вести Codex
   по подписке ChatGPT. Codex открыт, app-server существует для IDE-клиентов. Проверить заново перед публичным
   выпуском.
2. **app-server — experimental**, без обещания совместимости между версиями; выпуски — 1–2 раза в неделю. Ответ:
   закреплённая версия, сгенерированные типы, compatibility suite на каждую версию, без experimental-методов.
3. **Доверие к hook-ам — hash всей папки plugin-а.** Любое обновление Harness выключает его hook-и в Codex до
   подтверждения пользователем. Ответ: шаг «Approve the Harness hooks in Codex» после каждой установки и обновления;
   preflight Autopilot не начинает Run на Codex без него и называет причину.

## Considered Options

- **Перевести Codex в форму сообщений Agent SDK, остальной worfy не трогать.** Отклонено: у Codex другая модель
  item-ов, approval-ов и окон; пришлось бы подделывать `tool_use`, permission mode и `five_hour` / `seven_day`;
  третий Vendor тоже оказался бы в форме Claude; изменения experimental-протокола расползлись бы по приложению.
- **TypeScript SDK `@openai/codex-sdk` или `codex exec --json`.** Отклонено (Ticket 02): процесс на каждый ход, нет
  callback-а подтверждения, steer, account и Limits.
- **Читать rollout-файлы Codex напрямую, как JSONL Claude.** Отклонено (Ticket 05): формат не документирован, файлы
  сжимаются в `.jsonl.zst`, есть paginated-режим; поддерживаемый контракт — `thread/list` / `thread/read`.
- **Один процесс app-server на все Session-ы.** Отложено: изоляция падений и память не проверены; процесс на
  Session повторяет модель Claude. Общий процесс — оптимизация на потом.
- **`dynamicTools` app-server для MCP worfy в процессе.** Отклонено: метод experimental. Вместо него —
  streamable HTTP endpoint на localhost.
- **Reviewer Codex «только советует», пока read-only не доказан.** Отклонено владельцем (Q5): гарантии workflow не
  зависят от Vendor-а.
- **TOML агентов в `.codex/agents/` Project-а.** Отклонено: worfy не пишет своё состояние в репозиторий (ADR-0005).
- **ACP вместо своей границы.** Отклонено (Ticket 10): ACP не даёт Limits подписки и плана аккаунта.
- **Отдельный Harness для Codex.** Отклонено (решение 08): Codex читает формат Claude, два Harness разошлись бы.

## Amendments

- 2026-11-06 — риск 1 проверен заново (Ticket `worfy-multi-vendor` 43, PR #1492). Условия OpenAI не молчат: документация
  app-server (<https://learn.chatgpt.com/docs/app-server>, раздел «Auth endpoints», по снимкам Wayback Machine
  текст на странице с конца сентября 2026) разрешает локальному или open-source приложению вести Codex по входу ChatGPT через app-server
  («If you've built a local or open-source application using Codex app-server authentication, you can continue
  using it») и запрещает это коммерческому или серверному сервису («App-server authentication has never been
  permitted for commercial or hosted services»); OpenAI советует перейти на Sign in with ChatGPT. Решение
  владельца 2026-11-06: worfy ведёт Codex по подписке, пока остаётся бесплатным локальным приложением; платная или
  серверная версия — только после одобрения OpenAI (форма для партнёров). Переход на Sign in with ChatGPT не
  обязателен; к нему возвращаемся перед публичным выпуском, Ticket-а нет.
- 2026-11-08 — пункт 5, «зависимость `mattpocock-skills` — отдельным plugin-ом»: зависимости больше нет, Codex получает
  эти skills внутри того же plugin-а `worfy` (Epic `worfy-skills`, решение владельца 2026-11-07). Подробно — поправка
  [ADR-0059](0059-installer-installs-plugin-dependencies.md#amendments).
- 2026-11-11 — пункт 6, строка «gate до конца работы»: под Codex `Stop` главной Session в main checkout Project-а
  (не в linked worktree) gate больше не запускает — там работает Orchestrator, а не implementer, и run стоил до 900 s
  в конце каждого его хода, который поменял дерево (tester видел, что Session «висит» после ответа). Удержание хода по
  red marker прошлого run-а остаётся; `SubagentStop` в main checkout и `Stop` в linked worktree запускают gate, как
  раньше; под Claude Code ничего не меняется. Main checkout от linked worktree hook отличает по
  `git rev-parse --git-dir` и `--git-common-dir`. Решение владельца 2026-11-11, Ticket `worfy-multi-vendor` 48.
- 2026-11-29 — **часть `harnessHooks` у Claude Code** (Epic `worfy-harness-guarantees`, Ticket 07, PR #2353;
  [ADR-0115](0115-harness-guarantees-in-hook-and-land.md)). Риск 3 был только у Codex; у Claude Code hook-и Harness
  не работают, когда Harness не загрузился (`hooks.json`, который не читается, нет plugin-а, hook-и выключены).
  Driver Claude Code получил часть `harnessHooks` (`src/main/vendors/claude/harness-hooks.ts`): `trust(cwd)` читает
  ответ `get_hooks_listing` и отвечает `approved`, когда у plugin-а `worfy` есть строки PreToolUse и Stop и ни одна не
  `disabled`. `system/init` эта часть не читает: без сообщения пользователя Claude Code его не шлёт (Ticket 07, «Итог»).
  `unattendedRefusal` отказывает Autopilot-у на Claude Code с причиной, как на Codex. Отдельно handle Session читает
  `plugins` и `plugin_errors` первого `system/init` и шлёт notice «Harness did not load». Интерфейс части
  (`src/main/vendors/harness-hooks.ts`) не изменился.
- 2026-12-09 — **Harness Codex — в каждой `CODEX_HOME`** (Epic `worfy-accounts`, Ticket 10). Решение выше называет
  местом агентов worfy для Codex только `~/.codex/agents/`. С Vendor account-ами у Codex столько папок, сколько
  аккаунтов: первая — `CODEX_HOME` процесса worfy (иначе `~/.codex`), остальные — папки аккаунтов из списка Machine.
  Установка и обновление Harness Codex (`src/main/harness/codex-install.ts`) идут в каждую из них: `codex plugin add` и
  агенты в `<CODEX_HOME>/agents/` той папки, с `CODEX_HOME` её аккаунта в окружении. Hooks выключены до одобрения в
  каждой папке отдельно: проверка одобрения hooks (`checkCodexHooks` в `src/main/ipc/harness.ts`) спрашивает каждую
  `CODEX_HOME`, и Harness Codex «installed», только когда он стоит во всех. Папка данных Harness остаётся одна на Machine.
- 2026-12-28 — **сборка Code story с включённым Masking** (пункт 2, часть `oneShot`; Ticket `worfy-polish` 563, ответ
  владельца 2026-12-28 на вопрос 5). Запрос story и вопрос о её строках проходят Masking Project-а целиком, а модель сама
  файлов не читает: Read, Glob и Grep не даются, папка Project-а не названа. Вместо них worfy кладёт в запрос изменённые файлы
  из git, какими они стоят в head PR (у вопроса — в HEAD checkout-а), после Masking, всего до 200 000 символов и около
  400 000 вместе с остальным запросом, и называет не вошедшие. Скрытое ищется во всех изменённых файлах, и в не вошедших; если head нет в clone — в тех же файлах
  HEAD checkout-а, которые в запрос не идут. Hook-ом на каждое чтение это не сделать: номера placeholder-ов должны быть одни на весь запрос, а бюджет чтения
  решала бы модель. Интерфейс `oneShot` не меняется.
  - Условие владельца: плохая маска не ломает работу. Ответ получает настоящие слова до сохранения; цитата с placeholder-ом,
    которой нет в файле, заменяется строками файла по номерам, любая другая остаётся с прежней пометкой; шаг с placeholder-ом без значения — один повтор только для этого шага,
    дальше шаг показан с настоящим кодом и «not recorded» вместо пояснения. Повтор — обычный `oneShot`, его расход идёт туда же.
  - Не собирается story только при сбое самого Masking: настройки не читаются или значений больше предела. Без Masking
    текст не уходит.
  - Таблица placeholder-ов живёт в памяти main, новая на каждый запрос: вне запроса её номера ничего не значат, а запись на
    диск хранила бы слова чужого PR ([ADR-0105](0105-pr-reply-only-on-the-users-click.md)). В `stories.json` рядом со story
    остаются только те скрытые значения, которые есть в сохранённом тексте: по ним Linked machine видит placeholder-ы.
  - Цена: запрос дороже на 40–70 %, и модель не видит кода вокруг изменения, которого нет в изменённых файлах. Masking выключен или на «Detect only» —
    запрос прежний байт в байт, и модель читает checkout.
- 2026-12-29 — **первая папка Codex — `CODEX_HOME` login shell** (Ticket `worfy-polish` 586). Дополнение от 2026-12-09
  называет первой папкой `CODEX_HOME` процесса worfy. Приложение, открытое из Finder, не видит переменную из `.zshrc`, а
  Terminal и shell-ы Session-ов видят: `codex login` входил в одну папку, а Session, Limits и Harness искали вход в другой.
  Теперь первая папка — `CODEX_HOME` окружения login shell, иначе `CODEX_HOME` процесса worfy, иначе `~/.codex`
  (`codexEnv` в `src/main/storage/vendor-homes.ts`); с ней стартует каждый процесс Codex первого аккаунта, и в неё идёт
  установка Harness. Папки остальных аккаунтов не изменились.
  - Папка берётся один раз и держится до перезапуска worfy. Если shell ответил поздно, папка всё равно остаётся той, с
    которой worfy начал: иначе за один запуск разговоры легли бы в две папки, и начатые раньше исчезли бы из списка.
    До перезапуска worfy помнит, что папка — догадка (`codexFolderUnsure`): Orchestrator не забывает разговор, которого Codex
    в ней не нашёл, а называет причину.
  - Относительный путь не считается: каждый процесс читал бы его от своей папки. `~` в начале — домашняя папка: кавычки в
    файле shell оставляют её нераскрытой.
  - Thread-ы, начатые в `~/.codex` раньше, worfy не переносит: папки Vendor-ов он только читает
    ([ADR-0005](0005-worfy-own-state-inventory.md)). Отказ Resume, пустой transcript и новый разговор Orchestrator-а
    называют папку, где Codex искал, и `~/.codex`, где лежат прежние.
