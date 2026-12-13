# Code story — mutation-2026-12-13-r12 12: Library: повторное нажатие фильтра не роняет экран, пятая картинка ставится на следующем кадре

Kind: pr · Epic: mutation-2026-12-13-r12 · Ticket: 12 · PR: - · Language: ru

## 1. Что было не так

В Library (окно всех Results) две проверки не охранял ни один test. Mutation testing оставил живыми два mutant-а:
S23-M10 удаляет из `choose` пропуск `null`, который отдаёт `ToggleGroup` при повторном нажатии нажатой кнопки, и
Library перестаёт рисоваться; S23-M11 меняет `pictures.length > MOUNT_PER_FRAME` на `> MOUNT_PER_FRAME + 1`, и ровно
при пяти ждущих картинках пятая не ставится до следующей прокрутки. Прежние test-ы нажимали только ненажатые кнопки
и брали 10 картинок, где граница 5 не встречается.

- Требование: [Что происходит](../issues/12-library-повторное-нажатие-фильтра-и-пятая-картинка.md#что-происходит)

## 2. Пропуск `null` в фильтре

Code: `src/renderer/results/Library.tsx:387-391` · key lines: 388

```tsx
  const choose = (next: LibraryFilter | null) => {
    if (next === null) return
    setFilter(next)
    setLimit(LIBRARY_PAGE)
  }
```

- Что делает: повторное нажатие нажатой кнопки фильтра отдаёт `null`; `choose` его пропускает, и фильтр остаётся
  прежним. Код не менялся: новый test на нём зелёный.
- Почему здесь: Ticket называет `choose` и строку `:388` как место выжившего mutant-а S23-M10.
- Без него: фильтр становится `null`, `matchesFilter` бросает, и Library пропадает с экрана.
- Требование: [Готово, когда, п. 1](../issues/12-library-повторное-нажатие-фильтра-и-пятая-картинка.md#готово-когда)
- Риски и пробелы test-ов: test нажимает повторно только «All»; другие кнопки идут через тот же `choose`.

## 3. Test: повторное нажатие «All»

Code: `test/unit/library-view.test.tsx:451-462` · key lines: 458, 459, 460

```tsx
  // mutation-2026-12-13-r12 ticket 12 (S23-M10): a pressed toggle answers null when pressed again.
  it('pressing the filter that is already pressed keeps it pressed and keeps every tile and row', () => {
    mountLibrary([story('a', HOUR, 2692), card('c1', 2 * HOUR), screenshot('s1', 3 * HOUR, 6)])
    const dialog = library()!
    expect(pressed(dialog)).toEqual(['All'])
    const tiles = libraryTiles().map((tile) => tile.getAttribute('data-result'))
    expect(tiles).toHaveLength(2)
    fireEvent.click(within(dialog).getByRole('button', { name: 'All' }))
    expect(pressed(library()!)).toEqual(['All'])
    expect(libraryTiles().map((tile) => tile.getAttribute('data-result'))).toEqual(tiles)
    expect(storyRows()).toHaveLength(1)
  })
```

- Что делает: открывает Library на All с Results трёх видов, нажимает уже нажатую «All» по роли и имени и требует,
  чтобы нажатой осталась «All», а плитки и строка Code story остались те же.
- Почему здесь: Ticket просит test в блоке «Library: days, filter, search, origin» по образцу test-а фильтра.
- Без него: mutant S23-M10 выживает.
- Требование: [Готово, когда, п. 1](../issues/12-library-повторное-нажатие-фильтра-и-пятая-картинка.md#готово-когда)
- Риски и пробелы test-ов: not recorded.

## 4. Следующий кадр для картинок сверх четырёх

Code: `src/renderer/results/Library.tsx:120-126` · key lines: 124

```tsx
  function onFrame(): void {
    frame = undefined
    const pictures = nearest('picture')
    for (const element of pictures.slice(0, MOUNT_PER_FRAME)) letIn(element)
    if (pictures.length > MOUNT_PER_FRAME) nextFrame()
    else if (idle === undefined && waitingFor('clip')) idle = whenIdle(onIdle)
  }
```

- Что делает: кадр ставит до `MOUNT_PER_FRAME` (4) картинок и просит следующий кадр, если ждущих было больше. Код не
  менялся.
- Почему здесь: Ticket называет `onFrame` и проверку на `:124` как место выжившего mutant-а S23-M11.
- Без него: при ровно пяти ждущих картинках пятая ждёт следующей прокрутки.
- Требование: [Готово, когда, п. 2](../issues/12-library-повторное-нажатие-фильтра-и-пятая-картинка.md#готово-когда)
- Риски и пробелы test-ов: not recorded.

## 5. Test: пять картинок, два кадра

Code: `test/unit/library-view.test.tsx:730-741` · key lines: 732, 736, 738

```tsx
  // mutation-2026-12-13-r12 ticket 12 (S23-M11): one picture more than a frame takes still gets the next frame.
  it(`with ${MOUNT_PER_FRAME + 1} pictures near the view, the first frame mounts ${MOUNT_PER_FRAME} and the next frame the last one`, () => {
    const shots = Array.from({ length: MOUNT_PER_FRAME + 1 }, (_, index) => screenshot(`s${index}`, (index + 1) * MINUTE, index + 1))
    mountLibrary(shots)
    layOut(shots.length)
    openNearAll()
    runFrame()
    expect(document.querySelectorAll('img')).toHaveLength(MOUNT_PER_FRAME)
    runFrame()
    expect(document.querySelectorAll('img')).toHaveLength(MOUNT_PER_FRAME + 1)
    expect(withImage()).toEqual(shots.map((each) => each.id))
  })
```

- Что делает: ставит на одну картинку больше, чем берёт кадр, все рядом с видом; после первого кадра `<img>` — 4,
  после второго — 5, и картинка есть у каждой плитки.
- Почему здесь: Ticket просит test в блоке «Library: the tiles near the view take turns to mount» по образцу test-а
  очереди.
- Без него: mutant S23-M11 выживает.
- Требование: [Готово, когда, п. 2](../issues/12-library-повторное-нажатие-фильтра-и-пятая-картинка.md#готово-когда)
- Риски и пробелы test-ов: число картинок выведено из `MOUNT_PER_FRAME`, так что test следует за константой, если её
  поменяют.

## 6. Как проверено

- Mutant S23-M10 (`if (next === null) return` удалено): `node scripts/vitest-electron.mjs test/unit/library-view.test.tsx`
  — exit 1, красный только новый test фильтра.
- Mutant S23-M11 (`> MOUNT_PER_FRAME + 1`): та же команда — exit 1, красный только новый test очереди.
- Без mutant-а: та же команда — exit 0, 40 test-ов; `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Почему повторное нажатие «All» вообще доходит до `choose` с `null`, а не с `'all'`?
   Ответ: `ToggleGroup` при нажатии уже нажатой кнопки отдаёт `null` — снять выбор; `choose` этот `null` пропускает.
   Строки: `src/renderer/results/Library.tsx:388`
2. Почему test очереди берёт `MOUNT_PER_FRAME + 1` картинок, а не 10, как прежний?
   Ответ: mutant `> MOUNT_PER_FRAME + 1` отличается от кода только при ровно пяти ждущих; при 10 обе версии просят
   следующий кадр.
   Строки: `test/unit/library-view.test.tsx:732`, `src/renderer/results/Library.tsx:124`
