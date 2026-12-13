# Code story — mutation-2026-12-13-r5 03: Project с Vendor accounts от Linked machine не меняет активный Project

Kind: pr · Epic: mutation-2026-12-13-r5 · Ticket: 03 · PR: - · Language: ru

## 1. Что было не так

`addWithAccounts` в `src/main/ipc/projects.ts` добавляет Project с выбранными Vendor accounts без переключения,
записывает account-ы в его settings и только потом делает его активным — если вызов не от Linked machine. Test
Linked machine добавлял Project без `vendorAccounts` и шёл в другую ветку, а test-ы с account-ами шли из окна этой
Machine. Поэтому mutant M2 (`if (!remote) store.select(id)` → `store.select(id)`) выживал: Linked machine, добавив
Project с account-ами, переключила бы активный Project этой Machine, и test-ы остались бы зелёными. Код верен и
сейчас: PR добавляет только test.

- Требование: [Что происходит](../issues/03-project-с-vendor-accounts-от-linked-machine-не-меняет-активный-project.md#что-происходит)

## 2. Test: `projects.add` с account-ами от Linked machine

Code: `test/contract/projects.test.ts:961-971` · key lines: 964, 967, 970

```ts
    const mine = (await addOk(makeRepo('auberge'))).project
    const linked = await linkedCaller(true)
    const remote = makeRepo('shop')
    const result = await linked('projects.add', { path: remote, vendorAccounts: { claude: work } })
    expect(result).toMatchObject({ ok: true, value: { status: 'added' } })
    const added = (result.ok ? (result.value as Extract<Added, { status: 'added' }>) : null)?.project
    expect(projectsFile().activeId).toBe(mine.id)
    expect(projectsFile().projects.map((project) => project.path)).toEqual([mine.path, remote])
    const settings = JSON.parse(readFileSync(join(dataDir, added?.id ?? 'missing', 'settings.json'), 'utf8')) as Record<string, unknown>
    expect(settings.vendorAccounts).toEqual({ claude: work })
  })
```

- Что делает: перед этим фрагментом test пишет `vendor-accounts.json` с account-ом «Work», как `beforeEach` блока
  account-ов. Затем добавляет Project из окна, через link adapter (`linkedCaller(true)`) зовёт `projects.add` другого
  repo с `vendorAccounts`, и проверяет три вещи: ответ `added`, `activeId` — прежний Project, у нового Project-а в
  `settings.json` записан account.
- Почему здесь: ticket называет этот файл и блок `from a Linked machine (the link adapter)`; test стоит рядом с
  test-ом Linked machine без account-ов.
- Без него: `addWithAccounts`, который делает Project активным и для Linked machine (M2), проходит все test-ы.
- Требование: [Готово, когда, п. 1](../issues/03-project-с-vendor-accounts-от-linked-machine-не-меняет-активный-project.md#готово-когда)
- Риски и пробелы test-ов: тот же путь через `projects.connect.inspect` с `vendorAccounts` от Linked machine test не
  берёт; Project, который уже есть в списке, тоже.

## 3. Как проверено

- Без mutant-ов `node scripts/vitest-electron.mjs test/contract/projects.test.ts` — exit 0, 100 test-ов.
- Mutant M2 (`store.select(id)` без условия, `src/main/ipc/projects.ts:269`) — exit 1, красный только новый test.
- Mutant «`bindNew` только для вызова из окна» (`if (!before.has(id) && !remote)`, `src/main/ipc/projects.ts:268`) —
  exit 1, красный только новый test.
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Почему старый test Linked machine не ловил M2?
   Ответ: он зовёт `projects.add` без `vendorAccounts`, и `addWithAccounts` сразу уходит в `add(remote)`, мимо строки с `store.select`.
   Строки: `test/contract/projects.test.ts:964`
2. Зачем test проверяет ещё и `settings.json` нового Project-а?
   Ответ: так он ловит и mutant, который пропускает запись account-ов для вызова Linked machine; одна проверка `activeId` его не видит.
   Строки: `test/contract/projects.test.ts:969-970`
