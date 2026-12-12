# Где worfy считает папку Claude Code одной

Research для [Ticket 02](issues/02-где-worfy-считает-папку-одной.md) темы `project-accounts` (несколько аккаунтов Claude,
аккаунт на Project), 2026-12-08.

**Что прочитано.** Код `origin/main` **3efd012f3**. Рабочее дерево стоит на 376c74211, на 172 commit-а позади, поэтому
каждый файл ниже прочитан из `origin/main` через `git show`, номера строк — оттуда. Agent SDK 0.3.332 (Claude Code
2.1.332). Плюс `CONTEXT.md`, ADR-0009, 0052, 0094, 0095. Credentials, Keychain и transcript-ы не открывались.

**Слова.** «Папка Claude Code» — папка конфигурации Claude Code: `CLAUDE_CONFIG_DIR`, без неё `~/.claude` (и
`~/.claude.json`). «Папка аккаунта» — такая папка на один аккаунт. Session, Project, Node (карточка на Canvas),
Orchestrator (главная Session Project-а), Vendor, Profile (настройки Project-а в Harness), Linked machine — термины
`CONTEXT.md`. Harness — skills, hooks и скрипты worfy (plugin `worfy`). Masking — замена секретов в prompt-ах на
подстановки; Flight Recorder, Work track, limits ledger — экраны, которые собирают историю и расход из transcript-ов.

## Коротко

1. **Корень.** В `src/main/storage/paths.ts` две функции пути. `claudeHome()` (`:58-61`) — всегда `~/.claude`, её
   подменяет только тестовая `WORFY_CLAUDE_HOME`; `CLAUDE_CONFIG_DIR` она не читает. `claudeConfigDir()` (`:69-74`)
   читает `CLAUDE_CONFIG_DIR`, но ею пользуются только Claude memory и инструкции Project-а. Все читатели transcript-ов,
   живых процессов и `settings.json` идут через `claudeHome()`.
2. **Spawn.** У каждой Session свой объект env и свой процесс: `CLAUDE_CONFIG_DIR` одной Session задаётся в одном месте
   и не задевает другие. Harness приходит в Claude Session inline из .app, не из папки Claude Code. Codex: свой
   `codex app-server` на Session, env — `process.env` самого worfy; `CODEX_HOME` на Session задаётся так же, но Harness
   в Codex живёт внутри `CODEX_HOME`.
3. **Аккаунт Session нигде не записан**: ни в data Node-а, ни в `live-sessions.json`, ни в journal Autopilot.
   Записан только Vendor (ADR-0095) — тот же образец годится для аккаунта.
4. `accountInfo()` спрашивается при старте **каждого** процесса Claude Session, не только в First run. В событие
   уходят `loggedIn`, `subscriptionType`, `apiProvider`, `tokenSource`; email читают только Health check и
   Settings → Vendors; `organization` не читает никто. На диске ничего, в памяти — последний `subscriptionType`.
5. **Опаснее всего читатели `~/.claude`, за которыми идёт запись.** Orchestrator стирает свой session id, если не нашёл
   transcript в `~/.claude`. Masking удаляет таблицы подстановок Session без transcript-а в `~/.claude`. Правило Resume
   и продолжение после рестарта ищут живой процесс Session только в `~/.claude/sessions`.
6. **Уже сейчас (вывод по коду, не проверен):** если `CLAUDE_CONFIG_DIR` задан в профиле shell пользователя, Session-ы
   worfy (env login shell) пишут в ту папку, а читатели worfy смотрят в `~/.claude` — пункт 5 срабатывает без всяких
   аккаунтов на Project.
7. **Процессы вне Session** — narrator, Terminal AI, Code story, черновик Profile, MCP inventory, Assistant — ходят
   через аккаунт по умолчанию и несут текст Project-а.
8. **Limits** — одно состояние Claude на Machine; status line bridge пишет один файл; limits ledger делит окно одного
   аккаунта на ответы всех папок `~/.claude/projects`. Eco mode — поле Profile-а (ключ Project). План (Pro/Max) и бюджет
   Autopilot — по сути свойства аккаунта.
