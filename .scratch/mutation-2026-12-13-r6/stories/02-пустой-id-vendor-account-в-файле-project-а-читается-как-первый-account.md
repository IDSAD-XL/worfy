# Code story — mutation-2026-12-13-r6 02: Пустой id Vendor account в файле Project-а читается как первый account

Kind: pr · Epic: mutation-2026-12-13-r6 · Ticket: 02 · PR: - · Language: ru

## 1. Что было не так

Прогон mutation testing нашёл выжившего mutant-а M1 в чтении `vendorAccounts` из файла настроек Project-а
(`src/shared/projects/action-templates.ts:406`): без условия `&& accounts[vendor] !== ''` файл с
`vendorAccounts: { claude: '' }` даёт пустой id. `projectVendorAccount` отвечает через `??`, а `??` на пустой строке
не срабатывает, поэтому первый account Vendor-а не подставляется. Test-ы оставались зелёными: блок `an old client`
проверял неизвестный Vendor, но не пустой id. Ticket — только test; код верен, правки кода нет.

- Требование: [Что происходит](../issues/02-пустой-id-vendor-account-в-файле-project-а-читается-как-первый-account.md#что-происходит)

## 2. Пустой id выпадает при чтении, Vendor берёт первый account

Code: `test/contract/project-accounts.test.ts:164-168` · key lines: 165, 166, 167

```ts
  it('an empty account id is left out on reading, and the Vendor falls back to its first account', () => {
    writeFileSync(settingsPath(dataDir(ALPHA)), JSON.stringify({ ...saved(ALPHA), vendorAccounts: { claude: '' } }))
    expect(readProjectSettings(dataDir(ALPHA)).vendorAccounts).not.toHaveProperty('claude')
    expect(projectVendorAccount(readProjectSettings(dataDir(ALPHA)), 'claude')).toBe(firstVendorAccountId('claude'))
  })
```

- Что делает: пишет в `settings.json` Project-а пустой id для `claude`, читает файл через `readProjectSettings` и ждёт
  две вещи: в прочитанных `vendorAccounts` нет `claude`, а `projectVendorAccount` отвечает первым account-ом Vendor-а.
- Почему здесь: Ticket называет этот файл и место — блок `an old client`, рядом с test-ом неизвестного Vendor-а;
  почему пустой id должен читаться как отсутствие записи — не записано, кроме комментария у `projectVendorAccount`
  («the one it names, else the Vendor's first»).
- Без него: mutant M1 выживает, и mutant «`projectVendorAccount` отвечает `''` вместо первого account-а» тоже не
  ловится ни одним test-ом этого пути.
- Требование: [Что делаем](../issues/02-пустой-id-vendor-account-в-файле-project-а-читается-как-первый-account.md#что-делаем)
- Риски и пробелы test-ов: id из одних пробелов и не строка (число, `null`) для известного Vendor-а не проверены;
  Codex проверен только через общий `VENDOR_IDS`, отдельного test-а нет.

## 3. Как проверено

`node scripts/vitest-electron.mjs test/contract/project-accounts.test.ts`: с mutant-ом M1 — exit 1, красный новый
test; с mutant-ом `?? ''` в `projectVendorAccount` — exit 1, красный новый test; без mutant-ов — exit 0, 19 из 19.
`pnpm typecheck`, `pnpm lint` — exit 0.

## Проверить себя

1. Почему test проверяет и чтение файла, и `projectVendorAccount`, а не только одно из них?
   Ответ: M1 ломает чтение (пустой id остаётся в `vendorAccounts`), а вред виден в ответе `projectVendorAccount`:
   `??` не заменяет пустую строку первым account-ом. Вторая проверка ловит и поломку самой подстановки.
   Строки: `test/contract/project-accounts.test.ts:164-168`
2. Почему test неизвестного Vendor-а не ловил M1?
   Ответ: он пишет непустые id; M1 меняет только судьбу пустой строки у известного Vendor-а.
   Строки: `test/contract/project-accounts.test.ts:159-162`
