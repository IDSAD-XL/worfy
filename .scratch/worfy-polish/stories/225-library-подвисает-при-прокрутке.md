# Code story — worfy-polish 225: Library подвисает при прокрутке

Kind: pr · Epic: worfy-polish · Ticket: 225 · PR: - · Language: ru

## 1. Что было не так

Владелец увидел, что прокрутка Library подвисает. В коде Library рисовала каждую плитку из 300 (и ещё 300 после
«Show older»), плитка один раз ставила картинку и не снимала её никогда, весь список перерисовывался раз в минуту из-за
`now`, картинка в 4–8 MB декодировалась целиком, а каждая картинка Evidence из commit-а стоила двух процессов git.
Часть Library в замере кадров не мерялась.

- Требование: [Что происходит](../issues/225-library-подвисает-при-прокрутке.md#что-происходит)

## 2. Картинка — только у экрана

Code: `src/renderer/results/Library.tsx:65-84` · key lines: 70, 71, 73, 74

```tsx
function useNear(ref: RefObject<HTMLElement | null>): boolean {
  const [near, setNear] = useState(() => typeof IntersectionObserver !== 'function')
  useEffect(() => {
    const element = ref.current
    if (element === null || typeof IntersectionObserver !== 'function') return
    const load = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setNear(true)
    }, { rootMargin: LOAD_MARGIN })
    const keep = new IntersectionObserver((entries) => {
      if (entries.at(-1)?.isIntersecting === false) setNear(false)
    }, { rootMargin: KEEP_MARGIN })
    load.observe(element)
    keep.observe(element)
    return () => {
      load.disconnect()
      keep.disconnect()
    }
  }, [ref])
  return near
}
```

- Что делает: два наблюдателя на плитку. Первый (200 px) включает картинку, когда плитка подходит к экрану, второй
  (1500 px) выключает, когда плитка уходит далеко. Между порогами состояние не меняется, так что короткая прокрутка
  назад не перезагружает картинку. `ResultPicture` — и `<img>`, и `<video>` клипа — ставится только при `near`.
- Почему здесь: тикет называет `useSeen` (`Library.tsx:48-66`) и просит «картинка далеко за экраном выгружается (`seen`
  снова false)» и «`<video>` не монтируется, пока плитка не у экрана». Числа 200 и 1500 px не записаны в тикете:
  200 px — прежний порог `useSeen`, 1500 px — выбор этого PR (около двух высот Library).
- Без него: после прокрутки до конца в DOM живут все картинки и все декодеры клипов.
- Требование: [Что строить](../issues/225-library-подвисает-при-прокрутке.md#что-строить)
- Риски и пробелы test-ов: unit-тест подменяет IntersectionObserver и не различает два порога; что настоящий Chromium
  снимает картинку на 1500 px, проверит только e2e (часть d) по строке «pictures … in the DOM after the scroll».

## 3. Минутные часы — только в подписях, плитка — `memo`

Code: `src/renderer/results/Library.tsx:86-125` · key lines: 88, 93, 103, 105, 121, 124

```tsx
/** How long ago `at` was, redrawn by the minute's clock alone. */
function Age({ at }: { at: string }) {
  return resultAge(at, useNow())
}

/** What a screen reader hears of a tile, redrawn by the minute's clock alone. */
function TileName({ tile, origin }: { tile: ResultTile; origin: string }) {
  const label = tileLabel(tile, useNow())
  return origin === '' ? label : `${label}, ${origin}`
}

/** A day's name — Today, Yesterday, a date — redrawn by the minute's clock alone. */
function DayTitle({ start }: { start: number }) {
  return dayLabel(start, useNow())
}

/** Opens a Result: one function for every tile and row of the list, so a drawn tile is not drawn again for a new one. */
type OpenOne = (result: Result) => void

const LibraryTile = memo(function LibraryTile({ projectId, tile, onOpen }: { projectId: string; tile: ResultTile; onOpen: OpenOne }) {
  const ref = useRef<HTMLButtonElement>(null)
  const near = useNear(ref)
  const nameId = useId()
  const { result, more } = tile
  const origin = originOf(result)
  return (
    <button
      ref={ref}
      type="button"
      className="w-results__tile"
      aria-labelledby={nameId}
      title={result.title}
      data-testid="library-tile"
      data-result={result.id}
      data-kind={result.kind}
      onClick={() => onOpen(result)}
    >
      <span id={nameId} hidden>
        <TileName tile={tile} origin={origin} />
      </span>
```

- Что делает: `now` больше не идёт через весь вид. Время, название дня и имя плитки для screen reader-а — маленькие
  компоненты, каждый со своим `useNow`; раз в минуту перерисовываются только они. Плитка — `memo` и получает одну
  функцию `onOpen` на весь список (`useCallback` в `LibraryView`), поэтому и открытие скриншота поверх Library не
  перерисовывает плитки. Имя кнопки — `aria-labelledby` на скрытый `span` внутри неё: так время в имени меняется без
  перерисовки самой плитки.
- Почему здесь: тикет просит «`now` — только в подписи времени (свой маленький компонент с `useNow`)», «`LibraryTile` и
  `StoryRow` в `memo`, `onOpen` — устойчивая функция». `aria-labelledby` вместо `aria-label` — выбор этого PR, записан
  в «Итог».
- Без него: раз в минуту перерисовывались все плитки и строки, при открытии скриншота — тоже все.
- Требование: [Что строить](../issues/225-library-подвисает-при-прокрутке.md#что-строить)
- Риски и пробелы test-ов: на каждую плитку теперь два таймера `useNow` (время и имя); их стоимость не мерялась.
  Перерисовку плитки тест считает по отрисовкам её картинки (`ResultPicture` подменён счётчиком), а не по самой
  `LibraryTile`.

## 4. Картинка декодируется не на main thread

Code: `src/renderer/project-panel/ResultPicture.tsx:72-72` · key lines: 72

```tsx
      <img className="w-results__image" src={src} alt="" decoding="async" loading="lazy" onError={() => setBroken(true)} />
```

- Что делает: Chromium декодирует большой PNG вне main thread renderer-а и не ждёт его, рисуя кадр прокрутки.
- Почему здесь: тикет называет `ResultPicture.tsx:71` и пункт «`<img decoding="async" loading="lazy">`».
- Без него: декодирование 2-мегапиксельного скриншота может задержать кадр.
- Требование: [Что строить](../issues/225-library-подвисает-при-прокрутке.md#что-строить)
- Риски и пробелы test-ов: jsdom проверяет только атрибуты. Уменьшенная копия картинки не сделана (выбор в «Итог»).

## 5. Где файл в commit-е — спрашивается у git один раз

Code: `src/main/images/stores.ts:92-116` · key lines: 94, 95, 112, 114

```ts
async function listedIn(top: string, commit: string, path: string, git: RefGitRunner): Promise<Listed> {
  const key = `${top}\0${commit}\0${path}`
  const kept = listings.get(key)
  if (kept !== undefined) return kept
  let listed: string
  try {
    // Literal pathspecs: a name with `*` or `?` is a name, not a pattern.
    listed = await git(top, ['--literal-pathspecs', 'ls-tree', '-z', '-l', '--full-tree', `${commit}^{commit}`, '--', path])
  } catch {
    return 'missing'
  }
  let answer: Listed = 'missing'
  for (const record of listed.split('\0')) {
    const tab = record.indexOf('\t')
    if (tab === -1 || record.slice(tab + 1) !== path) continue
    const [mode, type, oid, size] = record.slice(0, tab).trim().split(/\s+/u)
    answer = type !== 'blob' || mode === '120000' || oid === undefined || !Number.isFinite(Number(size)) ? 'missing' : { oid, size: Number(size) }
    break
  }
  // A missing file is not kept: in a partial clone the blob of a path may come with the next fetch.
  if (answer === 'missing') return answer
  if (listings.size >= LISTED_KEPT) listings.delete(listings.keys().next().value!)
  listings.set(key, answer)
  return answer
}
```

- Что делает: ответ `git ls-tree` для (repository, commit, путь) запоминается в памяти main, до 4096 записей, старые
  уходят первыми. Commit не меняется, поэтому найденный blob верен всегда. Не найденный файл не запоминается.
- Почему здесь: тикет называет `stores.ts:62-75` и предлагает «кэш по (commit, путь) в памяти main и/или одно `git
  cat-file --batch`»; выбран кэш, причина — в «Итог».
- Без него: каждая картинка, прочитанная снова (прокрутка назад после выгрузки), стоила двух процессов git.
- Требование: [Что строить](../issues/225-library-подвисает-при-прокрутке.md#что-строить)
- Риски и пробелы test-ов: сами байты по-прежнему читаются процессом `git cat-file` на каждый запрос; кэш ключуется
  без учёта того, что repository могли пересоздать по тому же пути с другой историей (тот же commit-хэш — те же байты,
  так что ответ останется верным).

## 6. Замер: часть d — Library

Code: `test/e2e/frame-budget.spec.ts:516-538` · key lines: 518, 531, 532, 538

```ts
    // d. Library (worfy-polish ticket 225): over 300 Results with large screenshots and clips, every page shown, scrolled
    // to the end and back.
    const libraryFiles = writeLibraryResults(user, root, shipped)
    await window.keyboard.press('ControlOrMeta+k')
    await window.getByTestId('palette-input').fill('Library')
    await window.locator('[data-testid="palette-option"][data-command="library"]').click()
    const library = window.getByTestId('library')
    await expect(library).toBeVisible()
    // The Evidence written is read by the watch of the Tickets: Library gets it as a change of the list. Every page is
    // shown, so the list holds every Result.
    const tiles = library.getByTestId('library-tile')
    await expect
      .poll(
        async () => {
          const older = library.getByRole('button', { name: 'Show older' })
          if ((await older.count()) > 0) await older.click()
          return (await tiles.count()) >= libraryFiles && (await older.count()) === 0
        },
        { timeout: ms(60_000), message: `Library shows the ${libraryFiles} Results written, every page` },
      )
      .toBe(true)
    console.info(`[frames] library: ${await tiles.count()} tiles, ${await library.locator('img').count()} pictures and ${await library.locator('video').count()} clips in the DOM at the top`)
    await measurePart('library', () => scrollLibrary(window))
```

- Что делает: после части c пишет 300 скриншотов (6 PNG из шума по 4,2–7,5 MB под 50 именами жёсткими ссылками) и 24
  клипа как Evidence Ticket-ов heavy-user fixture, открывает Library, показывает все страницы и меряет кадры, пока
  колесо крутит список до конца и обратно. Кадры части идут в тот же вердикт, что у частей a–c.
- Почему здесь: тикет просит «часть `library` … после `ticket`, тем же `measurePart`», ≥300 Results, PNG по 4–8 MB и
  клипы, тот же бюджет.
- Без него: Library не мерялась, и подвисание не ловил ни один тест.
- Требование: [Что строить](../issues/225-library-подвисает-при-прокрутке.md#что-строить)
- Риски и пробелы test-ов: локально e2e не запускался; что часть красная без правки, не проверено — это рассуждение
  (все картинки остаются в DOM, синхронное декодирование), а не замер. Новый предел ожидания `ms(60_000)` — на новое
  ожидание, прежние пределы не тронуты.

## 7. Как проверено

- `node scripts/vitest-electron.mjs test/unit/library-view.test.tsx` — красный до правки (4 test-а), exit 0 после.
- `node scripts/vitest-electron.mjs test/contract/evidence-from-commit.test.ts` — красный до правки, exit 0 после.
- Все unit- и contract-тесты затронутых модулей (9 файлов, 206 test-ов) — exit 0; `pnpm typecheck` и `pnpm lint` —
  exit 0.
- Мутанты: без `memo` у плитки, без выгрузки (`setNear(true)` вместо `false`), время прямо в плитке, без
  `decoding="async"`, без `listings.set`, с запоминанием не найденного файла — каждый красный.

## Проверить себя

1. Почему у плитки два IntersectionObserver-а, а не один?
   - Строки: `src/renderer/results/Library.tsx:70-75`
   - Ответ: первый включает картинку у экрана (200 px), второй выключает её только далеко (1500 px); между порогами
     ничего не меняется, и короткая прокрутка назад не перезагружает картинку.
2. Почему не найденный в commit-е файл не запоминается?
   - Строки: `src/main/images/stores.ts:111-112`
   - Ответ: в partial clone blob может прийти со следующим fetch; запомненный «нет» прятал бы картинку до перезапуска.
3. Почему имя плитки для screen reader-а теперь в скрытом `span`, а не в `aria-label`?
   - Строки: `src/renderer/results/Library.tsx:116-124`
   - Ответ: время в имени меняется раз в минуту; в `span` его обновляет маленький компонент с `useNow`, а сама плитка
     (`memo`) не перерисовывается.
