# Code story — mutation-2026-12-13-r12 05: Results не читает Card и Product folder за ссылкой на другую машину

Kind: pr · Epic: mutation-2026-12-13-r12 · Ticket: 05 · PR: - · Language: ru

## 1. Что было не так

Список Results собирает `ResultSources`. Две проверки в нём не дают читать то, что лежит за ссылкой на другую
машину: Card с `exists: false` не попадает в список, а Product folder, путь к которой по `linkRefusal` ведёт на другой
хост, не читается. Mutation testing нашёл выжившие mutant-ы S23-M5 и S23-M6: обе проверки можно убрать, и ни один
test не краснеет. Test-ы `test/contract/results-list.test.ts` берут настоящий CardStore и не внедряют `links`.

- Требование: [Что происходит](../issues/05-results-не-читает-card-и-product-folder-за-ссылкой-на-другую-машину.md#что-происходит)

## 2. Фильтр Card-ов, которых нет

Code: `src/main/results/sources.ts:296-297` · key lines: 297

```ts
  private async cards(projectId: string): Promise<CardFact[]> {
    const infos = (await this.parts.cards.list(projectId)).filter((info) => info.exists)
```

- Что делает: оставляет только Card-ы, которые CardStore считает существующими. Код не менялся.
- Почему здесь: Ticket называет эту строку местом mutant-а S23-M5. По Ticket-у CardStore ставит `exists: false`, когда
  папка Card-а — ссылка наружу или её нет.
- Без него: `newestChange` обходит папку Card-а через ссылку (чтение чужого диска), и Card попадает в Results.
- Требование: [Что происходит](../issues/05-results-не-читает-card-и-product-folder-за-ссылкой-на-другую-машину.md#что-происходит)
- Риски и пробелы test-ов: настоящей ссылки наружу test не строит — `exists: false` отвечает обёртка над CardStore;
  когда CardStore ставит этот флаг, проверяют его собственные test-ы.

## 3. Отказ от Product folder за ссылкой на другой хост

Code: `src/main/results/sources.ts:314-316` · key lines: 315

```ts
    const allowed = await projectFolders(layout.mode === 'full' ? layout.root : layout.workflowFolder, { paths: this.paths, fs: { realpath: (path) => realpath(path) } })
    if (allowed === null || (await linkRefusal(folder, allowed, { paths: this.paths, links: this.parts.links })) !== null) return null
    return { folder, allowed }
```

- Что делает: `productPlace` не отдаёт папку Product Session, если `linkRefusal` нашёл на пути к ней ссылку на другой
  хост; тогда `listPrototypes` ничего не читает. Код не менялся.
- Почему здесь: Ticket называет эту строку местом mutant-а S23-M6.
- Без него: `readdir` идёт через ссылку в общую папку другой машины, и её прототипы попадают в Results.
- Требование: [Что происходит](../issues/05-results-не-читает-card-и-product-folder-за-ссылкой-на-другую-машину.md#что-происходит)
- Риски и пробелы test-ов: случай «ссылку нельзя прочитать» (ответ `UNCHECKED` из `linkRefusal`) этот test не
  покрывает.

## 4. Test Card-а, которого нет

Code: `test/contract/results-list.test.ts:312-326` · key lines: 318, 324, 325

```ts
  it('leaves out a Card the Card store says is not there, though its folder is on the disk', async () => {
    const { ResultSources } = await import('../../src/main/results/sources')
    const store = parts.cards
    const sources = new ResultSources({
      ...parts,
      cards: {
        list: async (projectId) => (await store.list(projectId)).map((info) => (info.cardId === 'c1' ? { ...info, exists: false } : info)),
        cardDir: (projectId, cardId) => store.cardDir(projectId, cardId),
        onChange: (listener) => store.onChange(listener),
        watch: (projectId) => store.watch(projectId),
      },
    })
    expect(statSync(join(dataDir, 'cards', 'c1', 'index.html')).isFile()).toBe(true)
    expect((await sources.read(PROJECT)).map((result) => result.id)).toEqual(['prototype:parity/prototype-panel.html', 'screenshot:e/evidence/03-panel-light.png'])
  })
```

- Что делает: строит свои `ResultSources` из частей `beforeEach` (`parts`), меняя одну — `cards`: обёртка над
  настоящим CardStore отвечает для `c1` `exists: false`. Папка `cards/c1` на диске есть, и всё же в Results её нет;
  прототип и скриншот на месте.
- Почему здесь: Ticket просит test в блоке «results.get» и описывает эту обёртку. Чтобы test собирал источники из
  тех же частей, `beforeEach` сохраняет их в `parts` (`:223`); существующие test-ы не менялись.
- Без него: mutant S23-M5 проходит незамеченным.
- Требование: [Что делаем](../issues/05-results-не-читает-card-и-product-folder-за-ссылкой-на-другую-машину.md#что-делаем)
- Риски и пробелы test-ов: test зовёт `read` напрямую; путь через hub и событие `results.changed` он не проходит.

## 5. Test Product folder за ссылкой на share

Code: `test/contract/results-list.test.ts:332-355` · key lines: 339, 343, 351, 353, 354

```ts
  it('reads no prototype when the Product Session folder is a link to a share of another host', async () => {
    const { ResultSources } = await import('../../src/main/results/sources')
    const product = resolve(root, 'docs', 'product')
    const asked: string[] = []
    const read: string[] = []
    const sources = new ResultSources({
      ...parts,
      paths: { ...nodePath, sep: '\\' },
      links: {
        isLink: (path) => {
          asked.push(path)
          return Promise.resolve(resolve(path) === product)
        },
        readlink: (path) => {
          read.push(path)
          return Promise.resolve('\\\\files\\share\\product')
        },
      },
    })
    expect((await sources.read(PROJECT)).map((result) => result.id)).toEqual(['card:c1', 'screenshot:e/evidence/03-panel-light.png'])
    // The walk found the link and read where it leads; it asked nothing of the share.
    expect(read.map((path) => resolve(path))).toEqual([product])
    expect(asked.some((path) => path.includes('\\\\files'))).toBe(false)
  })
```

- Что делает: внедрённые `links` называют `docs/product` ссылкой на UNC-путь `\\files\share\product`. В Results нет ни
  одного `prototype:`, а Card и скриншот есть; `readlink` спрошен ровно о папке Product Session, о самой share ничего
  не спрошено.
- Почему здесь: Ticket просит этот test и UNC-путь. Строка 339 — отступление от Ticket-а: `walkLinks` работает только
  при `paths.sep === '\\'`, на Mac и Linux он без этого не спрашивает `links` вовсе. Функции путей остаются этой машины,
  так что файлы читаются с диска; на Windows это ровно её правила.
- Без него: mutant S23-M6 проходит незамеченным.
- Требование: [Что делаем](../issues/05-results-не-читает-card-и-product-folder-за-ссылкой-на-другую-машину.md#что-делаем)
- Риски и пробелы test-ов: на Mac и Linux test идёт на смеси правил (разделитель Windows, функции POSIX); настоящую
  ссылку на share проверяет только Windows CI, и там тоже через внедрённые `links`.

## 6. Как проверено

- Без mutant-ов: `node scripts/vitest-electron.mjs test/contract/results-list.test.ts -t '<оба имени>'` — exit 0,
  2 passed.
- Mutant S23-M5 (`.filter((info) => info.exists)` убран): test Card-а — exit 1, в списке `card:c1`.
- Mutant S23-M6 (`|| (await linkRefusal(...)) !== null` убрано): test Product folder — exit 1, в списке прототип.
- Весь файл: exit 1 — красные два test-а watcher-а `results.changed`, красные на Mac и без изменений (spec.md);
  23 passed.
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Почему test Product folder передаёт `ResultSources` ещё и `paths` с разделителем `\`, а не только `links`?
   Ответ: `walkLinks` идёт по ссылкам только при правилах путей Windows; иначе он сразу отвечает «local», `links` не
   спрашивает, и test был бы зелёным и с mutant-ом S23-M6.
   Строки: `test/contract/results-list.test.ts:339`
2. Что доказывают проверки `read` и `asked` после списка?
   Ответ: что отказ пришёл от обхода ссылок — ссылку нашли и прочли, куда она ведёт, — а о самой share файловую систему
   не спрашивали.
   Строки: `test/contract/results-list.test.ts:353-354`
