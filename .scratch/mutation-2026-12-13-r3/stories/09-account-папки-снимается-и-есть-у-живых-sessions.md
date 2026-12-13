# Code story — mutation-2026-12-13-r3 09: Account папки Claude Code снимается вместе с записью и есть у живых Sessions

Kind: pr · Epic: mutation-2026-12-13-r3 · Ticket: 09 · PR: - · Language: ru

## 1. Что было не так

`ClaudeHomeRegistry` читает несколько папок Claude Code, по одной на Vendor account, и помечает Sessions каждой папки
id её account-а. Mutation testing нашёл два mutant-а, при которых все test-ы оставались зелёными: M6 — папка, которую
список больше не связывает с account-ом, продолжает помечать Sessions старым account-ом; M7 — `live()` отдаёт живые
Sessions второго account-а без `account`, и они выглядят как Sessions первого. Прежний test проверял только
`sessions()` и не менял account папки между чтениями.

- Требование: [Что происходит](../issues/09-account-папки-снимается-и-есть-у-живых-sessions.md#что-происходит)

## 2. Снятие и пометка account-а при каждом чтении списка

Code: `src/main/claude-home/registry.ts:1264-1284` · key lines: 1274, 1275, 1281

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

- Что делает: при каждом чтении списка папок ставит или снимает account папки; registry папки живёт всё время работы
  приложения, поэтому пометка от прошлого чтения иначе осталась бы. `withAccount` добавляет `account` к Sessions папки.
  Код не менялся: новые test-ы на нём зелёные.
- Почему здесь: Ticket называет строки `:1274`, `:1275` и `withAccount` (`:1281`) в своём разделе «Где в коде».
- Без него: Canvas показывает у Sessions account, которого у папки больше нет.
- Требование: [Что происходит](../issues/09-account-папки-снимается-и-есть-у-живых-sessions.md#что-происходит)
- Риски и пробелы test-ов: `liveAll()` (`:1338`) тоже зовёт `withAccount`; новые test-ы его не проверяют.

## 3. `live()` прогоняет живые Sessions через `withAccount`

Code: `src/main/claude-home/registry.ts:1333-1335` · key lines: 1334

```ts
  async live(projectRoot: RegistryRoot): Promise<LiveSession[]> {
    return (await Promise.all((await this.each()).map(async (folder) => this.withAccount(folder, await folder.live(projectRoot))))).flat()
  }
```

- Что делает: отдаёт только живые Sessions Project-а во всех папках списка, каждую с account-ом её папки.
- Почему здесь: Ticket называет `live` (`:1333`) в разделе «Где в коде»; зачем `live()` отдельно от `sessions()` —
  комментарий над методом: история не читается.
- Без него: живая Session второго account-а приходит без `account`.
- Требование: [Что происходит](../issues/09-account-папки-снимается-и-есть-у-живых-sessions.md#что-происходит)
- Риски и пробелы test-ов: not recorded.

## 4. Test-ы: account снят после второго чтения и есть у `live()`

Code: `test/contract/vendor-account-homes.test.ts:172-194` · key lines: 175, 179, 181, 192, 193

```ts
  it('a folder the list no longer ties to an account stops marking its Sessions with the old one (mutation-2026-12-13-r3 ticket 09)', async () => {
    // The same registry reads the list twice: first the folder belongs to account `a1`, then the list names it with no
    // account (the account was removed in Settings → Vendors, the folder stayed). The second read carries no `account`.
    let account: string | null = 'a1'
    const registry = new ClaudeHomeRegistry({ homes: async () => [{ folder: claudeWork, account }], listWorktrees: async () => [] })
    const first = await registry.sessions({ path: repo, local: true })
    expect(first.live.map((session) => [session.sessionId, session.account])).toEqual([[LIVE, 'a1']])
    account = null
    const second = await registry.sessions({ path: repo, local: true })
    expect(second.live.map((session) => [session.sessionId, session.account ?? null])).toEqual([[LIVE, null]])
    expect(second.history.map((session) => session.account ?? null)).toEqual(second.history.map(() => null))
    expect(second.history.length).toBeGreaterThan(0)
    expect((await registry.live({ path: repo, local: true })).map((session) => [session.sessionId, session.account ?? null])).toEqual([[LIVE, null]])
  })

  it("live() gives the live Session of the account folder with that account's id (mutation-2026-12-13-r3 ticket 09)", async () => {
    // Only the live Sessions, the history not read: the Project's live list must still tell the second account's
    // Session from one of the first account.
    const { claudeHomeFolders } = await import('../../src/main/storage/vendor-homes')
    const registry = new ClaudeHomeRegistry({ homes: () => claudeHomeFolders(), listWorktrees: async () => [] })
    const live = await registry.live({ path: repo, local: true })
    expect(live.map((session) => [session.sessionId, session.account])).toEqual([[LIVE, workId]])
  })
```

- Что делает: первый test держит один registry и меняет ответ `homes` между чтениями: сначала `a1`, потом `null`, и
  требует, чтобы после второго чтения ни живая Session, ни история не несли `account`. Второй test берёт список папок
  Machine (первая папка и папка второго account-а) и требует от `live()` живую Session второй папки с id её account-а.
- Почему здесь: Ticket просит test-ы в этом файле рядом с test-ом списка Sessions двух папок; fixture файла уже держит
  папку второго account-а с живым процессом.
- Без него: M6 и M7 выживают — старый test зовёт только `sessions()` и не меняет account папки.
- Требование: [Что делаем](../issues/09-account-папки-снимается-и-есть-у-живых-sessions.md#что-делаем)
- Риски и пробелы test-ов: первый test проверяет одну папку; список из двух папок, где снимается account второй, не
  проверен.

## 5. Как проверено

- Mutant M6 (`if (account !== null) this.accounts.set(folder, account)` вместо снятия и пометки):
  `node scripts/vitest-electron.mjs test/contract/vendor-account-homes.test.ts` — exit 1, красный первый новый test.
- Mutant M7 (`live()` без `withAccount`): та же команда — exit 1, красный второй новый test.
- Без mutant-ов: та же команда — exit 0, 9 test-ов; `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Почему первый test держит один и тот же registry на оба чтения, а не создаёт новый?
   Ответ: пометка живёт в registry между чтениями; новый registry начал бы без старой пометки, и M6 выжил бы.
   Строки: `test/contract/vendor-account-homes.test.ts:176-179`, `src/main/claude-home/registry.ts:1274-1275`
2. Почему M7 не ловил прежний test списка Sessions двух папок?
   Ответ: он зовёт `sessions()`, который добавляет `account` сам, а не через `live()`.
   Строки: `test/contract/vendor-account-homes.test.ts:157`, `src/main/claude-home/registry.ts:1334`
