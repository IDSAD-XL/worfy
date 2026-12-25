# Code story — worfy-polish 451: Canvas действует только на то, что видно, и показывает то, что открыли

Kind: pr · Epic: worfy-polish · Ticket: 451 · PR: - · Language: ru

## 1. Что было не так

Canvas трогал то, чего человек не видит: под фильтром «Show only tag» рамка выделяла и спрятанные Node-ы, и Delete уносил их в
Trash. И не показывал то, о чём просили: клик по Epic-у в Sidebar ничего не менял, если на экране был чат. Рядом нашлись ещё
четыре случая: Pin и тег у Ticket-а молчали, Binding оставлял шаг в ⌘Z, Enter не будил спящий Browser, а картинка из focus mode
ложилась на закрытый Canvas.

- Требование: [Что происходит и что делаем](../issues/451-canvas-acts-on-what-is-shown.md#что-происходит-и-что-делаем)

## 2. Спрятанный фильтром Node нельзя выделить

Code: `src/renderer/canvas/flow-nodes.ts:78-81` · key lines: 79, 80

```ts
  return [...own, ...fromSources].map((node) => {
    const drawn = filter === null || drawnUnderTagFilter(filter, filter.projectId, node.data.node.tags)
    return mergeFlowNode(drawn ? node : { ...node, selectable: false }, previous.get(node.id))
  })
```

- Что делает: Node, который фильтр не рисует, становится `selectable: false`, а `mergeFlowNode` снимает с него выделение.
- Почему здесь: ticket требует одного правила для всех действий по выделению. Delete, Pin, теги, перетаскивание и focus mode читают одно выделение, поэтому правило стоит там, где Canvas собирает Node-ы, а не в каждом действии.
- Без него: Delete под фильтром уносит в Trash и то, чего не видно.
- Требование: [Что происходит и что делаем](../issues/451-canvas-acts-on-what-is-shown.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: рамка проверена в jsdom, не в окне приложения. ⌘A на Canvas нет, проверять нечего.

## 3. Просьба показать Epic ждёт, пока Canvas готов

Code: `src/renderer/canvas/sources/epics.ts:808-827` · key lines: 809, 811, 815, 821, 826

```ts
  useEffect(() => {
    if (!focus || focus.projectId !== projectId || !sized || carriedOut.has(focus)) return
    const place = epicPlace(nodes, focus.epic)
    if (!place) return
    let frame = 0
    let tries = 0
    const attempt = (): void => {
      const { offsetWidth: width = 0, offsetHeight: height = 0 } = store.getState().domNode ?? {}
      if (width === 0 || height === 0) {
        tries += 1
        if (tries < FOCUS_TRIES) frame = requestAnimationFrame(attempt)
        return
      }
      carriedOut.add(focus)
      const fit = Math.min(width / (place.w + 64), height / (place.h + 64))
      const zoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.min(flow.getZoom(), fit)))
      // Not setCenter(), which takes React Flow's own size.
      void flow.setViewport({ x: width / 2 - (place.x + place.w / 2) * zoom, y: height / 2 - (place.y + place.h / 2) * zoom, zoom }, { duration: 250 })
      tellHidden(projectId, focus.epic)
    }
```

- Что делает: двигает камеру, когда у Canvas есть размер, а у Epic-а место, и один раз на просьбу. Размер берёт у самого элемента. Если рамку прячет фильтр по тегу, говорит об этом в toast.
- Почему здесь: ticket называет это место и случай, когда Canvas ещё не измерен. React Flow не измеряет спрятанный Canvas и помнит размер, который был до изменения окна; это нашёл review.
- Без него: просьба, сделанная из чата, теряется или центрирует Epic по старой ширине.
- Требование: [Что происходит и что делаем](../issues/451-canvas-acts-on-what-is-shown.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: весь путь от чата до Epic-а проверяет только e2e; локально он не запускался.

## 4. Бросок на Ticket не перемещение

Code: `src/renderer/canvas/Canvas.tsx:367-374` · key lines: 368, 372, 373

```tsx
      // Dropped on a Ticket or an Epic frame to bind it: no move, the Node goes back to its place.
      if (released.length === 1 && dropBinds(lead.id)) {
        dragScene.current = null
        clearSnapGuides()
        const { layout, derived, filter } = latest.current
        setNodes((current) => toFlowNodes(layout.nodes, derived.nodes, current, filter))
        return
      }
```

- Что делает: до записи места спрашивает у `BindingDrop`, не привязка ли это. Если да, место не пишется, а Node встаёт туда, где он в Layout.
- Почему здесь: раньше Canvas писал перемещение, а `BindingDrop` вторым перемещением возвращал Node. Шаг в ⌘Z появлялся от первой записи, поэтому решать надо до неё.
- Без него: ⇧⌘Z увозит Node в точку броска.
- Требование: [Что происходит и что делаем](../issues/451-canvas-acts-on-what-is-shown.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: проверены Session Node, принятый Binding, отказ, бросок мимо и бросок на Ticket, спрятанный фильтром: такой Ticket броска не берёт. Subagent Node отдельным test-ом не проверен.

## 5. Pin и теги берут только Node-ы Layout

Code: `src/renderer/canvas/overlays/SelectionToolbar.tsx:152-160` · key lines: 152, 158

```tsx
  const own = layoutNodesOf(nodes)
  const allPinned = own.length > 0 && own.every((node) => node.pinned)
  const pin = () => {
    // Converted through the viewport and the Canvas size of this moment (pinning.ts).
    const viewport = flow.getViewport()
    const size = canvasSizeOf(store.getState())
    const list = allPinned ? own.map((node) => unpinOp(node, viewport, size)) : own.filter((node) => !node.pinned).map((node) => pinOp(node, viewport, size))
    void applyAll(ops, nodes, list)
  }
```

- Что делает: из выделения берёт Node-ы, которые хранит Layout. Ticket и рамка Epic-а рисуются из workflow, их нельзя ни закрепить, ни пометить. Если других нет, кнопка неактивна.
- Почему здесь: ticket называет `SelectionToolbar.tsx` и просит вести себя как Delete.
- Без него: кнопка активна, main отказывает, и человек об этом не узнаёт.
- Требование: [Что происходит и что делаем](../issues/451-canvas-acts-on-what-is-shown.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: вид неактивных кнопок и текста отказа в окне не смотрели.

## 6. Enter будит спящий Browser после записи адреса

Code: `src/renderer/canvas/nodes/BrowserNode.tsx:109-113` · key lines: 109, 112

```tsx
    const kept = next === url ? Promise.resolve() : ops.apply({ op: 'patchData', id, data: { url: next } })
    void kept.then((refused) => {
      // An address main refused is not in the Node: awake, the page would open the old one.
      if (asleepIn !== null && typeof refused !== 'string') wakeBrowser(asleepIn, id)
    })
```

- Что делает: сначала пишет адрес в Node, потом будит. Тот же адрес просто будит. Адрес, который main не принял, не будит.
- Почему здесь: проснувшаяся страница открывает адрес из Node, поэтому порядок важен.
- Без него: адрес в строке новый, а страница спит.
- Требование: [Что происходит и что делаем](../issues/451-canvas-acts-on-what-is-shown.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: при пробуждении main прокручивает страницу туда, где была прежняя, и на новом адресе тоже. Это в `src/main/browser/live.ts`, вне файлов ticket-а.

## 7. Что сознательно не меняли

- Новый Node, созданный под фильтром, по-прежнему не рисуется, пока фильтр включён.
- «Show all» не возвращает выделение, снятое фильтром.
- Двойной щелчок по Epic-у открывает overview, а Esc ведёт туда, где человек был до щелчка.

## 8. Как проверено

- Test-ы пунктов 1, 2 (Canvas без размера) и 4 были красными до исправления; остальные красные на mutant-ах, которые убирают исправление.
- Команды, их exit code и число mutant-ов — в «Итоге» ticket-а.
- e2e написан, но локально не запускался; окно Electron, Windows и frame budget не проверялись.

## Проверить себя

### 1. Почему правило про фильтр стоит в сборке Node-ов, а не в Delete?
Ответ: все действия читают одно выделение. Если спрятанный Node в него не попадает, каждое действие право без своей проверки.
Строки: `src/renderer/canvas/flow-nodes.ts:78-81`

### 2. Человек кликнул Epic, посмотрел его, ушёл в другой Project и вернулся. Почему Canvas не прыгает к Epic-у снова?
Ответ: просьба уже отмечена выполненной, и заново нарисованный Canvas её пропускает.
Строки: `src/renderer/canvas/sources/epics.ts:808-827`

### 3. Что было бы, если будить Browser до записи адреса?
Ответ: страница открыла бы прежний адрес: она берёт его из Node.
Строки: `src/renderer/canvas/nodes/BrowserNode.tsx:109-113`
