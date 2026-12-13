# Code story — mutation-2026-12-13-r13 09: find в transcript-е спрашивает main заново, когда «Load earlier» открыл пропущенные совпадения

Kind: pr · Epic: mutation-2026-12-13-r13 · Ticket: 09 · PR: - · Language: ru

## 1. Что было не так

Прогон mutation testing нашёл выжившего mutant-а S22-M9 в `src/renderer/session/transcript-find.ts:346`: без условия
`|| (answer.skipped > 0 && earlier < answer.before)` find bar Session view не спрашивает main заново, когда «Load earlier»
показал строки, совпадения в которых main пропустил (`skipped`). Старый ответ продолжает считать их, и совпадения
считаются дважды. Test-ы оставались зелёными: все ответы в них были с `skipped: 0`. Ticket — только test; код верен,
правки кода нет.

- Требование: [Что происходит](../issues/09-find-в-transcript-е-спрашивает-заново-после-load-earlier.md#что-происходит)

## 2. Ответ с пропущенными совпадениями, потом «Load earlier»

Code: `test/unit/session-find.test.tsx:532-545` · key lines: 532, 538, 540, 545

```tsx
    reply = (request) => ({ ok: true, value: request.before === 600 ? { found: true, hits: [{ offset: 500, count: 1 }], total: 0, skipped: 3 } : { found: true, hits: [{ offset: 100, count: 1 }], total: 0, skipped: 0 } })
    render(<Shrinking />)
    await press({ key: 'f', metaKey: true })
    await type('zebra')
    await wait(FIND_DEBOUNCE_MS + 50)
    expect(count()).toBe('5 of 5')
    fireEvent.click(screen.getByText('load earlier'))
    await wait(FIND_DEBOUNCE_MS + 50)
    expect(requests.map(({ from, before }) => [from, before])).toEqual([
      [undefined, 600],
      [undefined, 400],
    ])
    // Four in the rows and the one main still has before line 400 — not the three it left out as well.
    expect(count()).toBe('5 of 5')
```

- Что делает: первый ответ main на часть до байта 600 — одно совпадение в строке 500 и три пропущенных; вместе с
  одним в строках счётчик `5 of 5`. Кнопка `load earlier` добавляет две строки спереди (три совпадения) и ставит
  `earlier` 400. Test ждёт второй запрос с начала файла (`from` нет, `before: 400`) и тот же счётчик `5 of 5`.
- Почему здесь: Ticket называет этот файл, блок «the matches before the rows» и образец с кнопкой, которая меняет
  `earlier`; числа ответов — из пункта 2 раздела «Что делаем».
- Без него: mutant S22-M9 выживает — второго запроса нет, старый ответ (`skipped: 3`, `before: 600`) продолжает
  считаться, и совпадений становится 7.
- Требование: [Что делаем](../issues/09-find-в-transcript-е-спрашивает-заново-после-load-earlier.md#что-делаем)
- Риски и пробелы test-ов: шаг по совпадениям (Enter, Shift+Enter) после второго ответа test не проверяет; с mutant-ом
  test краснеет уже на списке запросов, до счётчика.

## 3. Как проверено

`node scripts/vitest-electron.mjs test/unit/session-find.test.tsx`: с mutant-ом S22-M9 — exit 1, красный только новый
test; с mutant-ом `earlier > answer.before` — exit 1; с mutant-ом `answer.skipped > 3` — exit 1; без mutant-ов — exit 0,
34 из 34. `pnpm typecheck`, `pnpm lint` — exit 0.

## Проверить себя

1. Почему второй запрос идёт с начала файла, а не только за отданную часть?
   Ответ: часть до строк стала меньше (400 < 600), а ответ пропустил совпадения; где именно лежали пропущенные, ответ
   не знает, поэтому весь ответ устарел и main спрашивают заново целиком.
   Строки: `test/unit/session-find.test.tsx:540-543`
2. Почему счётчик после «Load earlier» остаётся 5, а не растёт?
   Ответ: совпадений в файле не прибавилось — три из них перешли из ответа main в строки на экране; второй ответ
   держит только одно, до строки 400.
   Строки: `test/unit/session-find.test.tsx:544-545`
