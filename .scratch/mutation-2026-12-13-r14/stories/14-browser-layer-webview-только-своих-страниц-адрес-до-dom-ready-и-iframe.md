# Code story — mutation-2026-12-13-r14 14: Browser layer: `<webview>` только для страниц этого окна, адрес до `dom-ready` не теряется, iframe не пишет адрес Node

Kind: pr · Epic: mutation-2026-12-13-r14 · Ticket: 14 · PR: - · Language: ru

## 1. Что было не так

Browser layer (`src/renderer/canvas/overlays/BrowserLayer.tsx`) кладёт поверх Canvas по `<webview>` на каждую
страницу Browser-а, которую рисует это окно. Mutation testing нашёл три выживших mutant-а: S27-M3 (удалено
`&& live.has(each.page.id)` — окно рисует второй `<webview>` для Browser-а, чью страницу рисует другое окно),
S27-M4 (удалено `else waiting = url` — адрес, присланный до первого `dom-ready`, теряется) и S27-M5 (удалено
`isMainFrame === false ||` — переход внутри iframe пишет адрес iframe в Node). Ни один test не краснел. Код не
менялся: все три новых test-а зелёные на нынешнем коде.

- Требование: [Что происходит](../issues/14-browser-layer-webview-только-своих-страниц-адрес-до-dom-ready-и-iframe.md#что-происходит)

## 2. Нет своего `<webview>` для страницы другого окна

Code: `test/unit/browser-layer.test.tsx:309-319` · key lines: 312, 314, 317

```tsx
  it('draws no page of its own for a Browser whose page another window draws', async () => {
    shown.projectId = 'zeta-6b7c8d9e'
    main.profiles = { [shown.projectId]: ['default'] }
    main.away = ['b0']
    drawCanvas([farBrowser('b0')], buildPreset('columns', ['b0'])!)
    await waitFor(() => expect(browserProfilesNow(shown.projectId)?.map((profile) => profile.id)).toEqual(['default']))
    await waitFor(() => expect(screen.getAllByTestId('browser-frame').map((frame) => frame.getAttribute('data-page'))).toEqual(['frames', 'frames']))
    // The page lives in the other window: a second <webview> here would be a second page of one Browser.
    expect(document.querySelectorAll('webview')).toHaveLength(0)
    expect(screen.queryByTestId('browser-layer')).toBeNull()
  })
```

- Что делает: main говорит, что `b0` Live, но его страницу рисует другое окно (`main.away`). Test ждёт, пока
  профили пришли (у страницы есть partition) и рамки показали, что страница не здесь, и проверяет, что `<webview>`
  в окне нет.
- Почему здесь: Ticket просит этот test в условиях test-а «leaves the tile opaque…» этого файла. Ожидание профилей
  стоит, чтобы test не прошёл раньше, чем у страницы появится partition: без partition `<webview>` нет и с mutant-ом.
- Без него: mutant S27-M3 выживает — у одного Browser-а две страницы в двух окнах.
- Требование: [Что делаем](../issues/14-browser-layer-webview-только-своих-страниц-адрес-до-dom-ready-и-iframe.md#что-делаем)
- Риски и пробелы test-ов: случай «Browser не Live вовсе» отдельно не проверяется; его закрывает тот же отбор
  `live.has`, и test-ы выше (`asks for a profile…`) не рисуют страницу без Live.

## 3. Адрес до `dom-ready` загружается, когда страница готова

Code: `test/unit/browser-layer.test.tsx:443-453` · key lines: 446, 447, 449, 451

```tsx
  it('opens an address sent before the page is ready once it is ready', async () => {
    const { view, loadURL } = await livePage('lambda-0a1b2c3d')
    // A Session opens an address right after it made the Browser: the guest has not started yet.
    expect(navigateBrowserPage('b0', 'https://example.com/')).toBe(true)
    expect(loadURL).not.toHaveBeenCalled()
    act(() => {
      view.dispatchEvent(new Event('dom-ready'))
    })
    expect(loadURL).toHaveBeenCalledWith('https://example.com/')
    expect(loadURL).toHaveBeenCalledTimes(1)
  })
```

- Что делает: у `<webview>` живого `b0` подменены `loadURL`, `canGoBack` и `canGoForward` (`livePage`): jsdom не
  знает методов элемента Electron. Адрес шлётся через `navigateBrowserPage` до `dom-ready`; `loadURL` ещё не
  вызван. После `dom-ready` он вызван один раз с этим адресом.
- Почему здесь: Ticket называет этот путь — `navigateBrowserPage` (`browser-frame.ts:205`) и событие `dom-ready`.
  `canGoBack` подменён потому, что обработчик `dom-ready` сначала сообщает историю, а без метода он бросил бы
  исключение до загрузки адреса.
- Без него: mutant S27-M4 выживает — адрес, который агент открывает сразу после создания Browser-а, молча теряется.
- Требование: [Что делаем](../issues/14-browser-layer-webview-только-своих-страниц-адрес-до-dom-ready-и-iframe.md#что-делаем)
- Риски и пробелы test-ов: второй адрес до `dom-ready` (последний побеждает) не проверяется.

## 4. Переход в iframe не пишет адрес Node

Code: `test/unit/browser-layer.test.tsx:455-465` · key lines: 458, 459, 462, 463

```tsx
  it('keeps the address of the page, not of an iframe inside it, in the Node', async () => {
    const { view, apply } = await livePage('mu-1a2b3c4d')
    act(() => {
      view.dispatchEvent(Object.assign(new Event('did-navigate-in-page'), { url: 'https://widget.example/x', isMainFrame: false }))
      view.dispatchEvent(Object.assign(new Event('did-navigate-in-page'), { url: 'https://example.com/next', isMainFrame: true }))
    })
    // The page's own navigation is written: the layer was listening when the iframe's came.
    await waitFor(() => expect(apply).toHaveBeenCalledWith({ op: 'patchData', id: 'b0', data: { url: 'https://example.com/next' } }))
    expect(apply).not.toHaveBeenCalledWith({ op: 'patchData', id: 'b0', data: { url: 'https://widget.example/x' } })
    expect(apply).toHaveBeenCalledTimes(1)
  })
```

- Что делает: сначала переход внутри iframe, потом переход самой страницы. Записан только адрес страницы. Второй
  переход доказывает, что слушатель уже стоял, когда пришёл первый: иначе отсутствие записи ничего бы не значило.
- Почему здесь: Ticket называет событие `did-navigate-in-page` с `isMainFrame: false` и `patchData` у `apply`.
  У Browser-а в test-е уже есть профиль, поэтому слой сам не пишет `profile`, и `apply` вызван ровно один раз.
- Без него: mutant S27-M5 выживает — адрес Node и строка адреса показывают адрес виджета вместо страницы.
- Требование: [Что делаем](../issues/14-browser-layer-webview-только-своих-страниц-адрес-до-dom-ready-и-iframe.md#что-делаем)
- Риски и пробелы test-ов: событие `did-navigate` (без `-in-page`) с `isMainFrame: false` не проверяется; у него
  тот же обработчик.

## 5. Как проверено

- Без mutant-ов: `node scripts/vitest-electron.mjs test/unit/browser-layer.test.tsx` — exit 0, 18 passed.
- S27-M3 (удалено `&& live.has(each.page.id)`): та же команда — exit 1, красный только test `:309`.
- S27-M4 (удалено `else waiting = url`): та же команда — exit 1, красный только test `:443`.
- S27-M5 (удалено `isMainFrame === false ||`): та же команда — exit 1, красный только test `:455`.
- Все test-ы, что импортируют `BrowserLayer.tsx` (`browser-layer`, `browser-viewport`, `browser-layer-pages`,
  `canvas-zoom`): exit 0, 70 passed. `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Зачем test iframe-а после перехода iframe шлёт ещё переход самой страницы?
   Ответ: чтобы доказать, что слушатель уже стоял: запись адреса страницы показывает, что отсутствие записи адреса
   iframe — решение кода, а не пропущенное событие.
   Строки: `test/unit/browser-layer.test.tsx:459-463`
2. Почему test страницы другого окна сначала ждёт профили?
   Ответ: без профиля у страницы нет partition, и `<webview>` нет и с mutant-ом S27-M3; test прошёл бы зря.
   Строки: `test/unit/browser-layer.test.tsx:314-317`
