# Code story — worfy-epic-overview 05: Вид обзора на всё окно — шапка, вкладки Overview и Spec, входы с Canvas, из sidebar, Command palette и панели

Kind: pr · Epic: worfy-epic-overview · Ticket: 05 · PR: - · Language: ru

## 1. Что было не так

У Epic-а не было своего места вне Canvas: текст spec-а не показывала ни одна поверхность worfy, а двойной щелчок по
рамке Epic-а ничего не делал. Ticket 04 дал канал `epic.read` (модель обзора, текст spec-а, материалы) и `epic.watch`,
но вида, который их показывает, не было, как и входов в него.

- Требование: [Что происходит](../issues/05-вид-обзора-overview-и-spec.md#что-происходит)

## 2. Вид встаёт, как Code story: своя запись и Esc назад

Code: `src/renderer/epic-overview/open.ts:27-30` · key lines: 28, 29

```ts
export function openEpicOverview(projectId: string, epic: string, from: OpenedFrom = 'view'): void {
  useEpicOverview.setState((state) => ({ projectId, epic, opened: state.opened + 1 }))
  openReturnable('epic-overview', from)
}
```

- Что делает: запоминает Project и Epic, считает открытия (каждое открытие начинает вид с вкладки Overview и ставит
  фокус на заголовок) и показывает вид через `openReturnable`: Esc и «Back» ведут туда, откуда открыли, а из Command
  palette (`from` = `outside`) — на Canvas.
- Почему здесь: Ticket называет новую папку `src/renderer/epic-overview/` с `open.ts` и велит вход через
  `openReturnable`, «как Story view» (`src/renderer/stories/open.ts`).
- Без него: каждый вход сам решал бы, куда вести Esc, а запись `epic-overview` в `views.tsx` не открывалась бы ничем.
- Требование: [Что строить, п. 1](../issues/05-вид-обзора-overview-и-spec.md#что-строить)
- Риски и пробелы test-ов: возврат из вида, открытого из другого вида, проверен на `session` и `pipeline`; длинные
  цепочки «обзор → Code story → обзор» не проверялись.

## 3. Только канал Ticket-а 04: читать, следить, перестать следить

Code: `src/renderer/epic-overview/EpicOverview.tsx:432-457` · key lines: 438, 443, 447, 453

```ts
  useEffect(() => {
    if (!active || projectId === null || epic === null) return
    let live = true
    let asked = 0
    const read = () => {
      const ask = ++asked
      void invoke('epic.read', { projectId, epic }).then((result) => {
        if (!live || ask !== asked) return
        setState(result.ok ? { key, read: result.value } : { key, error: failureReason('epic.read', result.error) })
      })
    }
    const unsubscribe = subscribe('epic.changed', (payload) => {
      if (payload.projectId === projectId && payload.epic === epic) read()
    })
    read()
    void invoke('epic.watch', { projectId, epic }).then((result) => {
      if (!result.ok) console.error('epic.watch failed, the overview is not read again on a change:', result.error)
    })
    return () => {
      live = false
      unsubscribe()
      void invoke('epic.unwatch', { projectId, epic }).then((result) => {
        if (!result.ok) console.error('epic.unwatch failed:', result.error)
      })
    }
  }, [active, projectId, epic, key])
```

- Что делает: пока вид на экране, читает Epic через `epic.read`, просит main следить (`epic.watch`) и на каждое
  `epic.changed` своего Epic-а читает заново; при уходе с вида снимает подписку и зовёт `epic.unwatch`. Ответ старого
  запроса, пришедший после нового, не перетирает свежий.
- Почему здесь: бриф и Ticket требуют читать Epic только каналом Ticket-а 04 и моделью Ticket-а 02 — без второго
  reader-а и без чтения диска; подписка «на время, пока обзор открыт» записана в Ticket-е 04.
- Без него: вид показывал бы Epic на момент открытия, а watch main-а оставался бы без хозяина после ухода с вида.
- Требование: [Что строить, п. 2](../issues/05-вид-обзора-overview-и-spec.md#что-строить)
- Риски и пробелы test-ов: на Linked machine канал идёт на Machine Project-а по своей метке `project`; в этом Ticket-е
  это не проверялось отдельно.

## 4. Ссылка spec-а открывает только материал, который канал нашёл

Code: `src/renderer/epic-overview/spec-text.ts:100-109` · key lines: 101, 104, 106, 107

```ts
export function fileLinkOf(materials: readonly EpicMaterial[], epic: string, from: string): (href: string) => string | null {
  const folder = epicFolderOf(materials, epic)
  return (href) => {
    const ref = refOf(href)
    const target = isAbsolute(ref) ? normal(ref) : folder === null ? null : normal(`${folder}/${folderOf(from)}/${ref}`)
    // shortcut: without a material that tells the Epic's folder, the link is matched by its names alone, as before ticket 05's review
    const material = materials.find((each) => each.from.includes(from) && each.refs.includes(ref) && (target === null || (each.path !== null && normal(each.path) === target)))
    return material !== undefined && material.found ? material.path : null
  }
}
```

- Что делает: адрес ссылки (без `#fragment`, раскодированный — так материалы Ticket-а 04 пишут `refs`) разрешается от
  папки файла, где стоит ссылка, и сравнивается с путём материала; путь отдаётся, только если канал материал нашёл,
  иначе `null` — «not found». Папку Epic-а `epicFolderOf` выводит из самих материалов: у материала из папки Epic-а путь
  равен «папка + ссылка от файла», и папка кончается именем Epic-а.
- Почему здесь: бриф велит, чтобы ссылки на файлы вне Epic-а шли через «not found» канала; граница чтения решена в
  Ticket-е 04 (`epic-materials.ts`), здесь она не повторяется. Сравнение с путём — находка раунда 1 review PR #2817: у
  материала `refs` и `from` — плоские списки всех его имён и всех файлов, которые его называют.
- Без него: ссылка `../../../elsewhere/old.md` открывалась бы как файл Project-а в редакторе, а ссылка `notes.md` из
  `issues/01-a.md` (это `issues/notes.md`) открывала бы `<epic>/notes.md`, на который так ссылается spec.md.
- Требование: [Что строить, п. 4](../issues/05-вид-обзора-overview-и-spec.md#что-строить)
- Риски и пробелы test-ов: ссылка, которую разбор материалов Ticket-а 04 не увидел (например, в строке, которую он
  считает кодом), тоже «not found» — это строже, чем нужно, но ничего не открывает. Если ни один материал не лежит в
  папке Epic-а, папка неизвестна, и ссылка сверяется только по спискам, как до review (помечено `shortcut:`).

## 5. Renderer markdown: ссылка, которую вид не знает, ничего не открывает

Code: `src/renderer/markdown/Markdown.tsx:143-154` · key lines: 144, 145, 148, 151

```ts
  // The caller knows the files the text may reach: one it does not know opens nothing and says so.
  const known = target.kind === 'file' && fileLink !== undefined && href !== undefined ? fileLink(href) : undefined
  if (known === null) {
    return (
      <>
        <span className={inert} title={`Not found: ${href}`}>
          {children}
        </span>{' '}
        <span className="w-md__link-note">(not found)</span>
      </>
    )
  }
```

- Что делает: новый необязательный prop `fileLink` единственного renderer-а markdown; ссылка на файл, которую он не
  знает, — неактивный текст и «(not found)», а найденная открывается по пути материала через `shell.openInEditor`.
- Почему здесь: Ticket называет `src/renderer/markdown/Markdown.tsx`; бриф — рисовать markdown им, санитизированным как
  сейчас.
- Без него: у вида не было бы способа подменить, куда ведёт ссылка, кроме второго renderer-а.
- Требование: [Что строить, п. 4](../issues/05-вид-обзора-overview-и-spec.md#что-строить)
- Риски и пробелы test-ов: без prop-а поведение прежнее — это держат test-ы `test/unit/markdown.test.tsx`.

## 6. Двойной щелчок по рамке — обзор, но не по её кнопкам

Code: `src/renderer/canvas/nodes/EpicFrameNode.tsx:93-96` · key lines: 94, 95

```ts
  const onDoubleClick = (event: MouseEvent) => {
    if (event.target instanceof Element && event.target.closest('button, a, input, textarea, select, [role="menu"], [role="dialog"]') !== null) return
    openEpicOverview(projectId, epic.epic)
  }
```

- Что делает: двойной щелчок по рамке Epic-а (шапка, колонки, пустое место) открывает обзор; по кнопке шапки — нет.
  Ticket-ы — отдельные Node-ы, и их двойной щелчок до рамки не доходит; пустое поле Canvas по-прежнему создаёт Note.
- Почему здесь: Ticket называет `EpicFrameNode.tsx`; рамка, развёрнутая с полки Done, — та же рамка, поэтому
  `DoneShelfNode.tsx` не тронут.
- Без него: двойной щелчок по свёртке или по «Run wave» открывал бы обзор поверх нажатия.
- Требование: [Что строить, п. 5](../issues/05-вид-обзора-overview-и-spec.md#что-строить)
- Риски и пробелы test-ов: на настоящем окне это проверяет e2e `test/e2e/epic-overview.spec.ts`, который локально не
  запускался.

## 7. Что сознательно не меняли

- `src/renderer/canvas/Canvas.tsx`: двойной щелчок по пустому полю остался прежним; обзор открывает сама рамка.
- `src/renderer/canvas/nodes/DoneShelfNode.tsx`: чип полки только разворачивает рамку, обзор открывается с неё.
- Вкладки Tickets, Materials и Work говорят «Nothing here yet…»: их заполняют Ticket-ы 06, 07 и 09.

## 8. Как проверено

- `node scripts/vitest-electron.mjs test/unit/epic-overview-view.test.tsx` — exit 0, 26 test-ов.
- Все test-ы модулей, которые импортируют тронутые файлы (84 файла в раунде 1; 9 файлов, 351 test, в раунде 2), — exit 0.
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.
- Mutant-ы, красные: двойной щелчок по кнопке шапки открывает обзор — 1 test; ссылка «not found» остаётся ссылкой —
  1; Esc всегда ведёт на Canvas — 1. Раунд 2: смена Project-а не уводит с обзора — 1; без проверки `ask !== asked`
  старый ответ перетирает новый — 1; ссылка сверяется только по спискам `refs` и `from` — 2 (test красный до исправления).

## Проверить себя

1. Почему после «Open epic overview» из Command palette Esc ведёт на Canvas, а после двойного щелчка в sidebar — назад
   в прежний вид?
   - Ответ: palette открывает вид с `from` = `outside`, и `openReturnable` запоминает Canvas; остальные входы — `view`.
   - Строки: `src/renderer/epic-overview/open.ts:29`
2. Что увидит человек на месте ссылки spec-а на файл, которого нет среди найденных материалов?
   - Ответ: её текст неактивным и «(not found)»; ничего не открывается.
   - Строки: `src/renderer/epic-overview/spec-text.ts:107`, `src/renderer/markdown/Markdown.tsx:145`
3. Что произойдёт с watch main-а, когда человек уйдёт с обзора?
   - Ответ: эффект снимет подписку на `epic.changed` и вызовет `epic.unwatch`.
   - Строки: `src/renderer/epic-overview/EpicOverview.tsx:453`

## 9. Что нашёл review и что осталось

> VERIFIED
>
> Second CI fix of PR #2817 (worfy-epic-overview 05), delta 2639123b6..6fcf2eb54, test only, checked by the orchestrator.
> CI on 2639123b6 passed the source-line step and failed at test/e2e/epic-overview.spec.ts:117: the double click on the empty plane timed out because the point «120 px right of the Epic frame» lay outside the 1400 px window (the frame is wider than the window), so <html> intercepted the pointer (CI screenshot and error context). After leaving the overview the Canvas is shown and the overview hidden — no product defect. The test now clicks under the frame's left end and asserts the point lies inside the plane before the click. Product code unchanged since verdict r3.
> Implementer checks: pnpm typecheck 0 (includes test/e2e); pnpm lint 0; e2e static tests (e2e-imports-no-json, e2e-gh-stub, e2e-no-spawn-on-load, affected-tests, ci-scope-e2e; 178 tests) 0; story-check 0. The e2e itself runs only in CI.
>
> Review depth: medium — ticket 05
> Review tokens: not measured

Code: `test/e2e/epic-overview.spec.ts:117-117` · key lines: 117

```ts
    if (box === null || plane === null) throw new Error('the frame or the plane has no box')
```