9. **Место для аккаунта Project-а** — `<папка данных Project-а>/settings.json` рядом с `defaultVendor`.

## 1. Запуск процессов

| место | что делает | CLAUDE_CONFIG_DIR / CODEX_HOME | при аккаунте на Project |
|---|---|---|---|
| `src/main/agent/env.ts:1-11`, `:651` | env агента — окружение login shell (`$SHELL -ilc`), снятое раз за запуск app; убраны только `ANTHROPIC_API_KEY` и `ANTHROPIC_AUTH_TOKEN` (`:38`, `:77`) | передаёт, если задана в shell; сам не ставит | общий кэш на Machine; папку аккаунта класть поверх, в env Session |
| `src/main/vendors/claude/query.ts:414-503` | `sdkQueryFactory`: на каждый процесс Session строит options из `agentEnv()` и запроса | нет | сюда придёт папка аккаунта |
| `src/main/vendors/claude/options.ts:921-929`, `:935` | `sessionEnv`: agentEnv + `environment` запроса (сейчас TMPDIR и git env Run-а, `src/main/agent/session/types.ts:195-198`) + свои переменные | нет | новый объект на каждую Session: переменная одной Session не задевает другие |
| `options.ts:936` | `settingSources: ['user','project','local']` | `user` — `settings.json` папки, куда укажет `CLAUDE_CONFIG_DIR` | новая папка пуста: нет личных settings, hooks, `CLAUDE.md`, skills, plugins, MCP пользователя |
| `options.ts:135-141`, `:947-948`, `:174-176` | `pathToClaudeCodeExecutable` — binary пакета SDK в .app (в dev SDK ищет сам); `watchedSpawn` передаёт env, что дал SDK | — | не меняется |
| `options.ts:829-831`, `:1024-1025`; `query.ts:457` | Harness inline: `plugins: [{type: 'local', path: <.app>/harness}]`; со старым Harness (`~/.claude/bin/epic-status`) — без plugin | не зависит, кроме проверки старого Harness в `~/.claude` | Harness есть в Session любого аккаунта без установки |
| `src/main/vendors/codex/session.ts:951-1030` | Codex Session: свой app-server (`app-server.ts:1-4`), `thread/start` или `thread/resume` (`:1025`) | env = `options.env ?? process.env` (`:971`); app `env` не задаёт (`:1050-1062`) → `CODEX_HOME` из окружения worfy, не login shell | `CODEX_HOME` на Session — правка в `open()` |
| `src/main/vendors/codex/account.ts:64-68`, `:79`; `codex/launch.ts:57` | короткие app-server-ы для account, Limits, history, hooks; `codexHomeOf()` | `process.env` | каждому запросу — `CODEX_HOME` аккаунта |

Другие процессы Claude Code на `agentEnv()`, то есть на аккаунте по умолчанию: MCP inventory и проверка Harness
(`query.ts:564-588`), one-shot Code story и черновика Profile (`src/main/vendors/claude/one-shot.ts:1-7`), narrator
Product Session (`narrator.ts:4-11`), запасной процесс Terminal AI (`terminal-ai.ts:8-11`,
`src/main/terminal-ai/assist.ts:672`; один на Machine, env на всю жизнь), Limits probe (`vendors/claude/limits.ts:7-17`),
Assistant (`assistant-session.ts:1-6`), проверка connector-ов claude.ai (`connector-check.ts:1-8`), вопрос First run
(`src/main/ipc/first-run.ts:97-109`).

**Вывод по spawn.** Per-Session `CLAUDE_CONFIG_DIR` реален: overlay `environment` уже есть и уже доходит до
memory-guard (`query.ts:499`). Оговорка — рестарт: `begin()` (`src/main/agent/session.ts:1160-1197`) строит env заново
для каждого нового процесса Session, поэтому аккаунт должен жить в самой Session, а не перечитываться из настроек
Project-а.

## 2. Resume и что хранится о Session

