# Code story — mutation-2026-12-13-r14 18: поиск по всему Canvas после поиска в выделении не теряет совпадения

Kind: pr · Epic: mutation-2026-12-13-r14 · Ticket: 18 · PR: - · Language: ru

## 1. Что было не так

Индекс поиска Canvas (⌘F) ускоряет набор запроса: когда запрос только вырос и больше ничего не изменилось, он ищет
лишь среди документов, совпавших в прошлый раз. Одно из условий «ничего не изменилось» — та же область поиска
(выделение). Mutation testing нашёл выживший mutant S27-M12: условие области удалено, и все test-ы оставались зелёными.
С ним поиск по всему Canvas после поиска в выделении берёт кандидатов только из выделения: ⌘F показывает «1 of 1»,
хотя совпадений два.

- Требование: [Что происходит](../issues/18-поиск-по-всему-canvas-после-поиска-в-выделении-не-теряет-совпадения.md#что-происходит)

## 2. Условие, которое охраняет новый test

Code: `src/renderer/find/search-index.ts:245-253` · key lines: 250, 253

```ts
    // The query grew and nothing else changed: only documents that matched before can match now.
    const narrowed =
      this.last !== null &&
      !this.last.capped &&
      this.last.version === this.version &&
      this.last.scope === scope &&
      this.last.limit === limit &&
      q.startsWith(this.last.query)
    const candidates = narrowed ? this.last!.keys : [...this.docs.keys()]
```

- Что делает: сужает кандидатов до ключей прошлого поиска только при той же области (строка 250); иначе ищет по всем
  документам индекса (строка 253). Код не менялся: новый test на нём зелёный.
- Почему здесь: Ticket называет строку 250 местом выжившего mutant-а S27-M12; почему область сравнивается по ссылке на
  `Set`, а не по содержимому, — not recorded.
- Без него: после поиска в выделении тот же или удлинённый запрос по всему Canvas не видит совпадений вне выделения.
- Требование: [Что происходит](../issues/18-поиск-по-всему-canvas-после-поиска-в-выделении-не-теряет-совпадения.md#что-происходит)
- Риски и пробелы test-ов: обратный переход — из всего Canvas в выделение — test не проверяет: там сужение безвредно,
  потому что цикл всё равно отбрасывает Node-ы вне области.

## 3. Новый test

Code: `test/unit/search-index.test.ts:205-212` · key lines: 208, 210, 211

```ts
  it('finds matches outside the selection again when the same query runs over the whole Canvas', () => {
    const index = new FindIndex()
    index.sync([doc('a1', 'a', 'a pear'), doc('b1', 'b', 'a pear')])
    expect(index.search('pear', { scope: new Set(['a']) }).matches.map((match) => match.nodeId)).toEqual(['a'])
    const whole = index.search('pear')
    expect(whole.total).toBe(2)
    expect(whole.matches.map((match) => match.nodeId).sort()).toEqual(['a', 'b'])
  })
```

- Что делает: ищет `pear` в выделении из Node `a` (одно совпадение), затем тот же запрос без области — и требует два
  совпадения, в Node `a` и `b`.
- Почему здесь: Ticket просит test в блоке «order of matches, the selection and stepping» этого файла, с документами
  через `doc`; он стоит последним в блоке.
- Без него: удаление условия области проходит незамеченным.
- Требование: [Готово, когда](../issues/18-поиск-по-всему-canvas-после-поиска-в-выделении-не-теряет-совпадения.md#готово-когда)
- Риски и пробелы test-ов: проверен тот же запрос; удлинённый запрос (`pear` → `pears`) после смены области не
  проверен отдельно, но идёт по той же ветке условия.

## 4. Как проверено

- Без mutant-а: `node scripts/vitest-electron.mjs test/unit/search-index.test.ts test/unit/palette-groups.test.tsx test/unit/palette-commands.test.tsx` — exit 0, 101 passed.
- Mutant S27-M12 (строка 250 удалена): `node scripts/vitest-electron.mjs test/unit/search-index.test.ts` — exit 1,
  ожидалось 2, получено 1.
- Mutant `(scope === undefined || this.last.scope === scope) &&`: та же команда — exit 1.
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Почему test сначала ищет в выделении, а потом по всему Canvas, а не наоборот?
   Ответ: при переходе из всего Canvas в выделение сужение безвредно — цикл и так отбрасывает Node-ы вне области; теряются
   совпадения только когда прошлый поиск был уже, чем новый.
   Строки: `src/renderer/find/search-index.ts:250`, `test/unit/search-index.test.ts:208-210`
2. Что именно увидит человек при mutant-е S27-M12?
   Ответ: счётчик ⌘F «1 of 1» при двух совпадениях: кандидатами остаются ключи прошлого поиска в выделении.
   Строки: `src/renderer/find/search-index.ts:253`, `test/unit/search-index.test.ts:210`
