# Code story — worfy-accounts 04: Settings → Vendors — список аккаунтов, Terminal входа, «Copy settings»; Add account скрыт

Kind: pr · Epic: worfy-accounts · Ticket: 04 · PR: - · Language: ru

## 1. Что было не так

После Ticket-а 03 у Machine есть список Vendor account (`vendor-accounts.json`), но Settings → Vendors показывает
один вход на Vendor-а, и ни один канал не добавляет, не переименовывает и не удаляет аккаунт. Нет папки нового
аккаунта, нет «Copy settings», нет Terminal-а, в котором человек входит в аккаунт своей папкой.

- Требование: [Что строить](../issues/04-settings-vendors-terminal-входа-copy-settings.md#что-строить)

## 2. Add account: сначала проверка, потом папка; неудачная копия убирает только свою папку

Code: `src/main/ipc/vendors.ts:157-184` · key lines: 162, 170, 172, 177, 180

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
        // Refuses a folder that is there already: from here on the folder is the one this call made, empty before.
        createAccountFolder(vendor, folder)
        try {
          if (from !== null) copied = await copyAccountSettings(vendor, from, folder)
          return { account: store.add(input), copied }
        } catch (error) {
          // Only the folder this call made goes, so that a retry finds nothing in its way. The error says a code, never
          // a path: the handler's failure is logged as it is.
          await rm(folder, { recursive: true, force: true })
          // No `cause`: the caught error names the paths, and the log would print it with the error.
          // eslint-disable-next-line preserve-caught-error
          throw new Error(`Copy settings failed (${(error as NodeJS.ErrnoException).code ?? 'unknown'}): the new folder was removed and no account was added`)
        }
      }
      return { account: store.add(input), copied }
    }),
```

- Что делает: считает папку (New folder — `~/.claude-<метка>` или `~/.codex-<метка>` в домашней папке, иначе путь
  человека той же строкой), прогоняет правила Ticket-а 03 без записи (`check`), и только потом создаёт папку и копирует
  настройки первого аккаунта. Если копия или запись в список упали, удаляет папку, которую создал этот же вызов, и
  отвечает ошибкой с кодом (`EACCES`, `ENOSPC`) без пути. В подключённую папку ничего не пишется.
- Почему здесь: Ticket называет `src/main/ipc/vendors.ts` среди своих файлов; папки — решение владельца 12 («новые —
  `~/.claude-<метка>`, `~/.codex-<метка>`, … можно подключить папку, заведённую человеком»). Удаление после неудачи и
  ошибка без пути — review PR #2814, раунд 1: ошибку обработчика `src/main/ipc/index.ts` пишет в log как есть.
- Без него: занятая метка, второй аккаунт без метки первого или копия, упавшая на середине, оставляли бы на диске
  папку `~/.claude-<метка>` без аккаунта, а следующий New folder с той же меткой получал бы отказ «папка уже есть».
- Требование: [Что строить, п. 2](../issues/04-settings-vendors-terminal-входа-copy-settings.md#что-строить)
- Риски и пробелы test-ов: удаляется только папка, которой до вызова не было: `createAccountFolder` отказывает, если
  папка уже есть, до любого удаления — это проверяет свой test. Если между проверкой `existsSync` и `mkdirSync` кто-то
  создаст ту же папку, она будет удалена при неудаче копии; окно — доли миллисекунды в домашней папке человека. Test
  неудачной копии делает папку первого аккаунта нечитаемой (`chmod 000`) и не идёт на Windows и под root.

## 3. Что копирует «Copy settings»: ключи settings.json

Code: `src/main/vendors/account-folders.ts:63-74` · key lines: 64, 65, 69, 70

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

## 4. `env` в settings.json: токены и переменные папки остаются

Code: `src/main/vendors/account-folders.ts:98-115` · key lines: 107, 110, 111

```ts
async function settingsToCopy(path: string): Promise<string | null> {
  let parsed: unknown
  try {
    parsed = JSON.parse(await readFile(path, 'utf8'))
  } catch {
    return null
  }
  if (!isObject(parsed)) return null
  const kept: Record<string, unknown> = { ...parsed }
  for (const key of SETTINGS_LEFT_BEHIND) delete kept[key]
  if (isObject(kept.env)) {
    const env: Record<string, unknown> = { ...kept.env }
    for (const name of ENV_LEFT_BEHIND) delete env[name]
    if (Object.keys(env).length === 0) delete kept.env
    else kept.env = env
  }
  return `${JSON.stringify(kept, null, 2)}\n`
}
```

- Что делает: из `env` убирает переменные `ENV_LEFT_BEHIND` — ключи и токены входа (`ANTHROPIC_API_KEY`,
  `ANTHROPIC_AUTH_TOKEN`, `CLAUDE_CODE_OAUTH_TOKEN`, `AWS_BEARER_TOKEN_BEDROCK` и другие) и переменные папки
  (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`); прочие переменные остаются. Пустой после этого `env` не пишется. Копия идёт
  асинхронно (`fs/promises`: `readFile`, `writeFile`, `cp`), main не ждёт её синхронно.
