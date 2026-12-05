# Code story — worfy-results 05: Results в панели — плитки Evidence, рисованные плитки, детали, картинка в In work

Kind: pr · Epic: worfy-results · Ticket: 05 · PR: - · Language: ru

## 1. Что было не так

Список результатов Project-а main уже строит (Ticket 03), файл Evidence отдаёт из commit-а main (Ticket 04), но окно
его нигде не показывает: между Needs you и In work на вкладке Work панели Project-а места под «что получилось» нет.

- Требование: [Что происходит](../issues/05-results-в-панели.md#что-происходит)

## 2. Какие плитки: ряд или сетка, правило 7 дней

Code: `src/renderer/project-panel/results-tiles.ts:22-36` · key lines: 22, 34, 35

```ts
export const resultsLayoutOf = (needYou: number): ResultsLayout => (needYou > 1 ? 'row' : 'grid')

/** The tiles a layout holds at most. */
export const TILES_OF: Readonly<Record<ResultsLayout, number>> = { grid: 4, row: 2 }

/**
 * The tiles Results shows of the ordered list `results` at `now`: the first ones of resultTiles, as many as the layout
 * holds; none when the newest of them came more than RESULTS_QUIET_MS ago, or there is none.
 */
export function shownTiles(results: readonly Result[], now: number, layout: ResultsLayout): ResultTile[] {
  const tiles = resultTiles(results)
  const newest = tiles[0]
  if (newest === undefined || now - Date.parse(newest.result.at) > RESULTS_QUIET_MS) return []
  return tiles.slice(0, TILES_OF[layout])
}
```

- Что делает: берёт плитки списка по правилу Ticket-а 03 (`resultTiles`: без Code stories, скриншоты одного Ticket-а —
  одна плитка с `more`), оставляет четыре для сетки или две для ряда; если новейшая плитка старше 7 дней, плиток нет.
- Почему здесь: Ticket называет папку `src/renderer/project-panel/`; чистая функция рядом с разделом — как `in-work.ts`
  у In work. Ряд при двух и более просьбах — решение владельца Q30; 7 дней — решение советника spec-а.
- Без него: Code stories (10–27 в день) не попали бы в плитки и так, но раздел показывал бы плитки месячной давности и
  не сжимался бы до ряда, когда просьбы ждут.
- Требование: [Что строить](../issues/05-results-в-панели.md#что-строить), пункты 2 и 4
- Риски и пробелы test-ов: 7 дней считаются по новейшей плитке, а показываются и более старые — выбор записан в «Итог».
  Card и прототип считаются плитками с картинкой, хотя их картинки ещё рисованные (Ticket-ы 07, 08).

## 3. Картинка: файл commit-а, тема worfy, первый кадр клипа, рисованная плитка

Code: `src/renderer/project-panel/ResultPicture.tsx:45-70` · key lines: 48, 55, 56, 60, 70

```tsx
export function ResultPicture({ projectId, result }: { projectId: string; result: Result }) {
  const [broken, setBroken] = useState(false)
  const { image } = result
  if (image.status === 'none' && image.reason === 'other-machine') {
    return (
      <span className="w-results__elsewhere" data-testid="result-elsewhere">
        Preview on the other Machine
      </span>
    )
  }
  const src = image.status === 'evidence' && !broken ? evidenceFileAt(projectId, image.path, image.commit) : null
  if (image.status !== 'evidence' || src === null) return <Drawn result={result} />
  if (result.kind === 'clip') {
    return (
      <span className="w-results__clip" data-testid="result-clip">
        <video className="w-results__image" src={src} muted preload="metadata" aria-hidden="true" tabIndex={-1} onError={() => setBroken(true)} />
        <span className="w-results__play" data-testid="result-play" aria-hidden="true">
          ▶
        </span>
      </span>
    )
  }
  const dark = image.darkPath === null ? null : evidenceFileAt(projectId, image.darkPath, image.commit)
  return (
    <picture className="w-results__picture" data-testid="result-picture">
      {dark === null ? null : <source media={DARK_THEME} srcSet={dark} />}
```

- Что делает: окно Linked machine — placeholder; скриншот — адрес store Evidence с commit-ом строки (Ticket 04), тёмный
  снимок — через `<source>` с media-запросом тёмной темы системы, за которой следует worfy; клип — `<video>` без
  controls, первый кадр и ▶; без картинки или когда файл не загрузился — рисованная плитка (значок вида и название).
- Почему здесь: одна картинка нужна плитке, деталям Card-а и строке In work. Тема через `<source>`, а не через hook:
  браузер сам меняет картинку при смене темы — почему так, кроме этого, не записано.
- Без него: тёмная worfy показывала бы светлый скриншот; файл, которого нет, оставлял бы пустую плитку.
- Требование: [Что строить](../issues/05-results-в-панели.md#что-строить), пункты 2, 3 и 7
- Риски и пробелы test-ов: переход на рисованную плитку проверен `fireEvent.error` на `img` и на `video`. Как выглядят плитки на экране, не проверено: e2e и снимков нет.

## 4. Открыть: каждый вид там, где ему место

Code: `src/renderer/project-panel/open-result.tsx:31-58` · key lines: 36, 39, 47, 49, 53, 56

```tsx
export function openResult(result: Result, context: OpenResultContext): void {
  const { projectId, actions, elsewhere } = context
  const { image } = result
  switch (result.open.kind) {
    case 'card':
      context.openDetail({ title: result.title, body: <CardDetail projectId={projectId} result={result} now={context.now} actions={actions} /> })
      return
    case 'file':
      if (elsewhere.elsewhere) elsewhere.show()
      else actions.openPrototype(result.open.path)
      return
    case 'evidence': {
      if (image.status !== 'evidence') {
        elsewhere.show()
        return
      }
      const path = result.kind === 'screenshot' && image.darkPath !== null && darkNow() ? image.darkPath : image.path
      const src = evidenceFileAt(projectId, path, image.commit)
      if (src !== null) context.showOverlay({ kind: result.kind === 'clip' ? 'clip' : 'image', src, name: result.title })
      return
    }
    case 'story':
      actions.openStoryFile(result.open.path)
      return
    case 'saved-story':
      actions.openSavedStory(result.open.key)
  }
}
```

- Что делает: Card — детали вместо разделов («← Work» даёт рамка панели), с Open on Canvas; прототип —
  `shell.openInEditor`, вопрос задаёт main; скриншот — поверх окна в теме worfy; клип — `ClipOverlay` из
  `EvidencePreview.tsx`; Code story — её вид. В окне Linked machine файл показывает toast «File is on <Machine>».
- Почему здесь: путь открытия назван в spec-е («Решено советником», открыть); один на всех — строка Code stories и
  Library (Ticket 06) возьмут его же. Почему файл Linked machine — toast: так уже делают Ticket Node и ссылки
  (`src/renderer/machines/useFileElsewhere.ts`).
- Без него: каждая плитка решала бы сама, а Library повторила бы ту же развилку.
- Требование: [Что строить](../issues/05-results-в-панели.md#что-строить), пункт 5
- Риски и пробелы test-ов: плиткой Code story не бывает, поэтому test открывает её прямо через `openResult`. Toast
  «File is on <Machine>» test-ом не проверен: test подставляет свой `elsewhere`.

## 5. Список в окне: один запрос на Project, `results.close` за последним

Code: `src/renderer/project-panel/results-store.ts:39-66` · key lines: 43, 55, 62

```ts
function hold(projectId: string): () => void {
  follow()
  const count = users.get(projectId) ?? 0
  users.set(projectId, count + 1)
  if (count === 0) {
    void invoke('results.get', { projectId }).then((result) => {
      if (result.ok) acceptResults(result.value)
      else console.error(`results.get ${projectId} failed:`, result.error)
    })
  }
  return () => {
    const left = (users.get(projectId) ?? 1) - 1
    if (left > 0) {
      users.set(projectId, left)
      return
    }
    users.delete(projectId)
    // A list nobody follows any longer is not kept: a later reader reads it afresh.
    useResultLists.setState((held) => {
      const byProject = { ...held.byProject }
      delete byProject[projectId]
      return { byProject }
    })
    void invoke('results.close', { projectId }).then((result) => {
      if (!result.ok) console.error(`results.close ${projectId} failed:`, result.error)
    })
  }
}
```

- Что делает: Results и In work читают список одного Project-а одним `results.get`; уходит последний —
  `results.close`, и main перестаёт читать Project для этого окна (так задумал Ticket 03).
- Почему здесь: Ticket 03 сделал `results.close` для окна, переключившего Project; без счёта участников закрытие In work
  отписало бы и Results.
- Без него: окно держало бы чтение прежнего Project-а до своего закрытия.
- Требование: [Что строить](../issues/05-results-в-панели.md#что-строить), пункты 1 и 6
- Риски и пробелы test-ов: `results.changed` в component test-е не проверяется (его проверяет contract test Ticket-а 03);
  гонка «отпустили и сразу взяли снова» test-ом не покрыта.

## 6. Картинка в строке In work

Code: `src/renderer/project-panel/InWork.tsx:200-217` · key lines: 202, 206, 213

```tsx
export function InWork(props: WorkSectionProps) {
  const view = inWorkOf(useInWorkInput(props))
  const results = useResults(props.projectId)
  if (!showsAnything(view)) return null
  const actions = inWorkActions(props.projectId)
  const pictureOf = (row: InWorkTicketRow): ReactNode => {
    const result = results === null ? null : ticketPicture(results, row.epic, row.num)
    return result === null ? null : <ResultPicture key={pictureKey(result)} projectId={props.projectId} result={result} />
  }
  return (
    <InWorkList
      view={view}
      actions={actions}
      pictureOf={pictureOf}
      onOpenRow={(row) => props.openDetail({ title: row.title, body: <LiveDetail section={props} clicked={row} actions={actions} /> })}
    />
  )
}
```

- Что делает: строка Ticket-а получает картинку его новейшего результата с файлом Evidence (`ticketPicture`); нет такой —
  строка прежняя. `key` — id результата и commit его файла (`pictureKey`): новый результат или тот же из нового
  commit-а — новая картинка, и не загрузившаяся раньше пробуется снова (находка ревью r1).
- Почему здесь: Ticket называет строку In work; `InWorkList` получает картинку функцией, чтобы test-ы In work,
  которые передают свой вид, не менялись.
- Без него: строка In work не показывала бы, что её Ticket уже сделал.
- Требование: [Что строить](../issues/05-results-в-панели.md#что-строить), пункт 6
- Риски и пробелы test-ов: Card, привязанная к Ticket-у, картинки строке пока не даёт — её картинки нет до Ticket-а 07.

## 7. Что сознательно не меняли

- Строка Code stories и «View all» — Ticket 06; Pin в деталях Card-а — Ticket 09; картинки Card-ов и прототипов —
  Ticket-ы 07 и 08.
- `src/renderer/stories/open.ts`, `src/main/ipc/shell.ts`, `src/renderer/canvas/show-node.ts` не менялись: их функции
  вызываются как есть.
- Перевод `docs/features/ru/` не правился (ADR-0088): английская страница `docs/features/sessions.md` получила абзац о
  Results, полную страницу пишет Ticket 10.

## 8. Как проверено

- `node scripts/vitest-electron.mjs test/unit/project-panel-results.test.tsx` — 26 test-ов, exit 0. До правок были
  красными 17, потом 5 (имя модуля на macOS без учёта регистра, Project id без метки).
- Test-ы затронутых модулей — 35 файлов, 849 test-ов, exit 0. `pnpm lint`, `pnpm typecheck` — exit 0. Gate fast не
  запускался по брифу.
- Mutant-ы (8), все красные: ряд уже при одной просьбе; без правила 7 дней; без `<source>` тёмной темы; прототип
  открывается в окне Linked machine; нет `results.close`; картинка In work без номера Ticket-а; Node Card-а без
  `data.cardId`; скриншот поверх окна без выбора темы.
- Второй круг (ревью r1): 31 test, exit 0. Новые test-ы: два test-а `key` картинки были красными до правки; mutant-ы
  `asks.asks.length` вместо `needYouCount`, `onError` у `img` и у `video` без `setBroken(true)`, `>=` на границе 7
  дней — каждый красный.

## Проверить себя

1. Владелец должен ответить на одну просьбу. Сколько плиток покажет Results и почему?
   - Ответ: до четырёх, сеткой 2×2: ряд из двух — только когда просьб больше одной.
   - Строки: `src/renderer/project-panel/results-tiles.ts:22`
2. Последний скриншот пришёл 9 дней назад, а Card изменили вчера. Будут ли плитки и какие?
   - Ответ: да — новейшая плитка (Card) моложе 7 дней, и показываются новейшие плитки, включая старый скриншот.
   - Строки: `src/renderer/project-panel/results-tiles.ts:34`, `src/renderer/project-panel/results-tiles.ts:35`
3. In work закрыли, а Results на экране. Отпишется ли окно от списка?
   - Ответ: нет — `results.close` уходит, только когда ушёл последний участник.
   - Строки: `src/renderer/project-panel/results-store.ts:51`, `src/renderer/project-panel/results-store.ts:62`

## 9. Что нашёл review и что осталось

> VERIFIED
>
> Round 2 (narrow, delta 97a0f71ef..be9906668). All four r1 items are fixed, each new test goes red on its mutant, no other behaviour change.
>
> 1. `docs/features/sessions.md:486` now matches the code: in a Linked machine window the tiles and the Card details show «Preview on the other Machine» (`CardDetail` draws `ResultPicture`); In work rows show no picture (`ticketPicture` takes only Evidence, `results-tiles.ts:44`).
> 2. `pictureKey` (id + commit, `results-tiles.ts:51`) keys `<ResultPicture>` in `InWork.tsx:207` and `Results.tsx:38`; removing either key turns a test red.
> 3. Without `onError` on the `img` three tests go red; without it on the `video` one test goes red.
> 4. `asks.asks.length` instead of `needYouCount` turns the «two asks, one sent → 2×2» test red; the 7-day boundary has a test at exactly `RESULTS_QUIET_MS` (`>=` instead of `>` goes red).
>
> Commands: `scripts/vitest-electron.mjs` on the three project-panel test files — 88/88, exit 0; six mutants — each exit 1, all undone, tree clean on be9906668.
>
> Noted (low, unchanged): the late-answer guard `users.has` in `results-store.ts:19` is held by no test.
>
> Review depth: medium — ticket header (round 2, narrow)
> Review tokens: 100531

Code: `docs/features/sessions.md:486-486` · key lines: 486

```md
window on a Project of a Linked machine shows "Preview on the other Machine" in place of the picture of every tile and
```
