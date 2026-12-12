# Code story — worfy-accounts 10: Health check, Harness, guard и qmd — по папке каждого Vendor account

Kind: pr · Epic: worfy-accounts · Ticket: 10 · PR: - · Language: ru

## 1. Что было не так

После Ticket-ов 02–05 у Vendor-а может быть несколько аккаунтов, каждый в своей папке, и Project указывает на свой.
Но Health check знал одну строку входа Claude Code и одну Codex, Harness ставился только в папку процесса worfy, guard
закрывал только `~/.claude` и `~/.codex`, а `qmd-collections` отказывал, когда `<project>-memory` уже читала память
Project-а в папке другого аккаунта.

- Требование: [Что происходит](../issues/10-health-check-harness-guard-qmd.md#что-происходит)

## 2. Уровень строки входа зависит от того, пользуется ли аккаунтом Project

Code: `src/shared/health/severity.ts:80-82` · key lines: 82

```ts
  const level = LEVELS[row.id]
  if (level === 'github') return facts.githubProject ? 'critical' : 'non-critical'
  if (level === 'account') return facts.accountInUse === false ? 'non-critical' : 'critical'
```

- Что делает: у `claude-login` и новой `account-login` уровень `account`: critical, пока факт `accountInUse` не равен
  `false`. Без факта (один аккаунт у Claude Code) строка critical, как раньше.
- Почему здесь: таблица уровней Health check живёт в этом файле (ADR-0109); Ticket требует «critical, если им
  пользуется открытый Project, иначе non-critical».
- Без него: строка аккаунта, которым не пользуется ни один Project, красила бы иконку Health check в critical.
- Требование: [Что строить, п. 1](../issues/10-health-check-harness-guard-qmd.md#что-строить)
- Риски и пробелы test-ов: «открытый Project» прочитан как «Project из списка»: у ProjectStore нет состояния «закрыт».

## 3. Строка на аккаунт и строка общего входа MCP Codex

Code: `src/main/first-run/vendor-checks.ts:158-175` · key lines: 163, 164, 170, 171

```ts
export async function accountRows(deps: AccountCheckDeps): Promise<Check[]> {
  const accounts = deps.accounts()
  const added = accounts.filter((account) => account.folder !== null)
  const codex = accounts.filter((account) => account.vendor === 'codex')
  if (added.length === 0) return []
  const used = await deps.inUse()
  const signIns = await Promise.all(added.map((account) => signInRow(account, used.has(account.id), deps)))
  const mcp: Check[] = []
  if (codex.length > 1) {
    const firstFolder = await deps.firstCodexFolder()
    for (const account of codex) {
      const folder = account.folder ?? firstFolder
      const text = codexConfig(folder)
      if (text !== null && !codexMcpStoreIsFile(text)) mcp.push(mcpRow(account, folder))
    }
  }
  return [...signIns, ...mcp]
}
```

- Что делает: каждому аккаунту, добавленному после первого, — строка `account-login` со входом, прочитанным в его
  папке, и Fix «Sign in…», который открывает Terminal входа. Когда у Codex два аккаунта и больше, каждая папка Codex
  без `mcp_oauth_credentials_store = "file"` получает non-critical строку `codex-mcp-login` с Fix, который после
  диалога дописывает эту строку в её `config.toml` (канал `vendors.codexMcpFileStore`).
- Почему здесь: Ticket называет `src/main/first-run/vendor-checks.ts`; MCP-строка — решение владельца 20 из spec-а.
- Без него: вход второго аккаунта нигде не проверялся бы, а MCP-входы Codex молча делились бы через keychain.
- Требование: [Что строить, п. 1](../issues/10-health-check-harness-guard-qmd.md#что-строить)
- Риски и пробелы test-ов: строки аккаунтов Codex non-critical всегда — Codex привязывает каждый Project ко второму
  аккаунту, даже если Project Codex не запускает. Fix MCP идёт через свой канал, потому что
  `src/main/first-run/actions.ts` в этой Wave правит Ticket 07.

## 4. Статус Harness Claude Code читает папки аккаунтов

Code: `src/main/harness/install.ts:705-716` · key lines: 708, 713, 714

```ts
  private async withAccounts(): Promise<HarnessStatus> {
    const main = await this.claudeStatus()
    if (main.state.kind !== 'installed' || main.state.source !== undefined) return main
    const states = await Promise.all(this.accountInstallers().map(async ({ folder, installer }) => ({ folder, state: (await installer.claudeStatus()).state })))
    const behind = states.find(({ state }) => state.kind !== 'installed')
    if (behind === undefined) return main
    const { folder, state } = behind
    const to = main.bundledVersion ?? main.state.version
    if (state.kind === 'not-installed') return { ...main, state: { kind: 'outdated', from: null, to, sameVersion: false } }
    if (state.kind === 'error') return { ...main, state: { ...state, reason: `in ${folder}: ${state.reason}` } }
    return { ...main, state }
  }
```

- Что делает: у каждой существующей папки аккаунта Claude Code свой установщик с `CLAUDE_CONFIG_DIR` этой папки и той
  же копией в папке данных Harness. Папка без Harness делает общий статус `outdated`, ошибка — ошибкой с именем папки.
  Установка (`runInstall`) выполняет те же команды `claude plugin …` в каждой папке после первой.
- Почему здесь: Ticket называет `src/main/harness/install.ts` и требует установку и обновление в папку каждого
  аккаунта; через статус это делает и установка после Update — `harness-after-update.ts` не менялся.
- Без него: Sessions на втором аккаунте шли бы без Harness, и guard в них не работал бы.
- Требование: [Что строить, п. 2](../issues/10-health-check-harness-guard-qmd.md#что-строить)
- Риски и пробелы test-ов: установка проверена со stub-ом `claude`; на Windows не запускалась.

## 5. Harness Codex — в каждой `CODEX_HOME`

Code: `src/main/harness/codex-install.ts:477-488` · key lines: 478, 479, 481, 487

```ts
  async apply(plan: CodexPlan): Promise<void> {
    if (plan.firstDone !== true) await this.applyOwn(plan)
    for (const { codexHome, plan: ofAccount } of plan.accounts ?? []) {
      try {
        await this.child(codexHome).apply(ofAccount)
      } catch (error) {
        if (error instanceof CodexStepError) throw new CodexStepError(error.step, `in ${codexHome}: ${error.message}`)
        throw error
      }
    }
    if (plan.accountFailure !== undefined) throw plan.accountFailure
  }
```

- Что делает: после своей `CODEX_HOME` установщик проходит папку каждого аккаунта Codex дочерним установщиком с её
  `CODEX_HOME`: `codex plugin add` и агенты в `<папка>/agents`. Папка, которую не удалось прочитать при планировании,
  выпадает из плана; её ошибка (`accountFailure`, с именем папки) приходит только после того, как остальное встало.
  Так же в Claude Code: `accountPlans` возвращает ошибку папки, а не прерывает `runInstall` до диалога. Проверка
  одобрения hooks (`src/main/ipc/harness.ts`) спрашивает каждую папку через часть driver-а Codex
  `harnessHooks.trustIn(home)`: Codex доверяет hooks по папке.
- Почему здесь: Ticket называет `src/main/harness/codex-install.ts`; ADR-0094 до этого называл только `~/.codex/agents`.
- Без него: Codex на втором аккаунте не видел бы ни plugin-а, ни агентов worfy.
- Требование: [Что строить, п. 2](../issues/10-health-check-harness-guard-qmd.md#что-строить)
- Риски и пробелы test-ов: `trustIn` проверен на fake app-server (`test/contract/codex-harness-hooks.test.ts`), но
  сведение ответов всех папок в `accountHooksTrust` и окружение `appCodexStarterIn` — только typecheck-ом; инструкция
  `/hooks` в диалоге по-прежнему называет одну папку.

## 6. Guard закрывает папки аккаунтов

Code: `harness/lib/protected-areas.cjs:122-126` · key lines: 124, 125, 126

```js
    // The folders of the Vendor accounts: the Session's own CLAUDE_CONFIG_DIR and CODEX_HOME,
    // and the folder of each account worfy's list in a data folder names, as ~/.claude and ~/.codex.
    if (env.CLAUDE_CONFIG_DIR) add("claude-home", env.CLAUDE_CONFIG_DIR)
    if (env.CODEX_HOME) add("codex-home", env.CODEX_HOME)
    for (const d of data) for (const { vendor, folder } of accountFolders(d)) add(vendor === "codex" ? "codex-home" : "claude-home", folder)
```

- Что делает: папки из окружения Session-а и из `vendor-accounts.json` становятся областями с id `claude-home` и
  `codex-home`. Открытые места (`projects/*/memory`, `plans`) назначены по id, поэтому открыты и в папках аккаунтов.
  Политика Auto-approval (`src/main/agent/auto-approve/roots.ts`) читает тот же список, `productClosedFolders`
  добавляет папки аккаунтов.
- Почему здесь: Ticket называет `harness/lib/protected-areas.cjs` и `roots.ts`; ADR-0098 требует, чтобы guard и
  политика отвечали одинаково.
- Без него: агент мог бы переписать `settings.json` или вход другого аккаунта.
- Требование: [Что строить, п. 3](../issues/10-health-check-harness-guard-qmd.md#что-строить)
- Риски и пробелы test-ов: список аккаунтов читается из папок данных worfy, которые guard уже знает; папка, названная
  в другом месте, не закрыта.

## 7. `<project>-memory` идёт за аккаунтом

Code: `harness/bin/qmd-collections:205-211` · key lines: 208, 210

```js
function memoryElsewhere(c) {
    if (!c || !c.path) return false
    const p = path.resolve(expandHome(c.path))
    if (p === path.resolve(memoryPath)) return false
    const project = path.dirname(p)
    return path.basename(p) === "memory" && path.basename(project) === path.basename(path.dirname(memoryPath)) && path.basename(path.dirname(project)) === "projects"
}
```

- Что делает: collection, которая читает `projects/<папка Project-а>/memory` в другой папке Claude, переводится на
  память в `CLAUDE_CONFIG_DIR` этого запуска (строка `path:` и `qmd.covers` Profile-а, с копией index.yml), exit 0.
  Любая другая чужая collection по-прежнему отказ.
- Почему здесь: Ticket называет `harness/bin/qmd-collections`.
- Без него: после смены аккаунта скрипт отвечал бы «someone else's» на собственную память Project-а.
- Требование: [Что строить, п. 4](../issues/10-health-check-harness-guard-qmd.md#что-строить)
- Риски и пробелы test-ов: после смены аккаунта скрипт сам не запускается — это делает человек или следующий Ticket.

## 8. Что сознательно не меняли

Папка данных Harness (`harness/hooks/eval-env.cjs`) одна на Machine. `src/main/first-run/actions.ts`,
`src/main/harness/status-line-app.ts` и `scripts/statusline-bridge.mjs` правит Ticket 07. Первый аккаунт Vendor-а
остаётся строками `claude-login` и `codex-login`.

## 9. Как проверено

- `node scripts/vitest-electron.mjs` по unit и contract test-ам затронутых модулей — exit 0; новые случаи в
  `test/contract/first-run-checks.test.ts`, `test/contract/harness-install.test.ts`,
  `test/contract/harness-codex-install.test.ts`, `test/contract/guard-policy-parity.test.ts`,
  `test/unit/agent-query-factory.test.ts` были красными до кода.
- `bash harness/hooks/tests/guard-areas.test.sh` — exit 0; `bash harness/bin/tests/qmd-collections.test.sh` — exit 0.
- `pnpm typecheck`, `pnpm lint` — exit 0.

## Проверить себя

1. Почему строка `claude-login` остаётся critical, когда у Claude Code один аккаунт?
   - Ответ: факт `accountInUse` тогда не передаётся, а non-critical даёт только явное `false`.
   - Строки: `src/shared/health/severity.ts:82`
2. Как установка после Update узнаёт, что папке аккаунта нужен Harness, если `harness-after-update.ts` не менялся?
   - Ответ: статус установщика становится `outdated`, пока в папке аккаунта Harness нет, и обычная установка по
     `outdated` проходит и по ней.
   - Строки: `src/main/harness/install.ts:713`
3. Почему `qmd-collections` переводит `<project>-memory`, но отказывает memory-collection с путём `/somewhere/else/memory`?
   - Ответ: переводится только путь вида `projects/<папка этого Project-а>/memory` в другой папке Claude — это память
     того же Project-а; любой другой путь чужой.
   - Строки: `harness/bin/qmd-collections:210`

## 10. Что нашёл review и что осталось

> VERIFIED
>
> PR #2834 (worfy-accounts 10), head 7f43a9fb4, CI-fix commit by the orchestrator on top of the r2-verified head 68ff0d256.
> - CI on 68ff0d256 was red on harness/bin/tests/plugin-neutral.test.sh (linux-tests 4/4, windows harness-scripts 2/2): comments in harness/ named the ticket («worfy-accounts ticket 10») and an app source path (src/main/vendors/accounts-store.ts). The comments now name neither (harness/lib/protected-areas.cjs:24-25, :122, :130; harness/bin/tests/qmd-collections.test.sh:179; harness/hooks/tests/guard-areas.test.sh:106); comments only, no code change. plugin-neutral.test.sh exit 0, guard-areas.test.sh 262/0, qmd-collections.test.sh 59/0. The Code story fragment of protected-areas.cjs:122 quotes the new comment (commit 7f43a9fb4, story-check ok).
>
> Review depth: high — ticket header (comment-only CI fix + story quote)
> Review tokens: not measured

Code: `harness/lib/protected-areas.cjs:24-25` · key lines: 24

```cjs
//                                   the Session, and each folder <data folder>/vendor-accounts.json names, so
//                                   their memory and plans stay open as in ~/.claude
```

Code: `harness/bin/tests/qmd-collections.test.sh:179-179` · key lines: 179

```sh
# --- another Vendor account: <project>-memory follows its folder ------------------------------
```

Code: `harness/hooks/tests/guard-areas.test.sh:106-106` · key lines: 106

```sh
# --- the folders of the Vendor accounts ---------------------------------------------------------------------------
```
