# Code story — mutation-2026-12-13-r4 03: Повторное добавление Project не затирает его settings.json

Kind: pr · Epic: mutation-2026-12-13-r4 · Ticket: 03 · PR: - · Language: ru

## 1. Что было не так

`ProjectStore.add` на каждом добавлении зовёт `ensureProjectSettings`: и когда Project уже в списке, и когда его
добавляют снова после удаления (папка данных остаётся). Значения по умолчанию пишутся, только если `settings.json`
ещё нет. Mutation testing показал: если убрать эту проверку, все test-ы остаются зелёными — ни один test не добавляет
Project дважды при своём `settings.json`. С таким кодом повторное «Add project» молча возвращает action templates,
humanReview и masking Project-а к значениям по умолчанию.

- Требование: [Что происходит](../issues/03-повторное-добавление-project-не-затирает-его-settings-json.md#что-происходит)

## 2. Условие, которое охраняет test

Code: `src/main/projects/settings.ts:223-225` · key lines: 224

```ts
export function ensureProjectSettings(projectDataDir: string, harness: HarnessKind = currentHarness().kind): void {
  if (!existsSync(settingsPath(projectDataDir))) writeProjectSettings(projectDataDir, defaultProjectSettings(harness), harness)
}
```

- Что делает: пишет значения по умолчанию в папку данных Project-а, только если там ещё нет `settings.json`. Код не
  менялся: новый test на нём зелёный.
- Почему здесь: Ticket называет это условие местом выжившего mutant-а; комментарий над функцией говорит, что
  значения по умолчанию пишутся один раз, чтобы не переписать свои templates владельца.
- Без него: каждое «Add project» той же папки стирает настройки Project-а.
- Требование: [Что происходит](../issues/03-повторное-добавление-project-не-затирает-его-settings-json.md#что-происходит)
- Риски и пробелы test-ов: test проверяет только action template; humanReview и masking лежат в том же файле и
  переписываются тем же вызовом, отдельно они не проверены.

## 3. Test: добавить ту же папку ещё раз и после удаления

Code: `test/unit/project-store.test.ts:52-68` · key lines: 57, 58, 60, 62, 64, 66

```ts
describe('ProjectStore.add of a Project that has its own settings', () => {
  // mutation-2026-12-13-r4 ticket 03: a second "Add project" of the same folder, or an add after a
  // remove (the data folder stays), keeps the Project's own settings.json instead of the defaults.
  it('keeps the saved action template when the same folder is added again', async () => {
    const id = await addId('a')
    const own = { ...readProjectSettings(store.dataDir(id)).actionTemplates, shipTicket: 'Ship the ticket my own way' }
    writeProjectSettings(store.dataDir(id), { actionTemplates: own })

    const again = await store.add(join(scratch, 'a'))
    expect(again.status).toBe('added')
    expect(readProjectSettings(store.dataDir(id)).actionTemplates.shipTicket).toBe('Ship the ticket my own way')

    store.remove(id)
    await store.add(join(scratch, 'a'))
    expect(readProjectSettings(store.dataDir(id)).actionTemplates.shipTicket).toBe('Ship the ticket my own way')
  })
})
```

- Что делает: добавляет папку, записывает в её `settings.json` свой template `shipTicket`, добавляет ту же папку ещё
  раз и требует тот же template; затем удаляет Project, добавляет снова и требует его же.
- Почему здесь: Ticket просит test в этом файле, через `writeProjectSettings` и `readProjectSettings`. Свой template
  не совпадает ни с одним значением по умолчанию, поэтому `readProjectSettings` не подменяет его значением по
  умолчанию Harness-а.
- Без него: mutant «убрать `!existsSync(...)`» выживает.
- Требование: [Готово, когда, п. 1](../issues/03-повторное-добавление-project-не-затирает-его-settings-json.md#готово-когда)
- Риски и пробелы test-ов: Harness берётся из `currentHarness()`, как в самом `add`; test не зависит от него, потому
  что пишет и читает с одним и тем же Harness-ом.

## 4. Как проверено

- Mutant «убрать `!existsSync(...)`» (`settings.ts:224`): `node scripts/vitest-electron.mjs test/unit/project-store.test.ts`
  — exit 1, красный только новый test.
- Mutant «проверять `settings` вместо `settings.json`» там же — exit 1.
- Mutant «`remove` удаляет всю папку данных Project-а» (`store.ts:344`) — exit 1, красная вторая половина test-а.
- Без mutant-а: та же команда — exit 0, 6 из 6; `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Почему test добавляет Project снова и после `remove`, а не только второй раз подряд?
   Ответ: `remove` оставляет папку данных Project-а, и повторное добавление после него идёт тем же путём; так test
   ловит и код, который удалил бы `settings.json` вместе с Project-ом.
   Строки: `test/unit/project-store.test.ts:64-66`
2. Почему template в test-е — свой текст, а не одно из значений по умолчанию?
   Ответ: `readProjectSettings` читает template, равный любому значению по умолчанию, как значение по умолчанию
   Harness-а, и test не отличил бы свои настройки от затёртых.
   Строки: `test/unit/project-store.test.ts:57`, `src/main/projects/settings.ts:39-42`
