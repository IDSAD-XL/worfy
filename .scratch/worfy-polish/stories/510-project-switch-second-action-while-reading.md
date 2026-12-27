# Code story — worfy-polish 510: Второе действие, пока Project читается: камера, надпись «Opening» и отменённое открытие

Kind: pr · Epic: worfy-polish · Ticket: 510 · PR: - · Language: ru

## 1. Что было не так

Project на экране, а его Epics ещё читаются или он сам ещё открывается. Второе действие в эти доли секунды проигрывало первому: камера возвращалась к прежнему Epic-у и сбрасывала масштаб, «Go to» терялся, отменённое открытие переключало на Pipeline тот Project, в который человек вернулся. Ещё два случая того же review: «Opening …» мелькало при быстром чтении, а список моделей переживал неудачное чтение.

- Требование: [Что происходит и что делаем](../issues/510-project-switch-second-action-while-reading.md#что-происходит-и-что-делаем)

## 2. У камеры один открытый запрос

Code: `src/renderer/canvas/follow-request.ts:11-29` · key lines: 15

```ts
let open: { request: object; follows: boolean; rect: Rect | null } | null = null

/** `request` is made now: it is the open one. */
export function openRequest<T extends object>(request: T): T {
  open = { request, follows: false, rect: null }
  return request
}

export const isOpen = (request: object): boolean => open?.request === request

/** The request is carried out, or given up. */
export function endRequest(request: object): void {
  if (isOpen(request)) open = null
}

/** The person has moved or zoomed the Canvas, or is about to: no request moves it any more. */
export function takeCamera(): void {
  open = null
}
```

- Что делает: модуль хранит единственный открытый запрос к камере. Новый занимает место прежнего; `takeCamera` закрывает любой.
- Почему здесь: ticket требует, чтобы новый запрос закрывал прежний, кто бы его ни сделал, и называет этот файл. `focusEpic`, `focusCanvasNode` и `focusSessionNode` открывают запрос только через него.
- Без него: клик по Epic-у, затем «Go to» до ответа чтения оставлял камеру на Epic-е.
- Требование: [Что происходит и что делаем](../issues/510-project-switch-second-action-while-reading.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: запрос один на окно, не на Project. Session из sidebar ticket не называет, но правило распространяется и на неё. `test/unit/canvas.test.tsx`, «of two requests the later one has the camera».

## 3. Запрос к Node-у живёт, пока не выполнен

Code: `src/renderer/find/CanvasFind.tsx:82-111` · key lines: 93

```ts
    const old = unconfirmed && isSourceNodeId(request.nodeId)
    const follows = followsRead(request, old)
    let frame = 0
    let tries = 0
    let settled = false
    const again = (): void => {
      tries += 1
      if (tries < FOCUS_TRIES) frame = requestAnimationFrame(attempt)
      else if (!old) endRequest(request)
    }
    const attempt = (): void => {
      if (!isOpen(request)) return
      const size = canvasSize(store.getState())
      let rect = rectOf(flow, request.nodeId)
      if (!rect && !old && request.fallbackId !== undefined && tries >= FALLBACK_AFTER) rect = rectOf(flow, request.fallbackId)
      if (!rect || size === null) return again()
      if (!centredAt(request, rect)) {
        centresOn(request, rect)
        centerOn(flow, size, rect)
      }
      if (!follows) return endRequest(request)
      // ELK places the frames of the fresh read a moment later, and React Flow has its places a frame after the build.
      const before = settled
      settled = arrangementOf(projectId)?.settled !== false
      if (old) return
      if (before && settled) endRequest(request)
      else again()
    }
    attempt()
    return () => cancelAnimationFrame(frame)
```

- Что делает: ищет Node кадр за кадром и заканчивает запрос, только когда камера на нём или попытки кончились. Пришёл ответ чтения — effect начинается заново и продолжает тот же запрос.
- Почему здесь: ticket называет эту строку: запрос считался выполненным ещё до того, как Node найден.
- Без него: «Go to» к Node-у, который появляется на Canvas одновременно с ответом чтения, не делал ничего.
- Требование: [Что происходит и что делаем](../issues/510-project-switch-second-action-while-reading.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: запрос, сделанный до того, как Canvas нарисован, теперь тоже выполняется, раньше он пропускался. Если Node не появился за отведённые кадры, запрос закрывается молча. `test/unit/canvas.test.tsx`, «a Node that is not on the Canvas yet is waited for».

## 4. Человек забирает камеру

Code: `src/renderer/canvas/Canvas.tsx:439-455` · key lines: 445

```tsx
  // A press, a turn of the wheel and Tab, by which React Flow brings the Node that gets the focus on screen, take the
  // camera from a request that is still open (follow-request.ts), as the zoom keys do.
  useEffect(() => {
    const root = wrapper.current
    if (root === null) return
    const onTab = (event: KeyboardEvent): void => {
      if (event.key === 'Tab') takeCamera()
    }
    root.addEventListener('pointerdown', takeCamera, true)
    root.addEventListener('wheel', takeCamera, { capture: true, passive: true })
    root.addEventListener('keydown', onTab, true)
    return () => {
      root.removeEventListener('pointerdown', takeCamera, true)
      root.removeEventListener('wheel', takeCamera, true)
      root.removeEventListener('keydown', onTab, true)
    }
  }, [])
```

- Что делает: нажатие, прокрутка и Tab на Canvas закрывают открытый запрос. ⌘= и ⌘− делают то же в своём обработчике выше, шаг по находкам ⌘F и «Show family» — в своих файлах.
- Почему здесь: ticket просит считать клавиши масштаба и сдвига тем же, что нажатие и прокрутка. Tab входит сюда, потому что React Flow сам сдвигает Canvas к Node-у, получившему фокус.
- Без него: свежий ответ снова центрировал бы Canvas и сбрасывал масштаб, который человек только что выбрал.
- Требование: [Что происходит и что делаем](../issues/510-project-switch-second-action-while-reading.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: простое нажатие без сдвига тоже закрывает запрос, как и раньше. Test-ы идут в jsdom, настоящий жест trackpad-а не проверен. `test/unit/canvas.test.tsx`, «the camera is the person’s once they take it»; `test/unit/show-family-toolbar.test.tsx`.

## 5. Отменённое открытие отвечает `null`

Code: `src/renderer/projects/useProjects.ts:160-173` · key lines: 170, 172

```ts
export async function openProject(machine: string | null, projectId: string): Promise<string | null | undefined> {
  const current = windowMachine()
  if (machine === null) {
    // This Machine's own Project: it becomes active here, as a click in the list always did.
    const asked = invokeOn(null, 'projects.select', { id: projectId })
    const pick = current === null ? startPick(projectId, asked.then(({ ok }) => ok)) : null
    const result = await asked
    if (!result.ok) return result.error
    if (pick !== null) {
      acceptProjectsState(result.value)
      const shown = (await heldUntilShown(projectId)) ?? (!isHolding() && projectsNow()?.activeId === projectId)
      // Main may answer a later pick only after this Project has come on screen.
      return shown && !(await gaveWay(pick)) ? undefined : null
    }
```

- Что делает: запоминает выбор с момента клика (`startPick`), ждёт конца удержания и отвечает, вышел ли Project на экран: `undefined` — вышел, строка — причина отказа, `null` — вместо него выбран другой. `gaveWay` ждёт ответа main на более поздний выбор другого Project-а; отказ им не считается.
- Почему здесь: ticket требует, чтобы отменённый выбор ничего не открывал. Pipeline, Pull requests, Ticket, Session, Epic, ADR и палитра открывают своё после этого ответа, поэтому он решает за всех; файл и места вызова в списке ticket-а не названы.
- Без него: возврат в A, пока открывается Pipeline Project-а B, переключал бы на Pipeline сам A, в том числе когда main отвечает на возврат уже после показа B.
- Требование: [Что происходит и что делаем](../issues/510-project-switch-second-action-while-reading.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: новое место вызова должно отличать `null` от `undefined`; тип ответа это показывает, но не заставляет. `test/unit/switch-hold.test.tsx`, «opens nothing of it in the Project left on screen once it gave way».

## 6. Ввод удержан сразу, надпись — через 150 мс

Code: `src/renderer/projects/switch-hold.ts:148-163` · key lines: 160

```ts
  // Another pick after the sign: the sign goes on, with the other name.
  const said = hold !== null && useComing.getState().said
  dropHold(hold?.id === next?.id)
  if (next === undefined || before === null || before === next.id || !isListed(before) || shown.has(next.id) || !preparing) {
    if (next !== undefined) shown.add(next.id)
    useComing.setState({ project: null, said: false })
    return false
  }
  hold = { id: next.id, change, waiters: [], timers: [setTimeout(endHold, HOLD_MS)] }
  if (said) say(next)
  else {
    useComing.setState({ project: next, said: false })
    hold.timers.push(setTimeout(() => say(next), SIGN_MS))
  }
  return true
}
```

- Что делает: `hold` ставится сразу, и с этого момента клики и клавиши никуда не проходят; `say` включает надпись, курсор и текст для screen reader-а через `SIGN_MS`. Если надпись уже видна, следующий выбор меняет в ней имя без паузы.
- Почему здесь: ticket называет 150 мс и требует, чтобы screen reader слышал надпись тогда же; brief требует, чтобы задержка не пропускала клики.
- Без него: «Opening …» мелькало бы при каждом Project-е, прочитанном за десятки миллисекунд.
- Требование: [Что происходит и что делаем](../issues/510-project-switch-second-action-while-reading.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: первые 150 мс клик мимо списка Project-ов не действует, и окно этого не объясняет. `test/unit/switch-hold.test.tsx`, «is said only once it has lasted SIGN_MS».

## 7. Список моделей не переживает неудачное чтение

Code: `src/renderer/session/composer/Pickers.tsx:88-98` · key lines: 94

```tsx
    void invoke('agent.models', { sessionId }).then((result) => {
      for (const other of lastModels.keys()) if (hasClosed(other)) lastModels.delete(other)
      if (result.ok) {
        lastModels.set(sessionId, result.value.models)
        setFound({ sessionId, models: result.value.models })
      } else {
        lastModels.delete(sessionId)
        setFound((now) => (now?.sessionId === sessionId ? null : now))
        console.error(`agent.models ${sessionId} failed:`, result.error)
      }
    })
```

- Что делает: при ошибке убирает запись этой Session и список на экране; при любом ответе убирает записи Session-ов, которые закрылись.
- Почему здесь: ticket называет этот файл и оба случая.
- Без него: после смены account-а в списке оставались бы модели прежнего.
- Требование: [Что происходит и что делаем](../issues/510-project-switch-second-action-while-reading.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: ошибкой отвечает и Linked machine без связи, тогда остаются «Default model» и выбранная модель до следующего открытия списка. Записи закрытых Session-ов уходят не сразу, а при следующем ответе. `test/unit/session-view.test.tsx`, «keeps no models it could not read again».

## 8. Что сознательно не меняли

`src/renderer/session/useCapabilities.ts` тоже хранит записи закрытых Session-ов: ticket называет только список моделей. Предел удержания `HOLD_MS` прежний.

- Требование: [Что происходит и что делаем](../issues/510-project-switch-second-action-while-reading.md#что-происходит-и-что-делаем)

## 9. Как проверено

- Семь файлов test-ов этого ticket-а: 371 test, exit 0. С `src` до изменения 50 из них красные, среди них все шесть пунктов ticket-а.
- 332 файла test-ов тронутых модулей: exit 0. `pnpm typecheck`, eslint изменённых файлов, `check-feature-docs`: exit 0.
- 78 мутантов, в конце все красные; для тех, что пережили первый проход, дописаны test-ы или убран лишний код.
- Каждый добавленный или изменённый test (77 случаев) запущен один, по имени, по 10 раз: exit 0. Набор, который CI повторяет по `scripts/ci-scope.mjs`, тоже exit 0. e2e и окно Electron локально не запускались.

## Проверить себя

1. Человек щёлкнул Epic в sidebar, пока читаются Tickets, и нажал ⌘=. Что сделает Canvas, когда придёт ответ?
   - Ответ: ничего: `takeCamera` закрыл запрос, и `isOpen` для него отвечает `false`.
   - Строки: `src/renderer/canvas/follow-request.ts:19-29`
2. Почему `openProject` отвечает `null`, а не строкой с причиной?
   - Ответ: строка — отказ, её показывают человеку. Здесь он сам выбрал другой Project: говорить нечего, но и открывать запрошенное нельзя.
   - Строки: `src/renderer/projects/useProjects.ts:164-172`
3. Что происходит с кликом по кнопке прежнего Project-а через 50 мс после выбора нового, когда «Opening …» ещё не видно?
   - Ответ: он никуда не проходит: удержание начинается вместе с `hold`, а `SIGN_MS` откладывает только надпись.
   - Строки: `src/renderer/projects/switch-hold.ts:156-161`