| место | как продолжает | что хранится | аккаунт |
|---|---|---|---|
| `src/main/agent/session.ts:328-350`, `:1170`, `:1197` | каждый новый процесс Session (сбой, Restart MCP, переход attended/unattended) — `resume` её `sdkSessionId` | в памяти | нет |
| `src/main/agent/node-sessions.ts:1-7`, `:707-720` | Start и Resume Session Node по data Node-а | `src/shared/ipc/sessions.ts:40-55`: `origin`, `vendor`, `kind`, `sessionId`; `<папка Project-а>/session-settings.json` — model, effort, permission по id Node-а (`agent/session-settings.ts:1-8`); cwd не хранится, берётся из transcript-а (`agent/resume.ts:5-6`) | нет |
| `src/main/agent/orchestrator.ts:735-756` | перед `resume` ищет transcript в `~/.claude` (`app-orchestrators.ts:107-113`); не нашёл — `forgetSession` (`:977-983`) | `src/shared/ipc/orchestrator.ts:26-45`: `sessionId`, `costUsd`, `reportedUsd`, `vendor`; Vendor не тот — новая Session (`:669`, ADR-0095) | нет |
| `src/main/autopilot/run.ts:1-16` | своего resume нет: Orchestrator перезапускается unattended с той же SDK session; на каждую Wave — новая | journal: `run-started.vendor`, `wave-started.session` (`src/shared/autopilot/journal.ts:640`, `:658`) | нет |
| `src/main/agent/continuity.ts:1-25`; `app-orchestrators.ts:274-333` | после рестарта worfy продолжает Session-ы, прерванные в turn-е | `live-sessions.json` Project-а (`src/shared/agent/live-sessions.ts:33-43`): nodeId, kind, vendor, vendorSessionId, очередь; transcript и прежний процесс — в `~/.claude` (`:289`) | нет |
| `src/main/schedules/run.ts:627-632`; `scheduler.ts:243`, `:544` | scheduled run продолжается после рестарта, unattended | запись run-а: sessionId, nodeId, worktree | нет |
| `src/main/vendors/claude/fork-copy.ts:6-8`, `:84` | Fork from here: новый transcript рядом с исходным, новая Session его продолжает | — | за папкой исходного |

Product Session — Session Node вида `product`, продолжается так же. Её narrator, Terminal AI, one-shot, Assistant,
Limits probe не продолжаются никогда (`resume: undefined`, без transcript-а). Subagent-ов продолжает сам Claude Code.
Ответ app-server на `initialize` называет его `CODEX_HOME` (`codex/app-server.ts:125-127`), но worfy его не читает.

## 3. Аккаунт: что читается

| место | когда | что берёт | где видно | хранится |
|---|---|---|---|---|
| `src/main/agent/session/types.ts:15-21` | — | `AccountInfoLike`: email, subscriptionType, tokenSource, apiProvider; `organization` (есть в ADR-0009) не читается | — | — |
| `src/main/vendors/claude/session.ts:470`, `:621-636`; `src/shared/agent/events.ts:281-288` | старт каждого процесса Claude Session | событие `account` без email | в UI нет; `starting → idle` (`agent/session.ts:1325-1331`); Needs you scheduled run-а при выходе (`schedules/run.ts:334-335`) | нет |
| `src/main/ipc/plan-preset.ts:4-7`, `:37-50`, `:171-174` | Settings → Plan | `subscriptionType` последней Session, иначе отдельный процесс | Settings → Plan | в памяти до выхода, один на Machine |
| `src/main/first-run/checks.ts:334-345`; `ipc/first-run.ts:97-109`, `:199-209` | First run, Health check | отдельный процесс в `~` на login env | «email · subscriptionType» | нет |
| `src/main/vendors/claude/account.ts:29-35` → `src/renderer/settings/VendorsSection.tsx:45-47` | Settings → Vendors | email, plan | «email · plan» | нет |
| `src/main/vendors/codex/account.ts:116-120`; `first-run/vendor-checks.ts:45-60` | Settings → Vendors, New session, Health check | `account/read`, только вход ChatGPT: email, planType | те же места | New session помнит «Vendor вошёл» до выхода, ключ — Vendor (`agent/node-sessions.ts:245-266`); Codex Session шлёт `account` с `loggedIn: true` без вопроса (`codex/session.ts:347`) |

