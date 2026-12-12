# Для Orchestrator-а: worfy не видит Session-ы, когда `CLAUDE_CONFIG_DIR` задан в shell

Решение владельца 2026-12-08, тема `project-accounts`, Q12: «7-12 да» — отдельный Ticket сейчас, не дожидаясь Epic-а
`worfy-accounts`; сначала воспроизвести test-ом. Это же основа Epic-а: читатели worfy должны знать каждую папку
Claude Code раньше, чем первая Session уйдёт в папку аккаунта. Источник —
[заметка темы](research-где-worfy-считает-папку-claude-одной.md). Ссылки — на main `3efd012f3`, перечитаны в Product
Session.

## Что не так

Вывод по коду, запуском не проверен. Сообщество держит второй аккаунт Claude Code через `CLAUDE_CONFIG_DIR` в профиле
shell. Тогда:

- Session-ы worfy получают env login shell (`$SHELL -ilc`, `src/main/agent/env.ts:6`, `:103`, `:156`; убираются только
  `ANTHROPIC_API_KEY` и `ANTHROPIC_AUTH_TOKEN`), то есть и `CLAUDE_CONFIG_DIR`. Claude Code пишет transcript-ы и
  `sessions/<pid>.json` в ту папку.
- Читатели worfy идут через `claudeHome()` (`src/main/storage/paths.ts:58`): всегда `~/.claude`, подменяет её только
  тестовая `WORFY_CLAUDE_HOME`. Соседняя `claudeConfigDir()` (`:69`) `CLAUDE_CONFIG_DIR` читает, но ею пользуются только
  Claude memory и инструкции Project-а.

Что из этого следует:

1. Orchestrator после рестарта не находит свой transcript и стирает сохранённый id Session
   (`src/main/agent/orchestrator.ts:740-744` → `forgetSession`).
2. Masking удаляет таблицы подстановок Session-ов, у которых не нашлась история: `pruneMaskingTables`
   (`src/main/agent/app-registry.ts:97-98`) проверяет историю в `claudeHome()`, `pruneWithoutHistory`
   (`src/main/masking/store.ts:130-148`) удаляет таблицу.
3. Правило Resume не видит живой процесс: `ClaudeHomeRegistry({ home: claudeHome() })`
   (`src/main/agent/resume.ts:7`); worfy может запустить второй процесс на тот же transcript.
4. Session-ы из этой папки не появляются на Canvas и в поиске.

## Что нужно

- Сначала test, который воспроизводит пункты 1–3 с fixture-папкой в `CLAUDE_CONFIG_DIR` env агента.
- Объём (решение владельца 2026-12-08, Q31: «все да», по возражению 2 критика
  [worfy-accounts-2026-12-08](../critic/worfy-accounts-2026-12-08.md)): один модуль отдаёт **список** папок Claude Code
  и Codex на Machine, все читатели идут через него. В списке пока две папки: `~/.claude` и папка из env агента
  (`CLAUDE_CONFIG_DIR` login shell), если она задана; для Codex — `~/.codex` и `CODEX_HOME`. Не «одна папка из env»:
  иначе Ticket 2 Epic-а `worfy-accounts` перепишет те же 60 файлов второй раз (`claudeHome(` — 117 вхождений в 60
  файлах `src/main` на `3efd012f3`).
- Читатели папки Claude Code берут её из того же env, что получают Session-ы (env агента), а не из env процесса worfy.
- Полный список читателей через `claudeHome()` — раздел 4 заметки: Canvas, поиск, Subagent-ы, правило Resume,
  Orchestrator, continuity, Bindings, pulse, Autopilot, выход, архив, ledger, Changes, Flight Recorder, Work track,
  usage index.

## Связь с Epic-ом `worfy-accounts`

Epic добавит в список папки Vendor account — по одной на аккаунт. Ticket 2 Epic-а стоит `Status: blocked` с
`Blocked reason:`, который называет номер этого Ticket-а, пока он не влит
([черновик Epic-а](drafts/worfy-accounts.md), раздел «Ticket-ы»).
