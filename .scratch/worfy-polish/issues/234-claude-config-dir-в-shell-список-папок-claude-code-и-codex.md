# 234 — worfy не видит Session-ы, когда `CLAUDE_CONFIG_DIR` задан в shell: один модуль отдаёт список папок Claude Code и Codex

Type: bug
Status: done 2026-12-09T03:01Z
PR: #2809
Branch: worfy-polish/234
Blocked by: —
Source: [заметка для Orchestrator-а](../../../docs/product/project-accounts/для-orchestrator-а-claude-config-dir.md)
(тема `project-accounts`); решения владельца 2026-12-08: Q12 («7-12 да» — отдельный Ticket сейчас, не дожидаясь Epic-а
`worfy-accounts`, сначала воспроизвести test-ом) и Q31 («все да» — объём «один модуль отдаёт список папок», возражение 2
критика [worfy-accounts-2026-12-08](../../../docs/product/critic/worfy-accounts-2026-12-08.md)); заметка
[где worfy считает папку Claude одной](../../../docs/product/project-accounts/research-где-worfy-считает-папку-claude-одной.md),
разделы 4 и 5. Строки — на main `faaa3e28f`.

Кто: агент. Глубина review — `high`: правка проходит через 60 файлов `src/main`.

## Что происходит

Вывод по коду, запуском не проверен. Второй аккаунт Claude Code держат через `CLAUDE_CONFIG_DIR` в профиле shell. Тогда:

- Session-ы worfy получают env login shell (`$SHELL -ilc`, `src/main/agent/env.ts:6`, `:103`; убираются только
  `ANTHROPIC_API_KEY` и `ANTHROPIC_AUTH_TOKEN`, `:38`), то есть и `CLAUDE_CONFIG_DIR`. Claude Code пишет transcript-ы и
  `sessions/<pid>.json` в ту папку.
- Читатели worfy идут через `claudeHome()` (`src/main/storage/paths.ts:58`): всегда `~/.claude`, подменяет её только
  тестовая `WORFY_CLAUDE_HOME`. Соседняя `claudeConfigDir()` (`:69`) `CLAUDE_CONFIG_DIR` читает, но ею пользуются только
  Claude memory и инструкции Project-а. `claudeHome(` — 117 вхождений в 60 файлах `src/main`.
- Codex: `codexHomeOf()` (`src/main/vendors/codex/account.ts:79`) берёт `CODEX_HOME` из env процесса worfy, а не из env
  агента; его зовут 11 файлов `src/main`.

Что из этого следует:

1. Orchestrator после рестарта не находит свой transcript и стирает сохранённый id Session
   (`src/main/agent/orchestrator.ts:738-744` → `forgetSession`, `:977`).
2. Masking удаляет таблицы подстановок Session-ов, у которых не нашлась история: `pruneMaskingTables`
   (`src/main/agent/app-registry.ts:97`) проверяет историю в `claudeHome()` и `codexHomeOf()`, `pruneWithoutHistory`
   (`src/main/masking/store.ts:131`, проверка — `sessionHistoryLeft`, `:204`) удаляет таблицу.
3. Правило Resume не видит живой процесс: `new ClaudeHomeRegistry({ home: claudeHome() })`
   (`src/main/agent/app-node-sessions.ts:46`; правило — `src/main/agent/resume.ts`); worfy может запустить второй процесс
   на тот же transcript.
4. Session-ы из этой папки не появляются на Canvas и в поиске.

## Что строить

1. **Сначала test, красный до правки.** Fixture-папка Claude Code (transcript Session и `sessions/<pid>.json` живого
   процесса) лежит в `CLAUDE_CONFIG_DIR` env агента, а не в `WORFY_CLAUDE_HOME`. Test воспроизводит пункты 1–3: Orchestrator
   после рестарта сохраняет id Session; очистка Masking не удаляет таблицу Session из этой папки; правило Resume видит
   живой процесс и отказывает в `resume`.