Устойчивого id аккаунта или организации worfy не читает — только email.

## 4. Кто читает папку Claude Code и CODEX_HOME

| место | что читает | CLAUDE_CONFIG_DIR / CODEX_HOME | при аккаунте на Project |
|---|---|---|---|
| `src/main/claude-home/registry.ts:1-21` через `claudeHome()`: Canvas, поиск, Subagent-ы (`ipc/claude-home.ts:687`), правило Resume (`agent/app-node-sessions.ts:46`, `agent/resume.ts:3-6`), Orchestrator (`app-orchestrators.ts:107`), continuity (`:274`, `:333`), Bindings (`ipc/bindings.ts:157`), pulse (`ipc/project-pulse.ts:54`), Autopilot (`ipc/autopilot.ts:250`), выход (`quit-grace.ts:186`), архив (`index.ts:440`), ledger (`ipc/ledger.ts:84`), Changes (`ipc/changes.ts:266`) | `sessions/<pid>.json` — живые процессы; `projects/<папка>/<id>.jsonl` — история | нет | Session-ы другой папки для worfy не существуют: нет Node-а, поиска, проверки «уже открыта в терминале». Так уже сейчас для alias с `CLAUDE_CONFIG_DIR` |
| `src/main/flight-recorder/transcripts.ts:446`; `work-track/transcripts.ts:851`; `usage/service.ts:351-359`; `usage/other-projects.ts:1-6`, `:86`; `usage/transcript-index/app-index.ts:24` | transcript-ы Run-ов, Work track, limits ledger, index в `<данные worfy>/usage-index` | нет | несколько папок; ledger — только своего аккаунта |
| `src/main/agent/app-registry.ts:97` → `masking/store.ts:131-148`, `:198-200`; `work-track/transcripts.ts:176` | есть ли ещё transcript (Claude) или rollout (Codex) Session | нет; Codex — `CODEX_HOME` из `process.env` | **удаляет** таблицу (раздел 5) |
| `src/main/claude-home/user-model.ts:40-56`; `vendors/claude/options.ts:709-720` | model, effort, autoCompactWindow из `~/.claude/settings.json`; enabledPlugins и `~/.claude/skills` для списка skills Profile-а (ADR-0084) | нет | читать папку аккаунта Project-а |
| `src/main/vendors/claude/project-mcp.ts:106-110` | `.claude.json` — MCP-серверы Project-а | да, из переданного env (agentEnv) | придёт сам с env Project-а |
| `src/main/claude-home/memory.ts:102-115`; `ipc/claude-memory.ts:33` | раздел Claude memory | да, но env — `process.env` worfy | дать env Project-а |
| `src/main/agent/memory-guard.ts:115-125`; `query.ts:499` | memory-guard unattended Session: запрет писать memory | **да**: `CLAUDE_CONFIG_DIR`, `CLAUDE_CODE_REMOTE_MEMORY_DIR`, `.claude` в `HOME` и в домашней папке процесса | бриф подтверждён; папка аккаунта покрыта, если идёт через `environment` |
| `vendors/claude/query.ts:308-309` | папки, закрытые для записи Product Session | `claudeHome()` и `~/.claude` | добавить папки аккаунтов |
| `harness/lib/protected-areas.cjs:51-53`, `:149`; `src/main/agent/auto-approve/roots.ts:187-189` | области, куда guard не пускает запись; открыты только `<home>/.claude/projects/*/memory` и `plans` | только `<home>/.claude`, `<home>/.codex` | папка аккаунта вне них без защиты; внутри папки данных worfy — закрыта целиком, вместе с memory |
| `harness/hooks/eval-env.cjs:36-38`; `gate-paths.mjs:28-32`; `hook-cache.mjs:134-139` | `HARNESS_HOME` по умолчанию `~/.claude/worfy-harness`; старые `~/.claude/gate`, `~/.claude/profiles` | от `os.homedir()` | состояние Harness общее на Machine — так и нужно |
| `harness/bin/start-context:218-220`; `harness/bin/qmd-collections:52-54`, `:272` | размер `CLAUDE.md` и memory; путь collection `<project>-memory` | да | qmd-collections с другим путём отказывает (exit 1): в поиске memory одной папки |
| `src/main/vendors/codex/history.ts:1-24` | threads Codex через app-server; `CODEX_HOME` — только «есть ли» | `process.env` | по `CODEX_HOME` аккаунта |

