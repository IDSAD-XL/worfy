# Code story — worfy-polish 345: Browser: кадр для второго экрана, неудачный browser_open, правдивые ответы tools

Kind: pr · Epic: worfy-polish · Ticket: 345 · PR: - · Language: ru

## 1. Что было не так

Экран, который начал смотреть неподвижную страницу, оставался пустым. `browser_open` на неответивший адрес оставлял пустой Browser, и три
таких занимали все места Live. Медленная страница давала ответ «Project не показан», а `browser_read` обрезал текст без пометки.

- Требование: [Что происходит](../issues/345-browser-кадр-второго-экрана-и-ответы-tools.md#что-происходит)

## 2. Последний кадр для нового экрана

Code: `src/main/browser/screencast.ts:110-115` · key lines: 112, 114

```ts
  private catchUp(key: string, projectId: string, nodeId: string, watcher: Watcher): void {
    const stream = this.streams.get(key)
    if (watcher.got || stream === undefined || stream.last === null || stream.last.document !== stream.page.documents()) return
    if (![...(this.watchers.get(key)?.values() ?? [])].includes(watcher)) return
    watcher.got = this.sendTo(watcher.client, projectId, nodeId, stream.last.frame)
  }
```

- Что делает: после подписки шлёт экрану последний кадр, если ни один кадр до него ещё не дошёл и страница показывает тот же документ.
- Почему здесь: Chromium шлёт кадр только при изменении страницы, а screencast уже идёт; файл назван в ticket-е.
- Без него: рамка второго экрана пуста, клики из неё не отправляются.
- Требование: [Что делаем](../issues/345-browser-кадр-второго-экрана-и-ответы-tools.md#что-делаем)
- Риски и пробелы test-ов: кадр уходит клиенту, поэтому другие окна той же Linked machine получат его ещё раз. Настоящий Chromium не проверялся.

## 3. Кадр прежней страницы узнаётся по документу

Code: `src/main/browser/cdp.ts:442-443` · key lines: 443

```ts
    // A frame inside the page has a parent; a move inside the document comes as Page.navigatedWithinDocument.
    if (method === 'Page.frameNavigated' && isRecord(params.frame) && params.frame.parentId === undefined) this.documentCount += 1
```

- Что делает: считает переходы главного frame на другой документ. Frame внутри страницы и смена адреса внутри документа не считаются.
- Почему здесь: `cdp.ts` назван в ticket-е, события страницы разбирает эта функция.
- Без него: новый экран увидел бы страницу, с которой уже ушли. Сравнение адресов забыло бы верный кадр после `history.replaceState`.
- Требование: [Что делаем](../issues/345-browser-кадр-второго-экрана-и-ответы-tools.md#что-делаем)
- Риски и пробелы test-ов: кадр, снятый до перехода и пришедший после него, посчитается новым, пока не придёт следующий.

## 4. У каждой копии рамки свой watch

Code: `src/renderer/browser/frames.ts:25-28` · key lines: 27

```ts
function nextWatchId(): string {
  watches += 1
  return `${screenId()}:${watches}`
}
```

- Что делает: даёт нарисованной рамке id, постоянный на все её продления.
- Почему здесь: ticket описывает случай Focus mode; файл добавлен в «Где в коде» с согласия Orchestrator-а.
- Без него: main принимал первую подписку tile за продление, а выход из Focus mode снимал watch и у рамки на Canvas.
- Требование: [Что происходит](../issues/345-browser-кадр-второго-экрана-и-ответы-tools.md#что-происходит)
- Риски и пробелы test-ов: сам Focus mode с двумя Machine не запускался, проверены hook и main по отдельности.

## 5. Неудачный browser_open

Code: `src/main/mcp/browser-server.ts:408-429` · key lines: 410, 417, 420, 423, 427

```ts
  const openFailed = async (id: string, error: unknown): Promise<ToolError> => {
    // Nothing is added: the Session stops here, and any advice to go on would send it back to the sign-in.
    if (error instanceof SignInError) return error
    const node = layout.get(projectId).layout.nodes.find((each) => each.id === id)
    const page = live.page(projectId, id)
    const here = page?.contents.getURL() ?? ''
    // The address alone does not tell: while a page loads, and on Chromium's error page, it is the
    // address that did not answer. The window writes the address of a page that loaded into the Node.
    const loaded = typeof node?.data.url === 'string' || (here !== '' && here !== 'about:blank' && page?.documentStatus() !== null)
    if (node !== undefined && live.control(projectId, id)?.mode === 'user') {
      return new ToolError(`${failure(error)} ${TAKEN_OVER}, ${id}, while it was being opened, and it stays on the Canvas. Wait until they press «Return control to Claude» in it, or ask them in the chat.`)
    }
    if (node !== undefined && error instanceof StillLoading) {
      return new ToolError(`${error.message} Browser ${id} stays on the Canvas: look again later with browser_read or browser_screenshot. Use browser_navigate only to go to another address.`)
    }
    if (node !== undefined && (loaded || node.locked || node.keep === true || live.staysWithUser(projectId, id))) {
      return new ToolError(`${failure(error)} Browser ${id} stays on the Canvas: go on in it with browser_navigate instead of opening another one.`)
    }
    if (node !== undefined) layout.apply(projectId, { op: 'remove', id })
    await live.forget(projectId, id)
    return new ToolError(`No Browser was opened. ${error instanceof ToolError ? error.gone : failure(error)} To try again, call browser_open.`)
  }
```

- Что делает: отказ из-за входа отдаёт без добавок. Оставляет Browser, если его забрал человек, страница ещё грузится или уже загрузилась. Иначе
  снимает его с Canvas и сразу освобождает место Live.
- Почему здесь: ticket называет `browser-server.ts` и место, где создаётся Node.
- Без него: каждая повторная попытка оставляла бы ещё один пустой Browser, четвёртая получала бы `All Live Browsers are busy`.
- Требование: [Что делаем](../issues/345-browser-кадр-второго-экрана-и-ответы-tools.md#что-делаем)
- Риски и пробелы test-ов: какой адрес Electron называет на странице ошибки, здесь не измерено; test-ы проверяют оба варианта на поддельной странице.

## 6. Медленная страница названа медленной

Code: `src/main/mcp/browser-server.ts:358-369` · key lines: 361, 363

```ts
    const waitMs = context.liveWaitMs ?? LIVE_WAIT_MS
    const page = await live.whenLive(projectId, id, waitMs)
    // A window tells main of a page once its document is there: a slow site keeps the call waiting.
    if (page === undefined && live.shownHere(projectId)) {
      const within = `within ${waitMs / 1000} s.`
      throw new ToolError(`Browser ${id} has no live page yet: its page has not loaded ${within} Call again later.`, `The new Browser got no live page ${within}`)
    }
    if (page === undefined) {
      const why = "no window of worfy on this Machine shows this Project's canvas. Ask the user to open it."
      throw new ToolError(`Browser ${id} has no live page: ${why}`, `The new Browser has no live page: ${why}`)
    }
    const offList = (): void => {
```

- Что делает: пока окно показывает Project, говорит, что страница не загрузилась за время ожидания, и предлагает повторить. Второй текст — для `browser_open`, чей Browser уже снят.
- Почему здесь: причину «нет окна» писала эта же проверка.
- Без него: Session просила бы человека открыть уже открытый Project.
- Требование: [Что делаем](../issues/345-browser-кадр-второго-экрана-и-ответы-tools.md#что-делаем)
- Риски и пробелы test-ов: окно считается показывающим Project по его последнему отчёту.

## 7. Пометка внутри предела

Code: `src/main/browser/cdp.ts:634-638` · key lines: 638

```ts
    const text = [header, ...snapshotLines(nodes)].join('\n')
    if (text.length <= BROWSER_SNAPSHOT_MAX) return text
    const note = `\n… the page is longer than ${BROWSER_SNAPSHOT_MAX} characters; the rest is not shown.`
    // The first half of a surrogate pair is not left alone at the cut.
    return text.slice(0, BROWSER_SNAPSHOT_MAX - note.length).replace(/[\uD800-\uDBFF]$/, '') + note
```

- Что делает: режет текст так, чтобы пометка поместилась в предел, и не оставляет половину суррогатной пары.
- Почему здесь: раньше пометку добавляла `snapshotLines` после предела, и этот же метод её отрезал.
- Без него: Session считала бы обрезанную страницу целой.
- Требование: [Что делаем](../issues/345-browser-кадр-второго-экрана-и-ответы-tools.md#что-делаем)
- Риски и пробелы test-ов: последняя строка перед пометкой может оборваться посередине, как и раньше.

## 8. Что сознательно не меняли

- Browser, который человек забрал себе, запер или отметил Keep, пока шёл `browser_open`, с Canvas не уходит.
- Три медленных адреса держат три места Live: их Browser-ы названы, и Session может к ним вернуться.
- `browser_navigate` при неудаче ничего не убирает.

## 9. Как проверено

- Новые test-ы были красными до правки; после неё exit 0, с `--repeats 9` тоже exit 0.
- 22 mutant-а первого круга и 18 второго, все красные.
- `pnpm lint`, `pnpm typecheck` — exit 0. gate fast не запускался: полный run — CI. Windows не проверялась.

## Проверить себя

### 1. Почему кадр привязан к документу, а не к адресу?
Ответ: адрес может смениться внутри того же документа без перерисовки. Тогда нового кадра не будет, а верный старый был бы отброшен.
Строки: `src/main/browser/cdp.ts:442-443`

### 2. Почему мало проверить, что страница на `about:blank`?
Ответ: на странице ошибки и во время загрузки адресом уже считается неответивший адрес. Нужен ответ документа или адрес, записанный окном в Node.
Строки: `src/main/mcp/browser-server.ts:408-429`

### 3. Экран продлил watch, а страница неподвижна. Придёт ли кадр снова?
Ответ: нет, экран его уже получил (`got`). Придёт, только если прежняя отправка не удалась.
Строки: `src/main/browser/screencast.ts:110-115`
