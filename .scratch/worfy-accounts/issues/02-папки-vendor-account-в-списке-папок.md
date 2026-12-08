# 02: Папки Vendor account в списке папок Machine — все читатели видят папку каждого аккаунта

Type: task
Status: blocked 2026-12-08T21:09Z
Blocked reason: ждёт merge worfy-polish/234 (один модуль отдаёт список папок Claude Code и Codex, все читатели через него); когда влит — снять blocked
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
- [ ] Session из папки другого аккаунта видна с меткой аккаунта.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