Code stories transcript-ов не читают: `~/.claude` им нужна только чтобы найти скрипты Harness
(`src/main/ipc/stories.ts:236-241`), сам story — one-shot без transcript-а в `<данные worfy>/terminal-ai`
(`src/main/stories/one-shot.ts:9-21`).

## 5. Кто пишет

| место | что пишет | куда | при аккаунте на Project |
|---|---|---|---|
| `src/main/agent/orchestrator.ts:740-743` → `:977-983` | `sessionId: null` в data Node-а, если transcript не найден в `~/.claude` | Layout Project-а | Orchestrator на папке аккаунта **теряет** свою Session при каждом открытии |
| `src/main/masking/store.ts:131-148` (`FRESH_MS` 1 h, `:31`) | удаляет таблицу подстановок Session без transcript-а | хранилище секретов worfy | через час подстановки такой Session не раскрыть |
| `src/main/harness/install.ts:1-16`, `:117-121`; `ipc/harness.ts:119-147` (env = `process.env`, `:121`); после Update без диалога `update/harness-after-update.ts:116` | копия в `<harnessHome>/plugin`; `claude plugin install/update --scope user` → `plugins/`, `settings.json` | папка Claude Code из `process.env` worfy, обычно `~/.claude` | Session-ам worfy не нужно (inline); `claude` в терминале под папкой аккаунта без Harness, пока не поставить туда |
| `src/main/harness/codex-install.ts:25-41`; `vendors/codex/harness-hooks.ts:1-8` | `codex plugin add`, агенты в `<CODEX_HOME>/agents/`; hooks выключены до одобрения в `/hooks`, до тех пор Autopilot на Codex отказывает | `CODEX_HOME` из `process.env` | установка и одобрение — в каждой `CODEX_HOME` |
| `src/main/first-run/actions.ts:320-352` (`:348`); `harness/status-line-app.ts:17`; `harness/migrate/apply.ts:422-431` | `statusLine.command` → bridge; bridge пишет `<данные worfy>/statusline-limits.json` (`scripts/statusline-bridge.mjs:1-27`) | `~/.claude/settings.json` | bridge в другой папке пишет тот же файл — Limits аккаунтов смешаются |
| `harness/migrate/apply.ts:422-444`; `migrate/plan.ts:133-136` | перенос старого Harness: `settings.json`, `CLAUDE.md`, `mcpServers.qmd` в `.claude.json`, `~/.claude/bin` | `~/.claude`; `.claude.json` — с `CLAUDE_CONFIG_DIR` | разовый, без изменений |
| `src/main/claude-home/memory-write.ts:1-5` | запись и удаление memory по действию человека | папка по `process.env` worfy | писать в папку аккаунта Project-а |
| `vendors/claude/fork-copy.ts:6-8` | transcript копии | рядом с исходным | за исходным |
| сам Claude Code | transcript-ы, `sessions/`, `.claude.json` (trust, onboarding), memory, plans, tasks | папка процесса | по папке аккаунта — так и задумано |

Hooks и скрипты Harness пишут только в `HARNESS_HOME`; `settings.json` и `.claude.json` они не трогают (grep
`harness/hooks`, `harness/bin`, `harness/lib`). `machine-check` читает только `claude --version`
(`harness/bin/machine-check:126-134`). worfy не пишет trust и onboarding в `.claude.json` и не регистрирует MCP через
`claude mcp add`: серверы идут в options Session (`options.ts:994-1031`).

## 6. Health check и First run

