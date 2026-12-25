# Code story — worfy-polish 461: Browser отпускает прежний разговор, и мелкие потери в окнах

Kind: pr · Epic: worfy-polish · Ticket: 461 · PR: - · Language: ru

## 1. Что было не так

После «New Orchestrator Session» Browser-ы прежнего разговора оставались занятыми: «Claude is driving», хотя вести их уже некому.
Закрытый Browser, возвращённый по ⌘Z после `/clear`, помнил разговор, которого нет. Ещё четыре потери были в окнах: прокрутка
чужой страницы, старый текст ответа в PR inbox, пропавшая строка «May have been sent» и Session не в центре Canvas.

- Требование: [Что происходит и что делаем](../issues/461-browsers-let-go-and-small-window-losses.md#что-происходит-и-что-делаем)

## 2. Новая Session Orchestrator-а отпускает Browser-ы прежней

Code: `src/main/agent/orchestrator.ts:1302-1311` · key lines: 1305, 1306, 1307

```ts
  private letGo(entry: Entry): void {
    try {
      const { nodes } = this.deps.layout.get(entry.projectId).layout
      const from = nodes.find((node) => node.id === entry.nodeId)?.data.sessionId
      if (typeof from !== 'string' || nodes.some((node) => node.id !== entry.nodeId && node.data.sessionId === from)) return
      this.deps.nextConversation?.(entry.projectId, from, null)
    } catch (error) {
      console.warn(`[orchestrator] could not let go of the Browsers of ${entry.nodeId}`, error)
    }
  }
```

- Что делает: читает из Node его прежний разговор и говорит, что следующего у него нет. По этому `carryBrowsers` снимает с Browser-ов владельца и управление.
- Почему здесь: ticket называет `orchestrator.ts` и просит отпускать «как при `/clear`». `/clear` на деле не отпускает, а передаёт Browser-ы дальше, поэтому взят тот же вызов `nextConversation`, но с `null`: разговор начат заново.
- Без него: Browser отказывает другим Session, пока человек его не возьмёт.
- Требование: [Что происходит и что делаем](../issues/461-browsers-let-go-and-small-window-losses.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: вызов стоит в трёх местах: сразу по кнопке, при пропавшем transcript-е и при первом ответе новой Session следующего Wave. Случай с пропавшим transcript-ом идёт через тот же `forgetSession`, своего test-а у него нет.

## 3. Browser по ⌘Z возвращается без владельца, которого нет

Code: `src/main/browser/carry.ts:37-44` · key lines: 40, 42

```ts
export function nodePutBack<T extends { kind: string; data?: Record<string, unknown> | undefined }>(layout: Layout, node: T): T {
  const opener = node.data?.openedBy
  if (node.kind !== BROWSER_KIND || typeof opener !== 'string') return node
  if (layout.nodes.some((each) => (each.kind === SESSION_NODE_KIND || each.kind === ORCHESTRATOR_KIND) && each.data.sessionId === opener)) return node
  const back = { ...node, data: { ...node.data } }
  delete back.data.openedBy
  return back
}
```

- Что делает: ищет на Canvas Node с разговором, который открыл Browser. Спрятанный Node тоже считается. Нет такого — Browser возвращается как Browser человека.
- Почему здесь: история ⌘Z живёт в окне, и main не может поправить в ней запись во время `/clear`. Поэтому проверка стоит при возврате, в обработчике `layout.apply`.
- Без него: вернувшийся Browser принадлежит разговору, которого нет ни на одном Node.
- Требование: [Что происходит и что делаем](../issues/461-browsers-let-go-and-small-window-losses.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: в самой Trash Browser не бывает: main отказывается его туда класть, и с Session из Trash он приходит после неё. Поэтому Trash не менялась.

## 4. Прокрутку получает только та же страница

Code: `src/main/browser/cdp.ts:868-877` · key lines: 873

```ts
  async restoreScroll(scroll: PageScroll): Promise<void> {
    const x = Math.max(0, Math.round(scroll.x))
    const y = Math.max(0, Math.round(scroll.y))
    await this.quietly(() =>
      this.send('Runtime.evaluate', {
        expression: `new Promise((done) => { const go = () => { if (location.href === ${JSON.stringify(scroll.url)}) window.scrollTo(${x}, ${y}); done(true) }; if (document.readyState === 'complete') go(); else addEventListener('load', go, { once: true }) })`,
        awaitPromise: true,
      }),
    )
  }
```

- Что делает: main помнит адрес страницы вместе с прокруткой, а проснувшаяся страница прокручивается, только если её адрес тот же.
- Почему здесь: ticket называет `live.ts`, но куда страница в итоге пришла, знает только она сама: сайт мог отправить её на вход. Поэтому сравнение идёт в странице, после загрузки.
- Без него: новая страница открывается не с начала.
- Требование: [Что происходит и что делаем](../issues/461-browsers-let-go-and-small-window-losses.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: код страницы выполняется в test-е по-настоящему, но без Chromium. То же правило действует, когда страница переходит в другое окно.

## 5. Стёртая правка ответа не перекрывает новый текст Session

Code: `src/renderer/pr-inbox/DraftThread.tsx:185-195` · key lines: 190, 192

```tsx
  const take = useCallback((value: unknown): void => {
    if (!live.current) return
    if (isDrafts(value)) {
      setDrafts(value)
      // The calls as this answer finds them: React runs the update below later, when one of them may have ended.
      const underWay = [...calls.current].flat()
      // Such a field follows the file again, as one never typed in.
      setTyped((current) => (current.some((each) => noChange(each, underWay)) ? current.filter((each) => !noChange(each, underWay)) : current))
      setError(null)
    } else setError('The drafts came back in an unexpected shape')
  }, [])
```

- Что делает: если текст вернули к тому, поверх которого печатали, это не правка. При чтении файла такое поле снова идёт за файлом. Тем же условием `save` пропускает запись при blur.
- Почему здесь: ticket называет `save` в `DraftThread.tsx` и правило «Без правок человека blur ничего не пишет».
- Без него: blur пишет старый текст поверх того, что Session написала заново.
- Требование: [Что происходит и что делаем](../issues/461-browsers-let-go-and-small-window-losses.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: пока в пути сохранение другого текста того же ответа, возврат к старому считается правкой. Список сохранений берётся до `setTyped`: ответ на чтение и ответ на сохранение могут прийти до одной отрисовки. Это нашёл review, на оба порядка есть test.

## 6. «May have been sent» хранится рядом со словами

Code: `src/renderer/project-panel/ask-drafts.ts:59-72` · key lines: 65, 68, 69

```ts
export function followList(list: AskList, before: AskList | undefined): void {
  change(list.projectId, (held) => {
    const isSent = (asks: AskList['asks'] | undefined): boolean => asks?.find((ask) => ask.id === held.chosen)?.sent?.state === 'sent'
    const here = new Set(list.asks.map((ask) => ask.id))
    const chosen = held.chosen !== null && here.has(held.chosen) && !(isSent(list.asks) && !isSent(before?.asks)) ? held.chosen : null
    // The questions this list has no more: the Ask went, or asks another thing in the same place.
    const over = new Set((before?.asks ?? []).filter((old) => list.asks.find((ask) => ask.id === old.id)?.text !== old.text).map((ask) => ask.id))
    const words = Object.entries(held.words).filter(([id]) => here.has(id))
    if (chosen === held.chosen && over.size === 0 && words.length === Object.keys(held.words).length) return held
    const problems = Object.entries(held.problems).filter(([id]) => !over.has(id))
    const ended = { ...held.ended, ...Object.fromEntries([...over].map((id) => [id, (held.ended[id] ?? 0) + 1])) }
    return { ...held, chosen, words: Object.fromEntries(words), problems: Object.fromEntries(problems), ended }
  })
}
```

- Что делает: при каждом новом списке Ask-ов убирает слова ушедших Ask-ов и строку отказа вопросов, которые кончились, и считает, сколько их кончилось. Отправка помнит это число: отказ, пришедший после конца её вопроса, `useAskProblem` не пишет.
- Почему здесь: ticket просит хранить строку рядом с черновиком в `ask-drafts.ts`. У следующего вопроса того же Ticket-а тот же id, поэтому одного id мало; это нашёл review.
- Без него: свернул вопрос, открыл снова, и не видно, что ответ мог уже уйти.
- Требование: [Что происходит и что делаем](../issues/461-browsers-let-go-and-small-window-losses.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: так же хранятся строки остальных Ask-ов, например «Not dismissed». Своего test-а есть только у ответа на Ticket и у сообщения в Session с ошибкой.

## 7. Центр считается по размеру, который Canvas имеет сейчас

Code: `src/renderer/canvas/centre-on.ts:13-16` · key lines: 14, 15

```ts
export function canvasSize({ domNode, width, height }: Pick<ReactFlowState, 'domNode' | 'width' | 'height'>): CanvasSize | null {
  if (domNode === null || domNode.offsetWidth === 0 || domNode.offsetHeight === 0 || width === 0 || height === 0) return null
  return { width: domNode.offsetWidth, height: domNode.offsetHeight }
}
```

- Что делает: берёт размер у самого элемента. Пока Canvas спрятан или ещё не измерен, размера нет, и просьба ждёт.
- Почему здесь: ticket просит размер «так, как в `epics.ts` после ticket-а 451». Способ вынесен в один файл, им пользуются Epic, Session, «Go to» и Find.
- Без него: после изменения окна под открытым чатом Node встаёт по старой ширине.
- Требование: [Что происходит и что делаем](../issues/461-browsers-let-go-and-small-window-losses.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: Epic, Session и «Go to» проверены одним test-ом. Find идёт через тот же код, но своего test-а на размер у него нет.

## 8. Что сознательно не меняли

- Snippet terminal-ы прежнего разговора остаются с ним: ticket говорит только о Browser-ах.
- Browser-ы разговора, который показывает ещё один Node, остаются за ним.
- Вид окон не менялся.

## 9. Как проверено

- Test-ы всех шести пунктов были красными до исправления; mutant-ы и команды с exit code — в «Итоге» ticket-а.
- e2e, окно Electron, настоящий Claude и Windows не запускались.

## Проверить себя

### 1. Почему `/clear` передаёт Browser-ы дальше, а «New Orchestrator Session» их отпускает?
Ответ: после `/clear` для человека идёт та же Session. Новая Session Orchestrator-а начинается заново, и у прежнего разговора продолжения нет.
Строки: `src/main/agent/orchestrator.ts:1302-1311`

### 2. Почему адреса сравнивает страница, а не main при пробуждении?
Ответ: main знает только адрес, который страница откроет. Сайт может отправить её дальше, и это видно только после загрузки.
Строки: `src/main/browser/cdp.ts:868-877`

### 3. Человек вернул старый текст, пока сохраняется другой. Почему это правка?
Ответ: в файл вот-вот попадёт другой текст, а человек хочет старый. Если его отбросить, в файле останется не то, что он видел.
Строки: `src/renderer/pr-inbox/DraftThread.tsx:185-195`