2. **Один модуль отдаёт список папок Claude Code и Codex на Machine.** В списке сейчас: `~/.claude` и папка из
   `CLAUDE_CONFIG_DIR` env агента (login shell), если она задана; для Codex — `~/.codex` и `CODEX_HOME` env агента.
   Путь — той же строкой, как его дал env (Keychain-запись входа зависит от написания пути). Папки берутся из того же env,
   что получают Session-ы (`agentEnv()`), а не из env процесса worfy. `WORFY_CLAUDE_HOME` по-прежнему подменяет список
   в test-ах и e2e и не даёт дойти до настоящей папки из env.
3. **Все читатели — через модуль.** Каждый читатель transcript-ов, живых процессов и истории Session спрашивает модуль и
   читает каждую папку списка, а не собирает путь сам: Canvas, поиск, Subagent-ы, правило Resume, Orchestrator,
   continuity, Bindings, pulse, Autopilot, выход, архив, ledger, Changes, Flight Recorder, Work track, usage index,
   очистка Masking, история Codex. `claudeHome()` остаётся только там, где нужна одна папка по смыслу (например найти
   скрипты Harness, `src/main/ipc/stories.ts`), и это сказано в «Итог». Epic `worfy-accounts` потом добавит в этот же
   список папку каждого Vendor account — второго прохода по 60 файлам быть не должно.
4. **ADR.** Новый ADR «папки Claude Code и Codex на Machine — список из одного модуля» (номер — `preflight`). Он говорит:
   `~/.claude` и `~/.codex` в прежних ADR как место transcript-ов и живых процессов значат каждую папку списка — так
   записано в ADR-0002 (transcript-ы как источник правды), ADR-0031 (`~/.claude/sessions/`), ADR-0035
   (`~/.claude/projects/*/<sessionId>/workflows/`), ADR-0092 (`~/.claude/projects`). Этот ADR — вместо Amendment-ов к
   ADR-0002, 0031, 0035 и 0092; их файлы Ticket не правит. Довод «список, а не одна папка из env» — возражение 2 критика.
5. Запись worfy в папку Claude Code не появляется (ADR-0005): модуль только читает.

## Где в коде

- `src/main/storage/paths.ts` — `claudeHome()` (`:58`), `claudeConfigDir()` (`:69`); новый модуль списка папок — рядом
  (имя — предложение агента, PR называет файл)
- `src/main/vendors/codex/account.ts` — `codexHomeOf()` (`:79`)
- `src/main/agent/env.ts` — `agentEnv()`, env агента для списка
- `src/main/claude-home/` — `registry.ts` и соседи: Canvas, поиск, живые процессы
- `src/main/ipc/claude-home.ts` (`:687`), `src/main/ipc/bindings.ts` (`:157`), `src/main/ipc/project-pulse.ts`,
  `src/main/ipc/autopilot.ts`, `src/main/ipc/ledger.ts`, `src/main/ipc/changes.ts`, `src/main/ipc/actions.ts` (`:69`),
  `src/main/ipc/work-track.ts`, `src/main/ipc/harness.ts`
- `src/main/agent/app-node-sessions.ts` (`:46`), `src/main/agent/resume.ts`, `src/main/agent/app-orchestrators.ts`
  (`:107`, `:274`, `:333`), `src/main/agent/orchestrator.ts` (`:738-744`), `src/main/agent/app-registry.ts` (`:97`)
- `src/main/masking/store.ts` — `pruneWithoutHistory` (`:131`), `sessionHistoryLeft` (`:204`)
- `src/main/quit-grace.ts` (`:186`), `src/main/index.ts`, `src/main/layout/archive.ts` (`:271`)
- `src/main/vendors/claude/history.ts` (`:12`), `src/main/vendors/codex/history.ts`,
  `src/main/vendors/codex/sessions-on-canvas.ts`, `src/main/vendors/codex/subagents.ts`, `src/main/vendors/codex/mcp.ts`,
  `src/main/vendors/codex/limits.ts`, `src/main/first-run/vendor-checks.ts`