Строка Claude Code одна на Machine и critical: процесс в `~` на login env; fail — «Run claude in a Terminal Node, then
/login», ok — «email · subscriptionType» (`first-run/checks.ts:334-345`). Строка Codex non-critical, её нет, пока нет
`CODEX_HOME` (`first-run/vendor-checks.ts:1-14`). «Limits from terminal» смотрит `~/.claude/settings.json`
(`checks.ts:520-531`). New session не спрашивает вход Claude Code, полагаясь на First run
(`agent/app-node-sessions.ts:61`, `:89`): Project на папке без входа узнает об этом по ответу «Not logged in» в первом
turn-е (ADR-0009). Вход Codex New session проверяет один раз за запуск app на Vendor (`node-sessions.ts:245-266`).
Нужны строка на каждый аккаунт и проверка входа аккаунта Project-а перед New session, с ключом «аккаунт», не «Vendor».

## 7. Terminal

env shell-а — login env плюс переменные терминала (`src/main/terminal/pty.ts:115-127`, `:617`; источник —
`ipc/terminal.ts:285`). Настройки env на Project нет. Есть одна настройка Terminal на Project — shell на Windows
(`terminalShell`, `ipc/terminal.ts:344`, `src/shared/projects/action-templates.ts:323`); она приходит в `start()` через
запрос открытия. Тем же путём пройдут `CLAUDE_CONFIG_DIR` и `CODEX_HOME` Project-а.

## 8. Настройки Project-а

`<папка данных Project-а>/settings.json` (`src/main/projects/settings.ts:1-8`, `:32-44`): шаблоны действий,
`terminalShell`, `defaultVendor` (`action-templates.ts:328`), humanReview, productWriteFolders, integrations, masking,
assistantRules. `defaultVendor` читают Orchestrator и Session Node-ы на каждом старте (`app-orchestrators.ts:128`,
`app-node-sessions.ts:88`). `writeProjectSettings` сохраняет поля, которых старый клиент не прислал (`:63-90`) — так
же нужно с аккаунтом. Канал `projects.settings.set` — `project`/`write` (`src/shared/ipc/projects.ts:169-175`): Linked
machine с Full access может его менять.

## 9. Linked machine

Вызов Linked machine идёт в те же handler-ы на Machine Project-а (`src/main/link/ipc-adapter.ts:1-20`; ADR-0052, п. 1).
Session стартует там, на её `agentEnv()`, то есть на аккаунте Project-а у этой Machine. Каналы `vendors.*` — `local`
(`src/shared/ipc/vendors.ts:5`): Settings → Vendors на Linked machine показывает её собственный вход. `limits.changed`
по связи не уходит (`ipc-adapter.ts:30`). Метку аккаунта Session для Linked machine надо брать с Machine Project-а.

## 10. Limits, limits ledger, Eco mode

| место | ключ сейчас | нужен аккаунт |
|---|---|---|
| `src/main/agent/limits.ts:1-23`, `:83`, `:161` — одно состояние Claude в `<данные worfy>/limits.json` из `rate_limit_event` любой Session, status line и probe; окна других Vendor-ов в памяти | Vendor | да: (Vendor, аккаунт) |
| `vendors/claude/limits.ts:7-17`; `agent/limits-usage.ts:1-16` — probe раз в 30 мин на `agentEnv()` | — | probe на каждую папку |
| `agent/limits-gate.ts`, `terminal-ai/limits-gate.ts`, `schedules/limits.ts`, `autopilot/limits-wait.ts:74-77`, `assistant/actions/limits-waits.ts:35` — проверка перед вызовом и ожидание сброса | одно состояние | окно аккаунта Project-а |
| `usage/service.ts:1-40`, `usage/other-projects.ts:1-3` («окно одно на аккаунт») — U из `limits.json` делится на W всех ответов `~/.claude/projects` | Machine | U и W одного аккаунта |
| `ipc/eco-mode.ts:1-9` — Eco mode = `workflow.agents` в Profile через `bin/profile-set` | Project | нет |
| `ipc/plan-preset.ts:37-50` — план и preset; `src/shared/settings/app-settings.ts:420` — бюджет Autopilot в долях окна | Machine | да |

## 11. Что ещё на Machine, а по сути — у аккаунта

