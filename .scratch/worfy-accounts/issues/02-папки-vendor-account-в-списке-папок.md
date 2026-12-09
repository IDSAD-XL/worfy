# 02: Папки Vendor account в списке папок Machine — все читатели видят папку каждого аккаунта

Type: task
Status: done 2026-12-09T04:16Z
PR: #2819
Branch: worfy-accounts/02
Blocked by: —
Source: [spec.md](../spec.md), «Ticket-ы», 2; «Решения советника без владельца», 2; «Решения по реализации»
(«Чтение папок»); «Решения по test-ам», Seam 2; истории 15 и 36; «Волны», Wave 1; критик, возражения 1 и 2;
[заметка про баг](../../../docs/product/project-accounts/для-orchestrator-а-claude-config-dir.md), «Связь с Epic-ом»

Кто: агент. Глубина review — `high`. Платформенный: ждёт Windows verdict.

## Что происходит

- После `worfy-polish/234` один модуль отдаёт список папок Claude Code и Codex на Machine: `~/.claude` и папка из
  `CLAUDE_CONFIG_DIR` env агента; `~/.codex` и `CODEX_HOME`. Все читатели — Canvas, поиск, Subagent-ы, правило Resume,
  Orchestrator, continuity, Bindings, pulse, Autopilot, выход, архив, ledger, Changes, Flight Recorder, Work track, usage
  index, очистка Masking — идут через него.
- Vendor account (Ticket 03) — вход со своей папкой. Пока папок аккаунтов в списке нет, Session в такой папке для
  worfy не существует, а Orchestrator и Masking теряют её историю (пункты 1–3 бага).
- Ticket 08 (Session идёт в папке аккаунта) ждёт этот Ticket: ни одна Session не уходит в папку аккаунта, пока
  читатели не видят все папки.

## Что строить

1. Модуль списка папок добавляет папку каждого Vendor account Machine (Claude Code и Codex) — путь той же строкой, как
   записан у аккаунта. Источник списка аккаунтов — хранилище Ticket-а 03; пока Ticket 03 не влит, модуль принимает
   список аккаунтов входом и test подаёт его сам.
2. Per-Project виды фильтруют по Project-у, как сейчас. Session из папки другого аккаунта видна с меткой своего
   аккаунта: модуль отдаёт с каждой папкой id аккаунта (первый аккаунт — без id).
3. Второго прохода по читателям нет: они уже идут через модуль (`worfy-polish/234`). Если какой-то читатель всё же
   собирает путь сам — перевести его на модуль и назвать в «Итог».
4. ADR: Amendment не нужен — ADR `worfy-polish/234` уже говорит, что `~/.claude` и `~/.codex` значат каждую папку
   списка.

## Где в коде

- модуль списка папок из `worfy-polish/234` (рядом с `src/main/storage/paths.ts`; файл назовёт тот PR)
- `src/main/vendors/codex/account.ts` — `codexHomeOf()` (`:79`)
- `src/main/claude-home/` — метка аккаунта у Session из чужой папки
- `src/shared/ipc/claude-home.ts` — поле аккаунта у Session, если виду оно нужно
- `test/contract/claude-home-fixture.ts` — две fixture-папки
- `test/contract/claude-home-*.test.ts`, `test/contract/app-orchestrators*.test.ts`,
  `test/contract/app-registry-masking.test.ts` — новые случаи рядом с существующими

## Test-ы

- Contract (Seam 2) с двумя fixture-папками: Canvas, правило Resume, Orchestrator, continuity и очистка Masking находят
  transcript и живой процесс в папке аккаунта; Session из чужой папки видна с меткой.
- Fixture-ы — только с вымышленными аккаунтами домена `example.com`.
- Брифу — все unit и contract test-ы модулей, которые Ticket трогает.

## Готово, когда