- `src/main/flight-recorder/transcripts.ts`, `src/main/work-track/transcripts.ts`, `src/main/usage/service.ts`,
  `src/main/usage/other-projects.ts`, `src/main/usage/transcript-index/app-index.ts`
- остальные файлы `src/main` с `claudeHome(` — по `grep -rln 'claudeHome(' src/main`; PR называет каждый
- `docs/adr/` — новый ADR (номер — `preflight`)
- `test/contract/claude-home-fixture.ts` — fixture-папка в `CLAUDE_CONFIG_DIR` env агента
- `test/contract/app-orchestrators*.test.ts`, `test/contract/app-registry-masking.test.ts`,
  `test/contract/claude-home-*.test.ts`, `test/unit/paths.test.ts`, `test/unit/platform-paths.test.ts`,
  `test/unit/resume-rule.test.ts`, `test/unit/masking-store.test.ts`, `test/unit/agent-env.test.ts` — новые случаи рядом
  с существующими
- новый contract test списка папок (имя — предложение агента)

## Test-ы

- Contract, красный до правки: fixture-папка в `CLAUDE_CONFIG_DIR` env агента — Orchestrator после рестарта сохраняет
  id Session; очистка Masking не трогает таблицу Session из этой папки; правило Resume видит живой процесс в этой папке.
- Contract: Canvas и поиск находят Session из папки `CLAUDE_CONFIG_DIR`; без переменной список — только `~/.claude`
  (fixture через `WORFY_CLAUDE_HOME`); `CODEX_HOME` env агента — в списке Codex.
- Unit: модуль списка — путь той же строкой, без дубля, когда `CLAUDE_CONFIG_DIR` указывает на `~/.claude`; env агента,
  а не env процесса worfy.
- Test, что модуль ничего не пишет в папки списка (ADR-0005).
- Брифу — все unit и contract test-ы модулей, которые Ticket трогает.

## Готово, когда

- [ ] Contract test с fixture-папкой в `CLAUDE_CONFIG_DIR` env агента воспроизводит пункты 1–3 «Что происходит»: красный
      до правки, зелёный после.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/claude-config-dir.test.ts` exit 0 (exit 1 with 4 red before the fix) · mac - · 9b5b7a5f53ccf655676a3826884be02d9b776d10
  - evidence: review pass · PR #2809 · - - · 19df915becc7d5827a3b956c468a24732a8faa07
- [ ] Один модуль отдаёт список папок Claude Code и Codex; `grep -rn 'claudeHome(' src/main` оставляет только места с
      причиной в «Итог».
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/vendor-homes.test.ts test/unit/vendor-homes-readers.test.ts` exit 0 · mac - · 9b5b7a5f53ccf655676a3826884be02d9b776d10
  - evidence: review pass · PR #2809 · - - · 19df915becc7d5827a3b956c468a24732a8faa07
