# 04: Settings → Vendors — список аккаунтов, Terminal входа, «Copy settings»; Add account скрыт

Type: task
Status: claimed 2026-12-08T23:35Z
Branch: worfy-accounts/04
Blocked by: 03
Source: [spec.md](../spec.md), «Ticket-ы», 3b; «Решения владельца», 13, 19, 20; «Решения советника без владельца», 7, 8,
10; «Решения по реализации» («Интерфейс»); «Решения по test-ам», Seam 4; истории 4–7, 33, 34, 38, 39; «Волны», Wave 2;
критик, возражение 3

Кто: агент. Глубина review — `medium`.

## Что происходит

- Settings → Vendors показывает один вход на Vendor-а (`src/renderer/settings/VendorsSection.tsx`). Каналы
  `vendors.*` — `local` (`src/shared/ipc/vendors.ts:5`): Linked machine видит вход своей Machine.
- First run уже вписывает команду в Terminal Node (`gh auth login`, `src/main/first-run/actions.ts`) — тот же путь
  подходит для входа в аккаунт.
- Модель и хранилище Vendor account — Ticket 03.

## Что строить

1. **Settings → Vendors**: у Vendor-а список аккаунтов — метка, email, организация, план, состояние входа; Sign in
   again, Rename, Remove. С одним аккаунтом вид не меняется (решение владельца 5).
2. **Add account** (поток готов, кнопка скрыта до Ticket-а 08 — решение советника 10): метка → «New folder»
   (`~/.claude-<метка>`, `~/.codex-<метка>`) или «Use existing folder» → Terminal Node с переменной папки
   (`CLAUDE_CONFIG_DIR` или `CODEX_HOME`), куда worfy вписывает команду входа → после входа worfy показывает email и
   организацию, человек подтверждает «Work: email · организация». При втором аккаунте — просьба назвать первый.
3. **«Copy settings from "<метка первого>"»** — галочка включена по умолчанию (решение владельца 19): CLAUDE.md,
   settings без status line, skills, agents, commands, plugins — один раз, без синхронизации. Не копируются: MCP-серверы,
   вход, transcript-ы, история, memory.
4. **Codex**: в папку, которую создаёт worfy, сразу пишется `mcp_oauth_credentials_store = "file"` (решение владельца 20).
5. **Remove** папку не удаляет; если аккаунтом пользуются Project-ы, называет их и спрашивает подтверждение.
   `setup-token` не поддерживается.
6. **Linked machine**: добавить, удалить аккаунт и войти можно только на самой Machine — каналы `local`.
7. ADR: Amendment не нужен. Читать ADR-0111, п. 8 (каналы `local`) и ADR-0066 (уровни Linked machine).

## Где в коде

- `src/renderer/settings/VendorsSection.tsx` — список аккаунтов, Rename, Remove, поток Add account
- `src/shared/ipc/vendors.ts`, `src/main/ipc/vendors.ts` — каналы `local`
- `src/main/vendors/` — копия настроек, создание папки, запись `mcp_oauth_credentials_store` (имена файлов —
  предложение агента)
- `src/main/first-run/actions.ts` — образец команды в Terminal Node (только чтение, если не нужен общий помощник)
- `src/main/terminal/pty.ts`, `src/main/ipc/terminal.ts` — переменная папки в env Terminal-а входа
- `test/unit/` — вид Settings → Vendors; `test/contract/` — копия настроек и папка Codex
- `test/e2e/` — Settings → Vendors до Terminal-а входа (имя файла — предложение агента)

## Test-ы

- Contract: «Copy settings» копирует CLAUDE.md, settings без status line, skills, agents, commands, plugins и не трогает
  MCP-серверы, вход, transcript-ы, memory; новая папка Codex получает `mcp_oauth_credentials_store = "file"`; Remove не
  удаляет папку.
- e2e (Seam 4): Settings → Vendors до Terminal-а входа с fake ответом `accountInfo()`; кнопка Add account скрыта, поток
  открывается из test-а.
- Fixture-ы — только с вымышленными аккаунтами домена `example.com`.
- Брифу — все unit и contract test-ы модулей, которые Ticket трогает.

## Готово, когда

- [ ] Contract test «Copy settings»: копирует названное, MCP-серверы и историю не трогает; папка Codex с
      `mcp_oauth_credentials_store = "file"`.
- [ ] e2e test: Settings → Vendors, Terminal входа, подтверждение email и организации (fake `accountInfo()`).
- [ ] Кнопки Add account в интерфейсе нет до Ticket-а 08.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
