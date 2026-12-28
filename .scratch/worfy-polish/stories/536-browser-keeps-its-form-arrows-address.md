# Code story — worfy-polish 536: Browser не теряет форму при смене Project-а, стрелки сохраняют место, адрес говорит правду

Kind: pr · Epic: worfy-polish · Ticket: 536 · PR: - · Language: ru

## 1. Что было не так

Смена Project-а убирает Canvas вместе со страницами его Browser-ов, и заполненная форма пропадала молча, хотя сон и переезд страницы в другое окно об этом спрашивали. Стрелки двигали Node только на экране. Адресная строка держала отправленный адрес и после redirect-а или отказа. Новый Node агента вставал рядом с закреплённым, у которого координаты экрана, а не Canvas.

- Требование: [Что делаем](../issues/536-browser-keeps-its-form-arrows-address.md#что-делаем)

## 2. Что main отвечает об открытых страницах

Code: `src/main/browser/live.ts:284-299` · key lines: 291, 293

```ts
  async leaving(projectId: string, window?: WindowId): Promise<LeavingBrowser[]> {
    const open = [...this.lifes].flatMap(([key, life]) => {
      if (life.projectId !== projectId || !life.live) return []
      const page = this.pagesOf(key).find(({ contents }) => contents.isCrashed?.() !== true)
      if (page === undefined || (window !== undefined && this.ownerOf(projectId, life.nodeId) !== window)) return []
      return [{ life, page }]
    })
    await Promise.all(open.map(({ life }) => this.ask(life, LEAVE_ASK_MS)))
    return open
      .filter(({ life }) => life.unsaved || life.unasked)
      .map(({ life, page }) => {
        const url = page.contents.isDestroyed() ? null : webAddress(page.contents.getURL())
        // Without its query, which may hold a token: the user knows the page by the rest.
        return { nodeId: life.nodeId, profile: this.deps.profileOf(projectId, life.nodeId)?.name ?? null, address: url === null ? null : url.origin + url.pathname, unsaved: life.unsaved }
      })
  }
```

- Что делает: спрашивает все открытые страницы Project-а сразу, каждую не дольше `LEAVE_ASK_MS` (0,5 с), и возвращает те, у которых есть обработчик `beforeunload`, и те, что не ответили. Адрес идёт без query. Упавшая страница пропускается.
- Почему здесь: ticket требует спросить страницы, как это делают сон и переезд в другое окно: вопрос странице здесь тот же, `ask`. Вызов не стоит в очереди жизней Browser-ов, поэтому пробуждение другой страницы его не задерживает.
- Без него: main не знал бы, что потеряется, и смена Project-а молча закрывала бы страницу с формой.
- Требование: [Что делаем](../issues/536-browser-keeps-its-form-arrows-address.md#что-делаем)
- Риски и пробелы test-ов: форма без обработчика `beforeunload` не считается несохранённой, как и для сна. Настоящую страницу, в том числе с бесконечным циклом, проверяет e2e `browser-sleep.spec.ts`; локально он не запускался.

## 3. Вопрос перед любой сменой Project-а

Code: `src/renderer/projects/useProjects.ts:162-170` · key lines: 166, 167

```ts
export async function openProject(machine: string | null, projectId: string): Promise<string | null | undefined> {
  const current = windowMachine()
  const from = projectsNow()?.activeId ?? null
  // Not awaited when nobody is asked: the pick goes to main in the task of the click.
  const free = machine === null ? mayOpen(from, projectId) : machine === current ? null : mayLeaveMachine(from)
  if (free !== null && !(await free)) return null
  if (machine === null) {
    // This Machine's own Project: it becomes active here, as a click in the list always did.
    const asked = invokeOn(null, 'projects.select', { id: projectId })
```

- Что делает: до `projects.select` узнаёт, можно ли уйти. `null` значит «спрашивать не о чем»: тогда запрос к main уходит в той же task, что и click. Ответ «остаться» возвращает `null`, и вызывающий ничего не открывает и ничего не говорит.
- Почему здесь: ticket называет все пути ухода, а `openProject` — общее место для sidebar, Command palette, notification и ссылки. Удаление Project-а идёт мимо него и спрашивает отдельно. «Add project» и demo открывает main, поэтому он сам спрашивает страницы в конце работы (`openUnlessUnsaved`) и, если есть что терять, оставляет открытие окну.
- Без него: каждый путь закрывал бы страницы сам, и новый путь легко забыл бы спросить.
- Требование: [Что делаем](../issues/536-browser-keeps-its-form-arrows-address.md#что-делаем)
- Риски и пробелы test-ов: закрытие окна, выход и Reload не спрашивают: их нет в ticket-е. Каждый путь проверен в `leave-question.test.tsx` с формой, без неё и с молчащей страницей.

## 4. Один вопрос за раз

Code: `src/renderer/projects/leave-question.ts:50-66` · key lines: 53, 56

```ts
async function ask(way: LeaveWay, input: { projectId: string | null; to: string | null; here: boolean }): Promise<boolean> {
  const mine = turn
  const result = await invokeOn(null, 'browser.leaving', input)
  if (mine !== turn) return false
  // Main could not ask at all: the Project is not locked in for that.
  if (!result.ok) console.error('browser.leaving failed:', result.error)
  if (!result.ok || result.value.browsers.length === 0 || !shown) return true
  const { browsers } = result.value
  return new Promise((resolve) => {
    const answer = (leave: boolean) => {
      if (useLeaveQuestion.getState().question === question) useLeaveQuestion.setState({ question: null })
      resolve(leave)
    }
    const question: LeaveQuestionView = { way, browsers, answer }
    useLeaveQuestion.setState({ question })
  })
}
```

- Что делает: ждёт ответ main и показывает вопрос. Более новый выбор Project-а меняет `turn`, и старый ответ уже ничего не делает. Ошибка main не запирает человека: Project меняется, как раньше.
- Почему здесь: вопрос асинхронный, а выбрать другой Project можно, пока main ещё спрашивает страницы. Правило «последний выбор решает» записано в `switch-hold.ts`.
- Без него: поздний ответ открыл бы Project, от которого человек уже отказался.
- Требование: [Что делаем](../issues/536-browser-keeps-its-form-arrows-address.md#что-делаем)
- Риски и пробелы test-ов: два окна одного Project-а спрашивают каждое о своём шаге; вопрос в одном не закрывается, когда Project сменили в другом.

## 5. Серия стрелок — один шаг

Code: `src/renderer/canvas/arrow-nudge.ts:54-76` · key lines: 63, 75

```ts
  const end = useCallback(() => {
    clearTimeout(rest.current)
    const done = series.current
    if (done.size === 0) return
    series.current = new Map()
    const moved: CanvasFlowNode[] = []
    for (const [id, { from, at }] of done) {
      const node = flow.getNode(id)
      // Gone, pinned or locked meanwhile, or back where it was: nothing to save.
      if (node === undefined || !latest.current.mayMove(node) || (from.x === at.x && from.y === at.y)) continue
      moved.push({ ...node, position: at, dragging: false })
    }
    const kept = new Set(moved.map((node) => node.id))
    setNodes((current) =>
      current.map((node) => {
        if (!done.has(node.id)) return node
        // One that is not saved is drawn where main has it: another window may have moved it meanwhile.
        const { x, y } = node.data.node
        return { ...node, dragging: false, position: kept.has(node.id) ? done.get(node.id)!.at : { x, y } }
      }),
    )
    if (moved.length > 0) latest.current.land(moved)
  }, [flow, setNodes])
```

- Что делает: кончает серию: берёт Node-ы, которые сдвинулись и которым можно двигаться, и отдаёт их в тот же `land`, что и конец drag-а. Остальные возвращаются туда, где их держит main.
- Почему здесь: ticket требует записанный `move`, один шаг ⌘Z на серию и без наложения; у drag-а всё это уже есть.
- Без него: Node стоял бы на новом месте только на экране и возвращался бы при следующем ответе main.
- Требование: [Что делаем](../issues/536-browser-keeps-its-form-arrows-address.md#что-делаем)
- Риски и пробелы test-ов: серия кончается через 0,7 с после последнего нажатия; почему именно столько, не записано. Orchestrator заперт и стрелками не двигается. Пока нажата кнопка мыши, серия не начинается: Node ведёт drag. ⌘Z сразу после стрелок ждёт ответа main (`src/renderer/canvas/history.ts`), не дольше 5 с, и отменяет именно их; если main молчит дольше, не отменяется ничего.

## 6. Адрес, который правда открыт

Code: `src/renderer/canvas/nodes/BrowserNode.tsx:96-99` · key lines: 98

```ts
  const [sent, setSent] = useState<{ address: string; over: string | null } | null>(null)
  const [invalid, setInvalid] = useState(false)
  if (sent !== null && sent.over !== url) setSent(null)
  const shown = sent?.address ?? url
```

- Что делает: помнит отправленный адрес вместе с тем, что был в Node-е, и забывает его, как только адрес Node-а изменился. Набранный текст лежит отдельно, в `draft`.
- Почему здесь: ticket требует сбрасывать `sent`, как только `url` изменился, и не стирать набранное.
- Без него: после возврата на прежнюю страницу строка снова показывала бы отправленный когда-то адрес.
- Требование: [Что делаем](../issues/536-browser-keeps-its-form-arrows-address.md#что-делаем)
- Риски и пробелы test-ов: адрес, с которым сервер ответил ошибкой, остаётся: открыта страница ошибки с этим адресом.

## 7. Одна Session — один Node

Code: `src/main/layout/trash.ts:388-393` · key lines: 392, 393

```ts
    // Continued or shown again meanwhile, on a Node of its own: with both, one Session is on the Canvas twice. A Node that
    // was there beside this one already is no reason: the restore brings back what the person had.
    const session = sessionOfNode(node)
    const { beside } = entry
    const other = session === null || beside === undefined ? undefined : this.deps.layout.get(projectId).layout.nodes.find((each) => sessionOfNode(each) === session && !beside.includes(each.id))
    if (other !== undefined) throw new Error(`This Session has another Node ${isArchived(other) ? 'in the Archive: restore that one' : other.hidden ? 'that is hidden: show that one' : 'on the Canvas already'}`)
```

- Что делает: отказывает в Restore, когда у этой Session после удаления появился другой Node, и говорит, где он. Node-ы той же Session, которые были рядом при удалении, записаны в entry (`beside`) и не мешают: например, Orchestrator.
- Почему здесь: подозрение из пункта 6 подтвердилось: проверялся только id Node-а, а Session, продолженная в терминале, получает Node с другим id.
- Без него: на Canvas стояли бы два Node-а одной Session.
- Требование: [Что делаем](../issues/536-browser-keeps-its-form-arrows-address.md#что-делаем)
- Риски и пробелы test-ов: ⌘Z удаления идёт через тот же Restore и говорит ту же причину. ⌘Z для «Remove» идёт другим путём и так не проверяется: это отдельный ticket. Entry от старого worfy не знает своих соседей и восстанавливается, как раньше.

## 8. Что сознательно не меняли

⌘Z сразу после «New terminal» завершает работающую команду без вопроса, как и кнопка Close: так написано в `docs/features/terminal.md`. Менять ли это для обоих путей, решает владелец; вопрос записан в «Итоге».

- Требование: [Готово, когда](../issues/536-browser-keeps-its-form-arrows-address.md#готово-когда)

## 9. Как проверено

`leave-question.test.tsx` (50), `browser-sleep.test.ts` (46), `arrow-nudge.test.tsx` (14), `history.test.ts` (111), `trash.test.ts` (44), `canvas.test.tsx` (105) и остальные файлы затронутых модулей: exit code 0. `eslint .` и проверка типов: exit code 0. Пункты 2–5 красные на старом коде, 45 mutant-ов пойманы. Новый test в `browser-sleep.spec.ts` написан и локально не запускался.

- Требование: [Готово, когда](../issues/536-browser-keeps-its-form-arrows-address.md#готово-когда)

## Проверить себя

### 1. Страница зависла. Что увидит человек, который выбрал другой Project?
Ответ: Через полсекунды вопрос назовёт этот Browser и скажет, что страница не ответила. Окно не ждёт дольше, но и не закрывает её молча: в ней может быть форма.
Строки: `src/main/browser/live.ts:291-293`

### 2. Почему Project без открытых страниц меняется так же быстро, как раньше?
Ответ: `mayOpen` возвращает `null` без вызова main, и `projects.select` уходит в той же task, что и click.
Строки: `src/renderer/projects/useProjects.ts:165-170`

### 3. Человек сдвинул стрелками Node и сразу открыл другой Project. Где Node?
Ответ: На новом месте. Серия кончается при уходе Canvas, и `land` сохраняет место.
Строки: `src/renderer/canvas/arrow-nudge.ts:125-126`