- [ ] Contract test: Canvas, поиск и правило Resume видят Session и живой процесс из папки `CLAUDE_CONFIG_DIR`.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/claude-config-dir.test.ts` exit 0 · mac - · 9b5b7a5f53ccf655676a3826884be02d9b776d10
  - evidence: review pass · PR #2809 · - - · 19df915becc7d5827a3b956c468a24732a8faa07
- [ ] Новый ADR «папки Claude Code и Codex на Machine — список из одного модуля» влит; ADR-0002, 0031, 0035 и 0092 не
      правлены.
  - evidence: review pass · PR #2809 · - - · 19df915becc7d5827a3b956c468a24732a8faa07
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/48197232922/job/147989752240 · ci - · 19df915becc7d5827a3b956c468a24732a8faa07

## Итог

Код — ветка `worfy-polish/234`; решение — [ADR-0124](../../../docs/adr/0124-vendor-folders-one-module.md).

**Модуль.** `src/main/storage/vendor-homes.ts`: `claudeHomes()` — `~/.claude` и `CLAUDE_CONFIG_DIR` env агента
(`agentEnv()`), `codexHomes()` — `~/.codex` и `CODEX_HOME` env агента, `codexThere()` — есть ли хоть одна папка Codex.
Путь — строкой env; папка, совпадающая с `~/.claude` (`~/.codex`) в другом написании, входит один раз (сравнение
resolve-путей без separator-а на конце, на Windows без учёта регистра). При `WORFY_CLAUDE_HOME` список Claude Code —
только эта папка, Codex — `CODEX_HOME` процесса worfy или `~/.codex`, login shell не спрашивается. Модуль только читает.

**Читатели, переведённые на список.**
- `ClaudeHomeRegistry` (`src/main/claude-home/registry.ts`) теперь читает каждую папку списка: опция `homes` (или
  `home` — одна папка, для test-ов). Прежний класс стал внутренним `ClaudeFolderRegistry`; живые Session-ы всех папок
  складываются, история — без дублей по Session, новее побеждает; `transcriptPath` — первая папка, где файл есть.
  Registry с `homes: claudeHomes` создают Orchestrator (`app-orchestrators.ts`, три места), правило Resume
  (`app-node-sessions.ts`), Canvas и поиск (`ipc/claude-home.ts`), Bindings, pulse, Autopilot, Changes, actions,
  ledger, выход (`quit-grace.ts`), история Claude (`vendors/claude/history.ts`), архив (`index.ts`, `layout/archive.ts`).
- Gate: `GateReader` ищет transcript в каждой папке (`transcriptHomes`), берёт самый поздний.
- Flight Recorder (`flight-recorder/transcripts.ts`, `usage/run-reads.ts`), Work track (`work-track/transcripts.ts`,
  `work-track/service.ts`), ledger и usage (`usage/service.ts`, `usage/ledger-view.ts`, `usage/other-projects.ts`),
  индекс usage (`usage/transcript-index/*`: по watcher-у на папку, `IndexStart.homes`).
- Очистка Masking: `pruneMaskingTables` и `HistoryHomes` (`masking/store.ts`) проверяют историю во всех папках Claude
  Code и Codex.
- Codex: присутствие для истории, Subagent-ов, Limits, аккаунта, Session-ов на Canvas, ledger-а, Work track и первого
  запуска — `codexThere()` / `codexHomes()` вместо `existsSync(codexHomeOf())`.

**Где осталась одна папка, и почему** (список держит `test/unit/vendor-homes-readers.test.ts`):
- `claudeHome()` — найти Harness, его Profile, Gate registry или gh-аккаунт Project-а (ADR-0040): `agent/app-orchestrators.ts`,
  `agent/session/quiet-signs.ts`, `autopilot/chat-confirm.ts`, `mcp/app-server.ts`, `mcp/canvas-server.ts`,
  `projects/store.ts`, `vendors/codex/session.ts`, `vendors/codex/mcp.ts`, `workflow/folder.ts` и `ipc/` actions, agent,
  autopilot-prepare, autopilot, changes, checks, code-stories-setting, eco-mode, first-run, gate-queue, getting-started,
  integrations, pipeline, plan-preset, pr-inbox, pr-review, pr-search, profile-edit, project-instructions, projects, runs,
  stories, ticket-path, update, work-track, workflow.
- `claudeHome()` — ставить или переносить Harness в Claude home, чей `claude` его запускает: `harness/install.ts`,
  `ipc/harness.ts`, `ipc/harness-migration.ts`.
- `claudeHome()` — настройки аккаунта Claude Code (settings.json, skills, plugins, MCP-серверы; это Epic
  `worfy-accounts`): `claude-home/user-model.ts`, `harness/status-line-app.ts`, `vendors/claude/query.ts`.
- `claudeHome()` — папка индекса-подставки, который не `TranscriptIndex` (test): `usage/transcript-index/protocol.ts`.
- `codexHomeOf()` — установка Harness для Codex (`ipc/harness.ts`) и `config.toml` аккаунта Codex
  (`vendors/codex/mcp.ts`).

**Test-ы.** `test/contract/claude-config-dir.test.ts` (fixture-папки во временной папке test-а, `CLAUDE_CONFIG_DIR` и
`CODEX_HOME` — в env агента через mock `agentEnv`): Orchestrator после рестарта сохраняет id Session, очистка Masking
оставляет таблицы Session-ов из этих папок, правило Resume видит живой процесс и отказывает, registry и поиск находят
Session, папки не меняются. До правки 4 test-а красные. `test/unit/vendor-homes.test.ts` — список, написание, env
агента, дубли, Windows-пути. `test/unit/vendor-homes-readers.test.ts` — guard читателей. Mutant-ы, каждый красный:
`CLAUDE_CONFIG_DIR` не читается; дубль папки при env, равном `~/.claude`; env процесса worfy вместо env агента;
registry Orchestrator-а снова на одной `claudeHome()`; Masking проверяет только первую папку.

**Что убрано или заменено.** Читатели больше не берут `codexHomeOf()` и env процесса worfy для поиска истории.
Сигнатуры `claudePart`, `sessionFiles`, `otherProjectsUsage`, `runFile`, `HistoryHomes`, `readCodexSignIn` принимают
список папок; опция `codexHome` стала `codexHomes`; `IndexStart.home` заменён на `homes` (старая форма оставлена для
test-ов); `SessionChanges` следит за папкой `projects` каждой папки списка.

**Раунд 2 (review r1, REJECTED).**
- Неполный список: пока env агента запасной (login shell не ответил), `homesKnown()` (`src/main/storage/vendor-homes.ts`)
  отвечает `false`. Очистка Masking тогда не удаляет таблиц и пишет `console.warn` без пути; чтение transcript-а
  Orchestrator-а (`claudeTranscriptFacts`, `src/main/agent/app-orchestrators.ts`) отказывает, и Orchestrator сохраняет
  id Session, а не стирает его.
- Одна папка в разных написаниях: сравнение по realpath, когда папка есть, и без регистра на macOS и Windows; на Windows
  имя переменной env читается без регистра (`getVar`).
- Копия папки: Session из двух папок читается один раз, из самого нового файла — Work track (`readClaude`,
  `sessionFiles`) и проход по другим Project-ам (`otherProjectsUsage`), через `olderCopies`
  (`src/main/work-track/transcripts.ts`).
- Индекс usage (`src/main/usage/transcript-index/index.ts`) следит за каждой папкой отдельно: папка без `projects/` не
  останавливает слежение остальных и перечитывается на каждом вопросе.
- Test-ы раунда: в `test/contract/claude-config-dir.test.ts` — вторая папка для Work track, Flight Recorder, других
  Project-ов, индекса; новая копия Session в registry; копия папки; слежение индекса; запасной env. Ещё
  `test/unit/vendor-homes.test.ts` (регистр, ссылка, имя переменной на Windows), `test/unit/gate-state.test.ts`
  (вторая папка Gate) и `test/contract/codex-history.test.ts` (вторая папка Codex). До правки красные 9 test-ов.
  16 mutant-ов раунда красные: каждый «только первая папка» (Work track, Flight Recorder, Gate, другие Project-ы, старт
  индекса, история Codex), старая копия побеждает в registry, `homesKnown` всегда `true`, имя переменной с регистром,
  без realpath, регистр на macOS, копии не пропускаются, папка без слежения не перечитывается, отказ одной папки
  останавливает все слежения, Orchestrator стирает id при неполном списке, Masking чистит при неполном списке.

**Shortcut-ы.** Registry следит за папками списка на момент старта слежения (`shortcut:` в
`src/main/claude-home/registry.ts`). История Codex читает thread-ы через один app-server env агента; список решает только
присутствие Codex. Первое чтение списка ждёт снятия env login shell (timeout 10 s).
