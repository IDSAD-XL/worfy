# Code story — worfy-results 06: Library, «View all» и строка Code stories под плитками

Kind: pr · Epic: worfy-results · Ticket: 06 · PR: - · Language: ru

## 1. Что было не так

Results в панели (Ticket 05) показывает до четырёх плиток, а Code stories плитками не бывают вовсе. Code stories
появляются по 10–27 в день, и открыть их, как и остальные результаты Project-а, было негде: ни строки под плитками, ни
«View all», ни Library.

- Требование: [Что происходит](../issues/06-library-view-all-и-строка-code-stories.md#что-происходит)

## 2. Строка Code stories: счёт от начала вчерашнего дня

Code: `src/shared/results/library.ts:46-50` · key lines: 48, 49

```ts
/** How many Code stories came from the start of yesterday on: the number of the line under the tiles of Results. */
export function storiesSinceYesterday(results: readonly Result[], now: number): number {
  const since = startOfYesterday(now)
  return results.filter((result) => result.kind === 'story' && Date.parse(result.at) >= since).length
}
```

- Что делает: считает Code stories, пришедшие с местной полуночи вчерашнего дня; `startOfYesterday` сдвигает дату
  через `setDate`, а не вычитает 24 часа, так что переход на летнее время счёт не ломает.
- Почему здесь: Ticket называет `src/shared/results/` местом для чистых функций; «от начала вчерашнего дня» — решение
  советника spec-а; почему день местный, а не UTC, не записано — выбран день, который видит владелец.
- Без него: строка показывала бы другое число, чем владелец ждёт по словам «since yesterday».
- Требование: [Что строить](../issues/06-library-view-all-и-строка-code-stories.md#что-строить), пункт 1
- Риски и пробелы test-ов: test строит времена местным конструктором `Date`, поэтому проходит в любом поясе, но
  день перехода на летнее время отдельно не проверен.

## 3. Строка и «View all» в Results

Code: `src/renderer/project-panel/Results.tsx:68-90` · key lines: 73, 86, 87

```tsx
    <section className="w-results" aria-labelledby="results-heading" data-testid="results">
      <div className="w-results__head">
        <h2 id="results-heading" className="w-in-work__heading">
          Results
        </h2>
        <button type="button" className="w-results__all" onClick={() => openLibrary(projectId)}>
          View all
        </button>
      </div>
      {tiles.length === 0 ? null : (
        <ul className="w-results__tiles" data-layout={layout} data-testid="results-tiles">
          {tiles.map((tile) => (
            <li key={tile.result.id}>
              <ResultTileButton projectId={projectId} tile={tile} now={now} onOpen={() => openResult(tile.result, { ...context, showOverlay: setOverlay })} />
            </li>
          ))}
        </ul>
      )}
      {stories === 0 ? null : (
        <button type="button" className="w-results__stories" data-testid="results-stories" onClick={() => openLibrary(projectId, 'stories')}>
          {stories} {stories === 1 ? 'Code story' : 'Code stories'} since yesterday →
        </button>
      )}
```

- Что делает: «View all» в заголовке открывает Library на всех видах; строка под плитками есть, только когда Code
  stories пришли со вчера, и открывает Library сразу с фильтром Code stories. Обе — вне условия о плитках, поэтому
  остаются и после 7 дней без картинок.
- Почему здесь: Ticket называет `src/renderer/project-panel/` для строки и «View all»; бриф ограничивает правку
  `Results.tsx` этими двумя местами (Ticket 09 параллельно правит панель).
- Без него: в Library нельзя было бы попасть из панели, а строка Code stories не появилась бы.
- Требование: [Что строить](../issues/06-library-view-all-и-строка-code-stories.md#что-строить), пункты 1 и 2
- Риски и пробелы test-ов: как строка выглядит на экране, проверяет только владелец; test-ы проверяют текст, фильтр
  и что строки нет без Code stories.

## 4. Дни, фильтр, поиск и первые 300

Code: `src/shared/results/library.ts:93-117` · key lines: 101, 115, 116

```ts
export function libraryDays(results: readonly Result[]): LibraryDay[] {
  const byDay = new Map<number, Result[]>()
  for (const result of results) {
    const start = startOfDay(Date.parse(result.at))
    const day = byDay.get(start)
    if (day === undefined) byDay.set(start, [result])
    else day.push(result)
  }
  return [...byDay].map(([start, ofDay]) => ({ start, tiles: resultTiles(ofDay), stories: ofDay.filter((result) => result.kind === 'story') }))
}

/** How a day is named: Today, Yesterday, else its date — with the year when it is not this year's. */
export function dayLabel(start: number, now: number): string {
  const today = startOfDay(now)
  if (start === today) return 'Today'
  if (start === startOfYesterday(now)) return 'Yesterday'
  const sameYear = new Date(start).getFullYear() === new Date(now).getFullYear()
  return new Date(start).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) })
}

/** What Library shows of an ordered list: the first `limit` Results the filter and the search keep, by day. */
export function libraryView(results: readonly Result[], { filter, query, limit }: { filter: LibraryFilter; query: string; limit: number }): { days: LibraryDay[]; older: number } {
  const kept = results.filter((result) => matchesFilter(result, filter) && matchesSearch(result, query))
  return { days: libraryDays(kept.slice(0, limit)), older: Math.max(0, kept.length - limit) }
}
```

- Что делает: сначала фильтр и поиск, потом первые `limit` результатов (300, «Show older» прибавляет ещё 300), и только
  они раскладываются по дням; в дне — плитки по правилу Ticket-а 03 (`resultTiles`: без Code stories, скриншоты одного
  Ticket-а — одна плитка с «+N») и Code stories строками. `older` говорит, есть ли что показать по «Show older».
- Почему здесь: Ticket называет `src/shared/results/` для дней, фильтра и поиска; 300 и «Show older» — решение
  советника spec-а. Почему срез по результатам, а не по плиткам, не записано.
- Без него: Library рисовала бы весь список сразу (на этом Project-е — сотни Code stories), а «+N» в днях Library
  разошёлся бы с Results.
- Требование: [Что строить](../issues/06-library-view-all-и-строка-code-stories.md#что-строить), пункты 3, 4 и 6
- Риски и пробелы test-ов: срез идёт по результатам, поэтому скриншоты одного Ticket-а на границе 300 могут дать
  плитку с меньшим «+N», чем после «Show older».

## 5. Поиск по названию, Ticket-у, PR и Session

Code: `src/shared/results/library.ts:66-82` · key lines: 70, 71, 72, 81

```ts
function searchFields(result: Result): string[] {
  const { origin } = result
  const fields = [result.title]
  const ticket = ticketLabel(origin)
  if (ticket !== null) fields.push(ticket, ticket.replace(' ', '/'))
  if (origin.pr !== null) fields.push(`#${origin.pr}`)
  if (origin.session !== null) fields.push(origin.session)
  return fields.map((field) => field.toLowerCase())
}

/** Whether every word of `query` is found in the title, the Ticket, the PR or the Session of `result`. */
export function matchesSearch(result: Result, query: string): boolean {
  const words = query.toLowerCase().split(/\s+/u).filter((word) => word !== '')
  if (words.length === 0) return true
  const fields = searchFields(result)
  return words.every((word) => fields.some((field) => field.includes(word)))
}
```

- Что делает: каждое слово запроса должно найтись хотя бы в одном поле: название, Ticket в двух записях
  («worfy-results 06» и «worfy-results/06»), PR с «#» (так «2692» и «#2692» находят одно), полный id Session.
- Почему здесь: четыре поля названы в Ticket-е; поиск по словам — выбор, записанный в «Итог».
- Без него: «worfy-results 06» не нашёл бы скриншот, у которого Epic и номер лежат в разных полях.
- Требование: [Что строить](../issues/06-library-view-all-и-строка-code-stories.md#что-строить), пункт 4
- Риски и пробелы test-ов: тема прототипа в поиск не входит — Ticket её не называет.

## 6. Картинка только у видимой плитки

Code: `src/renderer/results/Library.tsx:48-66` · key lines: 49, 53, 56, 57

```tsx
function useSeen(ref: RefObject<HTMLElement | null>): boolean {
  const [seen, setSeen] = useState(() => typeof IntersectionObserver !== 'function')
  useEffect(() => {
    const element = ref.current
    if (seen || element === null) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return
        observer.disconnect()
        setSeen(true)
      },
      // A tile just below the fold starts loading before it is scrolled to.
      { rootMargin: '200px' },
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [ref, seen])
  return seen
}
```

- Что делает: плитка рисует `ResultPicture` Ticket-а 05 только после того, как попала в вид (с запасом 200 px), и больше
  её не убирает; без IntersectionObserver картинка грузится сразу.
- Почему здесь: «картинки грузятся только видимые» — решение советника spec-а и пункт 6 Ticket-а; картинка та же, что в
  Results, — бриф запрещает второй компонент картинки.
- Без него: Library с 300 плитками сразу запросила бы 300 файлов Evidence у git objects (Ticket 04).
- Требование: [Что строить](../issues/06-library-view-all-и-строка-code-stories.md#что-строить), пункт 6
- Риски и пробелы test-ов: IntersectionObserver в test-е поддельный; что настоящий видит обрезку прокручиваемой
  области Dialog-а, проверит только приёмка.

## 7. Что уводит из Library, закрывает её

Code: `src/renderer/results/Library.tsx:144-163` · key lines: 150, 154, 155

```tsx
  // A Code story and a Card's Open on Canvas leave Library for another view: it closes behind them.
  const leaving: ResultsActions = useMemo(
    () => ({
      ...actions,
      openCardOnCanvas: (cardId) => {
        const shown = actions.openCardOnCanvas(cardId)
        if (shown) onClose()
        return shown
      },
      openStoryFile: (path) => {
        onClose()
        actions.openStoryFile(path)
      },
      openSavedStory: (key) => {
        onClose()
        actions.openSavedStory(key)
      },
    }),
    [actions, onClose],
  )
```

- Что делает: результат открывается тем же `openResult` Ticket-а 05; Code story и Open on Canvas уходят в другой вид,
  и Library закрывается за ними; если Node-а Card-а на Canvas нет, Library остаётся с подсказкой деталей. Детали
  Card-а открываются внутри Library, скриншот и клип — поверх неё.
- Почему здесь: Library — модальный слой; оставшись открытым, он закрыл бы собой вид, в который ушёл владелец. Детали
  Card-а внутри Library — выбор, записанный в «Итог»: панели рядом может не быть.
- Без него: Story view или Canvas открылись бы под слоем Library.
- Требование: [Что строить](../issues/06-library-view-all-и-строка-code-stories.md#что-строить), пункты 2 и 5
- Риски и пробелы test-ов: прототип открывается после вопроса main — Library при этом остаётся открытой; это
  не проверено test-ом.

## 8. Library из палитры и на Canvas

Code: `src/renderer/palette/commands.ts:420-432` · key lines: 420, 428

```ts
  if (project !== undefined) {
    commands.push({
      id: 'library',
      group: 'View',
      title: 'Library',
      detail: 'Every Result of the Project, by day',
      keys: ['library', 'results', 'code stories', 'screenshots', 'cards', 'prototypes'],
      run: () => {
        openLibrary(project.id)
        return undefined
      },
    })
  }
```

- Что делает: команда «Library» есть при открытом Project-е на любом виде и на экране только чтения остаётся
  активной: она только читает.
- Почему здесь: Ticket называет `src/renderer/palette/commands.ts`; команды видов стоят в `viewCommands`.
- Без него: Library не открылась бы с клавиатуры, в том числе на Canvas.
- Требование: [Что строить](../issues/06-library-view-all-и-строка-code-stories.md#что-строить), пункт 2
- Риски и пробелы test-ов: test запускает команду из `buildCommands`, а не набирает её в окне палитры.

## 9. Слой, смонтированный один раз

Code: `src/renderer/results/Library.tsx:269-273` · key lines: 271, 272

```tsx
export function LibraryHost() {
  const open = useLibrary((state) => state.open)
  if (open === null) return null
  return <LibraryOfProject key={`${open.projectId}:${open.filter}`} projectId={open.projectId} filter={open.filter} />
}
```

- Что делает: `LibraryHost` смонтирован один раз в `src/renderer/shell/AppShell.tsx`, поэтому слой открывается и на
  Canvas, где панели нет. `key` с фильтром начинает слой заново, когда его открывают с другим фильтром.
- Почему здесь: `AppShell.tsx` в «Где в коде» не назван; это место есть на любом виде, рядом с другими слоями
  (Shortcuts, Guide).
- Без него: команда палитры на Canvas меняла бы состояние, но слой нигде не был бы нарисован.
- Требование: [Что строить](../issues/06-library-view-all-и-строка-code-stories.md#что-строить), пункт 2
- Риски и пробелы test-ов: test рисует `LibraryHost`, а не всё окно с `AppShell`; e2e нет.

## 10. Что сознательно не меняли

- Список результатов, картинка и открытие — Ticket-ов 03 и 05, используются как есть; `open-result.tsx`,
  `ResultPicture.tsx` и вкладки панели не менялись (их правит Ticket 09).
- Новой View button нет — так в spec-е.
- Перевод `docs/features/ru/` не правился (ADR-0088): английская `docs/features/sessions.md` получила абзац о Library,
  полную страницу пишет Ticket 10.

## 11. Как проверено

- `node scripts/vitest-electron.mjs test/unit/library.test.ts test/unit/library-view.test.tsx` — 31 test, exit 0; до
  кода оба файла были красными (модулей не было).
- Test-ы затронутых модулей — 26 файлов, 607 test-ов, exit 0. `pnpm typecheck`, `pnpm lint` — exit 0. Gate fast не
  запускался по брифу.
- Mutant-ы (8), все красные: счёт с начала сегодняшнего дня; Screenshots без клипов; поиск без Session; картинка сразу;
  без среза 300; строка открывает без фильтра; `LibraryHost` игнорирует фильтр; Open on Canvas закрывает при неудаче.

## Проверить себя

1. Сейчас 00:30 субботы. Code story пришла в пятницу в 08:00. Попадёт ли она в строку под плитками?
   - Ответ: да — счёт идёт от местной полуночи вчерашнего дня, то есть с начала пятницы.
   - Строки: `src/shared/results/library.ts:48`, `src/shared/results/library.ts:49`
2. Владелец ищет «2692». Найдёт ли он результат, у которого PR #2692, хотя поле хранит «#2692»?
   - Ответ: да — каждое слово ищется как подстрока поля, а «2692» — подстрока «#2692».
   - Строки: `src/shared/results/library.ts:71`, `src/shared/results/library.ts:81`
3. Владелец открыл из Library Code story. Что станет с Library и почему?
   - Ответ: она закроется до перехода в Story view, иначе модальный слой закрыл бы собой этот вид.
   - Строки: `src/renderer/results/Library.tsx:154`, `src/renderer/results/Library.tsx:155`
