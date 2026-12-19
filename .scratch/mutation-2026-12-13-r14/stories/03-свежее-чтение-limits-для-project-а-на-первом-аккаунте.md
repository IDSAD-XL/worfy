# Code story — mutation-2026-12-13-r14 03: свежее чтение Limits для Project-а на первом аккаунте спрашивает Limits, а не отвечает сразу

Kind: pr · Epic: mutation-2026-12-13-r14 · Ticket: 03 · PR: - · Language: ru

## 1. Что было не так

`refreshAppUsage(maxAgeMs, vendor, projectId)` читает Limits заново, когда они старше `maxAgeMs`: так Autopilot
смотрит на свежие числа перед Wave. Аккаунт берётся у Project-а. Первый аккаунт Vendor-а читает основной refresher
приложения, остальные — `AccountRefreshers`. Ни один test не звал `refreshAppUsage` с Project-ом, и mutant S26-M1
(удалена проверка первого аккаунта на `:348`) оставался зелёным.

- Требование: [Что происходит](../issues/03-свежее-чтение-limits-для-project-а-на-первом-аккаунте.md#что-происходит)

## 2. Выбор refresher-а по аккаунту Project-а

Code: `src/main/agent/limits-usage.ts:346-350` · key lines: 348, 349

```ts
export function refreshAppUsage(maxAgeMs: number, vendor?: string, projectId?: string): Promise<void> {
  const account = projectId === undefined || appAccountOf === null ? null : appAccountOf(projectId, vendor ?? CLAUDE_VENDOR)
  if (account !== null && appAccountRefreshers !== null && !VENDOR_IDS.some((each) => firstVendorAccountId(each) === account)) return appAccountRefreshers.refreshIfOlder(account, maxAgeMs, vendor)
  return appRefresher === null ? Promise.resolve() : appRefresher.refreshIfOlder(maxAgeMs, vendor)
}
```

- Что делает: Project на не первом аккаунте читается через `AccountRefreshers`; Project на первом аккаунте и вызов
  без Project-а — через основной refresher.
- Почему здесь: Ticket называет `refreshAppUsage` и строку `:348`; код не менялся, PR его только проверяет.
- Без него: Project на первом аккаунте уходит в `AccountRefreshers`, который первый аккаунт не ведёт и отвечает
  сразу (`:315`–`:317`). Решение Autopilot опирается на числа до 30 минут давности.
- Требование: [Что происходит](../issues/03-свежее-чтение-limits-для-project-а-на-первом-аккаунте.md#что-происходит)
- Риски и пробелы test-ов: обе ветки держат два новых test-а в `test/unit/limits-usage.test.ts` (шаги 3 и 4):
  Project на первом аккаунте идёт в основной refresher, Project на втором — в `AccountRefreshers`.
  `test/unit/limits-accounts.test.ts` зовёт `AccountRefreshers.refreshIfOlder` напрямую и `refreshAppUsage` не
  проверяет. Чтение второго аккаунта, который в работе, новыми test-ами не проверено: `appAccountsInUse` здесь `[]`.

## 3. Test первого аккаунта

Code: `test/unit/limits-usage.test.ts:166-177` · key lines: 172, 173

```ts
  it('refreshAppUsage for a Project on the first account asks the usage again through the app\'s own refresher, not the refreshers of the other accounts (mutation-2026-12-13-r14 ticket 03)', async () => {
    const stop = await installLimitsRefresh({})
    try {
      await vi.waitFor(() => expect(app.recorded).toHaveLength(1))
      expect(app.queries).toHaveLength(1)
      // appProjectAccountOf answers claude-first for p1: the first account, which only the app's refresher reads.
      await refreshAppUsage(0, 'claude', 'p1')
      expect(app.queries).toHaveLength(2)
    } finally {
      stop()
    }
  })
```

- Что делает: запускает refresher приложения над подменённым SDK, ждёт первой записи, затем зовёт свежее чтение для
  Project-а `p1`, чей аккаунт по подмене `project-limits` — `claude-first`. Чтение с пределом 0 мс обязано спросить
  usage ещё раз.
- Почему здесь: Ticket называет этот файл, блок «the app's Limits probe and refresher» и test-образец рядом; новых
  подмен не добавлено.
- Без него: mutant S26-M1 остаётся зелёным.
- Требование: [Готово, когда](../issues/03-свежее-чтение-limits-для-project-а-на-первом-аккаунте.md#готово-когда)
- Риски и пробелы test-ов: проверен только Vendor `claude`; первый аккаунт Codex идёт той же строкой `:348`.

## 4. Test второго аккаунта

Code: `test/unit/limits-usage.test.ts:179-198` · key lines: 181, 189, 190, 191, 192

```ts
  it('refreshAppUsage for a Project on a second account goes to the refreshers of the other accounts, not the app\'s own refresher (mutation-2026-12-13-r14 ticket 03)', async () => {
    // Only for this test: p2 is on the second Claude account; the module's own stand-in answers the first account for every Project.
    const accountOf = vi.spyOn(projectLimits, 'appProjectAccountOf').mockImplementation((projectId: string, vendor: string) => (projectId === 'p2' ? `${vendor}-second` : `${vendor}-first`))
    const inUse = vi.spyOn(projectLimits, 'appAccountsInUse')
    const stop = await installLimitsRefresh({})
    try {
      await vi.waitFor(() => expect(app.recorded).toHaveLength(1))
      expect(app.queries).toHaveLength(1)
      const asked = inUse.mock.calls.length
      // claude-second is not in use here, so the account refreshers look it up again and answer at once.
      await refreshAppUsage(0, 'claude', 'p2')
      expect(accountOf).toHaveBeenCalledWith('p2', 'claude')
      expect(inUse.mock.calls.length).toBe(asked + 1)
      expect(app.queries).toHaveLength(1)
    } finally {
      stop()
      accountOf.mockRestore()
      inUse.mockRestore()
    }
  })
```

- Что делает: только на время test-а подменяет ответ `appProjectAccountOf` через `vi.spyOn`: Project `p2` — на
  аккаунте `claude-second`. Свежее чтение для `p2` должно пройти через `AccountRefreshers`: тот ещё раз спрашивает,
  какие аккаунты в работе (`appAccountsInUse`), и основной refresher к SDK не идёт (`app.queries` остаётся длины 1).
- Почему здесь: замечание review к PR — mutant «`===` → `!==`» на `:348` оставался зелёным. Общие подмены файла
  (`vi.mock` для `project-limits`) не менялись; spy снимается в `finally`.
- Без него: при `!==` любой Project читается основным refresher-ом, то есть Project на втором аккаунте получает
  Limits первого аккаунта.
- Требование: [Готово, когда](../issues/03-свежее-чтение-limits-для-project-а-на-первом-аккаунте.md#готово-когда)
- Риски и пробелы test-ов: второй аккаунт здесь не в работе, поэтому `AccountRefreshers` отвечает сразу; само чтение
  второго аккаунта не проверено.

## 5. Как проверено

- `node scripts/vitest-electron.mjs test/unit/limits-usage.test.ts test/unit/limits-accounts.test.ts` — exit 0
  без mutant-а (54 test-а).
- Mutant S26-M1 «удалено `&& !VENDOR_IDS.some((each) => firstVendorAccountId(each) === account)`» (`:348`) — exit 1,
  красный test первого аккаунта: `app.queries` длины 1.
- Mutant A «`firstVendorAccountId(each) === account` → `!==`» (`:348`) — exit 1, красный test второго аккаунта:
  `appAccountsInUse` не спрошен ещё раз.
- Mutant «основной refresher не зовётся: `return Promise.resolve()`» (`:349`) — exit 1, новый test красный.
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Почему с mutant-ом S26-M1 test видит один вопрос к SDK, а не ошибку?
   Ответ: `AccountRefreshers.refreshIfOlder` для аккаунта, которого он не ведёт, отвечает сразу пустым
   `Promise.resolve()`, ничего не спрашивая.
   Строки: `src/main/agent/limits-usage.ts:315-317`
2. Зачем test ждёт первой записи перед свежим чтением?
   Ответ: иначе второй вопрос мог бы совпасть с первым, который refresher задаёт сам при старте; после записи
   первый вопрос закончен, и второй может прийти только от `refreshAppUsage`.
   Строки: `test/unit/limits-usage.test.ts:169-173`
3. Как test второго аккаунта отличает «пошёл в `AccountRefreshers`» от «пошёл в основной refresher», если оба
   могут ничего не спросить у SDK?
   Ответ: только `AccountRefreshers.refreshIfOlder` для аккаунта не в работе зовёт `sync()`, а тот ещё раз спрашивает
   `appAccountsInUse`; test ждёт ровно одного нового вызова.
   Строки: `test/unit/limits-usage.test.ts:187-191`