- Connector-ы claude.ai: их видят MCP inventory (`vendors/claude/mcp-inventory.ts:17-20`) и проверки Assistant-а.
- Assistant один на Machine и видит все Project-ы: чьим аккаунтом он ходит — вопрос владельцу.
- Пороги Limits у Schedules (`app-settings.ts:424`) и согласие на модель (`schedules/run.ts:5-7`): после смены аккаунта
  модель может пропасть. Сам список моделей (`supportedModels()` процесса Session) идёт за аккаунтом.
- Личные `CLAUDE.md`, settings, skills и Claude memory разойдутся по папкам аккаунтов.
- Для Ticket 01: `scripts/e3-sandbox.sh:475-482`, `:507-512` — по binary SDK 0.3.289 Keychain-запись входа называется
  `Claude Code-credentials-` + первые 8 hex SHA-256 значения `CLAUDE_CONFIG_DIR`, как оно написано. Другое написание
  пути — другая запись, то есть новый вход: путь папки аккаунта должен быть постоянным.

## Что придётся менять — по риску

1. **Продолжение Session под чужим аккаунтом.** Аккаунт не записан ни у Node-а, ни у Orchestrator-а, ни в
   `live-sessions.json`, а env строится заново на каждом процессе (`agent/session.ts:1160-1197`). Сменили аккаунт
   Project-а — следующий процесс продолжит transcript под другим аккаунтом. Нужна запись аккаунта рядом с `vendor` и
   сверка перед каждым `resume`, как ADR-0095 делает для Vendor-а.
2. **Текст Project-а через аккаунт по умолчанию**: narrator, Terminal AI (общий запасной процесс), Code story,
   черновик Profile, MCP inventory, Assistant, проверка connector-ов. Каждому — env аккаунта Project-а или отказ.
3. **Записи после промаха в `~/.claude`**: `forgetSession` Orchestrator-а, удаление таблиц Masking; правило Resume и
   continuity не видят живой процесс в папке аккаунта, и worfy может запустить второй процесс на тот же transcript.
   Читатели раздела 4 должны знать все папки раньше, чем первая Session уйдёт в папку аккаунта.
4. **Limits смешиваются**: один `limits.json`, один `statusline-limits.json`, ledger по всем папкам, проверки и
   ожидания Autopilot, Schedules, Terminal AI. Ключ — аккаунт.
5. **Guard**: protected areas, открытые места memory и plans, закрытые папки Product Session — на папки аккаунтов.
6. **Harness**: Claude Session-ам ничего (inline); терминал под папкой аккаунта — установка туда. Codex — установка и
   одобрение hooks в каждой `CODEX_HOME`, отказ Autopilot по папке аккаунта.
7. **Health check** — строка на аккаунт; New session проверяет вход аккаунта Project-а.
8. **Личные настройки** (`user-model.ts`, `userExtensions`, раздел memory, `project-mcp.ts`) — из папки Project-а.
9. **Canvas, поиск, Flight Recorder, Work track, transcript index** — по нескольким папкам.
10. **Terminal** — env Project-а тем же путём, что `terminalShell`.
11. **Поле аккаунта в settings Project-а** и правило, может ли его менять Linked machine.

## Поправки к брифу

- «Аккаунт читается только в первом запуске» — нет: `accountInfo()` спрашивается при старте каждого процесса Claude
  Session; результат не хранится и без email.
- «Code stories читают `~/.claude/projects`» — нет, transcript-ов они не читают.
- «Harness plugin ставится в папку Claude Code … на каждую папку аккаунта» — для Session-ов worfy не нужно: Harness
  inline из .app; установка в папку нужна только `claude` в терминале. `machine-check` папку не читает. Для Codex —
  да, в каждую `CODEX_HOME`.
- «Hooks и скрипты Harness пишут `~/.claude` жёстко» — пишут только `~/.claude/worfy-harness` (состояние Harness, не
  аккаунта). Жёстко прошиты `<home>/.claude` в guard-е и `HARNESS_HOME` по умолчанию.
- memory-guard учитывает `CLAUDE_CONFIG_DIR` — подтверждено. Кроме него учитывают `claude-home/memory.ts`,
  `project-mcp.ts`, `migrate/plan.ts`, `start-context`, `qmd-collections`.
- Новое: Codex Session получает `process.env` worfy, а не env login shell, как Claude.
