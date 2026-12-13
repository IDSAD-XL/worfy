# Code story — mutation-2026-12-13-r7 05: Watcher документов остаётся, пока у Project-а есть подписчик

Kind: pr · Epic: mutation-2026-12-13-r7 · Ticket: 05 · PR: - · Language: ru

## 1. Что было не так

Прогон mutation testing нашёл выжившего mutant-а M2 в `DocsHub.close` (`src/main/docs/watch.ts:1149`): условие
`project.subscribers.size === 0`, заменённое на `size <= 1`, закрывает watcher документов, когда у Project-а остаётся
один подписчик. Второе окно тогда перестаёт получать обновления документов. Test-ы оставались зелёными: ни один test не
закрывал одного из двух подписчиков. Ticket — только test; код верен, правки кода нет.

- Требование: [Что происходит](../issues/05-watcher-документов-остаётся-пока-у-project-а-есть-подписчик.md#что-происходит)

## 2. Два подписчика: уход первого не закрывает watcher

Code: `test/contract/docs-hub-hold.test.ts:122-139` · key lines: 126, 132, 133, 137

```ts
describe('DocsHub.close: the watch stays while a subscriber is left', () => {
  it('closing one of two subscribers keeps the watch; closing the second closes it once', async () => {
    const close = vi.fn(async () => undefined)
    const watcher = { read: true, current: { handoff: null, adrs: [] }, relabel: async () => undefined, close }
    const starts = vi.spyOn(DocsWatcher, 'start').mockResolvedValue(watcher as unknown as DocsWatcher)
    await hub.open('p', root, { id: 1, send: () => undefined })
    await hub.open('p', root, { id: 2, send: () => undefined })
    expect(starts).toHaveBeenCalledTimes(1)

    expect(await hub.close('p', 1)).toBe(true)
    expect(hub.projects).toStrictEqual(['p'])
    expect(close).not.toHaveBeenCalled()

    expect(await hub.close('p', 2)).toBe(true)
    expect(hub.projects).toStrictEqual([])
    expect(close).toHaveBeenCalledTimes(1)
  })
})
```

- Что делает: подменяет `DocsWatcher.start` заглушкой со своим `close`, открывает Project `p` для двух подписчиков,
  закрывает первого и ждёт, что Project остаётся в `hub.projects`, а watcher не закрыт; закрывает второго и ждёт пустой
  `hub.projects` и ровно одно закрытие watcher-а.
- Почему здесь: Ticket называет этот файл и новый блок в нём; заглушку вместо настоящего watcher-а Ticket требует
  потому, что test-ы docs watcher-а на настоящей папке на прогоне были flaky (spec.md, «Заметки прогона»).
- Без него: mutant M2 выживает, как и mutant «закрытие watcher-а на `:1151` убрано».
- Требование: [Что делаем, п. 1](../issues/05-watcher-документов-остаётся-пока-у-project-а-есть-подписчик.md#что-делаем)
- Риски и пробелы test-ов: test проверяет только учёт `open`/`close` в `DocsHub`; что второе окно после ухода первого
  действительно получает `docs.changed` от настоящего watcher-а, он не проверяет. `drop` (уход окна из всех Project-ов)
  отдельно не проверен.

## 3. Как проверено

`node scripts/vitest-electron.mjs test/contract/docs-hub-hold.test.ts`: с mutant-ом M2 (`size <= 1`) — exit 1, красный
новый test; с убранным закрытием watcher-а (`:1151`) — exit 1; со вторым `open`, который не добавляет подписчика
(`:1052`), — exit 1, красные новый test и test двух hold-ов; без mutant-ов — exit 0, 6 из 6. `pnpm typecheck`,
`pnpm lint` — exit 0.

## Проверить себя

1. Почему test-ы `DocsHub.hold` не ловили M2, хотя тоже вызывают `close`?
   Ответ: они закрывают единственного подписчика; при одном подписчике после `delete` размер 0, и `=== 0` и `<= 1`
   дают одно и то же. Разницу видно только, когда после `close` остаётся подписчик.
   Строки: `test/contract/docs-hub-hold.test.ts:131-133`
2. Зачем test ждёт `close` watcher-а ровно один раз после ухода второго подписчика, а не просто пустой `hub.projects`?
   Ответ: пустой `hub.projects` даёт и код, который убирает Project, но забывает закрыть watcher; проверка `close`
   ловит такую утечку watcher-а.
   Строки: `test/contract/docs-hub-hold.test.ts:135-137`
