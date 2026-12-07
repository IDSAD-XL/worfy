# Code story — worfy-results 07: Картинки Card-ов — по итогу spike

Kind: pr · Epic: worfy-results · Ticket: 07 · PR: - · Language: ru

## 1. Что было не так

Плитка Card-а в Results (Ticket 05) всегда рисованная: значок и название. Картинки Card-а нет, потому что её негде было
снять: страница Card-а живёт только в iframe на Canvas, с сетью, записью данных и `ask`. Spike (ADR-0121) выбрал способ
(г) — временный `<webview>` на своём session-е — и права, которые у страницы снимка меньше, чем на Canvas (Q58).

- Требование: [Что происходит](../issues/07-картинки-card-ов.md#что-происходит)

## 2. Стены session-а снимка: ни разрешений, ни запросов мимо Card, ни загрузок

Code: `src/main/results/card-pictures.ts:526-539` · key lines: 529, 531, 532, 535, 536

```ts
  private guardSession(): SnapshotSession {
    const session = this.deps.session()
    if (this.guarded) return session
    session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
    session.setPermissionCheckHandler(() => false)
    session.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !snapshotRequestAllowed(details.url) }))
    session.on('will-download', (_event, item) => item.cancel())
    // A proxy that answers nothing, for loopback too: WebRTC, which may only go through a proxy (guestCreated), and a
    // preconnect reach no host the Card chooses. The Card's own files are served by the handler, never through it.
    void session.setProxy({ proxyRules: DEAD_PROXY, proxyBypassRules: '<-loopback>' }).catch(() => undefined)
    session.protocol.handle(CARD_SCHEME, createSnapshotCardHandler(() => this.page()))
    this.guarded = true
    return session
  }
```

- Что делает: ставит на partition `worfy-card-snapshot` (в памяти) один раз: отказ во всех разрешениях, отмену любого
  запроса, кроме `worfy-card:`, `data:` и `about:`, отмену загрузок, прокси, который никому не отвечает
  (`socks5://127.0.0.1:9`, loopback тоже через него: WebRTC гостя и preconnect не доходят до хоста, выбранного Card-ой;
  круги 1 и 2 ревью) и свой обработчик `worfy-card`, который отдаёт страницу снимка.
- Почему здесь: Ticket называет `src/main/results/` для снимков; права — пункт 2 «Что строить» и раздел «Права
  страницы снимка» ADR-0121. Фильтр запросов стоит рядом с CSP, чтобы сеть закрывала не одна страница.
- Без него: Card в снимке могла бы ходить в сеть через то, что CSP не ловит, скачивать файлы и просить камеру.
- Требование: [Что строить](../issues/07-картинки-card-ов.md#что-строить), пункт 2
- Риски и пробелы test-ов: `session` здесь — mock в `test/contract/card-pictures.test.ts`; что Electron действительно
  отменяет запрос, проверяет только e2e (в CI).

## 3. Страница снимка: CSP без сети

Code: `src/main/cards/protocol.ts:373-385` · key lines: 379, 384

```ts
export const SNAPSHOT_CARD_CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self' data:",
  "connect-src 'none'",
  "frame-src 'none'",
  "form-action 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  'sandbox allow-scripts allow-same-origin',
].join('; ')
```

- Что делает: CSP каждого ответа обработчика снимка: ни `fetch`, ни картинок и шрифтов из сети, ни фреймов и форм;
  `sandbox` без `allow-downloads`, `allow-popups` и `allow-modals` — загрузки, окна и `alert` страница не получает.
- Почему здесь: Ticket называет `src/main/cards/protocol.ts`; CSP Canvas-а (`CARD_CSP`) лежит там же, и test сравнивает
  их.
- Без него: снимок Card-а, которая шлёт данные на https, отправлял бы их при каждом снимке.
- Требование: [Что строить](../issues/07-картинки-card-ов.md#что-строить), пункт 2
- Риски и пробелы test-ов: `allow-same-origin` оставлен: без него у страницы нет localStorage и IndexedDB, а Card
  ими пользуется. Хранилище — на session-е снимка, стирается до и после снимка.

## 4. Card API, вложенный в страницу снимка

Code: `src/main/cards/protocol.ts:396-405` · key lines: 400, 401

```ts
export function snapshotCardRuntime(data: unknown, workflow: unknown): string {
  const json = (value: unknown): string => (JSON.stringify(value ?? null) ?? 'null').replace(/</g, '\\u003c')
  return (
    `(() => { const data = ${json(data)}; const workflow = ${json(workflow)}; const copy = (value) => JSON.parse(JSON.stringify(value));` +
    ` const api = { data: Object.freeze({ get: () => Promise.resolve(copy(data)), set: () => Promise.resolve(undefined) }),` +
    ` ask: () => Promise.resolve({ sent: false, canceled: true }),` +
    ` workflow: Object.freeze({ get: () => Promise.resolve(copy(workflow)), subscribe: (listener) => { let on = true; Promise.resolve().then(() => { if (on) listener(copy(workflow)) }); return () => { on = false } } }) };` +
    ` Object.defineProperty(window, 'worfy', { value: Object.freeze(api), enumerable: true, configurable: false, writable: false }) })();`
  )
}
```

- Что делает: `window.worfy` страницы снимка отвечает сам: `data.get` — данные, которые main прочёл перед снимком,
  `data.set` — успех без записи, `ask` — «отменено», `workflow.get` — снимок workflow. Ни одно сообщение не уходит в окно.
- Почему здесь: рядом с runtime Canvas-а; ответы — пункт 2 «Что строить» и Q58.
- Без него: Card в снимке падала бы на `window.worfy` или писала бы свои данные при каждом снимке.
- Требование: [Что строить](../issues/07-картинки-card-ов.md#что-строить), пункт 2
- Риски и пробелы test-ов: `workflow.subscribe` отдаёт значение один раз — изменений во время снимка страница не видит.

## 5. Какой `<webview>` пускают: только тот, которого main ждёт

Code: `src/main/browser/attach-policy.ts:75-83` · key lines: 76, 78, 80, 81

```ts
export function snapshotAttachRefusal(attach: WebviewAttach, expectedSrc: string | null): string | null {
  const refusal = wallRefusal(attach)
  if (refusal !== null) return refusal
  if ((attach.webPreferences.partition ?? '') !== SNAPSHOT_PARTITION) return `a snapshot page attaches only on ${SNAPSHOT_PARTITION}`
  // Absent from the element, it comes as false (WebviewAttach); any other value lets the page open windows.
  if (attach.params.allowpopups !== undefined && attach.params.allowpopups !== false) return 'a snapshot page may not have allowpopups'
  if (expectedSrc === null || attach.params.src !== expectedSrc) return 'no snapshot of this page is under way'
  return null
}
```

- Что делает: `<webview>` на partition снимка пускают со стенами страницы Browser-а (нет preload, Node, слабой
  безопасности), без `allowpopups` и только с адресом снимка, который main сейчас ждёт.
- Почему здесь: Ticket называет `src/main/browser/attach-policy.ts`, если выбран `<webview>`; поправка ADR-0078 от
  2026-12-06.
- Без него: renderer мог бы открыть на session-е снимка любую страницу `worfy-card://` в любой момент, с её своим
  хранилищем и без контроля main.
- Требование: [Что строить](../issues/07-картинки-card-ов.md#что-строить), пункты 1 и 2
- Риски и пробелы test-ов: до круга CI-fix строка 80 отказывала каждой странице снимка: Electron кладёт в параметры
  все атрибуты элемента, и отсутствующий `allowpopups` приходит как `false`, а не `undefined` (CI run 47582237509 —
  ни одной картинки). Test теперь подаёт параметры в том виде, в каком их шлёт Electron; сам `will-attach-webview`
  проверяет только e2e в CI.

## 6. Страница снимка без диалогов

Code: `src/main/window.ts:380-386` · key lines: 383, 385

```ts
      if (webPreferences.partition === SNAPSHOT_PARTITION) {
        // The page of a Card's picture (ADR-0121): only the one main waits for, with the walls of a Browser's page and
        // no dialogs.
        const refusal = snapshotAttachRefusal({ webPreferences, params }, installedCardPictures()?.expectedSrc() ?? null)
        if (refusal === null) {
          webPreferences.disableDialogs = true
          return
```

- Что делает: в `will-attach-webview` окна страница снимка идёт своей веткой, мимо правил Browser-а; главное здесь —
  `disableDialogs`: `alert` и `confirm` возвращаются сразу.
- Почему здесь: Ticket называет `src/main/window.ts`; там же проверка всех `<webview>`.
- Без него: `alert` в Card-е ждал бы ответа, которого никто не даст, и снимок уходил бы в предел.
- Требование: [Что строить](../issues/07-картинки-card-ов.md#что-строить), пункт 2
- Риски и пробелы test-ов: что Electron действительно не показывает диалог — только e2e в CI.

## 7. Гость снимка: без окон и переходов наружу

Code: `src/main/results/card-pictures.ts:389-414` · key lines: 391, 394, 398, 404, 408

```ts
  guestCreated(guest: SnapshotGuest): boolean {
    if (guest.session !== this.deps.session()) return false
    guest.setWindowOpenHandler(() => ({ action: 'deny' }))
    guest.setAudioMuted(true)
    // WebRTC is seen neither by the CSP nor by the request filter: no UDP but through a proxy, and the page has none.
    guest.setWebRTCIPHandlingPolicy('disable_non_proxied_udp')
    const job = this.job
    const host = job === null ? null : `${job.cardId}.${job.page.projectLabel}`
    const stay = (details: { url: string; preventDefault(): void }): void => {
      if (host === null || !snapshotNavigationAllowed(host, details.url)) details.preventDefault()
    }
    guest.on('will-frame-navigate', stay)
    guest.on('will-navigate', stay)
    if (job === null || job.ended || job.guest !== null) {
      // Not the page main waits for: it shows nothing and is stopped.
      guest.forcefullyCrashRenderer()
      return true
    }
    job.guest = guest
    drawIn(guest, job.theme)
    // Again once the document is there: an emulation another DevTools client applies when the page starts (Playwright
    // pins the light scheme in the e2e) would otherwise outlast this one.
    guest.on('dom-ready', () => drawIn(guest, job.theme))
    this.watch(job, guest)
    return true
  }
```

- Что делает: любой гость session-а снимка не открывает окон, не уходит с адреса своей Card и молчит; гость, которого
  main не ждёт, сразу останавливается. Странице, которую main ждёт, `drawIn` ставит `prefers-color-scheme` темы
  картинки через собственный debugger main — при создании гостя и ещё раз на `dom-ready`.
- Почему здесь: правила гостя Browser-а (CDP, полоса Open) к нему не относятся — гость снимка не Browser (поправка
  ADR-0078).
- Без него: переход внутри Card-а на другой origin вывел бы страницу из-под обработчика снимка.
- Требование: [Что строить](../issues/07-картинки-card-ов.md#что-строить), пункт 2 («в том числе после перехода
  внутри самой Card»)
- Риски и пробелы test-ов: что Chromium применяет схему, contract test не видит (debugger — fake); это проверяет e2e
  тёмной картинки только в CI. Страница, которую держит чужой debugger, остаётся в схеме системы.

## 8. Тишина 1,5 с и предел 6 с

Code: `src/main/results/card-pictures.ts:429-451` · key lines: 430, 437, 442, 447

```ts
    // A load that starts — a navigation inside the Card — ends the quiet; the wait starts again when it stops.
    guest.on('did-start-loading', () => {
      if (quiet !== null) clearTimeout(quiet)
      quiet = null
    })
    guest.on('did-stop-loading', () => {
      loaded = true
      if (quiet !== null) clearTimeout(quiet)
      quiet = setTimeout(capture, Math.max(0, Math.min(settleMs, deadline - reserveMs - now())))
      timers.push(quiet)
    })
    guest.on('destroyed', () => {
      // The tile left the screen, or the window removed the page: no failure of the Card, unless the picture was due.
      if (!job.ended) job.end(false, false)
    })
    const last = setTimeout(
      () => {
        if (loaded) capture()
        else job.end(false, true)
      },
      Math.max(0, deadline - reserveMs - now()),
    )
    timers.push(last)
```

- Что делает: снимок — через 1,5 с после конца загрузки; новая загрузка сбрасывает ожидание; за 500 мс до предела 6 с
  снимок принудительный, а страница, которая так и не загрузилась, — неудача. Уход страницы с экрана неудачей не
  считается.
- Почему здесь: 1,5 с и 6 с — пункт 1 «Что строить»; 500 мс на сам снимок — выбор, записанный в «Итог».
- Без него: Card, которая перерисовывается после загрузки, попадала бы на картинку недорисованной, а зависшая держала бы
  очередь.
- Требование: [Что строить](../issues/07-картинки-card-ов.md#что-строить), пункты 1 и 4
- Риски и пробелы test-ов: время в contract test-ах — подставное (`SnapshotTiming`); на реальной машине предел
  проверяет e2e с зависшей Card.

## 9. Окно: страница поверх плитки, без мыши и клавиатуры

Code: `src/renderer/project-panel/CardSnapshot.tsx:130-141` · key lines: 136, 138

```tsx
      {page === null
        ? null
        : createElement('webview', {
            key: page.token,
            partition: page.partition,
            src: page.src,
            tabIndex: -1,
            'data-testid': 'card-snapshot-page',
            style: { display: 'inline-flex', width: `${page.width}px`, height: `${page.height}px`, border: 0, pointerEvents: 'none', transformOrigin: '0 0', transform: `scale(${scale})` },
          })}
    </span>
  )
```

- Что делает: в свою очередь плитка рисует `<webview>` в размере Node-а Card-а, вписанный в плитку масштабом, вне
  порядка Tab и без мыши; держатель — `inert` и `aria-hidden`.
- Почему здесь: Ticket называет `src/renderer/project-panel/`; что фокус не уходит из поля разговора — первая проверка
  ADR-0121 (страница — свой web contents).
- Без него: Card, которая зовёт `focus()`, забирала бы набранные знаки, а щелчок по плитке попадал бы в Card.
- Требование: [Что строить](../issues/07-картинки-card-ов.md#что-строить), пункты 2 и 3
- Риски и пробелы test-ов: что ни один знак не теряется — только e2e в CI; jsdom `<webview>` не исполняет.

## 10. Изменение одних данных: слот плитки и `later` (круг 1 ревью)

Code: `src/renderer/project-panel/card-snapshots.ts:18-18` · key lines: 18

```ts
export const snapshotSlot = (projectId: string, cardId: string, stamp: string, theme: string): string => `${projectId}/${cardId}@${stamp.slice(0, 8)}.${theme}`
```

- Что делает: очередь окна ведёт плитку по слоту — Card, первые 8 знаков версии (её файлы) и тема. Изменение одних
  данных слот не меняет, и страница снимка под ним остаётся; новая версия — следующая очередь того же слота.
- Почему здесь: находка ревью круга 1 — Card, которая пишет данные раз в секунду, получала новую страницу каждую
  секунду и не получала картинки никогда.
- Без него: страница снимка такой Card убиралась бы при каждой записи данных, до тишины 1,5 с.
- Требование: [Что строить](../issues/07-картинки-card-ов.md#что-строить), пункты 1 и 4
- Риски и пробелы test-ов: ключ плитки `pictureKey` тоже без версии — иначе React пересоздал бы плитку; на это есть
  test и mutant.

## 11. Не чаще раза в 30 с, если изменились только данные

Code: `src/main/results/card-pictures.ts:327-335` · key lines: 329, 331, 334

```ts
      // Only the data changed since the kept picture: taken again no sooner than PICTURE_RETAKE_MS after it.
      if (kept !== null) {
        const keptAt = (await lstat(this.paths.join(dir, kept)).catch(() => null))?.mtimeMs ?? 0
        // At most the whole interval: a file time a little ahead of the clock does not make it longer.
        const afterMs = Math.min(this.timing.retakeMs, Math.ceil(keptAt + this.timing.retakeMs - this.timing.now()))
        if (afterMs > 0) {
          this.job = null
          return { status: 'later', afterMs }
        }
```

- Что делает: если у Card-и есть картинка тех же файлов с прежними данными и она моложе 30 с, main отвечает `later`, и
  окно спрашивает снова через `afterMs`. Пока картинка показывается прежняя.
- Почему здесь: проверка рядом с остальными отказами `start`; «с минимальным интервалом» — требование вердикта круга 1,
  число 30 с — не записано, выбрано в «Итог».
- Без него: Card, которая пишет данные постоянно, снималась бы непрерывно, по странице на каждые 1,5–6 с.
- Требование: [Что строить](../issues/07-картинки-card-ов.md#что-строить), пункт 4
- Риски и пробелы test-ов: время берётся из mtime файла картинки; часы, ушедшие назад, удлиняют ожидание не больше чем
  до 30 с.

## 12. Картинки уходят с Project-ом (круг 2 ревью)

Code: `src/main/projects/store.ts:342-348` · key lines: 344

```ts
    this.commit({ projects: rest, activeId: activeId === id ? (rest[0]?.id ?? null) : activeId })
    try {
      removeTree(join(this.dataDir(id), CARD_PICTURES_DIR))
    } catch (error) {
      // The Project is out of the list all the same; a picture a window still holds open (Windows) stays.
      console.warn(`[projects] the Card pictures of ${id} could not be deleted`, error)
    }
```

- Что делает: когда Project уходит из списка, его папка `card-pictures` стирается; остальная папка данных остаётся,
  как и раньше.
- Почему здесь: ADR-0120, пункт 7: «Картинки уходят вместе с Card-ой и с Project-ом». `ProjectStore.remove` — общий
  путь «Remove from list» и «Remove project…»; файл вне списка Ticket-а, его назвал бриф круга 2.
- Без него: картинки удалённого Project-а лежали бы в папке данных без срока.
- Требование: [Что строить](../issues/07-картинки-card-ов.md#что-строить), пункт 5
- Риски и пробелы test-ов: на Windows файл, который держит открытым окно, не удалится — Project всё равно уходит, а в
  log пишется предупреждение; этот случай test не воспроизводит.

## 13. Что сознательно не меняли

- `src/main/browser/cdp.ts`: гость снимка не становится страницей CDP — CDP-страницы Browser-а появляются только через
  `browser.page.live`, а его страница снимка не зовёт.
- `src/main/cards/ask.ts`, `src/main/ipc/card-api.ts`, `src/shared/cards/bridge.ts`: страница снимка до них не доходит,
  её API отвечает сам.
- Строки In work показывают только картинки Evidence, не Card-ов.
- `docs/features/ru/` не правился (ADR-0088).

## 14. Как проверено

- `node scripts/vitest-electron.mjs` на 38 файлах test-ов затронутых модулей — exit 0 (после правки stub-а
  `matchMedia` в `test/unit/project-panel-results.test.tsx`: до неё 6 test-ов были красными).
- `node scripts/vitest-electron.mjs test/contract/ci-scope-e2e.test.ts` — exit 0; `pnpm typecheck`, `pnpm lint`,
  `node scripts/check-feature-docs.mjs` — exit 0. Gate fast не запускался по брифу.
- Mutant-ы (8), все красные: `webRequest` пропускает https; CSP снимка `connect-src https:`; `ask` отвечает
  «отправлено»; `<webview>` пускают без сверки адреса; `disableDialogs = false`; хранилище не стирается после снимка;
  `<webview>` в порядке Tab; три неудачи вместо двух.
- `test/e2e/results-card-picture.spec.ts` локально не запускался — только в CI.
- Круг 1: новые test-ы сначала были красными — 6 (данные во время снимка, `later`, забытый `skip`, показ картинки
  прежних данных, пределы); после правки 39 файлов, 1088 test-ов — exit 0. Mutant-ы круга (10), все красные:
  `SNAPSHOT_LIMIT_MS = 8500`, `SNAPSHOT_SETTLE_MS = 2000`, `limitMs: 8500` в `SNAPSHOT_TIMING`, без `later`, картинка
  любых файлов, слот с полной версией, ключ плитки с версией, `skip` не забывается, `later` как `skip`, без политики
  WebRTC.
- Круг 2: 4 новых test-а сначала красные (картинки с Project-ом, старые данные тех же файлов, смена темы, мёртвый
  прокси); после правки 15 файлов, 443 test-а — exit 0. Mutant-ы (4), все красные: без `rmSync`, сравнение всей версии,
  без проверки темы, `proxyBypassRules: '<local>'`.
- Круг CI-fix (CI run 47582237509): новый test параметров `will-attach-webview` в виде Electron-а сначала красный
  («a snapshot page may not have allowpopups»); после правки 16 файлов test-ов затронутых модулей — exit 0;
  `pnpm typecheck`, `pnpm lint` — exit 0. e2e проверяет только CI.

## Проверить себя

1. Card во время снимка переходит на свою вторую страницу, и та снова зовёт `fetch`. Что не даёт запросу уйти и что
   происходит со временем снимка?
   - Ответ: запрос отменяет фильтр session-а (и CSP второй страницы), а `did-start-loading` сбрасывает ожидание тишины —
     снимок берётся через 1,5 с после конца второй загрузки, но не позже предела.
   - Строки: `src/main/results/card-pictures.ts:531`, `src/main/results/card-pictures.ts:430`
2. Renderer создаёт `<webview>` на partition снимка с адресом другой Card, пока main снимает первую. Что будет?
   - Ответ: `will-attach-webview` его не пустит: адрес не тот, которого main ждёт.
   - Строки: `src/main/browser/attach-policy.ts:81`
3. Плитка ушла с экрана, пока страница грузилась. Считается ли это неудачей Card-а?
   - Ответ: нет — `destroyed` до снимка кончает снимок без неудачи.
   - Строки: `src/main/results/card-pictures.ts:442`

## 15. Что нашёл review и что осталось

> VERIFIED: narrow re-review of PR #2710 (worfy-results/07) after the merge of main (225/229 via #2751, 227 via #2749), head 0066e3d3e.
>
> - Main's behaviour is kept. The PR's diff against main 02fccf1d9 differs from its pre-merge diff only where conflicts were resolved.
>   - ResultPicture.tsx: screenshot tiles keep pictureAtWidth(…, TILE_PICTURE_WIDTH, version) with ?v=, decoding="async" and loading="lazy"; the Card branch comes before it.
>   - Library.tsx:185-191: the memo'd LibraryTile, the aria-labelledby hidden name and the KEEP_MARGIN remount keyed by pictureKey are all there.
>   - protocol.ts:83, 587-592: PICTURE_COPY_CACHE goes only on pinned ?width= copies.
> - The PR's own behaviour is kept. cardPictureUrl / CARD_PICTURE_FILE_PATTERN (src/shared/images.ts), the Card picture store (src/main/images/stores.ts, with no Linked machine) and the rights of the temporary webview equal the pre-merge version.
> - Card picture cache: the address carries no ?width=, so the answer is no-store. The file name <card id>.<stamp>.<theme>.png holds a hash of the Card's file and data times (card-pictures.ts:69), and an existing name is never re-captured (:323). The bytes under one address never change.
> - Library tile accessible name: the caption parts are separated by spaces (Library.tsx:194-201), the frame and «·» are aria-hidden, and the name starts with the title. test/unit/library-view.test.tsx:331 (nameHoldsVisibleText) checks this for tiles and for Code story rows.
> - Mutants, 2 of 2 red: dropping the space after the title turns library-view.test.tsx:331 red; changing no-store to private, max-age=3600 at protocol.ts:83 turns card-pictures.test.ts:525 red.
> - Commands: 6 test files by name, EXIT=0 (197 tests); pnpm typecheck, EXIT=0; pnpm lint, EXIT=0.
>
> Not verified locally: e2e results-card-picture.spec.ts. CI on the head is the proof.
>
> Review depth: medium — narrow, merge delta only
> Review tokens: 64942

Code: `test/unit/library-view.test.tsx:331-331` · key lines: 331

```tsx
  it('a tile’s and a Code story row’s name holds the text they show, in that order (axe: label-content-name-mismatch)', () => {
```
