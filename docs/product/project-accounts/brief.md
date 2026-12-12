# Бриф Orchestrator-а: несколько аккаунтов Claude, аккаунт на Project

Копия брифа, который Orchestrator передал Product Session 2026-12-08 (оригинал — вне репозитория). Решение владельца
2026-12-08: «отдаём Product Session». Утверждения брифа — то, что собрал Orchestrator; Ticket-ы 01–03 карты их
проверяют.

## Запрос

Пользователь залогинен сразу в несколько аккаунтов Claude (личный, рабочий Team/Enterprise и т. п.) и привязывает
аккаунт к Project-у: каждая Session, Orchestrator, Autopilot и терминал Project-а идут через его аккаунт. Личные
промпты не попадают в организацию рабочего аккаунта, и наоборот.

## Почему сейчас

- Claude Code 2.1.339 (2026-12-07): перед продолжением разговора под другим аккаунтом или организацией, чем при его
  начале, терминал спрашивает «This session belongs to another account» (выйти, сменить вход, продолжить в копии,
  «don't ask again»); `CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG=1` выключает диалог. Что при этом делает `-p`, `--resume` и
  Agent SDK — в changelog не сказано.
- 2.1.337: ← и `/background` отказывают сессии на `CLAUDE_CODE_OAUTH_TOKEN` из shell или когда сохранённый вход
  принадлежит другой организации.
- worfy собран на Agent SDK 0.3.332 (Claude Code 2.1.332) — пока не затронут, но следующий bump SDK это принесёт.
  worfy продолжает Session через `resume` (Session на Canvas, Orchestrator, Autopilot после рестарта:
  `src/main/agent/session.ts`, `src/main/agent/orchestrator.ts`, `src/main/autopilot/run.ts`) и не помнит, под каким
  аккаунтом Session начата. Аккаунт читается только в первом запуске (`accountInfo()`: email, subscriptionType —
  `src/main/vendors/claude/account.ts`, ADR-0009).
- Тестер увидел этот диалог: личная сессия чуть не продолжилась под рабочим аккаунтом Team.

## Способы (собраны Orchestrator-ом, проверить)

1. **`CLAUDE_CONFIG_DIR` на аккаунт — рекомендация Orchestrator-а.** Своя папка = свой вход, настройки, история. На
   macOS Keychain-запись `Claude Code-credentials` получает суффикс-хэш пути папки (по сторонним источникам — с
   2.1.144), поэтому входы не перетирают друг друга. Обычный вход с обновлением, все возможности, `accountInfo()` по
   каждому аккаунту. Сообщество делает так alias-ами (`claude-work`) и самодельными переключателями.
2. `claude setup-token` + `CLAUDE_CODE_OAUTH_TOKEN` на процесс: token на год, только inference (без Remote Control);
   сообщения о 401 и недоступных моделях (не официально); отказы 2.1.337. Как основной путь — нет.
3. API key на Project — нет: правило владельца «API keys never» (multi-vendor Q1–Q8).

Codex — тот же образец через `CODEX_HOME` на аккаунт (multi-vendor: вход ChatGPT, без API key).

## Что в worfy считает, что `~/.claude` одна (надо учесть в spec)

- Транскрипты, usage, limits ledger, поиск по сессиям, Code stories читают `~/.claude/projects`;
  `src/main/agent/memory-guard.ts` уже учитывает `CLAUDE_CONFIG_DIR`, остальное — нет.
- Harness plugin ставится в папку Claude Code: installer, `machine-check`, auto-update — на каждую папку аккаунта.
- Hooks и скрипты Harness, которые пишут `~/.claude` жёстко, смешают аккаунты — найти и перевести на
  `CLAUDE_CONFIG_DIR`.
- Health check / auth-check (Epic worfy-auth-check) и первый запуск — по каждому аккаунту.
- limits-ledger и Eco — по аккаунту.
- Linked machine: чей аккаунт у Session, запущенной с другой Machine.

## Вопросы, которые spec должен решить с владельцем

- Где живут папки аккаунтов (папка данных worfy или `~/.claude-<имя>`), как их назвать и показать.
- Как пользователь входит: терминал worfy с нужным `CLAUDE_CONFIG_DIR`, вход делает сам (агенты и worfy не входят).
- Аккаунт по умолчанию для нового Project-а; что с Project-ами, у которых аккаунт не выбран (обычный `~/.claude`).
- Смена аккаунта Project-а: что с уже начатыми Session (не продолжать в другом аккаунте; копия или новая Session).
- Метка аккаунта в шапке Session / Project, в Needs you, в limits.
- Autopilot без человека: никогда не продолжать Session в другом аккаунте — остановить Ticket с причиной.
- Нужен ли `CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG` (Orchestrator: глобально не выключать — диалог защищает именно это).
- Windows: Credential Manager и `.credentials.json` — как ведут себя отдельные папки.

## Первый Ticket — spike (совместно с владельцем, два его аккаунта)

На SDK с Claude Code ≥ 2.1.339: (а) две папки `CLAUDE_CONFIG_DIR`, оба входа живут одновременно, на macOS и Windows;
(б) `resume` Session внутри своей папки работает; (в) `resume` Session аккаунта A при `CLAUDE_CONFIG_DIR` аккаунта B в
SDK — что происходит (зависание, ошибка, молча); (г) работает ли `CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG` в SDK; (д) Harness
plugin во второй папке. До итога spike SDK не обновлять.

## Источники

- Claude Code changelog: https://raw.githubusercontent.com/anthropics/claude-code/main/CHANGELOG.md (2.1.336–2.1.339)
- Claude Code docs, Team (setup-token): https://code.claude.com/docs/en/team
- https://dev.to/truongandev/claude-code-multiple-accounts-on-one-machine-2026-2497
- https://www.vincentschmalbach.com/how-to-use-multiple-claude-code-accounts-on-one-machine/
- https://docs.rs/crate/ccsw/0.1.0/source/README.md (Keychain на папку)
- https://dev.classmethod.jp/articles/claude-setup-token-scope-restriction/
- https://claudeissues.com/issue/84903-claude-code-oauth-token-from-claude-setup-token-returns-401-invalid-bearer-token

## Порядок

Product Session: тема → черновик spec → critic → вопросы владельцу → «сохрани» → Orchestrator переносит spec и
tickets. Личные данные (email-ы, названия организаций, имена других Project-ов) в spec и ticket-ы не попадают.
