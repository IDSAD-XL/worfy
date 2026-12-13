# Code story — mutation-2026-12-13-r12 01: Limits Codex идут по аккаунту Project-а, первый аккаунт Codex — Limits Machine

Kind: pr · Epic: mutation-2026-12-13-r12 · Ticket: 01 · PR: - · Language: ru

## 1. Что было не так

Limits (окна расхода Vendor-а: 5 часов, неделя) хранятся по аккаунту Vendor-а. Mutation testing нашёл два выживших
mutant-а. S20-M1: Limits Project-а берут окна Codex у tracker-а Machine, а не у аккаунта Codex, который назначил
Project; ожидание Limits у Autopilot и прогноз старта планируют по чужому аккаунту. S20-M2: первым аккаунтом считается
только `claude-first`; `codex-first` получает свой пустой tracker, и Project на первом аккаунте Codex видит свои Limits
Codex неизвестными. Существующие test-ы проверяли только Claude.

- Требование: [Что происходит](../issues/01-limits-codex-идут-по-аккаунту-project-а.md#что-происходит)

## 2. Правило «первый аккаунт любого Vendor-а — Limits Machine»

Code: `src/main/agent/limits.ts:51-52` · key lines: 52

```ts
/** Whether `account` is the first account of a Vendor, or no account is named: either keeps the files of the Machine's one account. */
export const isFirstAccount = (account: string | null | undefined): boolean => account === null || account === undefined || VENDOR_IDS.some((vendor) => firstVendorAccountId(vendor) === account)
```

- Что делает: `null`, `undefined` и первый id любого Vendor-а (`claude-first`, `codex-first`) ведут к одному tracker-у
  Machine и к файлам `limits.json` и `statusline-limits.json`. Код не менялся: новые test-ы на нём зелёные.
- Почему здесь: Ticket называет эту строку местом mutant-а S20-M2; почему первый аккаунт каждого Vendor-а делит один
  tracker — так записано в комментарии к `LimitsByAccount`: Claude и первые аккаунты других Vendor-ов остаются там, где
  были до аккаунтов.
- Без него: опрос Codex пишет в `limits.of(null)`, а Project на `codex-first` читает пустой tracker.
- Требование: [Что происходит](../issues/01-limits-codex-идут-по-аккаунту-project-а.md#что-происходит)
- Риски и пробелы test-ов: третьего Vendor-а в `VENDOR_IDS` test не перебирает; проверены только `claude-first` (старый
  test) и `codex-first` (новый).

## 3. Окна Vendor-а — по аккаунту, который назвал Project

Code: `src/main/agent/limits.ts:430-436` · key lines: 434

```ts
  /** The Limits of the accounts `accountOf` names, one per Vendor: Claude's state of its Claude account, each other Vendor's windows of its own. */
  forAccounts(accountOf: (vendor: VendorId) => string): LimitsSource {
    return {
      snapshot: () => this.of(accountOf('claude')).snapshot(),
      windowsOf: (vendor) => ((VENDOR_IDS as readonly string[]).includes(vendor) ? this.of(accountOf(vendor as VendorId)) : this.first).windowsOf(vendor),
    }
  }
```

- Что делает: для известного Vendor-а берёт tracker аккаунта, который `accountOf` назвал этому Vendor-у; для неизвестного
  — tracker Machine. `projectLimitsDeps` (`src/main/agent/project-limits.ts`) зовёт его с аккаунтом Project-а.
- Почему здесь: Ticket называет строку `:434` местом mutant-а S20-M1; причина выбора по Vendor-у — not recorded сверх
  комментария метода.
- Без него: Project на втором аккаунте Codex получает окна первого аккаунта Codex.
- Требование: [Что происходит](../issues/01-limits-codex-идут-по-аккаунту-project-а.md#что-происходит)
- Риски и пробелы test-ов: ветка «Vendor не из `VENDOR_IDS` — tracker Machine» своим test-ом не покрыта.

## 4. Два новых test-а

Code: `test/contract/limits-accounts.test.ts:182-199` · key lines: 185, 186, 189, 190, 196, 197

```ts
  it('give a Project the Codex windows of the Codex account it names, and another Project those of the first account', () => {
    const limits = new LimitsByAccount({ dataDir, now: () => NOW, watch: null, accounts: () => CODEX_ACCOUNTS })
    open.push(limits)
    limits.of(null).setWindows('codex', codexWindows(10))
    limits.of(CODEX_WORK).setWindows('codex', codexWindows(90))
    const deps = projectLimitsDeps(limits, (projectId, vendor) => (projectId === 'work' && vendor === 'codex' ? CODEX_WORK : firstVendorAccountId(vendor)))

    expect(deps.windows('codex', 'work')?.map((window) => window.usedPercent)).toEqual([90])
    expect(deps.windows('codex', 'own')?.map((window) => window.usedPercent)).toEqual([10])
  })

  it('keep the first Codex account on the Machine Limits and its files, as the first Claude account is', () => {
    const limits = new LimitsByAccount({ dataDir, now: () => NOW, watch: null, accounts: () => CODEX_ACCOUNTS })
    open.push(limits)
    expect(limits.of(firstVendorAccountId('codex'))).toBe(limits.of(null))
    expect(limitsFileOf('codex-first')).toBe(LIMITS_FILE)
    expect(statuslineFileOf('codex-first')).toBe(STATUSLINE_FILE)
  })
```

- Что делает: первый test кладёт разные окна Codex tracker-у Machine (10 %) и второму аккаунту Codex (90 %) и требует,
  чтобы каждый Project получил окна своего аккаунта. Второй test требует, чтобы `codex-first` был tracker-ом Machine и
  писал в те же файлы, что первый аккаунт Claude.
- Почему здесь: Ticket просит test-ы в этом файле, рядом с блоком «the Limits wait of an Autopilot run», по образцу его
  test-а и `limitsByAccount`. Свой список `CODEX_ACCOUNTS` расширяет `ACCOUNTS`, не меняя его: иначе изменились бы
  существующие test-ы.
- Без него: любой из двух mutant-ов проходит незамеченным.
- Требование: [Готово, когда](../issues/01-limits-codex-идут-по-аккаунту-project-а.md#готово-когда)
- Риски и пробелы test-ов: окна ставятся прямо через `setWindows`, без опроса драйвера Codex; ожидание Limits у
  Autopilot на Codex test не проходит целиком.

## 5. Как проверено

- Без mutant-ов: `node scripts/vitest-electron.mjs test/contract/limits-accounts.test.ts` — exit 0, 8 из 8.
- Mutant S20-M1 (`windowsOf: (vendor) => this.first.windowsOf(vendor)`): та же команда — exit 1, красный первый test.
- Mutant S20-M2 (`VENDOR_IDS.slice(0, 1).some(...)`): та же команда — exit 1, красные оба новых test-а.
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Почему с mutant-ом S20-M2 краснеет и первый test, хотя он про второй аккаунт Codex?
   Ответ: Project `own` назначает Codex `codex-first`; с mutant-ом это отдельный пустой tracker, а окна на 10 % лежат у
   tracker-а Machine, поэтому `own` получает пусто вместо 10 %.
   Строки: `src/main/agent/limits.ts:52`, `test/contract/limits-accounts.test.ts:185`, `test/contract/limits-accounts.test.ts:190`
2. Зачем первому test-у два Project-а, а не только `work`?
   Ответ: `work` ловит чтение окон у Machine вместо аккаунта (S20-M1); `own` проверяет, что Project на первом аккаунте
   читает окна Machine, и ловит отрыв `codex-first` от Machine (S20-M2).
   Строки: `test/contract/limits-accounts.test.ts:189-190`
