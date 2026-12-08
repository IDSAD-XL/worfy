# 234 — worfy не видит Session-ы, когда `CLAUDE_CONFIG_DIR` задан в shell: один модуль отдаёт список папок Claude Code и Codex

Type: bug
Status: open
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
- [ ] Один модуль отдаёт список папок Claude Code и Codex; `grep -rn 'claudeHome(' src/main` оставляет только места с
      причиной в «Итог».
- [ ] Contract test: Canvas, поиск и правило Resume видят Session и живой процесс из папки `CLAUDE_CONFIG_DIR`.
- [ ] Новый ADR «папки Claude Code и Codex на Machine — список из одного модуля» влит; ADR-0002, 0031, 0035 и 0092 не
      правлены.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
