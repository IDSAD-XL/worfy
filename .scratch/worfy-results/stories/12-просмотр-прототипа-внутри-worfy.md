# Code story — worfy-results 12: Просмотр прототипа внутри worfy

Kind: pr · Epic: worfy-results · Ticket: 12 · PR: - · Language: ru

## 1. Что было не так

Прототип из Results и Library открывался в программе по умолчанию после вопроса main: `.html` не документ, поэтому
`shell.openInEditor` спрашивал и звал `shell.openPath`. Владелец 2026-12-06 решил: прототип открывается внутри worfy,
а «в программе по умолчанию» остаётся второй кнопкой (ADR-0120, Amendment 2026-12-06). Tickets 07 и 08 уже построили
`<webview>` снимка и схему `worfy-prototype`; просмотрщику нужен третий `<webview>` — живой, со своим partition-ом и
своими правилами.

- Требование: [Что происходит](../issues/12-просмотр-прототипа-внутри-worfy.md#что-происходит)

## 2. Правило attach: только partition просмотрщика и только адрес, который окно открывает

Code: `src/main/browser/attach-policy.ts:98-106` · key lines: 101, 103, 104

```ts
export function viewerAttachRefusal(attach: WebviewAttach, expectedSrc: string | null): string | null {
  const refusal = wallRefusal(attach)
  if (refusal !== null) return refusal
  if ((attach.webPreferences.partition ?? '') !== VIEWER_PARTITION) return `a prototype viewer attaches only on ${VIEWER_PARTITION}`
  // Absent from the element, it comes as false (WebviewAttach); any other value lets the page open windows.
  if (attach.params.allowpopups !== undefined && attach.params.allowpopups !== false) return 'a prototype viewer may not have allowpopups'
  if (expectedSrc === null || attach.params.src !== expectedSrc) return 'this window is opening no such prototype'
  return null
}
```

- Что делает: пускает `<webview>` просмотрщика со стенами страницы Browser-а (без preload и Node, `contextIsolation` и
  `sandbox`), только на `worfy-prototype-viewer` (в памяти, без `persist:`), без `allowpopups` и только с адресом
  прототипа, который открывает именно это окно (`expectedSrc(contents.id)` в `installWebPolicy`).
- Почему здесь: Ticket, «Что строить», пункт 2 — «новая функция рядом, в `src/main/browser/attach-policy.ts`», как
  `snapshotAttachRefusal`.
- Без него: страница окна могла бы поднять `<webview>` на partition просмотрщика с любым адресом — https-сайт с
  `connect-src` без CSP прототипа.
- Требование: [Что строить](../issues/12-просмотр-прототипа-внутри-worfy.md#что-строить), пункт 2
- Риски и пробелы test-ов: параметры Electron-а в test-е собраны по `WebViewImpl.buildParams` (урок Ticket-а 07); что
  Electron шлёт их так же в этой версии, видно только в e2e (CI).

## 3. Ветка в `installWebPolicy`: диалоги выключены, guest — не Browser

Code: `src/main/window.ts:395-410` · key lines: 400, 402, 404, 408

```ts
      if (webPreferences.partition === VIEWER_PARTITION) {
        // The prototype viewer (worfy-results ticket 12): only the prototype this window opens, with the walls of a
        // Browser's page and no dialogs.
        const viewers = installedPrototypeViewers()
        const src = typeof params.src === 'string' ? params.src : ''
        const refusal = viewerAttachRefusal({ webPreferences, params }, viewers?.expectedSrc(contents.id, src) ?? null)
        if (refusal === null) {
          webPreferences.disableDialogs = true
          // Its guest, made next, is the page of that viewer.
          viewers?.attaching(contents.id, src)
          return
        }
        console.warn(`[worfy] a prototype viewer <webview> was not attached: ${refusal}`)
        event.preventDefault()
        return
      }
```

- Что делает: `<webview>` на partition просмотрщика проверяется своим правилом, а не правилом Browser-а; пущенному —
  `disableDialogs`, и main запоминает, какому просмотрщику окна (по id окна и адресу) достанется guest (`attaching`).
  Ниже в том же обработчике guest на session-е просмотрщика уходит в `guestCreated` просмотрщика, а не к Open bar и CDP
  Browser-а; guest, которого просмотрщик не ждёт, main останавливает.
- Почему здесь: Ticket, «Где в коде» — `installWebPolicy`, ветка partition-а просмотрщика в `will-attach-webview` и в
  `web-contents-created`.
- Без него: guest просмотрщика получил бы правила Browser-а (`browserWindowOpenHandler`), а `alert` страницы — диалог.
- Требование: [Что строить](../issues/12-просмотр-прототипа-внутри-worfy.md#что-строить), пункт 2
- Риски и пробелы test-ов: `test/contract/web-policy.test.ts` гоняет ветку над mock-ом electron-а; настоящий
  `disableDialogs` — только в e2e.

## 4. CSP просмотрщика: снимок плюс `connect-src https:`

Code: `src/main/results/prototype-pages.ts:66-78` · key lines: 72, 77

```ts
export const PROTOTYPE_VIEWER_CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self' data:",
  'connect-src https:',
  "frame-src 'none'",
  "form-action 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  'sandbox allow-scripts',
].join('; ')
```

- Что делает: CSP пункта 3 Ticket-а; тот же обработчик `createPrototypeHandler` получил параметр `csp` и поиск страницы
  по адресу, так что схема прототипа одна, а CSP у снимка и у просмотрщика свои.
- Почему здесь: Ticket, пункт 3 — «записать константой рядом со схемой Ticket-а 08»; отличие — только
  `connect-src https:`, как `CARD_CSP` Card-а на Canvas.
- Без него: живой прототип не мог бы звать API по https (CSP снимка — `connect-src 'none'`).
- Требование: [Что строить](../issues/12-просмотр-прототипа-внутри-worfy.md#что-строить), пункт 3
- Риски и пробелы test-ов: `sandbox allow-scripts` без `allow-same-origin` даёт opaque origin — это проверяет e2e
  (localStorage бросает), в contract test-е только текст CSP.

## 5. Guest просмотрщика: ни окна, ни ухода с адреса, Esc и тема

Code: `src/main/results/prototype-viewer.ts:198-228` · key lines: 199, 202, 204, 212, 218, 220

```ts
  guestCreated(guest: ViewerGuest): boolean {
    guest.setWindowOpenHandler(() => ({ action: 'deny' }))
    guest.setWebRTCIPHandlingPolicy('disable_non_proxied_udp')
    // The viewer whose <webview> was let attach just now, if it is still open, of this guest's window, and has no page.
    const viewer = this.attachingTo
    this.attachingTo = null
    if (viewer === null || this.open.get(viewer.token) !== viewer || viewer.host.id !== guest.hostWebContents?.id || viewer.guest !== null) {
      guest.forcefullyCrashRenderer()
      return false
    }
    viewer.guest = guest
    const stay = (details: { url: string; preventDefault(): void }): void => {
      if (!viewerNavigationAllowed(viewer.src, details.url)) details.preventDefault()
    }
    guest.on('will-navigate', stay)
    guest.on('will-frame-navigate', stay)
    guest.on('will-redirect', stay)
    guest.on('before-input-event', (event, input) => {
      if (!closesViewer(input)) return
      event.preventDefault()
      if (this.open.get(viewer.token) === viewer && !viewer.host.isDestroyed()) this.deps.escape(viewer.host, viewer.token)
    })
    drawIn(guest, this.deps.theme())
    // Again once the document is there: an emulation another DevTools client applies when the page starts would
    // otherwise outlast this one (as for the snapshot page, card-pictures.ts).
    guest.on('dom-ready', () => drawIn(guest, this.deps.theme()))
    guest.on('destroyed', () => {
      if (viewer.guest === guest) viewer.guest = null
    })
    return true
  }
```

- Что делает: guest достаётся тому просмотрщику, чей `<webview>` main только что пустил (`attaching`), если тот ещё
  открыт, принадлежит окну guest-а (`hostWebContents`) и страницы у него нет; в окне может быть несколько просмотрщиков
  (над Results и над Library), у каждого своя запись по token-у; `window.open` — `deny`; переход — только на свой адрес
  (якорь внутри страницы — можно); Esc без модификаторов main ловит до страницы и шлёт окну
  `results.prototype.escape`; `prefers-color-scheme` ставится темой worfy тем же `drawIn`, что у снимка.
- Почему здесь: Ticket, пункты 1, 2 и 4 — «guest — отдельный WebContents, клавиша до окна не доходит; main ловит её в
  `before-input-event`»; `drawIn` — путь Ticket-а 07, второго пути не строили.
- Без него: Esc с фокусом в прототипе ничего не делал бы; ссылка на сайт увела бы страницу из прототипа на https без
  CSP прототипа.
- Требование: [Что строить](../issues/12-просмотр-прототипа-внутри-worfy.md#что-строить), пункты 1, 2, 4
- Риски и пробелы test-ов: что `hostWebContents` уже есть на `web-contents-created` guest-а, проверяет только e2e (CI);
  в contract test-е guest — stand-in.

## 6. Стены session-а и смена темы при открытом просмотрщике

Code: `src/main/results/prototype-viewer.ts:231-244` · key lines: 234, 236, 237, 238, 241

```ts
  private guard(): void {
    if (this.guarded) return
    const session = this.deps.session()
    session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
    session.setPermissionCheckHandler(() => false)
    session.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !viewerRequestAllowed(details.url) }))
    session.on('will-download', (_event, item) => item.cancel())
    session.protocol.handle(PROTOTYPE_SCHEME, createPrototypeHandler((address) => this.page(address), { csp: PROTOTYPE_VIEWER_CSP, paths: this.deps.paths }))
    this.deps.onThemeChange(() => {
      const theme = this.deps.theme()
      for (const viewer of this.open.values()) if (viewer.guest !== null) drawIn(viewer.guest, theme)
    })
    this.guarded = true
  }
```

- Что делает: один раз, при первом открытии: все запросы прав — отказ, `webRequest` пропускает только схему прототипа,
  `data:`, `about:` и `https:`, загрузки отменяются, обработчик отдаёт только тот файл, который открыт в каком-то окне;
  смена темы worfy (`nativeTheme` `updated`) перекрашивает открытые страницы.
- Почему здесь: Ticket, пункты 2, 3 и 4.
- Без него: Electron по умолчанию даёт странице любое право и пускает загрузку, а запросы не по https держал бы
  один CSP — второй стены, как у снимка, не было бы.
- Требование: [Что строить](../issues/12-просмотр-прототипа-внутри-worfy.md#что-строить), пункты 2–4
- Риски и пробелы test-ов: WebRTC не виден ни CSP, ни `webRequest`; UDP мимо прокси выключен, но сеть по https
  прототипу разрешена по решению владельца.

## 7. Окно: плитка прототипа открывает просмотрщик, Esc от main его закрывает

Code: `src/renderer/project-panel/open-result.tsx:56-65` · key lines: 61, 62, 63

```tsx
    case 'file': {
      if (elsewhere.elsewhere) {
        elsewhere.show()
        return
      }
      const prototype = prototypeOf(result)
      if (prototype === null) actions.openPrototype(result.open.path)
      else context.showOverlay({ kind: 'prototype', ...prototype, path: result.open.path, name: result.title })
      return
    }
```

- Что делает: прототип из Results и Library становится слоем `prototype` поверх окна (`ResultOverlay.tsx` рисует
  `PrototypeViewer`); окно Linked machine по-прежнему показывает toast «File is on <Machine>». В `PrototypeViewer.tsx`
  Dialog kit-а просит у main страницу (`results.prototype.open`), закрывается по Close, Esc и `results.prototype.escape`
  своего token-а и говорит main `results.prototype.close`.
- Почему здесь: Ticket, «Где в коде» — `open-result.tsx:49-51`, `case 'file'` открывает просмотрщик; пункт 6 — Linked
  machine не меняется (Ticket 13).
- Без него: плитка открывала бы прототип в программе по умолчанию, как раньше.
- Требование: [Что строить](../issues/12-просмотр-прототипа-внутри-worfy.md#что-строить), пункты 1, 5, 6
- Риски и пробелы test-ов: component test-ы видят `<webview>` как обычный элемент jsdom; настоящая страница — только e2e.

## 8. Что сознательно не меняли

- `src/main/ipc/shell.ts` и `openPrototype` — как были: вторая кнопка «Open in the default program» идёт тем же путём и
  получает тот же вопрос main.
- Снимок прототипа Ticket-а 08: тот же обработчик, его CSP по умолчанию — `PROTOTYPE_CSP`, partition снимка не тронут.
- ADR-0078 (пункт 3, `<webview>`) не правился: третий вид `<webview>` — дело orchestrator-а (поправка ADR).
- `docs/features/ru/` не правился (ADR-0088).

## 9. Как проверено

- `node scripts/vitest-electron.mjs` на 34 файлах test-ов затронутых модулей — exit 0 (1340 test-ов).
- `pnpm typecheck`, `pnpm lint` — exit 0. Gate fast не запускался по брифу (зависает на этом Mac).
- Mutant-ы (8), все красные: фильтр пропускает `http:`; CSP просмотрщика с `http:`; attach без сверки адреса; переход на
  другой прототип темы; тема не перекрашивается при смене; `disableDialogs = false`; Esc от main не закрывает окно;
  плитка прототипа открывает программу по умолчанию.
- Раунд 2: 8 файлов test-ов по имени — exit 0 (230 test-ов). Mutant-ы (3), все красные: `show` удаляет другие
  просмотрщики окна (одна запись на окно, как в раунде 1); `close` удаляет все просмотрщики окна; `installWebPolicy`
  без `attaching`.
- `test/e2e/results-prototype-viewer.spec.ts` локально не запускался — только в CI.

## Проверить себя

1. Окно A открыло прототип, окно B подняло `<webview>` с тем же адресом на partition просмотрщика. Пустит ли main?
   - Ответ: нет — ожидаемый адрес берётся по id окна, которое просит; у окна B открытого просмотрщика нет.
   - Строки: `src/main/window.ts:400`
2. Почему Esc ловит main, а не Dialog окна?
   - Ответ: страница — отдельный WebContents; клавиша с фокусом в ней до документа окна не доходит, main видит её в
     `before-input-event` guest-а и шлёт окну событие с token-ом.
   - Строки: `src/main/results/prototype-viewer.ts:215-219`
3. Чем страница просмотрщика отличается по правам от страницы снимка того же прототипа?
   - Ответ: только `connect-src https:` в CSP и `https:` в фильтре session-а; хранилища, API, окон и диалогов нет у
     обеих.
   - Строки: `src/main/results/prototype-pages.ts:72`

## 10. Что нашёл review и что осталось

> VERIFIED
>
> Round 4 of worfy-results/12 (in-app prototype viewer), head 71709cdea, narrow delta against r3 head a6f931088 (the automatic narrow 4th round).
>
> - r3 CI red on macos-e2e and windows-e2e, same place: results-prototype-viewer.spec.ts:203, locator.click timed out at 30 s. The navigation check of round 3 passed. Cause: after location.hash = 'section' Electron rewrites the webview's src attribute to the address with #section, so the exact [src="…board.html"] locator matched nothing.
> - Fix: the locator matches the src prefix ([src^=…]); it still finds only this prototype's page. One line of the test plus a round-4 paragraph in the ticket «Итог». No product code changed.
> - eslint on the spec exit 0, evidence-check --changed exit 0. The e2e runs only in CI; the merge waits for ci-ok on this head.
>
> Review depth: medium — narrow round 4 delta (one test line), written and checked by the orchestrator
> Review tokens: not measured
