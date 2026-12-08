# 0124 — Папки Claude Code и Codex на Machine — список из одного модуля
Дата: 2026-12-08. Статус: принят.

Ticket [`worfy-polish/234`](../../.scratch/worfy-polish/issues/234-claude-config-dir-в-shell-список-папок-claude-code-и-codex.md);
заметка [для Orchestrator-а](../product/project-accounts/для-orchestrator-а-claude-config-dir.md); решения владельца
2026-12-08 (Q12 и Q31); возражение 2 критика
[`worfy-accounts-2026-12-08`](../product/critic/worfy-accounts-2026-12-08.md), принятое владельцем.

**Контекст.**

- Session-ы, которые запускает worfy, получают env login shell (`src/main/agent/env.ts`, `agentEnv()`). Когда в
  профиле shell задан `CLAUDE_CONFIG_DIR`, Claude Code пишет transcript-ы и `sessions/<pid>.json` в эту папку; Codex
  пишет rollout-ы в `CODEX_HOME`.
- Читатели worfy собирали путь сами: `claudeHome()` (`src/main/storage/paths.ts`) — всегда `~/.claude`, а
  `codexHomeOf()` (`src/main/vendors/codex/account.ts`) — `CODEX_HOME` процесса worfy. Процесс worfy, запущенный из
  Finder, этих переменных не видит. Поэтому Orchestrator после рестарта забывал свою Session, очистка Masking удаляла
  таблицы Session-ов второго аккаунта, правило Resume не видело живой процесс, а Canvas и поиск — Session-ы этой папки.
- Epic `worfy-accounts` добавит папку каждого Vendor account. Если читатели переходят на «одну папку из env», Epic
  второй раз правит те же 60 файлов `src/main` (возражение 2 критика).

**Решение.**

1. Модуль `src/main/storage/vendor-homes.ts` отдаёт список папок Claude Code и Codex на Machine:
   - Claude Code — `~/.claude` и `CLAUDE_CONFIG_DIR` env агента, если он задан;
   - Codex — `~/.codex` и `CODEX_HOME` env агента, если он задан.
   Env агента — тот же, что получают Session-ы (`agentEnv()`), а не env процесса worfy.
2. Путь из env остаётся той же строкой, как его дал env: запись входа в Keychain зависит от написания пути. Папка из
   env, которая указывает на ту же папку, что и `~/.claude` (или `~/.codex`), в другом написании — со separator-ом на
   конце, с `..`, через ссылку (сравнение по realpath, когда папка есть), на macOS и Windows в другом регистре, на
   Windows с обратными косыми, — входит в список один раз. На Windows имя переменной читается без учёта регистра, как в
   `src/main/agent/env.ts` (`getVar`).
3. Session, чей transcript лежит в двух папках списка (одну скопировали в другую), читается один раз — из самого нового
   файла: так её показывает registry Claude home, так её считают Work track и проход по другим Project-ам ledger-а.
4. Пока env агента — запасной (login shell не ответил, `from: 'fallback'` в `src/main/agent/env.ts`), в нём нет
   `CLAUDE_CONFIG_DIR` и `CODEX_HOME`, и список может быть неполным (`homesKnown()` отвечает `false`). Тогда необратимых
   выводов из «transcript-а нигде нет» не делается: очистка Masking не удаляет ни одной таблицы, Orchestrator не стирает
   id своей сохранённой Session.
5. Каждый читатель transcript-ов, живых процессов и истории Session спрашивает модуль и читает каждую папку списка:
   Canvas, поиск, Subagent-ы, правило Resume, Orchestrator, continuity, Bindings, pulse, Autopilot, выход, архив,
   ledger, Changes, Flight Recorder, Work track, индекс usage, очистка Masking, присутствие Codex. Unit test
   `test/unit/vendor-homes-readers.test.ts` держит список файлов, где `claudeHome()` и `codexHomeOf()` остались, с
   причиной у каждого: одна папка по смыслу — найти Harness, его Profile и Gate (ADR-0040), ставить Harness, читать
   настройки аккаунта Claude Code или Codex (это Epic `worfy-accounts`).
6. Test и e2e задают `WORFY_CLAUDE_HOME`: тогда список Claude Code — только эта папка, список Codex — `CODEX_HOME`
   процесса worfy (иначе `~/.codex`), как до этого ADR, и login shell не спрашивается. Папка из shell разработчика в test
   не попадает.
7. Модуль только читает (ADR-0005): ни одна папка не создаётся, не пишется и не удаляется.
8. Epic `worfy-accounts` добавляет папку каждого Vendor account в этот же список, в этом модуле и больше нигде.

**Что меняется в прежних ADR.** `~/.claude` и `~/.codex` как место transcript-ов и живых процессов значат каждую папку
списка из пункта 1. Так читаются ADR-0002 (transcript-ы как источник правды), ADR-0031 (`~/.claude/sessions/`),
ADR-0035 (`~/.claude/projects/*/<sessionId>/workflows/`) и ADR-0092 (`~/.claude/projects`). Этот ADR стоит вместо
Amendment-ов к ним; их файлы не правятся.

**Последствия.**

- Первое чтение списка Session-ов Canvas, ledger-а и индекса usage ждёт снятия env login shell (`agentEnv()`, timeout
  10 s, обычно быстро; результат кэширован на весь запуск).
- Registry Claude home следит за папками, которые были в списке на старте слежения; новая папка попадёт в слежение со
  следующим. Отметка `shortcut:` в `src/main/claude-home/registry.ts` — переделать, когда Vendor account-ы Epic-а
  `worfy-accounts` смогут менять список, пока worfy работает.
- История Codex читает thread-ы через один app-server env агента; список папок решает только, есть ли Codex на Machine.
- Индекс usage следит за `projects/` каждой папки отдельно: папка без `projects/` (или чьё слежение не запустилось)
  перечитывается на каждом вопросе, а слежение остальных продолжает работать.
- При запасном env Orchestrator пробует resume сохранённой Session. Claude Code получает тот же запасной env и может
  отказать в resume; тогда Orchestrator начинает новую Session, как при любом отказе (`startOver` в
  `src/main/agent/orchestrator.ts`).

## Considered Options

- **Список папок из одного модуля** (выбрано). Один проход по читателям; Epic `worfy-accounts` дописывает папки в одном
  месте.
- **Одна папка из env агента вместо `~/.claude`.** Отвергнуто возражением 2 критика: Session-ы, которые идут без
  `CLAUDE_CONFIG_DIR` (запущенные вне shell, первый аккаунт), пропали бы, а Epic `worfy-accounts` второй раз правил бы те
  же 60 файлов.
- **`CLAUDE_CONFIG_DIR` env процесса worfy.** Отвергнуто: приложение, запущенное из Finder, получает env launchd, где
  этой переменной нет; Session-ы же получают env login shell.
- **Amendment-ы к ADR-0002, 0031, 0035 и 0092.** Отвергнуто: одно решение в четырёх местах; Ticket запрещает их править.
