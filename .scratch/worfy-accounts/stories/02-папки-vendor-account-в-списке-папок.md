# Code story — worfy-accounts 02: Папки Vendor account в списке папок Machine — все читатели видят папку каждого аккаунта

Kind: pr · Epic: worfy-accounts · Ticket: 02 · PR: - · Language: ru

## 1. Что было не так

После `worfy-polish/234` все читатели transcript-ов и живых процессов спрашивают один модуль, какие папки Claude Code и
Codex есть на Machine. В списке были только `~/.claude` и папка из `CLAUDE_CONFIG_DIR` env агента (у Codex — `~/.codex`
и `CODEX_HOME`). Vendor account из хранилища Ticket-а 03 — вход со своей папкой; пока её нет в списке, Session в такой
папке для worfy не существует, а Orchestrator и очистка Masking теряют её историю.

- Требование: [Что происходит](../issues/02-папки-vendor-account-в-списке-папок.md#что-происходит)

## 2. Папка каждого аккаунта — в тот же список, один раз

Code: `src/main/storage/vendor-homes.ts:81-93` · key lines: 85, 87, 91

```ts
function homesWith(base: string, extra: string | undefined, vendor: VendorId, input: HomesInput, platform: NodeJS.Platform): VendorHome[] {
  const homes: VendorHome[] = []
  const add = (folder: string, account: string | null): void => {
    const key = folderKey(folder, platform)
    const listed = homes.find((home) => folderKey(home.folder, platform) === key)
    if (listed === undefined) homes.push({ folder, account })
    else if (account !== null) listed.account = account
  }
  add(base, null)
  if (extra !== undefined && extra !== '') add(extra, null)
  for (const account of input.accounts ?? []) if (account.vendor === vendor && account.folder !== null) add(account.folder, account.id)
  return homes
}
```

- Что делает: после папок первого аккаунта добавляет папку каждого аккаунта своего Vendor-а — строкой, как её хранит
  аккаунт, — и запоминает с ней id аккаунта. Папка, которая уже в списке (то же сравнение `folderKey`, что у
  `worfy-polish/234`: realpath, без регистра на macOS и Windows), не повторяется, а получает id аккаунта.
- Почему здесь: Ticket называет модуль списка папок из `worfy-polish/234`, а ADR-0124, пункт 8, — «в этом модуле и
  больше нигде». Почему при совпадении побеждает id аккаунта — не записано; решение этого Ticket-а: хранилище называет
  папку аккаунтом явно.
- Без него: Session в папке аккаунта не видна Canvas, правилу Resume и Orchestrator-у; очистка Masking удалила бы
  таблицу её Session.
- Требование: [Что строить, п. 1 и 2](../issues/02-папки-vendor-account-в-списке-папок.md#что-строить)
- Риски и пробелы test-ов: папка аккаунта, совпавшая с `~/.claude`, пометит id аккаунта все Session-ы `~/.claude` —
  случай теоретический, test-а на него нет.

## 3. Откуда список аккаунтов — хранилище Machine, не в test run

Code: `src/main/storage/vendor-homes.ts:122-126` · key lines: 124, 125

```ts
/** The agent environment and the Vendor accounts of the Machine, unless `env` is a test run's: then neither is read. */
async function inputOf(env: Env): Promise<HomesInput> {
  if (env.WORFY_CLAUDE_HOME) return { agent: {}, env }
  return { agent: (await agentEnv()).env, env, accounts: vendorAccountStore().list() }
}
```

- Что делает: в приложении берёт аккаунты из `vendor-accounts.json` (Ticket 03) при каждом запросе списка; в test run
  (`WORFY_CLAUDE_HOME`) список остаётся одной папкой fixture, как было.
- Почему здесь: Ticket — «источник списка аккаунтов — хранилище Ticket-а 03»; правило test run — ADR-0124, пункт 6.
- Без него: функции списка знали бы аккаунты только из test-ов; `claudeHomes()` у всех читателей их бы не видел.
- Требование: [Что строить, п. 1](../issues/02-папки-vendor-account-в-списке-папок.md#что-строить)
- Риски и пробелы test-ов: файл читается синхронно при каждом запросе списка — маленький файл, замера нет.

## 4. Session из папки аккаунта несёт его id

Code: `src/main/claude-home/registry.ts:1264-1284` · key lines: 1273, 1274, 1275, 1283

```ts
  private async each(): Promise<ClaudeFolderRegistry[]> {
    return (await this.homes()).map((entry) => {
      const home = typeof entry === 'string' ? entry : entry.folder
      const key = resolve(home)
      let folder = this.folders.get(key)
      if (folder === undefined) {
        folder = new ClaudeFolderRegistry(home, { ...this.reads, listWorktrees: this.listWorktrees })
        this.folders.set(key, folder)
      }
      const account = typeof entry === 'string' ? null : entry.account
      if (account === null) this.accounts.delete(folder)
      else this.accounts.set(folder, account)
      return folder
    })
  }

  /** `sessions` of `folder`, each with the id of the folder's Vendor account when it has one; as they are otherwise. */
  private withAccount<T extends LiveSession | HistorySession>(folder: ClaudeFolderRegistry, sessions: T[]): T[] {
    const account = this.accounts.get(folder)
    return account === undefined ? sessions : sessions.map((session) => ({ ...session, account }))
  }
```

- Что делает: registry Claude home принимает в списке и пары `{ folder, account }`; `sessions()`, `live()` и `liveAll()`
  ставят живым и прошлым Session-ам папки аккаунта поле `account`. Объекты из кэша не меняются — копия.
- Почему здесь: Ticket называет `src/main/claude-home/` местом метки у Session из чужой папки.
- Без него: Session из папки аккаунта видна, но без указания, чья она, — интерфейсу (Ticket 11) нечем показать метку.
- Требование: [Что строить, п. 2](../issues/02-папки-vendor-account-в-списке-папок.md#что-строить)
- Риски и пробелы test-ов: пары получают только registry канала `claudeHome` и правила Resume; остальные читатели берут
  папки без id — им id не нужен.

## 5. Поле доходит до окна

Code: `src/shared/ipc/claude-home.ts:38-43` · key lines: 42

```ts
  /**
   * The Vendor account whose folder holds the Session (worfy-accounts ticket 02; src/main/storage/vendor-homes.ts): the
   * id of an account of the Machine, by which the interface shows its label; absent for the first account's folders.
   */
  account: z.string().min(1).max(64).optional(),
})
```

- Что делает: схема живой Session канала `claudeHome` (и так же схема прошлой) пропускает `account`; без поля в схеме
  zod срезал бы его по пути в окно.
- Почему здесь: Ticket — «поле аккаунта у Session, если виду оно нужно» в `src/shared/ipc/claude-home.ts`.
- Без него: id терялся бы на границе IPC.
- Требование: [Где в коде](../issues/02-папки-vendor-account-в-списке-папок.md#где-в-коде)
- Риски и пробелы test-ов: поле необязательное — Linked machine старой сборки его просто не пришлёт.

## 6. Что сознательно не меняли

Codex-thread-ы из папки аккаунта Codex на Canvas не появляются: историю Codex отдаёт один app-server с env самого worfy,
а запуск в папке аккаунта — Ticket 08. Слежение registry по-прежнему берёт папки на старте слежения (`shortcut:` в
`registry.ts`). Остальные читатели (`claudeHomes()`, `codexHomes()`) не правились: они получили папки аккаунтов через тот
же список. В guard test `test/unit/vendor-homes-readers.test.ts` добавлен `src/main/ipc/vendors.ts` (Ticket 04), который
был красным уже на `main`.

## 7. Как проверено

- Сначала красные: `node scripts/vitest-electron.mjs test/unit/vendor-homes.test.ts test/contract/vendor-account-homes.test.ts`
  — exit 1, 9 из 23 красные; после правки — exit 0.
- Все unit и contract test-ы модулей Ticket-а (78 файлов, импортируют затронутые файлы) — exit 0 после правки guard
  test-а.
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.
- Мутанты: аккаунты не добавляются в список — красные 9; `withAccount` не ставит id — красные 2 (Canvas, Resume);
  совпавшая папка не получает id аккаунта — красный 1.

## Проверить себя

1. Почему папка аккаунта, которую уже назвал `CLAUDE_CONFIG_DIR`, остаётся в написании из env, но с id аккаунта?
   - Ответ: папка входит в список один раз — первое написание остаётся, а id приходит от хранилища, которое явно называет
     папку папкой аккаунта.
   - Строки: `src/main/storage/vendor-homes.ts:87`
2. Почему test run не видит аккаунты Machine?
   - Ответ: при `WORFY_CLAUDE_HOME` список — одна папка fixture, хранилище не читается, так что ни папка из shell
     разработчика, ни его аккаунты не попадают в test.
   - Строки: `src/main/storage/vendor-homes.ts:124`
3. Где id аккаунта мог бы потеряться по дороге в окно?
   - Ответ: на схеме канала — zod срезает неизвестные поля, поэтому `account` добавлен в схемы живой и прошлой Session.
   - Строки: `src/shared/ipc/claude-home.ts:42`

## 8. Что нашёл review и что осталось

> VERIFIED
>
> PR #2819 (worfy-accounts 02), head 8009ac37a, reviewed by a reviewer agent at medium depth.
> - Hot paths: claudeHomes()/codexHomes() read vendor-accounts.json (~1 KB, parse + schema) and realpath each folder on every call; the most frequent callers are the pulse registryStamp() once per 1000 ms while subscribed (src/main/claude-home/pulse.ts:53) and sessions()/live() after file changes in the 950 ms push window (src/main/push/scheduler.ts:32). No per-frame, per-line or per-watcher-event call: about 1–2 reads a second, well under the 50 ms budget. No cache needed now.
> - Folder identity: no duplicates (resolve strips a trailing slash, realpath follows links, case-insensitive on macOS and Windows); a transcript is not shown twice; a live process gets one account. Mutants on the account id kept for a folder are red (vendor-homes.test.ts:126,:135; vendor-account-homes.test.ts:146,:165).
> - Guard allow-list entry for src/main/ipc/vendors.ts:72 is justified (it reads the settings folder for Copy settings, not transcripts); the first Codex folder there still comes from worfy's own env, not the login shell (advisor decision 1) — ticket 08 work.
> - registry watch() shortcut (a folder added while running is watched from the next watch) is acceptable while Add account stays hidden until ticket 08.
> Low, not blocking: vendor-homes.ts:89-90 recomputes folderKey (realpath) for every listed folder on each add (quadratic in folders; fine for 2–4 accounts).
> Notes for ticket 08 (become reachable when Add account is visible): vendors.ts:72 first Codex folder from the agent env; masking-table cleanup at start (src/main/agent/app-registry.ts:108) drops tables of a removed account's Sessions while transcripts stay; the account store accepts the first account's own folder (~/.claude or CLAUDE_CONFIG_DIR) as an added account's folder (src/shared/vendors/account.ts:172), which would label the first account's Sessions with the added id.
> Reviewer commands: pnpm install --frozen-lockfile 0; unit 25 files (608) 0; contract 25 files (564, 2 skipped) 0; contract 25 files (451, 21 skipped) 0; new contract test 6/6; pnpm typecheck 0; story-check 0; 2 mutants red.
>
> Review depth: medium — ticket 02
> Review tokens: 113497

Code: `src/main/claude-home/pulse.ts:53-53` · key lines: 53

```ts
export const PULSE_TIMING: PulseTiming = { pollMs: 1000, recheckMs: 60_000, rootsMs: 30_000, now: () => Date.now() }
```

Code: `src/main/push/scheduler.ts:32-32` · key lines: 32

```ts
export const COLLECT_MS = 950
```

Code: `src/main/ipc/vendors.ts:72-72` · key lines: 72

```ts
    if (vendor === 'codex') return codexHomeOf()
```

Code: `src/main/agent/app-registry.ts:108-108` · key lines: 108

```ts
    const folders = homes ?? { claudeHomes: await claudeHomes(), codexHomes: await codexHomes() }
```

Code: `src/shared/vendors/account.ts:172-172` · key lines: 172

```ts
  const folderHolder = accounts.find((other) => other.folder !== null && accountFolderKey(other.folder) === accountFolderKey(folder))
```
