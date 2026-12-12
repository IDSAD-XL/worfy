# Code story — worfy-mcp-accounts 01: «Accounts» и «On in» у Integration — модель, модуль «какие Integration-ы получает Session», Autopilot, экраны

Kind: pr · Epic: worfy-mcp-accounts · Ticket: 01 · PR: - · Language: ru

## 1. Что было не так

Integration включалась только записью в настройках Project-а, и любая Session Project-а получала её, под каким бы Vendor
account Project ни работал. Нельзя было включить Integration сразу во всех Project-ах и нельзя было запретить рабочую
Integration личному аккаунту. Решение о том, что получает Session, было размазано: Session Claude и Session Codex сами
читали записи Project-а и передавали их в proxy.

- Требование: [Что происходит](../issues/01-accounts-и-on-in-у-integration.md#что-происходит)

## 2. «Accounts» сильнее всего, «On in: all» — запись без галочки Autopilot

Code: `src/shared/integrations/types.ts:98-109` · key lines: 100, 108

```ts
export function integrationAllowed(integration: Pick<Integration, 'accounts'>, vendor: VendorId, account: string): boolean {
  const allowed = integrationAccounts(integration, vendor)
  return allowed === 'all' || allowed.includes(account)
}

/**
 * How a Project uses `integration`: its own entry of `entries`, else — for an Integration «On in: all» — the entry of a
 * Project that has not touched it (newProjectIntegration: on, tools All, Autopilot off); null when it has neither.
 */
export function projectEntryOf(integration: Pick<Integration, 'id' | 'onIn'>, entries: readonly ProjectIntegration[]): ProjectIntegration | null {
  return entries.find((entry) => entry.id === integration.id) ?? (integrationOnIn(integration) === 'all' ? newProjectIntegration(integration.id) : null)
}
```

- Что делает: `integrationAllowed` проверяет строку «Accounts» нужного Vendor-а — All или список id. `projectEntryOf`
  отдаёт свою запись Project-а, а для «On in: all» без записи — запись по умолчанию: включена, tools All, Autopilot
  выключен. Запись с `enabled: false` остаётся своей записью — это «Off here».
- Почему здесь: Ticket называет `src/shared/integrations/types.ts` в «Где в коде»; правила — решения советника 1–3 spec-а:
  «Accounts» по Vendor-у, «Accounts» сильнее «On in», «On in: all» не ставит галочку Autopilot. Функции в shared,
  потому что их читают и main, и экран Project-а.
- Без него: Integration «On in: all» не дошла бы до Project-а без записи, а при `autopilot: true` по умолчанию попала бы в
  Session без человека.
- Требование: [Что строить, п. 1–2](../issues/01-accounts-и-on-in-у-integration.md#что-строить)
- Риски и пробелы test-ов: оба поля необязательны, старый `integrations.json` читается как `projects` и All; test этого
  — в `test/contract/integrations-store.test.ts`.

## 3. Один модуль решает, что получает Session

Code: `src/main/integrations/session-set.ts:41-56` · key lines: 43, 45, 46, 51, 56

```ts
export function integrationsOn(input: IntegrationsOnInput): ProjectIntegration[] {
  const machine = new Map(input.integrations.map((integration) => [integration.id, integration]))
  const own = input.entries.filter((entry) => machine.has(entry.id))
  const global = input.integrations.flatMap((integration) => {
    if (input.entries.some((entry) => entry.id === integration.id)) return []
    const entry = projectEntryOf(integration, input.entries)
    return entry === null ? [] : [entry]
  })
  return [...own, ...global].filter((entry) => {
    const integration = machine.get(entry.id)
    return entry.enabled && integration !== undefined && integrationAllowed(integration, input.vendor, input.account)
  })
}

/** Whether a Session gets an entry that is on: one a person is at always, one without a person only «Available to Autopilot». */
export const givenTo = (entry: ProjectIntegration, unattended: boolean): boolean => !unattended || entry.autopilot
```

- Что делает: сначала свои записи Project-а в их порядке, затем Integration-ы «On in: all» без записи в порядке Machine;
  остаются включённые и разрешённые аккаунту Session. `givenTo` оставляет Session без человека только записи с
  Autopilot; его зовёт `sessionIntegrationNames` в `src/main/integrations/proxy.ts`. `readIntegrationsOn` берёт аккаунт
  Project-а для Vendor-а через `projectVendorAccount`.
- Почему здесь: п. 3 Ticket-а — «Один модуль отвечает… Все места… спрашивают этот модуль»; папка
  `src/main/integrations/` названа в «Где в коде», имя файла — предложение агента.
- Без него: Session Claude и Session Codex решали бы каждая сама, и одна из них могла бы пропустить «Accounts».
- Требование: [Что строить, п. 3](../issues/01-accounts-и-on-in-у-integration.md#что-строить)
- Риски и пробелы test-ов: аккаунт — текущий аккаунт Project-а, а не `SessionStart.account`: тот до драйверов ещё не
  доходит (Ticket 08 `worfy-accounts`). Session продолжается только под текущим аккаунтом Project-а
  (`sameSessionAccount`), но Session, уже идущая при смене аккаунта, держит свой набор до Restart.

## 4. Codex спрашивает модуль со своей строкой «Accounts»

Code: `src/main/vendors/codex/mcp.ts:300-302` · key lines: 301

```ts
    const [{ readIntegrationsOn }, { sessionIntegrations, signInNeeded }] = await Promise.all([import('../../integrations/session-set'), import('../../integrations/proxy')])
    const entries = readIntegrationsOn({ dataDir: dir, machine: deps.store, vendor: 'codex' })
    return sessionIntegrations({ entries, store: deps.store, proxy: deps.proxy, unattended, taken: deps.taken(cwd) }).map((each) => ({
```

- Что делает: Session Codex получает записи от модуля для Vendor-а `codex`; Session Claude делает то же с `claude` в
  `projectIntegrationsResolver` (`src/main/vendors/claude/query.ts`), строки работающей Session — в
  `integrationRowFacts`.
- Почему здесь: файл назван в «Где в коде» («через модуль»); строка на Vendor — решение советника 1 spec-а.
- Без него: Session Codex проверяла бы строку Claude; мутант `vendor: 'claude'` здесь краснит два случая таблицы.
- Требование: [Что строить, п. 3](../issues/01-accounts-и-on-in-у-integration.md#что-строить)
- Риски и пробелы test-ов: Codex проверен по `config` resolver-а, который получил бы fake app-server, без запуска
  процесса — как в `test/contract/integrations-autopilot.test.ts`.

## 5. Список Project-а называет, кому не разрешена Integration

Code: `src/main/ipc/integrations.ts:238-254` · key lines: 247, 249, 250

```ts
    defineHandler(integrationsList, ({ projectId }) => {
      const settings = readProjectSettings(dataDirOf(projectId))
      const entries = settings.integrations ?? []
      const choices = accountChoices()
      const labelOf = (id: string): string => choices.find((choice) => choice.id === id)?.label ?? id
      const items = store()
        .list()
        .map((integration) => ({
          integration,
          project: projectEntryOf(integration, entries),
          blocked: VENDOR_IDS.flatMap((vendor) => {
            const account = projectVendorAccount(settings, vendor)
            return integrationAllowed(integration, vendor, account) ? [] : [{ vendor, account: labelOf(account) }]
          }),
        }))
      return { items, accounts: choices }
    }),
```

- Что делает: для каждой Integration — запись Project-а (с «On in: all») и аккаунты Project-а по Vendor-ам, которым она не
  разрешена, по метке; плюс аккаунты Machine с метками, без email. Новые каналы `integrations.setOnIn` и
  `integrations.setAccounts` — `project` `write`, их может звать Linked machine с полным доступом.
- Почему здесь: файлы каналов названы в «Где в коде»; Linked machine меняет «On in» и «Accounts» — п. 6 Ticket-а.
- Без него: экран Project-а не мог бы сказать «Off: not allowed for "Personal"», а Linked machine не знала бы аккаунтов:
  канал `vendors.accounts` — `local`.
- Требование: [Что строить, п. 4–6](../issues/01-accounts-и-on-in-у-integration.md#что-строить)
- Риски и пробелы test-ов: метки аккаунтов идут по связи с Linked machine; email и организация — нет.

## 6. Строка Project-а говорит причину

Code: `src/renderer/integrations/model.ts:118-125` · key lines: 122, 124

```ts
export function notAllowedText(blocked: readonly BlockedAccount[]): string | null {
  if (blocked.length === 0) return null
  if (offForEveryVendor(blocked)) {
    const labels = [...new Set(blocked.map((each) => each.account))]
    return labels.length === 1 ? `Off: not allowed for "${labels[0]}"` : `Off: not allowed for ${blocked.map((each) => `"${each.account}" (${VENDOR_LABELS[each.vendor]})`).join(', ')}`
  }
  return blocked.map((each) => `Off in ${VENDOR_LABELS[each.vendor]}: not allowed for "${each.account}"`).join('; ')
}
```

- Что делает: выключена для обоих Vendor-ов — «Off: not allowed for "Personal"»; для одного — «Off in Codex: not allowed
  for "Work"», потому что Session другого Vendor-а Integration ещё получает.
- Почему здесь: текст строки задан п. 4 Ticket-а; форма для одного Vendor-а — не записано, выбор агента.
- Без него: строка выглядела бы включённой, а Session её не получала бы.
- Требование: [Что строить, п. 4–5](../issues/01-accounts-и-on-in-у-integration.md#что-строить)
- Риски и пробелы test-ов: вид экрана проверен unit test-ом, не снимком; e2e нет.

## 7. Что сознательно не меняли

- Записи Project-а `{ id, enabled, tools, autopilot }` и `src/main/projects/settings.ts` не менялись: «On in: all»
  считается при чтении, в `settings.json` ничего не пишется, пока Project не нажмёт «Off here» или другую галочку.
- ADR не писали: дополнение к ADR-0111 — Ticket 04 этого Epic-а.

## 8. Как проверено

- `node scripts/vitest-electron.mjs` по 38 файлам unit и contract test-ов затронутых модулей — exit 0 (834 test-а).
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.
- Мутанты: без `integrationAllowed` — 10 красных; Codex со строкой Claude — 2; «On in: all» с Autopilot — 2;
  `integrations.list` без `projectEntryOf` — 1; Health без «On in: all» — 1.

## Проверить себя

1. Почему Integration «On in: all» не попадает в Autopilot Project-а, который её не трогал?
   - Ответ: запись по умолчанию из `projectEntryOf` — `newProjectIntegration`, у неё `autopilot: false`, а `givenTo`
     отдаёт Session без человека только записи с Autopilot.
   - Строки: `src/shared/integrations/types.ts:108`, `src/main/integrations/session-set.ts:56`
2. Integration разрешена только «Work», Project включил её своей записью и работает под «Personal». Что решит, и где?
   - Ответ: `integrationAllowed` в `integrationsOn` отсечёт её после проверки `enabled`: «Accounts» сильнее записи
     Project-а.
   - Строки: `src/main/integrations/session-set.ts:51`
3. Откуда экран Linked machine знает метки аккаунтов, если `vendors.accounts` ей закрыт?
   - Ответ: `integrations.list` (`project` `read`) отдаёт `accounts` — id, Vendor и метку, без email.
   - Строки: `src/main/ipc/integrations.ts:253`

## 9. Что нашёл review и что осталось

> VERIFIED
>
> Round 2 delta 4d3ba1d5f..64b52e9bd checked by the Orchestrator.
> - test/unit/link-access.test.ts:507-512 — integrations.setAccounts and integrations.setOnIn are in the write list; the two failing tests (:598, :607) pass.
> - src/renderer/integrations/IntegrationsSection.tsx:233-250 — after setOnIn/setAccounts the Project tab reads integrations.list again; a counter drops an older answer; a failed read keeps main's answer.
> - src/renderer/settings/IntegrationsSection.tsx:85-89 — Settings reloads the Machine list, so «Used in» follows «On in».
> - New unit tests (red first, each with its mutant red per the implementer; I re-ran them green).
> Commands: node scripts/vitest-electron.mjs test/unit/link-access.test.ts test/unit/integrations-section.test.tsx test/unit/settings-integrations.test.tsx test/contract/integrations-session-set.test.ts test/contract/integrations-store.test.ts exit 0 (115).
>
> Review depth: medium — ticket worfy-mcp-accounts 01, narrow round on the rework delta
> Review tokens: not measured

Code: `test/unit/link-access.test.ts:507-512` · key lines: 507

```ts
    'integrations.setAutopilot',
    'integrations.setEnabled',
    'integrations.setTools',
    // «On in» and «Accounts» of an Integration (worfy-mcp-accounts ticket 01): no secret, a Linked machine with full access changes them.
    'integrations.setAccounts',
    'integrations.setOnIn',
```

Code: `src/renderer/integrations/IntegrationsSection.tsx:233-250` · key lines: 233

```tsx
  /**
   * A change of «On in» or «Accounts» (worfy-mcp-accounts ticket 01), shown when main took it. The Project's entry and the
   * accounts it is not allowed for follow from both, so the list is read again; a failed read keeps main's answer alone.
   */
  const changeIntegration = async (id: string, apply: () => Promise<IpcResult<{ integration: Integration }>>): Promise<void> => {
    const result = await apply()
    if (!result.ok) return setProblem(result.error)
    setProblem(undefined)
    setItems((was) => was?.map((item) => (item.integration.id === id ? { ...item, integration: result.value.integration } : item)))
    // Two changes in a row: only the read of the last one is shown, whichever answer comes first.
    const read = ++rereads.current
    const list = await call('integrations.list', { projectId: project.id })
    if (!list.ok || read !== rereads.current) return
    setItems(list.value.items)
    setAccounts(list.value.accounts ?? [])
    const now = list.value.items.find((item) => item.integration.id === id)
    if (now?.project?.enabled === true && tools[id] === undefined && statuses[id]?.state !== 'needs-sign-in') void test(id)
  }
```

Code: `src/renderer/settings/IntegrationsSection.tsx:85-89` · key lines: 85

```tsx
  const changed = (result: IpcResult<{ integration: Integration }>): void => {
    if (!result.ok) return setProblem(result.error)
    setProblem(undefined)
    setItems((was) => was?.map((item) => (item.integration.id === result.value.integration.id ? { ...item, integration: result.value.integration } : item)))
    load()
```
