# 04: Settings → Vendors — список аккаунтов, Terminal входа, «Copy settings»; Add account скрыт

Type: task
Status: done 2026-12-09T03:01Z
PR: #2814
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/vendor-account-folders.test.ts test/contract/vendors-accounts-ipc.test.ts` exit 0 · mac - · 26649ed29d43f532c5fe6de77b1c4a018ab08ed3
  - evidence: review pass · PR #2814 · - - · dff84bb91600a10bbd5b8a743bb4bbf23532e336
- [ ] e2e test: Settings → Vendors, Terminal входа, подтверждение email и организации (fake `accountInfo()`).
  - evidence: review pass · PR #2814 · - - · dff84bb91600a10bbd5b8a743bb4bbf23532e336
- [ ] Кнопки Add account в интерфейсе нет до Ticket-а 08.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/settings-vendor-accounts.test.tsx test/unit/settings-vendors.test.tsx` exit 0 · mac - · 26649ed29d43f532c5fe6de77b1c4a018ab08ed3
  - evidence: review pass · PR #2814 · - - · dff84bb91600a10bbd5b8a743bb4bbf23532e336
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/48210106334/job/148006556342 · ci - · dff84bb91600a10bbd5b8a743bb4bbf23532e336

## Итог

- **Settings → Vendors** (`src/renderer/settings/VendorsSection.tsx`): у Vendor-а с двумя аккаунтами и больше вместо
  прежней строки — список: метка, подтверждённый вход «email · организация», состояние входа папки сейчас
  («Signed in · план», «Not signed in», «Signed in as another account: …»), кнопки Sign in again, Rename и — кроме
  первого аккаунта — Remove. С одним аккаунтом вид прежний (решение владельца 5). Если в папке есть вход, а
  подтверждённого нет, в строке — «Work: email · организация» и Confirm.
- **Add account** (`AddAccountFlow` в том же файле): метка → метка первого аккаунта (по умолчанию «Default», пока у
  него метки нет) → «New folder» (`~/.claude-<метка>`, `~/.codex-<метка>`, путь показывает main) с галочкой
  «Copy settings from "<метка первого>"», включённой по умолчанию, или «Use existing folder» → «Open the Terminal» →
  «Check» → «Work: email · организация» → Confirm. Кнопки нет (решение советника 10): поток открывает только хук
  `__worfyAddAccount`, который задаёт test; приложение его не задаёт.
- **Папка нового аккаунта** — `src/main/vendors/account-folders.ts`. «Copy settings» один раз копирует у Claude Code
  CLAUDE.md, `settings.json` без `statusLine`, ключей MCP (`mcpServers`, `enabledMcpjsonServers`,
  `disabledMcpjsonServers`, `enableAllProjectMcpServers`) и ключей входа (`forceLoginMethod`, `forceLoginOrgUUID`,
  `apiKeyHelper`, `awsAuthRefresh`, `awsCredentialExport`), а из его `env` — без токенов входа и переменных папки
  (`ENV_LEFT_BEHIND`: `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `CLAUDE_CODE_OAUTH_TOKEN`, `CLAUDE_CONFIG_DIR`,
  `CODEX_HOME` и другие; пустой `env` не пишется), skills, agents, commands, plugins; у Codex — AGENTS.md, prompts,
  skills (`config.toml` с MCP-серверами не копируется). Копия асинхронная (`fs/promises`). Новая папка Codex сразу
  получает `config.toml` с одной строкой `mcp_oauth_credentials_store = "file"`. Папка, которая уже есть, при New
  folder — отказ; в подключённую папку ничего не пишется. Аккаунт, который нельзя добавить (метка занята, нет метки
  первого), проверяется до создания папки (`VendorAccountStore.check`), поэтому папка не остаётся. Если копия упала,
  `vendors.addAccount` удаляет только папку, созданную этим же вызовом, аккаунт не добавляет и отвечает ошибкой с кодом
  (`Copy settings failed (EACCES): …`) без пути: повтор с той же меткой проходит.
- **Rename и Remove** — `VendorAccountStore.rename` и `remove` (`src/main/vendors/accounts-store.ts`). Remove папку не
  удаляет; первый аккаунт удалить нельзя. Если аккаунтом пользуются Project-ы, `vendors.removeAccount` без
  `confirmed` их называет и ничего не удаляет. Поле аккаунта у Project-а заводит Ticket 05: до него зависимость
  `projectsUsing` по умолчанию отвечает «никто».
- **Terminal входа** — канал `vendors.openSignInTerminal` открывает Terminal Node на Canvas активного Project-а
  (`src/renderer/settings/sign-in-terminal.ts`, по образцу `gh auth login` First run); main вписывает `claude` (Codex —
  `codex login`), а shell получает `CLAUDE_CONFIG_DIR` или `CODEX_HOME` папки аккаунта (`OpenRequest.env` в
  `src/main/terminal/pty.ts`, общий открыватель `terminalNodeOpener` в `src/main/ipc/terminal.ts`). Та же переменная
  набирается перед командой (`commandWithVariables`): `CLAUDE_CONFIG_DIR='<папка>' claude` в zsh, bash, sh, fish и Git
  Bash, `$env:CODEX_HOME = '<папка>'; codex login` в PowerShell, — поэтому `.zshrc`, который сам задаёт
  `CLAUDE_CONFIG_DIR`, не побеждает папку аккаунта. У первого аккаунта переменной нет. Когда shell Terminal-а входа
  закончился, его Node уходит с Canvas.
- **Кто вошёл в папку** — `src/main/vendors/account-sign-in.ts`: `accountInfo()` процесса Claude Code с
  `CLAUDE_CONFIG_DIR` аккаунта (запуск Agent SDK — в драйвере Claude, `src/main/vendors/claude/account-folder.ts`), без сообщений (под `WORFY_AGENT=fake` отвечает fake агент), у Codex — `account/read`
  app-server-а с `CODEX_HOME`. Ничего не хранится, пока человек не нажал Confirm (`vendors.confirmSignIn`).
- Все новые каналы — `local` (ADR-0111, п. 8; ADR-0066): Linked machine не добавляет, не удаляет аккаунт и не входит в
  него.
- Feature page `docs/features/vendors.md` дополнен абзацем о Vendor account; перевод `docs/features/ru/vendors.md` не
  правился (правило `docs/features/README.md`: PR с поведением правит только английскую страницу).
- e2e `test/e2e/vendor-accounts.spec.ts` (Seam 4) написан для CI и локально не запускался: подставной `claude` первым в
  PATH login shell-а spec-а, fake `accountInfo()` — скрипт `test/fixtures/agent-scripts/account-work.jsonl`.
