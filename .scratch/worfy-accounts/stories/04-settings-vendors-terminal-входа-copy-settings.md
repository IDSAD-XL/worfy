# Code story — worfy-accounts 04: Settings → Vendors — список аккаунтов, Terminal входа, «Copy settings»; Add account скрыт

Kind: pr · Epic: worfy-accounts · Ticket: 04 · PR: - · Language: ru

## 1. Что было не так

После Ticket-а 03 у Machine есть список Vendor account (`vendor-accounts.json`), но Settings → Vendors показывает
один вход на Vendor-а, и ни один канал не добавляет, не переименовывает и не удаляет аккаунт. Нет папки нового
аккаунта, нет «Copy settings», нет Terminal-а, в котором человек входит в аккаунт своей папкой.

- Требование: [Что строить](../issues/04-settings-vendors-terminal-входа-copy-settings.md#что-строить)

## 2. Add account: сначала проверка, потом папка

Code: `src/main/ipc/vendors.ts:157-173` · key lines: 159, 162, 166, 169, 170, 172

```ts
    defineHandler(vendorsAddAccount, async ({ vendor, label, firstLabel, folder: choice, copySettings }) => {
      const store = accountStore()
      const folder = choice.kind === 'new' ? newAccountFolder(vendor, label, folders.home()) : choice.path
      const input = { vendor, label, folder, ...(firstLabel === undefined ? {} : { firstLabel }) }
      // Asked before any folder is made: an account that cannot be added leaves nothing behind.
      store.check(input)
      let copied: string[] = []
      if (choice.kind === 'existing') {
        // Connected as it is: nothing is written in a folder the person already has.
        if (!(await stat(choice.path).catch(() => null))?.isDirectory()) throw new Error('there is no folder there: choose New folder, or a folder that exists')
      } else {
        const from = copySettings ? await folders.first(vendor) : null
        createAccountFolder(vendor, folder)
        if (from !== null) copied = copyAccountSettings(vendor, from, folder)
      }
      return { account: store.add(input), copied }
    }),
```

- Что делает: считает папку (New folder — `~/.claude-<метка>` или `~/.codex-<метка>` в домашней папке, иначе путь
  человека той же строкой), прогоняет правила Ticket-а 03 без записи (`check`), и только потом создаёт папку и копирует
  настройки первого аккаунта. В подключённую папку ничего не пишется.
- Почему здесь: Ticket называет `src/main/ipc/vendors.ts` среди своих файлов; папки — решение владельца 12 («новые —
  `~/.claude-<метка>`, `~/.codex-<метка>`, … можно подключить папку, заведённую человеком»).
- Без него: занятая метка или второй аккаунт без метки первого оставляли бы на диске пустую папку
  `~/.claude-<метка>`, а следующий New folder с той же меткой получал бы отказ «папка уже есть».
- Требование: [Что строить, п. 2](../issues/04-settings-vendors-terminal-входа-copy-settings.md#что-строить)
- Риски и пробелы test-ов: если копия упадёт на середине (нет прав, диск полон), папка останется без аккаунта в
  списке — test-а на это нет. Папка первого аккаунта Claude Code — `CLAUDE_CONFIG_DIR` env агента или `~/.claude`; в
  test-ах она — временная папка.

## 3. Что копирует «Copy settings»

Code: `src/main/vendors/account-folders.ts:61-72` · key lines: 62, 63, 67, 68

```ts
export const SETTINGS_LEFT_BEHIND = [
  'statusLine',
  'mcpServers',
  'enabledMcpjsonServers',
  'disabledMcpjsonServers',
  'enableAllProjectMcpServers',
  'forceLoginMethod',
  'forceLoginOrgUUID',
  'apiKeyHelper',
  'awsAuthRefresh',
  'awsCredentialExport',
] as const
```

- Что делает: ключи `settings.json`, которые не уходят в новую папку: status line, серверы MCP и их переключатели,
  способы входа. Остальное `settings.json` копируется; рядом копируются CLAUDE.md, skills, agents, commands, plugins
  (у Codex — AGENTS.md, prompts, skills). Вход (`.credentials.json`, `auth.json`), `.claude.json`, transcript-ы,
  история и memory не копируются вовсе: их нет в списке `COPIED_SETTINGS`.
- Почему здесь: решение владельца 19 — «CLAUDE.md, settings без status line, skills, agents, commands, plugins …
  MCP-серверы не копируются … Никогда не копируются: вход, transcript-ы, история, memory». Почему status line не
  копируется — spec, раздел Limits: команда status line в `settings.json` каждой папки называет аккаунт.
- Без него: новая папка унесла бы `forceLoginOrgUUID` первой организации (вход во вторую был бы невозможен), чужие
  серверы MCP и status line, который пишет Limits не того аккаунта.
- Требование: [Test-ы](../issues/04-settings-vendors-terminal-входа-copy-settings.md#test-ы)
- Риски и пробелы test-ов: список ключей входа составлен по известным ключам Claude Code; новый ключ входа в будущей
  версии скопируется. Для Codex `config.toml` не копируется целиком (TOML без библиотеки не очистить от
  `[mcp_servers]`) — модель и прочие настройки Codex человек задаёт заново; это решение агента, в spec-е не записано.

## 4. Новая папка Codex: вход в MCP — файлом этой папки

Code: `src/main/vendors/account-folders.ts:45-49` · key lines: 46, 48

```ts
export function createAccountFolder(vendor: VendorId, folder: string): void {
  if (existsSync(folder)) throw new Error('the folder is already there: choose Use existing folder')
  mkdirSync(folder, { recursive: true })
  if (vendor === 'codex') writeFileSync(join(folder, 'config.toml'), `${CODEX_MCP_OAUTH_FILE_STORE}\n`, { flag: 'wx' })
}
```

- Что делает: создаёт папку только там, где ничего нет; в папке Codex сразу пишет `config.toml` из одной строки
  `mcp_oauth_credentials_store = "file"`.
- Почему здесь: решение владельца 20 — «в папках, которые создаёт worfy, `mcp_oauth_credentials_store = "file"`»;
  факт spec-а: у Codex OAuth-вход в MCP на macOS общий для всех папок `CODEX_HOME`.
- Без него: вход в рабочий MCP-сервер под одним аккаунтом Codex был бы виден Session-ам другого аккаунта.
- Требование: [Что строить, п. 4](../issues/04-settings-vendors-terminal-входа-copy-settings.md#что-строить)
- Риски и пробелы test-ов: что Codex читает эту строку именно так, проверено только записью файла, не запуском Codex.

## 5. Remove: папка остаётся, Project-ы называются

Code: `src/main/ipc/vendors.ts:175-182` · key lines: 178, 179, 180

```ts
    defineHandler(vendorsRemoveAccount, ({ accountId, confirmed }) => {
      const store = accountStore()
      accountOf(accountId)
      const projects = projectsUsing(accountId)
      if (projects.length > 0 && !confirmed) return { removed: false, projects }
      store.remove(accountId)
      return { removed: true, projects }
    }),
```

- Что делает: если аккаунтом пользуются Project-ы и человек ещё не подтвердил, ничего не удаляет и называет их;
  иначе убирает аккаунт из списка (`VendorAccountStore.remove`), не трогая папку. Первый аккаунт не удаляется.
- Почему здесь: решение владельца 13 — «Remove папку не удаляет»; п. 5 Ticket-а — «если аккаунтом пользуются
  Project-ы, называет их и спрашивает подтверждение».
- Без него: Remove оставил бы Project без аккаунта без вопроса.
- Требование: [Что строить, п. 5](../issues/04-settings-vendors-terminal-входа-copy-settings.md#что-строить)
- Риски и пробелы test-ов: поле аккаунта у Project-а заводит Ticket 05, который идёт параллельно; пока его нет,
  `projectsUsing` по умолчанию отвечает пустым списком. Contract test проверяет ветку с Project-ами через подставную
  функцию.

## 6. Terminal входа: папка аккаунта в env shell-а

Code: `src/main/ipc/vendors.ts:183-186` · key lines: 185

```ts
    defineHandler(vendorsOpenSignInTerminal, ({ accountId, projectId, nodeId, cols, rows }, { event }) => {
      const of = accountOf(accountId)
      return openTerminal(event, { projectId, nodeId, cols, rows, command: SIGN_IN_COMMANDS[of.vendor], env: signInTerminalEnv(of) })
    }),
```

- Что делает: main сам выбирает команду (`claude`, у Codex — `codex login`) и переменную папки (`CLAUDE_CONFIG_DIR` или
  `CODEX_HOME`; у первого аккаунта — никакой) и открывает shell Terminal Node тем же путём, что `terminal.open`
  (`terminalNodeOpener`). Канал `local`.
- Почему здесь: Ticket называет `src/main/ipc/vendors.ts` — «каналы `local`»; ADR-0111, п. 8, и решение советника 8.
  `terminal.open` остался с прежним закрытым списком команд: он доступен Linked machine.
- Без него: Linked machine могла бы открыть вход в аккаунт этой Machine, либо renderer называл бы команду сам.
- Требование: [Что строить, п. 2 и 6](../issues/04-settings-vendors-terminal-входа-copy-settings.md#что-строить)
- Риски и пробелы test-ов: contract test проверяет команду и env, переданные открывателю; сам shell — шаг 7.

## 7. Переменная папки поверх env login shell-а

Code: `src/main/terminal/pty.ts:622-624` · key lines: 623

```ts
  private async start(key: string, request: OpenRequest): Promise<Terminal> {
    let env = terminalEnv({ ...(await this.options.env()), ...request.env }, request.cwd, this.platform)
    let setting: TerminalShellSetting | undefined
```

- Что делает: shell, который запускает этот вызов, получает переменные `request.env` поверх env login shell-а;
  shell, который уже идёт, свои переменные не меняет.
- Почему здесь: Ticket называет `src/main/terminal/pty.ts` — «переменная папки в env Terminal-а входа».
- Без него: `claude` в Terminal-е вошёл бы в папку первого аккаунта.
- Требование: [Что строить, п. 2](../issues/04-settings-vendors-terminal-входа-copy-settings.md#что-строить)
- Риски и пробелы test-ов: если профиль shell человека (`.zshrc`) сам задаёт `CLAUDE_CONFIG_DIR`, он перекроет
  переменную аккаунта; проверка «Check» тогда покажет «не вошёл», а не чужой вход. Это не проверено test-ом.

## 8. Add account без кнопки

Code: `src/renderer/settings/VendorsSection.tsx:642-652` · key lines: 646, 647, 648

```tsx

  // Add account has no button until Sessions run in an account's folder (advisor's decision 10): only a test that
  // defined `__worfyAddAccount` before the app's scripts ran opens it; the app never defines it.
  useEffect(() => {
    const hook = (globalThis as { __worfyAddAccount?: AddAccountHook }).__worfyAddAccount
    if (hook === undefined) return
    hook.open = (vendor) => setAdding(vendor)
    return () => {
      delete hook.open
    }
  }, [])
```

- Что делает: поток Add account открывается только через хук, который test задаёт до скриптов приложения; кнопки
  нет, само приложение хук не задаёт.
- Почему здесь: решение советника 10 — «Кнопка Add account появляется в интерфейсе в той же Wave, где Session-ы
  начинают идти в папке аккаунта»; образец хука — `__worfyPrInbox` и `__worfyRunHistory`.
- Без него: человек завёл бы аккаунт, который ещё ни на что не влияет (Session-ы идут в первой папке до Ticket-а 08).
- Требование: [Готово, когда, п. 3](../issues/04-settings-vendors-terminal-входа-copy-settings.md#готово-когда)
- Риски и пробелы test-ов: e2e `test/e2e/vendor-accounts.spec.ts` проходит поток через хук, но локально не запускался
  (по брифу) — его первый прогон будет в CI.

## 9. Что сознательно не меняли

- `terminal.open` и его список `TERMINAL_COMMANDS`: Terminal входа идёт своим `local` каналом.
- Перевод `docs/features/ru/vendors.md`: по `docs/features/README.md` PR с поведением правит только английскую
  страницу.
- Поле аккаунта у Project-а и запись его всем Project-ам — Ticket 05.

## 10. Как проверено

- `node scripts/vitest-electron.mjs` по 39 файлам test-ов затронутых модулей (новые
  `test/contract/vendor-account-folders.test.ts`, `test/contract/vendors-accounts-ipc.test.ts`,
  `test/unit/settings-vendor-accounts.test.tsx`; дополнены `test/unit/terminal-run.test.ts`,
  `test/contract/vendors-ipc.test.ts`) — exit 0.
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0. Gate по брифу не запускался.
- Мутанты: `statusLine` убран из `SETTINGS_LEFT_BEHIND` — красные 2 test-а; без `...request.env` в pty — красные 2;
  без `store.check(input)` — красный 1; Remove без проверки `confirmed` — красный 1.

## Проверить себя

1. Почему Add account проверяет аккаунт до создания папки, хотя `add` всё равно проверит его снова?
   - Ответ: `add` пишет в список после того, как папка уже создана; отказ на этом шаге оставил бы на диске папку
     без аккаунта, и New folder с той же меткой потом отказывал бы «папка уже есть».
   - Строки: `src/main/ipc/vendors.ts:162`, `src/main/ipc/vendors.ts:169`
2. Почему Terminal входа не открывается через `terminal.open` с новой командой в списке?
   - Ответ: `terminal.open` доступен Linked machine, а вход в аккаунт — только на самой Machine; поэтому свой канал
     `local`, который сам выбирает команду и переменную папки.
   - Строки: `src/main/ipc/vendors.ts:185`
3. Что не попадает в новую папку из `settings.json` первого аккаунта, и чем опасен `forceLoginOrgUUID`?
   - Ответ: status line, ключи MCP и ключи входа; `forceLoginOrgUUID` заставил бы новую папку входить в организацию
     первого аккаунта.
   - Строки: `src/main/vendors/account-folders.ts:62`, `src/main/vendors/account-folders.ts:67`
