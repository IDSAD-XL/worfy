# Code story — worfy-polish 174: e2e «a service worker of another site…»: клик пользователя по странице не забирает Browser на macOS runner-е

Kind: pr · Epic: worfy-polish · Ticket: 174 · PR: - · Language: ru

## 1. Что было не так

Клик пользователя сразу после `browser_open` иногда получает окно worfy, а не страница Browser-а. По trace run-а
46105332190 в обеих попытках `pointerdown` пришёл в документ окна, main нажатия не увидел, и «Claude is driving» остался.
Окно такой клик никуда не передавало, поэтому терялся и клик человека, а не только клик test-а.

- Требование: [Что происходит](../issues/174-flaky-e2e-service-worker-другого-сайта.md#что-происходит)

## 2. Окно само сообщает о нажатии

Code: `src/renderer/browser/control.ts:112-125` · key lines: 118

```ts
export function takeOverOnPress(webview: HTMLElement, projectId: string, nodeId: string): () => void {
  let session = false
  const stop = subscribe('browser.pressing', (press) => {
    if (press.projectId === projectId && press.nodeId === nodeId) session = press.phase === 'start'
  })
  const pressed = () => {
    if (!session) takeOverBrowser(projectId, nodeId)
  }
  webview.addEventListener('pointerdown', pressed)
  return () => {
    stop()
    webview.removeEventListener('pointerdown', pressed)
  }
}
```

- Что делает: слушает `pointerdown` на `<webview>` и зовёт `browser.control.take`; нажатие во время клика Session не считается.
- Почему здесь: рядом `takeOverBrowser` и `keepWindowFocus`, который уже слушает `browser.pressing`.
- Без него: клик, отданный окну, никто не видит, и Browser остаётся у Session.
- Требование: [Что строить](../issues/174-flaky-e2e-service-worker-другого-сайта.md#что-строить)
- Риски и пробелы test-ов: нажатие пользователя, пришедшее в окно в те же миллисекунды, что и клик Session, не считается; на настоящем Chromium такой случай не воспроизведён.

## 3. Слой Browser-ов подключает слушателя

Code: `src/renderer/canvas/overlays/BrowserLayer.tsx:225-236` · key lines: 230

```tsx
  // A press on the page that Chromium gives to this window, not to the page, takes the Browser over.
  useEffect(() => {
    const element = view.current
    if (element === null) return undefined
    try {
      return takeOverOnPress(element, projectId, page.id)
    } catch (error) {
      // Without the preload bridge (a unit test of the Canvas) there is nothing to subscribe to.
      console.error('browser.pressing: cannot subscribe', error)
      return undefined
    }
  }, [page.id, projectId])
```

- Что делает: вешает слушателя на `<webview>` каждой нарисованной страницы.
- Почему здесь: `<webview>` рисует этот слой; тело рамки Node-а мышь не принимает (`BrowserNode.css`).
- Без него: функция есть, но страницы её не используют.
- Требование: [Что строить](../issues/174-flaky-e2e-service-worker-другого-сайта.md#что-строить)
- Риски и пробелы test-ов: jsdom не знает `<webview>`; test шлёт `pointerdown` на элемент сам.

## 4. Клик Session не отбирает Browser

Code: `test/unit/browser-layer.test.tsx:194-208` · key lines: 199

```tsx
  it("is not the user's while a Session clicks that Browser; one on another Browser is", async () => {
    const project = 'delta-5a6b7c8d'
    const { b0, b1 } = await pages(project)
    pressing(project, 'b0', 'start')
    fireEvent.pointerDown(b0)
    expect(main.taken).toEqual([])
    fireEvent.pointerDown(b1)
    expect(main.taken).toEqual([{ projectId: project, nodeId: 'b1' }])
    pressing(project, 'b0', 'end')
    fireEvent.pointerDown(b0)
    expect(main.taken).toEqual([
      { projectId: project, nodeId: 'b1' },
      { projectId: project, nodeId: 'b0' },
    ])
  })
```

- Что делает: между `start` и `end` клика Session нажатие на её Browser не считается, а на другой Browser — считается.
- Почему здесь: «Итог» ticket-а называет этот случай не замеренным: клик через CDP тоже может попасть в окно.
- Без него: Session могла бы отобрать Browser у самой себя.
- Требование: [Готово, когда](../issues/174-flaky-e2e-service-worker-другого-сайта.md#готово-когда)
- Риски и пробелы test-ов: порядок `browser.pressing` и события мыши в настоящем окне test не проверяет.

## 5. E2e ждёт бейдж и выходит из карантина

Code: `test/e2e/browser-mcp.spec.ts:201-206` · key lines: 202

```ts
async function clickPage(window: Page, frame: Locator): Promise<void> {
  await expect(frame.getByTestId('browser-claude-drives')).toBeVisible()
  await pagePainted()
  const body = (await frame.getByTestId('browser-frame-body').boundingBox())!
  await window.mouse.click(body.x + body.width / 2, body.y + 60)
}
```

- Что делает: оба клика пользователя по странице идут одинаково — бейдж, два кадра, место рамки, клик.
- Почему здесь: ticket велит ждать условия и привести соседний клик к тому же ожиданию.
- Без него: test кликал бы, не дождавшись рамки, а соседний test кликал бы иначе.
- Требование: [Что строить](../issues/174-flaky-e2e-service-worker-другого-сайта.md#что-строить)
- Риски и пробелы test-ов: кому достанется клик, решает Chromium; test проверяет исход, а не путь.

## 6. Что сознательно не меняли

Пределы ожидания, main (`takeOver`, `input-event`) и рамку. Повторного клика в test-е нет: он скрыл бы потерянный клик человека.

## 7. Как проверено

- `node scripts/vitest-electron.mjs test/unit/browser-layer.test.tsx` — до правки exit 1, 3 failed; после exit 0, 15 passed.
- 39 файлов unit и contract — exit 0, 613 passed; `pnpm typecheck` и `pnpm lint` — exit 0; 10 мутантов красные.
- E2e на macOS и Windows — job-ы CI и ПК; локально не запускался.

## Проверить себя

1. Почему ожидание бейджа «Claude is driving» само по себе не лечило test?
   - Ответ: main к этому моменту уже в режиме `claude`; терялось само нажатие, потому что его получало окно, а не страница.
   - Строки: `src/renderer/browser/control.ts:118`
2. Почему окно не отбирает Browser при каждом нажатии на `<webview>`?
   - Ответ: пока Session кликает этот Browser, её клик тоже может попасть в окно, и Session отобрала бы Browser у себя.
   - Строки: `src/renderer/browser/control.ts:114`

## 8. Что нашёл review и что осталось

> VERIFIED
>
> Head 8ae9cd32b. Round 1: correctness VERIFIED, tests VERIFIED; 8 of 10 mutants red, the two that survive are lows.
>
> Noted (low, no ticket): `session` in src/renderer/browser/control.ts is a flag while main counts (`synthetic`), so two overlapping clicks of one Session could take the Browser from it, if a press of CDP ever reaches the window (not measured); no test re-renders the page between start and end of a Session's click; no test presses the right button; a press taken through the window does not lift `walled` (as a press on the frame before).
> Outside the diff: test/e2e/browser-sleep.spec.ts:145 clicks the page without waiting; a click that the window gets does not mark the Browser as used.
> Not verified by the reviewers: the trace of run 46105332190 (the implementer's reading); a real Chromium. CI run 47005907919 on this head: macos-e2e (1/1) and windows-e2e (4/8) passed browser-mcp.spec.ts:414 at the first attempt, no FLAKY in any e2e job (read by the orchestrator).
>
> Review depth: medium — the ticket's line
> Review tokens: 256k subagent tokens as reported

Code: `test/e2e/browser-sleep.spec.ts:145-145` · key lines: 145

```ts
  await window.mouse.click(body.x + body.width / 2, body.y + body.height - 20)
```
