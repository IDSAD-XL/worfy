# Code story — worfy-polish 225: Library подвисает при прокрутке

Kind: pr · Epic: worfy-polish · Ticket: 225 · PR: - · Language: ru

## 1. Что было не так

Владелец увидел, что прокрутка Library подвисает. В коде Library рисовала каждую плитку из 300 (и ещё 300 после
«Show older»), плитка один раз ставила картинку и не снимала её никогда, весь список перерисовывался раз в минуту из-за
`now`, картинка в 4–8 MB декодировалась целиком, а каждая картинка Evidence из commit-а стоила двух процессов git.
Часть Library в замере кадров не мерялась.

- Требование: [Что происходит](../issues/225-library-подвисает-при-прокрутке.md#что-происходит)

## 2. Картинка — только у экрана

Code: `src/renderer/results/Library.tsx:69-100` · key lines: 73, 75, 79, 81, 84

```tsx
function watchNearIn(root: Element): { watch: WatchNear; stop: () => void } {
  const listeners = new Map<Element, (near: boolean) => void>()
  const load = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) if (entry.isIntersecting) listeners.get(entry.target)?.(true)
    },
    { root, rootMargin: LOAD_MARGIN },
  )
  const keep = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) if (!entry.isIntersecting) listeners.get(entry.target)?.(false)
    },
    { root, rootMargin: KEEP_MARGIN },
  )
  const watch: WatchNear = (element, onNear) => {
    listeners.set(element, onNear)
    load.observe(element)
    keep.observe(element)
    return () => {
      listeners.delete(element)
      load.unobserve(element)
      keep.unobserve(element)
    }
  }
  return {
    watch,
    stop: () => {
      load.disconnect()
      keep.disconnect()
    },
  }
}
```

- Что делает: два наблюдателя на весь список, `root` — элемент, который прокручивается (`.w-library__body`). Первый
  (200 px) включает картинку плитки, когда она подходит к видимой части списка, второй (1500 px) выключает, когда
  плитка уходит дальше. Между порогами ничего не меняется, так что короткая прокрутка назад не перезагружает картинку.
  `LibraryView` создаёт их callback ref-ом на список и раздаёт плиткам через `NearContext`; плитка (`useNear`)
  подписывается своим элементом. `ResultPicture` — и `<img>`, и `<video>` клипа — ставится только при `near`.
- Почему здесь: тикет называет `useSeen` (`Library.tsx:48-66`) и просит «картинка далеко за экраном выгружается (`seen`
  снова false)» и «`<video>` не монтируется, пока плитка не у экрана». `root` = список и одна пара на список — из review
  первого круга: без `root` поля считаются от окна, а плитку за краем списка обрезает сам список, так что она снималась
  сразу за краем; и было по два наблюдателя на плитку. Числа 200 и 1500 px в тикете не записаны: 200 px — прежний порог
  `useSeen`, 1500 px — выбор этого PR.
- Без него: после прокрутки до конца в DOM живут все картинки и все декодеры клипов; без `root` — картинка снимается и
  читается заново на каждом шаге прокрутки туда-обратно.
- Требование: [Что строить](../issues/225-library-подвисает-при-прокрутке.md#что-строить)
- Риски и пробелы test-ов: unit-тест подменяет IntersectionObserver: он проверяет `root`, оба поля и что наблюдателей два,
  но не геометрию. Что настоящий Chromium держит картинку при короткой прокрутке назад, проверяет e2e (часть d:
  картинка первой плитки — тот же элемент после 900 px вниз и обратно).

## 3. Минутные часы — только в подписях, плитка — `memo`

Code: `src/renderer/results/Library.tsx:120-163` · key lines: 128, 135, 142, 147, 151, 156, 162

```tsx
/**
 * One clock for every time of Library: one timer while anything shows a time, so the times change together and once
 * (useMinute). While nothing listens it does not tick, and the first reader takes the time now.
 */
const minuteClock = { now: 0, timer: undefined as ReturnType<typeof setInterval> | undefined, listeners: new Set<() => void>() }

function subscribeMinute(listener: () => void): () => void {
  minuteClock.listeners.add(listener)
  minuteClock.timer ??= setInterval(() => {
    minuteClock.now = Date.now()
    for (const each of minuteClock.listeners) each()
  }, MINUTE_MS)
  return () => {
    minuteClock.listeners.delete(listener)
    if (minuteClock.listeners.size > 0) return
    clearInterval(minuteClock.timer)
    minuteClock.timer = undefined
  }
}

function minuteNow(): number {
  // A clock that does not tick is read anew, but the same for a second, so one drawing of the list reads one time.
  if (minuteClock.timer === undefined && Math.abs(Date.now() - minuteClock.now) >= 1000) minuteClock.now = Date.now()
  return minuteClock.now
}

/** The time now, redrawn once a minute by the one clock of Library. */
const useMinute = (): number => useSyncExternalStore(subscribeMinute, minuteNow)

/** How long ago `at` was, redrawn by the minute's clock alone. */
function Age({ at }: { at: string }) {
  return resultAge(at, useMinute())
}

/** What a screen reader hears of a tile, redrawn by the minute's clock alone. */
function TileName({ tile, origin }: { tile: ResultTile; origin: string }) {
  const label = tileLabel(tile, useMinute())
  return origin === '' ? label : `${label}, ${origin}`
}

/** A day's name — Today, Yesterday, a date — redrawn by the minute's clock alone. */
function DayTitle({ start }: { start: number }) {
  return dayLabel(start, useMinute())
}
```

- Что делает: `now` больше не идёт через весь вид. Время, название дня и имя плитки и строки для screen reader-а —
  маленькие компоненты, которые читают одни часы через `useSyncExternalStore`: один таймер на всю Library, пока
  что-то показывает время; тик перерисовывает только их, все разом. Плитка и строка — `memo` с одной функцией `onOpen`
  на весь список (`useCallback` в `LibraryView`), поэтому и открытие скриншота поверх Library не перерисовывает плитки.
  Имя кнопки — `aria-labelledby` на скрытый `span` внутри неё: время в имени меняется без перерисовки самой плитки.
- Почему здесь: тикет просит «`now` — только в подписи времени (свой маленький компонент с `useNow`)», «`LibraryTile` и
  `StoryRow` в `memo`, `onOpen` — устойчивая функция». Общие часы вместо `useNow` на каждую подпись — из review
  первого круга: `useNow` заводит свой `setInterval` на каждый вызов (около 1200 таймеров и столько же отдельных
  commit-ов React в минуту на 600 Results, подписи вразнобой до 59 s). `aria-labelledby` вместо `aria-label` — выбор
  этого PR, записан в «Итог».
- Без него: раз в минуту перерисовывались все плитки и строки, при открытии скриншота — тоже все.
- Требование: [Что строить](../issues/225-library-подвисает-при-прокрутке.md#что-строить)
- Риски и пробелы test-ов: часы, которые не тикают, отдают одно время в пределах секунды; если первая отрисовка списка
  длится дольше секунды, часть подписей может прочитать время на секунду позже. Перерисовку плитки тест считает по
  отрисовкам её картинки (`ResultPicture` подменён счётчиком), а не по самой `LibraryTile`.

## 4. Плитка просит копию картинки не шире себя

Code: `src/main/images/protocol.ts:480-500` · key lines: 481, 484, 490, 494, 495

```ts
    make(key: string, width: number, type: string, read: () => Promise<Uint8Array | null>): Promise<Rendition | null> {
      const found = this.kept(key)
      if (found !== null) return Promise.resolve(found)
      const pending = making.get(key)
      if (pending !== undefined) return pending
      const made = (async () => {
        const bytes = await read()
        if (bytes === null) return null
        let copy: Uint8Array | null
        try {
          copy = resize(bytes, width)
        } catch {
          copy = null
        }
        const rendition = copy === null ? { bytes, type } : { bytes: copy, type: 'image/png' }
        keep(key, rendition)
        return rendition
      })().finally(() => making.delete(key))
      making.set(key, made)
      return made
    },
```

- Что делает: плитка (Library, Results, строка In work) просит адрес с `?width=480`
  (`src/renderer/project-panel/ResultPicture.tsx:75`, `pictureAtWidth`). Main читает файл один раз,
  `nativeImage` делает PNG не шире 480 px, копия хранится в памяти по ключу, который меняется вместе с файлом
  (device, inode, размер и время изменения; у файла commit-а — commit и имя), до 48 MB. Плитки, которые просят одну
  картинку одновременно, ждут одной копии. Картинку не шире 480 px или ту, что `nativeImage` не прочёл, main отдаёт
  как есть. `decoding="async"` и `loading="lazy"` остались. Открытый скриншот — по-прежнему целый файл.
- Почему здесь: круг 4. На CI run-е круга 3 у части `library` p95 34,6 ms, но самый длинный кадр 332,8 ms (на retry
  336,9 ms). У медленных кадров нет script-а, render и layout — 0–9 ms, а CPU у main до 161 %, у renderer-а до 188 %,
  сборка мусора в renderer-е 216 ms из 336 ms кадра. Плитка показывала PNG 1600 × 875–1560 px по 4–7,5 MB: main
  читал и отдавал его целиком при каждом появлении плитки, renderer декодировал около 10 MB пикселей на плитку. Тикет
  предлагает «уменьшенная копия для больших картинок (размер плитки × devicePixelRatio)».
- Без него: каждая плитка у экрана стоит чтения до 8 MB в main и декодирования целого скриншота в renderer-е.
- Требование: [Что строить](../issues/225-library-подвисает-при-прокрутке.md#что-строить)
- Риски и пробелы test-ов: contract test подменяет resizer: настоящий `nativeImage` в test-ах не работает (vitest идёт
  в Node режиме Electron), его проверяет только e2e. `nativeImage` декодирует в main синхронно — один раз на файл, но
  первый показ сотни новых больших скриншотов будет стоить main-у столько же декодирований. Копии живут в памяти до
  перезапуска; кэша на диске в папке данных (ADR-0005) нет.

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

Code: `test/e2e/frame-budget.spec.ts:474-522` · key lines: 476, 489, 490, 497, 520, 521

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
    // A click on «Show older» scrolled the list to it, near the end: the measure starts at the top, so the wheel goes
    // over the whole list both ways (a CI run of round 3 went 21 steps down and 117 up).
    await cdp.inWindow(`document.querySelector(${JSON.stringify(LIBRARY_LIST)}).scrollTop = 0`)
    await waitInWindow(cdp.inWindow, `document.querySelector(${JSON.stringify(LIBRARY_LIST)}).scrollTop === 0`, { pollMs: 100, timeoutMs: ms(10_000) })
    console.info(`[frames] library: ${await tiles.count()} tiles, ${await library.locator('img').count()} pictures and ${await library.locator('video').count()} clips in the DOM at the top`)
    // Inside the measure only commands of the window's DevTools session: no Playwright page action, whose trace snapshot
    // of the whole list would land in the measured frames (frame-budget.ts, wheelToEnds).
    let wheeled = { down: 0, up: 0 }
    // What the part allocates (worfy-polish ticket 229; frame-budget.ts, heapLine): the memory of each process before and
    // after it, read in main, with the swap and the memory pressure of the machine (pressureOnMac), and on a retry the
    // window's heap allocations sampled over its DevTools session. None is a check, nor a Playwright page action inside
    // the measure.
    console.info(memoryLine('before library', await app.evaluate(memoryInMain), pressureOnMac()))
    const sampling = profilesAttempt(test.info().retry)
      ? await cdp.session
          .send('HeapProfiler.enable')
          .then(() => cdp.session.send('HeapProfiler.startSampling'))
          .then(
            () => true,
            (error: unknown) => {
              console.info(`[frames] library heap: not sampled (${error instanceof Error ? error.message : String(error)})`)
              return false
            },
          )
      : false
    await measurePart('library', async () => {
      wheeled = await wheelToEnds(cdp.send, LIBRARY_LIST, { stepPx: WHEEL_STEP_PX, everyMs: WHEEL_EVERY_MS, maxSteps: LIBRARY_MAX_STEPS })
    })
```

- Что делает: после части c пишет 300 скриншотов (6 PNG из шума по 4,2–7,5 MB под 50 именами жёсткими ссылками) и 24
  клипа как Evidence Ticket-ов heavy-user fixture, открывает Library, показывает все страницы и меряет кадры, пока
  колесо крутит список до конца и обратно. Колесо — события `mouseWheel` через `Input.dispatchMouseEvent` DevTools
  session окна, положение списка читает `Runtime.evaluate` той же session (`wheelToEnds`). Кадры части идут в тот же
  вердикт, что у частей a–c.
- Почему здесь: тикет просит «часть `library` … после `ticket`, тем же `measurePart`», ≥300 Results, PNG по 4–8 MB и
  клипы, тот же бюджет. DevTools session вместо `window.mouse.wheel` — из круга 3: на красном run-е PR каждое действие
  Playwright в замере снимало для trace снимок DOM списка из 360 плиток (макс. кадр 1699,5 ms мерил trace, а не
  Library); #2740 так же перевёл на session остальные части. Событие колеса, а не `scrollTop` из скрипта, — ближе к
  прокрутке человека: Chromium обрабатывает его как колесо мыши.
- Без него: Library не мерялась, и подвисание не ловил ни один тест.
- Требование: [Что строить](../issues/225-library-подвисает-при-прокрутке.md#что-строить)
- Риски и пробелы test-ов: локально e2e не запускался; что часть красная без правки, не проверено — это рассуждение
  (все картинки остаются в DOM, синхронное декодирование), а не замер. Новый предел ожидания `ms(60_000)` — на новое
  ожидание, прежние пределы не тронуты.

## 7. Как проверено

- `node scripts/vitest-electron.mjs test/unit/library-view.test.tsx` — красный до правки (4 test-а), exit 0 после.
- `node scripts/vitest-electron.mjs test/contract/evidence-from-commit.test.ts` — красный до правки, exit 0 после.
- Круг 2: test-ы «два наблюдателя на весь список, root — список» и «один таймер на всю Library» — красные до правки,
  exit 0 после.
- Круг 3: три test-а колеса через DevTools session (`wheelToEnds`, `wheelBy` в `test/unit/frame-budget.test.ts`) —
  красные до правки (`wheelToEnds is not a function`), exit 0 после. Сама часть d локально не запускалась (без
  локального e2e); её числа даст macos-e2e на head PR.
- Круг 4: семь contract test-ов копии для плитки (`test/contract/evidence-image-protocol.test.ts`) и четыре адреса
  плиток в `test/unit/project-panel-results.test.tsx` — красные до правки (9 test-ов), exit 0 после. Мутант «копия не
  хранится» — красный (2 test-а).
- Все unit- и contract-тесты затронутых модулей (9 файлов, 208 test-ов) — exit 0; `pnpm typecheck` и `pnpm lint` —
  exit 0.
- Мутанты: без `memo` у плитки, без выгрузки (`setNear(true)` вместо `false`), время прямо в плитке, без
  `decoding="async"`, без `listings.set`, с запоминанием не найденного файла, `KEEP_MARGIN = '0px'`, наблюдатель без
  `root` — каждый красный.

## Проверить себя

1. Почему у списка два IntersectionObserver-а, а не один, и почему их root — список, а не окно?
   - Строки: `src/renderer/results/Library.tsx:71-82`
   - Ответ: первый включает картинку у видимой части списка (200 px), второй выключает её только далеко (1500 px);
     между порогами ничего не меняется. Root — список: плитку за его краем обрезает сам список, и поля окна до неё не
     дотянутся.
2. Почему не найденный в commit-е файл не запоминается?
   - Строки: `src/main/images/stores.ts:111-112`
   - Ответ: в partial clone blob может прийти со следующим fetch; запомненный «нет» прятал бы картинку до перезапуска.
3. Почему имя плитки для screen reader-а теперь в скрытом `span`, а не в `aria-label`?
   - Строки: `src/renderer/results/Library.tsx:179-188`
   - Ответ: время в имени меняется раз в минуту; в `span` его обновляет маленький компонент с `useNow`, а сама плитка
     (`memo`) не перерисовывается.

## 8. Что нашёл review и что осталось

> VERIFIED: NARROW round 5 — merge of origin/main only (039ac76a4: #2738 image thumbnails, #2736 hover and links); no change to the ticket's code
>
> Head 643f4480f, merge of 675dda462 (round 4 VERIFIED, 2734-r4) and origin/main. Two conflicts, both resolved keeping each side:
> 1. src/main/images/protocol.ts — header comment only: the branch's `?width=` paragraph stays; main's CSP wording ('self' and blob: for images) taken. No code line conflicted.
> 2. src/renderer/results/Library.tsx — tile button: main's hover classes (w-hover-block w-hover-block--flush) taken; the branch's aria-labelledby on the minute-updated hidden name kept (main's aria-label used `now`, which the branch no longer passes to the tile).
>
> Implementer's commands on the merge head: 12 named unit+contract test files plus canvas image protocol, Projects and frame-budget tests — 371 passed, EXIT=0; pnpm typecheck EXIT=0; pnpm lint EXIT=0; story-check EXIT=0. The orchestrator re-read the combined diff of both files. CI on the head is the proof of the frame-budget Library part.
>
> Review depth: low — merge-only narrow check
> Review tokens: not measured