- [ ] Contract test с двумя fixture-папками: transcript и живой процесс в папке аккаунта найдены Canvas, правилом Resume,
      Orchestrator-ом, continuity и очисткой Masking.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/vendor-account-homes.test.ts test/unit/vendor-homes.test.ts` exit 0 · mac - · deb26a87245c7027b6d4037edd65be5857f65c45
  - evidence: review pass · PR #2819 · - - · 8009ac37ac2eab53eae0455a8b22470479326d88
- [ ] Session из папки другого аккаунта видна с меткой аккаунта.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/vendor-account-homes.test.ts` exit 0 (Canvas and Resume cases: account id on the Session) · mac - · deb26a87245c7027b6d4037edd65be5857f65c45
  - evidence: review pass · PR #2819 · - - · 8009ac37ac2eab53eae0455a8b22470479326d88
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/48220138399/job/148040565010 · ci - · 8009ac37ac2eab53eae0455a8b22470479326d88

## Итог

- **Модуль списка папок** — `src/main/storage/vendor-homes.ts`. После `~/.claude` и `CLAUDE_CONFIG_DIR` env агента в
  список Claude Code идёт папка каждого Vendor account Claude Code; после `~/.codex` и `CODEX_HOME` — папка каждого
  аккаунта Codex. Путь — той же строкой, как записан у аккаунта. Папка, которая уже есть в списке (в другом написании,
  через ссылку, на macOS и Windows в другом регистре), не повторяется: она остаётся в прежнем написании и получает id
  аккаунта. Источник — хранилище Ticket-а 03 (`vendorAccountStore().list()`), читается при каждом запросе списка; в
  чистых функциях `claudeHomeFoldersOf` / `codexHomeFoldersOf` аккаунты — вход `accounts`, его подают unit test-ы.
- **Id аккаунта у папки** — `claudeHomeFolders()` и `codexHomeFolders()` отдают `{ folder, account }`; у папок первого
  аккаунта (`~/.claude`, папка из env) `account: null`. `claudeHomes()` и `codexHomes()` отдают те же папки без id, так
  что все читатели `worfy-polish/234` получили папки аккаунтов без правки.
- **Метка у Session** — `ClaudeHomeRegistry` (`src/main/claude-home/registry.ts`) принимает в `homes` и пары
  `{ folder, account }`; живая и прошлая Session из папки аккаунта получает поле `account` с его id. Поле есть в
  `liveSessionSchema` и `historySessionSchema` (`src/shared/ipc/claude-home.ts`), так что оно доходит до окна; метку по
  id покажет интерфейс Ticket-а 11. Пары читают registry канала `claudeHome` (`src/main/ipc/claude-home.ts`) и
  registry правила Resume (`src/main/agent/app-node-sessions.ts`).
- **Читатели, которые собирали путь сами** — не найдены: guard test `test/unit/vendor-homes-readers.test.ts` зелёный. В его
  список мест, где `codexHomeOf()` остаётся, добавлен `src/main/ipc/vendors.ts` (Ticket 04: папка первого аккаунта Codex
  для Copy settings) — без этого guard test был красным уже на `main`.
- **Test-ы** — `test/contract/vendor-account-homes.test.ts`: две fixture-папки (`~/.claude` test-а и папка аккаунта
  «Work» с вымышленным входом `example.com`), env агента без `CLAUDE_CONFIG_DIR`; Canvas, правило Resume, Orchestrator,
  continuation после рестарта и очистка Masking находят transcript и живой процесс в папке аккаунта, Session оттуда
  несёт id аккаунта. Unit — `test/unit/vendor-homes.test.ts` (порядок, id, одна папка один раз, Windows, test run).
- **Не сделано здесь.** Codex-thread-ы из папки аккаунта Codex на Canvas не видны: историю Codex отдаёт один app-server с
  env самого worfy. Это задача запуска в папке аккаунта (Ticket 08). Слежение registry видит папки, бывшие в списке на
  старте слежения (`shortcut:` в `registry.ts`); кнопка Add account скрыта до Ticket-а 08, так что пока аккаунт во время
  работы не добавить.
- ADR: Amendment не нужен — ADR-0124, пункт 8, уже говорит, что папки Vendor account добавляются в этот модуль.
