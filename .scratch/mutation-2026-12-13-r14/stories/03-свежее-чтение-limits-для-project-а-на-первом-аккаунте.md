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
- Риски и пробелы test-ов: ветка для не первого аккаунта этим test-ом не проверена; её держит
  `test/unit/limits-accounts.test.ts`.

## 3. Test

Code: `test/unit/limits-usage.test.ts:165-176` · key lines: 171, 172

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

## 4. Как проверено

- `node scripts/vitest-electron.mjs test/unit/limits-usage.test.ts test/unit/limits-accounts.test.ts` — exit 0
  без mutant-а (53 test-а).
- Mutant S26-M1 «удалено `&& !VENDOR_IDS.some((each) => firstVendorAccountId(each) === account)`» (`:348`) — exit 1,
  новый test красный: `app.queries` длины 1.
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
   Строки: `test/unit/limits-usage.test.ts:168-172`
