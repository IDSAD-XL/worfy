# Code story — worfy-epic-overview 06: Вкладка Tickets — по волнам, результаты, полный текст на месте, ленивая загрузка, строка агента

Kind: pr · Epic: worfy-epic-overview · Ticket: 06 · PR: - · Language: ru

## 1. Что было не так

Обзор Epic-а (Ticket 05) показывал вкладку Tickets пустой: «Nothing here yet». Ticket по-прежнему читался только в
focus mode, по одному, а у самого большого Epic-а 207 Ticket-ов. Модель Ticket-а 02 уже несёт для каждого Ticket-а
title, состояние, PR и результат, но ни одна поверхность не показывала их списком.

- Требование: [Что происходит](../issues/06-вкладка-tickets.md#что-происходит)

## 2. Вкладка встаёт на место заглушки

Code: `src/renderer/epic-overview/EpicOverview.tsx:406-408` · key lines: 407

```tsx
        <TabPanel value="tickets" className="w-eo__panel" data-testid="epic-overview-tickets-panel">
          <TicketsTab projectId={projectId} read={read} />
        </TabPanel>
```

- Что делает: отдаёт вкладке Tickets тот же `read`, что у вкладок Overview и Spec: модель обзора из `epic.read`.
  Второго reader-а нет.
- Почему здесь: Ticket называет папку `src/renderer/epic-overview/` и новый файл `TicketsTab.tsx`. Бриф велит менять
  общий `EpicOverview.tsx` только строками, которые подключают вкладку: рядом вкладку Work делает другой Ticket.
- Без него: вкладка осталась бы заглушкой.
- Требование: [Что строить, п. 1](../issues/06-вкладка-tickets.md#что-строить)
- Риски и пробелы test-ов: `data-testid` панели нужен e2e, чтобы прокручивать именно её.

## 3. Полный текст читается только при раскрытии

Code: `src/renderer/epic-overview/TicketsTab.tsx:131-145` · key lines: 132, 136, 141

```tsx
function TicketText({ projectId, epic, ticket, read, id, labelledBy }: { projectId: string; epic: string; ticket: OverviewTicket; read: EpicRead; id: string; labelledBy: string }) {
  const text = useTicketText({ projectId, ticket: { epic, num: ticket.num, slug: ticket.slug, version: read } })
  const fileLink = useMemo(() => fileLinkOf(read.materials, epic, fileOf(ticket)), [read.materials, epic, ticket])
  return (
    <div className="w-eo-t__text" role="region" id={id} aria-labelledby={labelledBy}>
      {text.text === undefined && text.error === undefined ? (
        <p className="w-eo__muted" role="status">
          Reading the Ticket…
        </p>
      ) : (
        <TicketBody projectId={projectId} read={text} fileLink={fileLink} />
      )}
    </div>
  )
}
```

- Что делает: компонент живёт, только пока Ticket раскрыт. Он читает один файл через `tickets.read`, тем же
  `useTicketText`, что focus mode. `version: read` перечитывает текст при каждом новом `epic.read`. Ссылки текста
  открывают только материалы, найденные каналом, как в остальном обзоре. «Reading the Ticket…» стоит, только пока нет
  ни текста, ни ошибки: отказ канала показывает `TicketBody` словами «The Ticket file could not be read: …».
- Почему здесь: Ticket велит грузить текст отдельным вызовом канала, а свёрнутому Ticket-у текст не держать. Канал
  `epic.read` по своему описанию (`src/shared/ipc/epic.ts`) отдаёт полный текст Ticket-а через `tickets.read`.
- Без него: либо текст всех 200+ Ticket-ов шёл бы в модель, либо раскрытие ничего не показывало бы.
- Требование: [Что строить, п. 2](../issues/06-вкладка-tickets.md#что-строить)
- Риски и пробелы test-ов: перечитывание раскрытых Ticket-ов при каждом `epic.changed` — по одному вызову на каждый
  раскрытый Ticket; сколько их раскрыто, не ограничено.

## 4. Длинный Epic рисуется частями

Code: `src/renderer/epic-overview/TicketsTab.tsx:247-268` · key lines: 248, 250, 262, 264

```tsx
  const parts = typeof IntersectionObserver === 'function'
  const shown = parts ? Math.min(limit, total) : total
  // What the stable callbacks of the rows read: the counts of the last render.
  const counts = useRef({ shown, total })
  useEffect(() => {
    counts.current = { shown, total }
  }, [shown, total])

  // The end of the list near the view: the next part, drawn as a transition so the scroll is not held while it is
  // drawn. Observed again after each part, so a list still short of the view's end goes on drawing.
  useEffect(() => {
    const element = end.current
    if (!parts || element === null || shown >= total) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) startTransition(() => setLimit((was) => was + TICKETS_PAGE))
      },
      { root: element.closest('.w-eo__panel'), rootMargin: `${NEAR_PX}px 0px` },
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [parts, shown, total])
```

- Что делает: сначала рисуется `TICKETS_PAGE` = 20 Ticket-ов. Когда метка в конце списка ближе 600 px к видимой части
  прокручиваемой панели, следующие 20 добавляются как transition: React рисует их с перерывами и не держит прокрутку.
  После каждой части метка наблюдается заново. Счётчики для стабильных callback-ов строк лежат в `counts`.
- Почему здесь: Ticket оставляет implementer-у выбор между виртуализацией и рисованием частями, в пределах budget main
  thread. Почему части, не записано. 20 вместо 40 и transition — после красного e2e в CI: на macOS runner-е кадры
  были 265 и 325 ms при пределе 200 ms.
- Без него: Epic из 207 Ticket-ов рисовал бы все строки разом, при первом открытии вкладки.
- Требование: [Что строить, п. 3](../issues/06-вкладка-tickets.md#что-строить)
- Риски и пробелы test-ов: в jsdom нет IntersectionObserver, test подменяет его. Что панель — именно `.w-eo__panel`,
  проверит только e2e. Перерывы transition-а в jsdom не видны: `act` рисует часть целиком.

## 5. Часть рисует только свои строки, результат в строке — простые слова

Code: `src/renderer/epic-overview/TicketsTab.tsx:159-169` · key lines: 163, 169

```tsx
/**
 * One Ticket of the list. Drawn again only when its own props change: a new part of the list draws its own rows, not
 * the rows drawn before it (the parent's callbacks are stable).
 */
const TicketRow = memo(function TicketRow({ projectId, epic, ticket, read, repoUrl, index, onFocusRow, onKeyDown }: RowProps) {
  const [open, setOpen] = useState(false)
  const id = useId()
  const title = titleOf(ticket)
  const state = STATE_WORDS[ticket.state]
  const { result } = ticket
  const words = result === null ? '' : resultWords(result.text)
```

- Что делает: строка в `memo`, и её props между частями не меняются: `read`, `ticket` и `repoUrl` — те же объекты,
  `onFocusRow` и `onKeyDown` — стабильные `useCallback`, место строки — число `index`. Новая часть рисует только свои
  20 строк. Результат в строке — `resultWords`: слова первого абзаца без ссылок, кода и выделения. Markdown остаётся
  только в раскрытом тексте. Строки вдали от видимой части не раскладываются и не рисуются: в `tickets-tab.css` у
  `.w-eo-t` стоит `content-visibility: auto`, как у плиток Library.
- Почему здесь: CI macos-e2e был красным на кадре окна 264,6 ms и 324,8 ms. В первой версии каждая часть рисовала
  заново все прежние строки, и у каждой был свой markdown результата. К 200-й строке это 200 разборов markdown за один
  кадр.
- Без него: каждая новая часть стоила бы дороже предыдущей, и самый длинный кадр приходился бы на конец прокрутки.
- Требование: [Решено советником, «Большие Epic-и»](../spec.md#решено-советником); [Что строить, п. 3](../issues/06-вкладка-tickets.md#что-строить)
- Риски и пробелы test-ов: test считает, сколько раз нарисована каждая строка (через `useTicketAgentLine`), и требует,
  чтобы новая часть рисовала только свои строки. Mutant без `memo` этот test валит. Уложится ли кадр в 200 ms, решит
  только e2e в CI.

## 6. Клавиатура: стрелки ходят по Ticket-ам и дорисовывают список

Code: `src/renderer/epic-overview/TicketsTab.tsx:279-298` · key lines: 282, 286, 291, 297

```tsx
  const onKeyDown = useCallback((event: KeyboardEvent<HTMLButtonElement>) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
    const all = [...(list.current?.querySelectorAll<HTMLElement>('[data-ticket-toggle]') ?? [])]
    const at = all.indexOf(event.currentTarget)
    if (at === -1) return
    event.preventDefault()
    // End is the Epic's last Ticket: the Tickets not drawn yet are drawn, and the focus goes there once they are.
    if (event.key === 'End' && counts.current.shown < counts.current.total) {
      focusLast.current = true
      setLimit(counts.current.total)
      return
    }
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? all.length - 1 : Math.min(all.length - 1, Math.max(0, at + (event.key === 'ArrowDown' ? 1 : -1)))
    all[next]?.focus()
  }, [])
  // The focus on one of the last Tickets drawn draws the next part at once: the keyboard needs the next row now.
  const onFocusRow = useCallback((index: number) => {
    const { shown: drawn, total: all } = counts.current
    if (index >= drawn - KEYBOARD_AHEAD && drawn < all) setLimit((was) => Math.max(was, drawn + TICKETS_PAGE))
  }, [])
```

- Что делает: каждый Ticket — кнопка. Tab, Enter и Space работают как у любой кнопки. Стрелки, Home и End
  переводят фокус между кнопками Ticket-ов. End ведёт к последнему Ticket-у Epic-а: сначала дорисовываются все
  оставшиеся, фокус ставит эффект после отрисовки. Фокус на одном из пяти последних нарисованных дорисовывает
  следующую часть; место Ticket-а считается по всему списку (`wave.start + at`), а не внутри волны.
- Почему здесь: Ticket требует проход стрелками или Tab и раскрытие по Enter. Догрузка по фокусу нужна из-за
  ленивой загрузки: без неё клавиатура упиралась бы в конец первой части.
- Без него: стрелки ничего не делали бы, а Ticket 21 и дальше были бы недостижимы с клавиатуры без прокрутки мышью.
- Требование: [Что строить, п. 5](../issues/06-вкладка-tickets.md#что-строить)
- Риски и пробелы test-ов: End рисует сразу все оставшиеся Ticket-ы — у Epic-а из 207 это один длинный кадр; e2e
  этот путь не проходит. Догрузка внутри второй волны проверена test-ом: первая волна — половина части (10
  Ticket-ов), вторая — остальные 200.

## 7. e2e: 210 Ticket-ов в пределах budget main thread

Code: `test/e2e/epic-overview.spec.ts:159-168` · key lines: 163, 166, 167

```ts
    const taken = await recordFramesIn(cdpEvaluate(send), SLOW_FRAME_MS, async () => {
      await window.keyboard.press('ControlOrMeta+k')
      await window.getByTestId('palette-input').fill(`epic overview ${EPIC}`)
      await window.locator(`[data-testid="palette-option"][data-command="epic-overview:${EPIC}"]`).click()
      await expect(overview.getByTestId('epic-overview-progress')).toHaveText(`${doneOf(MANY)} of ${MANY} done`, { timeout: ms(30_000) })
      await overview.getByRole('tab', { name: 'Tickets' }).click()
      await expect(overview.getByTestId('epic-overview-ticket').first()).toBeVisible()
      expect(await overview.getByTestId('epic-overview-ticket').count(), 'the first part only').toBeLessThan(MANY)
      await wheelToEnds(send, TICKETS_PANEL, { stepPx: 150, everyMs: 50, maxSteps: 400 })
    })
```

- Что делает: открывает обзор Epic-а из 210 Ticket-ов из Command palette, переходит на вкладку Tickets и прокручивает
  её до конца и обратно, записывая кадры окна. После этого test требует: ни одного блока main thread дольше 200 ms в
  log-е watchdog-а за время прогона, и ни одного кадра окна дольше `FRAME_BUDGET.maxMs`.
- Почему здесь: Ticket называет `test/e2e/epic-overview.spec.ts` и велит переиспользовать замер
  `test/e2e/frame-budget.ts`. Budget — ADR-0116.
- Без него: регрессия ленивой загрузки или чтения 200+ файлов в main видна была бы только у пользователя.
- Требование: [Test-ы](../issues/06-вкладка-tickets.md#test-ы)
- Риски и пробелы test-ов: локально не запускался (решение владельца: без локального e2e). Предел кадра 200 ms — тот
  же, что CI проверяет на macOS runner-е в `frame-budget.spec.ts`. Насколько стабилен этот предел на открытии
  вкладки, покажет CI.

## 8. Что сознательно не меняли

- `src/main/ipc/epic.ts`, `src/shared/ipc/epic.ts`: канал чтения тот же. Текст Ticket-а — существующий `tickets.read`.
- PR другого репозитория Project-а (`PR: <repo>#N`) показан номером без ссылки: обзор знает страницу только своего
  репозитория (`shortcut:` в `TicketsTab.tsx`).
- Вкладки Materials и Work по-прежнему говорят «Nothing here yet»: их делают Ticket-ы 07 и 09.

## 9. Как проверено

- `node scripts/vitest-electron.mjs test/unit/epic-overview-tickets.test.tsx` — сначала 11 красных, теперь 15 passed,
  exit 0.
- Test-ы модулей, которые импортируют изменённые файлы (14 файлов после rebase, 388 passed, 1 skipped) — exit 0.
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.
- Mutant-ы, все красные: текст грузится и у свёрнутых Ticket-ов — 3 test-а; фокус не дорисовывает список — 1;
  раскрытый Ticket не перечитывается при новом `epic.read` — 1. Раунд 2 (после ревью): место строки внутри волны
  вместо места во всём списке — 1 (test с двумя волнами); без `&& text.error === undefined` ошибка чтения
  прячется за «Reading the Ticket…» — 1; End без дорисовки — 1. Раунд 3 (красный e2e): строка без `memo` — 1
  (новая часть рисует заново прежние строки); место строки внутри волны (`index={at}`) — 1. Новые test-ы раунда 3
  красные до исправления: результат строки — markdown, `TICKETS_PAGE` = 40.
- e2e локально не запускался (решение владельца). В CI он был красным: кадр 264,6 ms и 324,8 ms при пределе 200 ms.

## Проверить себя

1. Почему раскрытый Ticket читается заново, когда обзор перечитан, хотя у модели обзора нет хэша файла Ticket-а?
   - Ответ: в `useTicketText` уходит `version: read`, и новый объект `epic.read` — новая версия.
   - Строки: `src/renderer/epic-overview/TicketsTab.tsx:132`
2. Как пользователь клавиатуры попадает к Ticket-у 21, если нарисованы только первые 20?
   - Ответ: фокус на одном из пяти последних нарисованных добавляет следующую часть, и стрелка вниз идёт дальше.
   - Строки: `src/renderer/epic-overview/TicketsTab.tsx:297`
3. Что станет со списком в движке без IntersectionObserver?
   - Ответ: он рисуется целиком: `shown` равен `total`.
   - Строки: `src/renderer/epic-overview/TicketsTab.tsx:248`

## 10. Что нашёл review и что осталось

> VERIFIED
>
> PR #2825 (worfy-epic-overview 06), head 4b16cc674, r4 = rework after macos-e2e red on r3 (01aa21a99): the e2e «an Epic of 200+ Tickets … within the main thread budget» measured a longest frame of 264.6 / 324.8 ms against FRAME_BUDGET.maxMs 200. Delta verified by the orchestrator with git diff 01aa21a99..4b16cc674 (6 files); the budget and the test are unchanged.
> - Cause found in the code: each new part re-rendered every row drawn before it (inline callbacks per render, TicketRow not memo'd), and every row parsed its result through Markdown — up to ~200 markdown parses in one commit at the end of the scroll.
> - Fix: TicketRow is memo'd with stable useCallback handlers reading the counts from a ref (the row passes its index); the row result is plain words (resultWords), Markdown only in the opened text; TICKETS_PAGE 40 → 20; the next part from the IntersectionObserver is appended in startTransition; content-visibility: auto on rows. Hooks now run before the early return.
> - Tests: the row result has no markdown elements; a new part renders only its own rows (renders counted); TICKETS_PAGE ≤ 20; the two-wave keyboard test reshaped for parts of 20 (10 + 200). Mutants (no memo; index from the wave) red.
> - Not verifiable locally: the e2e frame (owner rule: no local e2e); CI macos-e2e decides — land waits for it.
> Implementer commands: new tests red first 1; 14 files (388 passed, 1 skipped) 0; epic-overview tickets+view+work (54) 0; pnpm typecheck 0; pnpm lint 0; story-check 0; evidence-check --changed 0; check-feature-docs 0.
>
> Review depth: medium — ticket 06
> Review tokens: not measured