- Почему здесь: review PR #2814, раунд 1 — `env` копировался целиком, и токен первого аккаунта уходил в папку второго.
- Без него: Session-ы нового аккаунта входили бы токеном первого, а `CLAUDE_CONFIG_DIR` из `env` уводил бы их в чужую
  папку.
- Требование: [Что строить, п. 3](../issues/04-settings-vendors-terminal-входа-copy-settings.md#что-строить)
- Риски и пробелы test-ов: список переменных — известные переменные входа Claude Code; новая переменная входа в
  будущей версии скопируется. Test-ы — только с вымышленными значениями токенов.

## 5. Новая папка Codex: вход в MCP — файлом этой папки

Code: `src/main/vendors/account-folders.ts:47-51` · key lines: 48, 50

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

## 6. Remove: папка остаётся, Project-ы называются

Code: `src/main/ipc/vendors.ts:186-193` · key lines: 189, 190, 191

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

## 7. Terminal входа: свой `local` канал

Code: `src/main/ipc/vendors.ts:194-197` · key lines: 196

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
- Риски и пробелы test-ов: contract test проверяет команду и переменные, переданные открывателю; что дойдёт до
  программы — шаги 8 и 9.

## 8. Переменная папки — в набранной строке, а не только в env

Code: `src/main/terminal/pty.ts:206-219` · key lines: 213, 216, 218

```ts
export function commandWithVariables(
  choice: Pick<ShellChoice, 'file' | 'gitBash'>,
  command: string,
  variables: Readonly<Record<string, string>>,
  platform: NodeJS.Platform = process.platform,
): string {
  const entries = Object.entries(variables)
  for (const [name] of entries) if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new Error(`${JSON.stringify(name)} is not a variable name`)
  if (entries.length === 0) return command
  if (platform === 'win32' && choice.gitBash !== true) {
    return `${entries.map(([name, value]) => `$env:${name} = '${value.replaceAll("'", "''")}'; `).join('')}${command}`
  }
  return `${entries.map(([name, value]) => `${name}='${value.replaceAll("'", "'\\''")}' `).join('')}${command}`
}
```

- Что делает: строит строку, которую worfy набирает в shell: `CLAUDE_CONFIG_DIR='<папка>' claude` для zsh, bash, sh,
  fish и Git Bash (одинарная кавычка в пути — `'\''`), `$env:CODEX_HOME = '<папка>'; codex login` для PowerShell
  (кавычка — `''`). Без переменных — команда как есть. Имя, которое не имя переменной, — отказ: оно набирается в
  shell как есть.
- Почему здесь: review PR #2814, раунд 1 — профиль shell-а (`.zshrc`, `.profile`) выполняется после того, как
  процесс получил env, и свой `export CLAUDE_CONFIG_DIR=…` в нём побеждал папку аккаунта. cmd.exe worfy не запускает
  (ADR-0054), поэтому формы две.
- Без него: человек с `CLAUDE_CONFIG_DIR` в `.zshrc` входил бы в Terminal-е входа в свою первую папку, а не в папку
  нового аккаунта.
- Требование: [Что строить, п. 2](../issues/04-settings-vendors-terminal-входа-copy-settings.md#что-строить)
- Риски и пробелы test-ов: форма PowerShell проверена как текст (`test/unit/terminal-run.test.ts`), не в настоящем
  PowerShell; настоящий shell — только `/bin/sh` на macOS и Linux (`test/contract/terminal-sign-in-variables.test.ts`).
  Набранная строка видна в Terminal-е и в истории shell-а: путь папки — не секрет.

## 9. Строка набирается, env остаётся

Code: `src/main/terminal/pty.ts:659-662` · key lines: 661

```ts
    if (run !== null) env = { ...env, ...run.env }
    // The variables go on the typed line too: the shell's profile may set them again after the environment is in.
    const typed = request.command === undefined ? undefined : commandWithVariables(choice, request.command, request.env ?? {}, this.platform)
    const { file } = choice
```

- Что делает: shell, который запускает этот вызов, получает `request.env` поверх env login shell-а, как и раньше, а
  набранная команда — те же переменные впереди. Строка считается до запуска shell-а: отказ `commandWithVariables` не
  оставит запущенный shell.
- Почему здесь: Ticket называет `src/main/terminal/pty.ts` — «переменная папки в env Terminal-а входа»; выбор shell-а
  (`choice`) известен только здесь.
- Без него: `claude` в Terminal-е вошёл бы в папку, которую назначил профиль shell-а.
- Требование: [Что строить, п. 2](../issues/04-settings-vendors-terminal-входа-copy-settings.md#что-строить)
- Риски и пробелы test-ов: contract test запускает настоящий login `/bin/sh`, чей `.profile` экспортирует
  `CLAUDE_CONFIG_DIR` первой папки, и подставной `claude`, который печатает свою папку.

## 10. Node Terminal-а входа уходит, когда shell закончился

Code: `src/renderer/settings/sign-in-terminal.ts:30-42` · key lines: 32, 35, 39

```ts
  // When its shell ends, the Node goes: a shell started again in it would have neither the account's folder nor
  // anything saying whose sign-in it was. Listened to before the shell starts, so that a quick end is not missed.
  const stop = subscribe('terminal.exit', (ended) => {
    if (ended.projectId !== projectId || ended.nodeId !== id) return
    stop()
    void applyLayoutOp(projectId, { op: 'remove', id })
  })
  const opened = await invoke('vendors.openSignInTerminal', { accountId, projectId, nodeId: id, cols: 80, rows: 24 })
  if (!opened.ok) {
    stop()
    await applyLayoutOp(projectId, { op: 'remove', id })
    return failureReason('vendors.openSignInTerminal', opened.error)
  }
```

- Что делает: подписывается на конец shell-а этого Node до его запуска; когда shell закончился, убирает Node с
  Canvas и отписывается. Если main не открыл shell, отписывается и убирает Node сразу.
- Почему здесь: review PR #2814, раунд 1 — Node оставался на Canvas, и новый shell в нём шёл без папки аккаунта и без
  подписи, чей это вход.
- Без него: человек мог бы войти в оставшемся Node «ещё раз» — уже в первую папку.
- Требование: [Что строить, п. 2](../issues/04-settings-vendors-terminal-входа-copy-settings.md#что-строить)
- Риски и пробелы test-ов: unit test идёт через подставной preload; на настоящем Canvas уход Node не проверен:
  e2e доходит до Terminal-а входа, но shell в нём не завершает.

## 11. Add account без кнопки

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

## 12. Что сознательно не меняли

- `terminal.open` и его список `TERMINAL_COMMANDS`: Terminal входа идёт своим `local` каналом.
- Перевод `docs/features/ru/vendors.md`: по `docs/features/README.md` PR с поведением правит только английскую
  страницу.
- Поле аккаунта у Project-а, запись его всем Project-ам и `projectsUsing` — Ticket 05.

## 13. Как проверено

- `node scripts/vitest-electron.mjs` по 41 файлу test-ов затронутых модулей (новые
  `test/contract/vendor-account-folders.test.ts`, `test/contract/vendors-accounts-ipc.test.ts`,
  `test/contract/terminal-sign-in-variables.test.ts`, `test/unit/settings-vendor-accounts.test.tsx`,
  `test/unit/sign-in-terminal.test.tsx`; дополнены `test/unit/terminal-run.test.ts`, `test/contract/vendors-ipc.test.ts`)
  — exit 0.
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0. Gate по брифу не запускался.
- Мутанты раунда 1: `statusLine` убран из `SETTINGS_LEFT_BEHIND` — красные 2 test-а; без `...request.env` в pty —
  красные 2; без `store.check(input)` — красный 1; Remove без проверки `confirmed` — красный 1.
- Мутанты раунда 2: `env` не чистится — красные 2; строка без переменных — красные 2 на настоящем shell-е (подставной
  `claude` напечатал папку из `.profile`); Node не убирается — красный 1; папка не удаляется после неудачной копии —
  красный 1.

## Проверить себя

1. Почему Add account проверяет аккаунт до создания папки, хотя `add` всё равно проверит его снова?
   - Ответ: `add` пишет в список после того, как папка уже создана; отказ на этом шаге оставил бы на диске папку
     без аккаунта, и New folder с той же меткой потом отказывал бы «папка уже есть».
   - Строки: `src/main/ipc/vendors.ts:162`, `src/main/ipc/vendors.ts:170`
2. Почему мало положить `CLAUDE_CONFIG_DIR` в env shell-а Terminal-а входа?
   - Ответ: профиль shell-а выполняется позже и может задать ту же переменную сам; переменная в набранной строке
     действует на саму команду и побеждает профиль.
   - Строки: `src/main/terminal/pty.ts:218`, `src/main/terminal/pty.ts:661`
3. Что не попадает в новую папку из `settings.json` первого аккаунта, и чем опасен `forceLoginOrgUUID`?
   - Ответ: status line, ключи MCP, ключи входа и токены и переменные папки из `env`; `forceLoginOrgUUID` заставил бы
     новую папку входить в организацию первого аккаунта.
   - Строки: `src/main/vendors/account-folders.ts:70`, `src/main/vendors/account-folders.ts:110`

## 14. Что нашёл review и что осталось

> VERIFIED
>
> CI fix of PR #2814 (worfy-accounts 04), delta b00651717..dff84bb91, checked by the orchestrator.
> CI on b00651717 was red on test/contract/vendor-sdk-imports.test.ts: `claudeAccountInfo` loaded the Agent SDK from src/main/vendors/account-sign-in.ts, outside the Claude driver. The fix moves `claudeAccountInfo` and `ClaudeAccountInfo` unchanged into src/main/vendors/claude/account-folder.ts; account-sign-in.ts imports them. Code is moved, not changed; the rule test is untouched. The round-2 verdict stands.
> Implementer checks: vendor-sdk-imports, vendors-accounts-ipc, vendors-ipc, vendor-account-model, first-run-checks, settings-vendor-accounts 190/190 exit 0; pnpm typecheck 0; pnpm lint 0; story-check 0.
>
> Review depth: medium — ticket 04
> Review tokens: not measured
