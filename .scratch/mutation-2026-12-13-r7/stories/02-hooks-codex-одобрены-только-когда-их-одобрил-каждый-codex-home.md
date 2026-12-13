# Code story — mutation-2026-12-13-r7 02: Hooks Codex одобрены, только когда их одобрил каждый CODEX_HOME

Kind: pr · Epic: mutation-2026-12-13-r7 · Ticket: 02 · PR: - · Language: ru

## 1. Что было не так

Прогон mutation testing нашёл выжившего mutant-а в `accountHooksTrust` (`src/main/ipc/harness.ts:138`): `every` →
`some`. С ним кнопка «Check again» шага «Approve the Harness hooks in Codex» считает hooks Harness одобренными, когда
их одобрил хотя бы один CODEX_HOME из папок Codex account-ов, и шаг больше не спрашивает. Codex Session под другим
account-ом тогда идёт без hooks Harness. Test-ы оставались зелёными: функция приватна, а handler `harness.codexHooks`
не вызывал ни один test. Ticket — только test-ы; код верен, правки кода нет.

- Требование: [Что происходит](../issues/02-hooks-codex-одобрены-только-когда-их-одобрил-каждый-codex-home.md#что-происходит)

## 2. Драйвер Codex с ответами по папкам

Code: `test/contract/harness-changed.test.ts:110-131` · key lines: 117, 122, 124, 125

```ts
vi.mock('../../src/main/vendors/registry', async (original) => {
  const actual = await original<typeof import('../../src/main/vendors/registry')>()
  return {
    ...actual,
    vendorDriver: (id: Parameters<typeof actual.vendorDriver>[0]) => {
      const driver = actual.vendorDriver(id)
      const part = codexHooks.part
      if (id !== 'codex' || part === null) return driver
      return {
        ...driver,
        harnessHooks: {
          refusal: 'the hooks of the Harness are not approved in Codex',
          trust: () => Promise.resolve(part.trust),
          trustIn: (home: string) => {
            codexHooks.asked.push(home)
            return Promise.resolve(part.trustIn[home] ?? 'unknown')
          },
        },
      }
    },
  }
})
```

- Что делает: пока test не задал сценарий (`codexHooks.part` равно null), `vendorDriver` отдаёт настоящий драйвер. Со
  сценарием у драйвера Codex подменена часть `harnessHooks`: `trust()` — ответ CODEX_HOME по умолчанию, `trustIn` —
  ответ по папке account-а, и каждая спрошенная папка записывается в `codexHooks.asked`.
- Почему здесь: Ticket в «Что делаем», п. 1, предлагает именно mock `../../src/main/vendors/registry` с
  `importOriginal`; остальные test-ы файла сценарий не задают и получают настоящий драйвер.
- Без него: handler спрашивал бы настоящий Codex, а под vitest его нет — ответ был бы не тем, который задаёт test.
- Требование: [Что делаем, п. 1](../issues/02-hooks-codex-одобрены-только-когда-их-одобрил-каждый-codex-home.md#что-делаем)
- Риски и пробелы test-ов: настоящий `trustIn` драйвера Codex здесь не работает; его проверяет
  `test/contract/codex-harness-hooks.test.ts`.

## 3. Два account-а, один не одобрил

Code: `test/contract/harness-changed.test.ts:336-367` · key lines: 340, 341, 356, 365, 366

```ts
  beforeAll(async () => {
    mkdirSync(work, { recursive: true })
    mkdirSync(side, { recursive: true })
    const { vendorAccountStore } = await import('../../src/main/vendors/accounts-store')
    added.push(vendorAccountStore().add({ vendor: 'codex', label: 'Work', folder: work, firstLabel: 'Personal' }).id)
    added.push(vendorAccountStore().add({ vendor: 'codex', label: 'Side', folder: side }).id)
  })

  afterAll(async () => {
    const { vendorAccountStore } = await import('../../src/main/vendors/accounts-store')
    for (const id of added) vendorAccountStore().remove(id)
    codexHooks.part = null
  })

  /** "Check again" as window `first` calls it, with the installer's status read as `installed`. */
  async function checkAgain(trustIn: Record<string, HarnessHooksTrust>): Promise<IpcResult<unknown>> {
    codexHooks.part = { trust: 'approved', trustIn }
    codexHooks.asked.length = 0
    const call = await firstWindowCaller()
    const { appInstaller } = await import('../../src/main/ipc/harness')
    const read = vi.spyOn(appInstaller(), 'status').mockResolvedValue(installed)
    try {
      return await call('harness.codexHooks')
    } finally {
      read.mockRestore()
    }
  }

  it('the default CODEX_HOME approves, one account approves and the other does not: `not-approved`', async () => {
    expect(await checkAgain({ [work]: 'approved', [side]: 'not-approved' })).toStrictEqual({ ok: true, value: { trust: 'not-approved', status: installed } })
    expect([...codexHooks.asked].sort()).toStrictEqual([side, work])
  })
```

- Что делает: кладёт два Codex account-а с настоящими папками в список account-ов Machine (`WORFY_DATA_DIR` — папка
  test-а) и зовёт `harness.codexHooks` как окно `first`. CODEX_HOME по умолчанию отвечает `approved`, папки —
  `approved` и `not-approved`; ответ handler-а — `not-approved`, и спрошены обе папки.
- Почему здесь: Ticket называет этот файл, `firstWindowCaller` и папки под `env.scratch`. Status installer-а читается
  через `vi.spyOn` на экземпляре `appInstaller()`: fake installer файла отвечает на `status()` отказом («not read in
  this test»), и так он остаётся без изменений для остальных test-ов.
- Без него: mutant «`every` → `some`» (`harness.ts:138`) выживает — с ним этот test получает `approved`.
- Требование: [Готово, когда](../issues/02-hooks-codex-одобрены-только-когда-их-одобрил-каждый-codex-home.md#готово-когда)
- Риски и пробелы test-ов: случай, когда папка account-а не существует (`existsSync`, `harness.ts:133`), и случай
  без `trustIn` у драйвера (`unknown`) не проверены. Событие `harness.changed` после `approved` здесь не видно: под
  vitest у installer-а нет части Codex (`codexHarness` равен null).

## 4. Все одобрили — `approved`; одна папка не знает — `unknown`

Code: `test/contract/harness-changed.test.ts:369-376` · key lines: 370, 375

```ts
  it('the default CODEX_HOME and both accounts approve: `approved`', async () => {
    expect(await checkAgain({ [work]: 'approved', [side]: 'approved' })).toStrictEqual({ ok: true, value: { trust: 'approved', status: installed } })
    expect([...codexHooks.asked].sort()).toStrictEqual([side, work])
  })

  it('one account approves and the other cannot tell: `unknown`, never `approved`', async () => {
    expect(await checkAgain({ [work]: 'approved', [side]: 'unknown' })).toStrictEqual({ ok: true, value: { trust: 'unknown', status: installed } })
  })
```

- Что делает: обе папки одобрили — ответ `approved`; одна одобрила, другая ответила `unknown` — ответ `unknown`, не
  `approved` и не `not-approved`.
- Почему здесь: первый test — п. 2 Ticket-а. Второй в Ticket-е не назван: он держит строку `harness.ts:139`, где
  `unknown` отличается от `not-approved`.
- Без него: без первого test-а mutant «account-ы не спрашиваются» (`harness.ts:212`) ловят только красные ответы;
  без второго выживает mutant «всегда `not-approved`» на `harness.ts:139`.
- Требование: [Что делаем, п. 2](../issues/02-hooks-codex-одобрены-только-когда-их-одобрил-каждый-codex-home.md#что-делаем)
- Риски и пробелы test-ов: CODEX_HOME по умолчанию с ответом `not-approved` или `unknown` (тогда папки не
  спрашиваются) не проверен.

## 5. Как проверено

`node scripts/vitest-electron.mjs test/contract/harness-changed.test.ts`: с mutant-ом «`every` → `some`» — exit 1,
красные test-ы `not-approved` и `unknown`; с mutant-ом «всегда `not-approved`» — exit 1, красный test `unknown`; с
mutant-ом `trust = first` — exit 1, красные все три новых test-а; без mutant-ов — exit 0, 20 из 20. `pnpm typecheck`,
`pnpm lint` — exit 0.

## Проверить себя

1. Почему первый test ловит mutant «`every` → `some`», а test, где обе папки одобрили, — нет?
   Ответ: когда обе папки ответили `approved`, `every` и `some` дают одно и то же; только смешанные ответы
   `approved` и `not-approved` отличают «каждая» от «хотя бы одна».
   Строки: `test/contract/harness-changed.test.ts:364-372`
2. Зачем status installer-а подменён через `vi.spyOn` на экземпляре, а не в fake installer-е?
   Ответ: handler после проверки hooks читает `status()`, а fake installer файла отвечает на него отказом; spy на
   экземпляре `appInstaller()` снимается после вызова и оставляет fake прежним для остальных test-ов.
   Строки: `test/contract/harness-changed.test.ts:351-362`
