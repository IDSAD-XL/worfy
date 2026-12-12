# Code story — worfy-polish 228: Копии картинок для плиток вне main: Windows, Linux и `.jpeg`

Kind: pr · Epic: worfy-polish · Ticket: 228 · PR: - · Language: ru

## 1. Что было не так

После тикета 227 копию картинки не шире 480 px вне main делал только Quick Look, и только для PNG на macOS. На Windows
и Linux, и для `.jpg`/`.jpeg` на любой ОС, `nativeImage` декодировал снимок 4–7,5 MB синхронно в main, и каждая новая
плитка Library при прокрутке держала main. У вызова Quick Look не было предела времени.

- Требование: [Что происходит](../issues/228-копии-картинок-вне-main-на-windows-и-для-jpeg.md#что-происходит)

## 2. Какой путь получает какая картинка

Code: `src/main/images/protocol.ts:387-390` · key lines: 388, 389

```ts
export function pictureResizerFor(platform: NodeJS.Platform, parts: PictureResizers): PictureResizer {
  const offMain = offMainResizer({ offMain: parts.offMain, fallback: parts.inMain, ...(parts.report === undefined ? {} : { report: parts.report }) })
  return platform === 'darwin' ? thumbnailResizer({ thumbnail: parts.thumbnail, temp: parts.temp, fallback: offMain }) : offMain
}
```

- Что делает: на macOS PNG уходит в Quick Look, а всё остальное (и PNG, на котором Quick Look не справился) — в скрытый
  renderer; на других ОС скрытый renderer получает любую картинку. `nativeImage` в main остаётся только запасным путём.
  Выбор вынесен в функцию от платформы, чтобы test проверял маршрут для `win32`, `linux` и `darwin` на любой машине.
- Почему здесь: тикет называет `src/main/images/protocol.ts` (resizer копий); пункт 1 «Что строить» требует путь вне
  main для Windows, Linux и `.jpeg`.
- Без него: маршрут прежний — Windows и Linux декодируют в main (mutant «не-macOS → `inMain`» красный в test-е маршрута).
- Требование: [Что строить](../issues/228-копии-картинок-вне-main-на-windows-и-для-jpeg.md#что-строить)
- Риски и пробелы test-ов: части подменены (`offMain`, `inMain`, `thumbnail`); что настоящий `nativeImage` и
  Quick Look вызываются, как раньше, проверяет только приложение.

## 3. Запасной путь и его причина

Code: `src/main/images/protocol.ts:354-371` · key lines: 359, 361, 362, 364, 365

```ts
export function offMainResizer(system: { offMain: OffMainResize; fallback: PictureResizer; report?: (outcome: CopyOutcome, detail?: string) => void }): PictureResizer {
  const report = system.report ?? (() => undefined)
  return async (bytes, width) => {
    let copy: Rendition | null
    try {
      copy = await withinTimeLimit((signal) => system.offMain(bytes, width, signal))
    } catch (error) {
      report(error instanceof CopyNotReady ? 'not-ready' : error instanceof CopyTimeout ? 'timeout' : 'error', error instanceof Error ? error.message : String(error))
      return system.fallback(bytes, width)
    }
    if (copy !== null && copy.bytes.byteLength === 0) {
      report('empty')
      return system.fallback(bytes, width)
    }
    report('off-main')
    return copy
  }
}
```

- Что делает: ждёт копию не дольше `PICTURE_COPY_TIME_LIMIT_MS` (2000 ms, `withinTimeLimit`), затем отдаёт работу
  `nativeImage` в main и через `AbortSignal` говорит renderer-у забыть задание. Renderer, который ещё не готов, отказывает
  сразу (`CopyNotReady`), и main делает копию без ожидания. Ошибка и пустая копия — тоже запасной путь. Каждый исход
  получает `copyOutcomes`: он считает их и пишет одну строку `console.warn` на причину в минуту. `null` («картинка не
  шире») запасным путём не считается. Тот же `withinTimeLimit` обёрнут вокруг вызова Quick Look в `thumbnailResizer`.
- Почему здесь: пункт 2 «Что строить» — синхронный путь остаётся запасным при таймауте, ошибке и пустой картинке, и тот
  же предел получает Quick Look. Причины в логе и отказ без ожидания попросил orchestrator во втором раунде: иначе
  неработающая страница незаметно добавляла бы 2 s к каждой плитке.
- Без него: зависший renderer или Quick Look держал бы плитку без картинки навсегда. Mutant без таймера — красные оба
  test-а времени ожидания. Mutant без проверки пустой копии — красный test запасного пути. Mutant, где `not-ready`
  считается ошибкой, — красный test исходов. Mutant без предела частоты лога — красный test лога.
- Требование: [Что строить](../issues/228-копии-картинок-вне-main-на-windows-и-для-jpeg.md#что-строить)
- Риски и пробелы test-ов: время идёт по подменённым часам (`vi.useFakeTimers`), сам предел в test-ах не задан. Почему
  выбрано именно 2000 ms — not recorded.

## 4. Скрытый renderer: без окна, без сети, без Node

Code: `src/main/images/copy-renderer.ts:150-159` · key lines: 152, 154, 155, 156, 157

```ts
  const start = (): OpenRenderer => {
    const copies = session.fromPartition(COPY_RENDERER_PARTITION)
    copies.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !details.url.startsWith('data:') }))
    // As guardBrowserSession (window.ts) does for a Browser's session; that module is not imported here, it imports the IPC of the app.
    copies.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
    copies.setPermissionCheckHandler(() => false)
    const view = new WebContentsView({
      webPreferences: { preload, sandbox: true, contextIsolation: true, nodeIntegration: false, session: copies, backgroundThrottling: false, spellcheck: false },
    })
    const contents = view.webContents
```

- Что делает: при первой копии создаёт `WebContentsView` (не кладётся ни в одно окно; сам view хранится в `open`) на
  своей in-memory session: каждый запрос, кроме самой `data:` страницы, отменяется, разрешения не выдаются ни на запрос,
  ни на проверку; `sandbox`, `contextIsolation`, без `nodeIntegration`. Страница уменьшает картинку `createImageBitmap`
  и `OffscreenCanvas.convertToBlob` — JPEG качества `RENDITION_JPEG_QUALITY` или PNG, если у какого-то пикселя альфа
  меньше 255, как `encodeRendition` в main.
- Почему здесь: тикет требует скрытый renderer «без сети, без `nodeIntegration`, с `sandbox`; один на приложение,
  создаётся при первой копии». Не `BrowserWindow` с `show: false`, как предлагал бриф: скрытое окно считалось бы окном
  приложения — на Windows и Linux не пришёл бы `window-all-closed` (`src/main/index.ts`), и закрытие последнего окна
  не завершало бы worfy.
- Без него: копию вне main на Windows и Linux делать негде — `nativeImage` недоступен в `utilityProcess`, а
  `createThumbnailFromPath` на Windows работает в main (раздел «Что происходит» тикета).
- Требование: [Что строить](../issues/228-копии-картинок-вне-main-на-windows-и-для-jpeg.md#что-строить)
- Риски и пробелы test-ов: в contract test-ах Electron подменён; настоящий путь — Chromium, preload приложения на
  `data:` странице, IPC в обе стороны — проверяет e2e `test/e2e/picture-copies.spec.ts` в Windows-job-е CI. На Linux
  e2e в CI нет, на macOS этот test пропускается. Mutant `webRequest`, пропускающий сеть, — красный.

## 5. Задание уходит только готовой странице, и только байты

Code: `src/main/images/copy-renderer.ts:192-204` · key lines: 195, 196, 200, 201, 202

```ts
    async resize(bytes, width, signal) {
      signal.throwIfAborted()
      const current = (open ??= start())
      if (current.state !== 'ready' || current.contents.isDestroyed()) {
        throw new CopyNotReady(current.state === 'failed' ? 'the renderer of the copies did not get ready' : 'the renderer of the copies is not ready yet')
      }
      const id = next++
      return new Promise<Rendition | null>((resolve, reject) => {
        jobs.set(id, { resolve, reject, limit: bytes.byteLength })
        signal.addEventListener('abort', () => jobs.delete(id) && reject(signal.reason instanceof Error ? signal.reason : new Error(String(signal.reason))), { once: true })
        current.contents.send(IPC_CHANNEL_PREFIX + COPY_JOB_CHANNEL, { id, width, bytes: own(bytes) } satisfies CopyJob)
      })
    },
```

- Что делает: задание уходит только странице, сказавшей «готова» (`picture-copies.ready`). Страница, не готовая за
  `COPY_RENDERER_READY_LIMIT_MS` или не загрузившаяся, остаётся `failed` до `render-process-gone` или `destroyed`. В
  сообщении только номер задания, ширина и байты, которые обработчик прочитал `readChecked` из дескриптора со сверенными
  device и inode; `own` отрезает байты от большего буфера. Размер исходных байтов (`limit`) запоминается: ответ больше
  него отклоняется. Задание, чьё время вышло, удаляется из `jobs`.
- Почему здесь: тикет — «байты берутся только из `readChecked`… путь к файлу Worker не получает»; бриф — ArrayBuffer
  через IPC. Готовность, предел ответа и удаление по abort попросил orchestrator во втором раунде.
- Без него: renderer, открывающий файл по пути, прочитал бы и подменённый после проверки файл. Contract test с подменой
  файла symlink-ом перед `open` даёт 404 и ни одного вызова renderer-а. Mutant-ы — целый буфер, без проверки готовности,
  без `jobs.delete(id)`, без предела ответа — каждый красный.
- Требование: [Готово, когда](../issues/228-копии-картинок-вне-main-на-windows-и-для-jpeg.md#готово-когда)
- Риски и пробелы test-ов: первая копия каждого запуска всегда делается в main (страница ещё не готова). Сообщение
  копируется в main V8-сериализатором — 0,6 ms на 7,5 MB на этом Mac.

## 6. Как проверено

- Unit- и contract-тесты модулей (`image-protocol`, `copy-renderer`, `evidence-image-protocol`, `canvas-image-protocol`,
  `linked-image-protocol`, `results-list`, `library-view`, `project-panel-results`, `test-timeout-scale`,
  `ci-scope-e2e`, `e2e-shard`) — 305 test-ов, exit 0.
- `pnpm typecheck` — exit 0, `pnpm lint` (с `evidence-check --changed`) — exit 0.
- gate fast первого раунда — exit 2: lint и typecheck зелёные; test остановлен на
  `test/contract/getting-started-state.test.ts`, чей worker 27 минут стоял в `open` внутри `fs.watch`. Этот файл
  отдельно виснет и с базовым `protocol.ts`.
- e2e `test/e2e/picture-copies.spec.ts` локально не запускался: его запускает только Windows-job CI.

## Проверить себя

1. Почему скрытый renderer — `WebContentsView` без окна, а не скрытый `BrowserWindow`?
   - Строки: `src/main/images/copy-renderer.ts:150-159`
   - Ответ: скрытое окно считалось бы окном приложения: на Windows и Linux закрытие последнего окна worfy больше не
     вызвало бы `window-all-closed` и не завершало бы приложение.
2. Что увидит плитка, если страница скрытого renderer-а так и не стала готовой, и сколько она будет ждать?
   - Строки: `src/main/images/copy-renderer.ts:192-204`
   - Ответ: нисколько: `resize` сразу бросает `CopyNotReady`, и копию делает `nativeImage` в main; лог main пишет
     причину `not-ready`, не чаще раза в минуту.
3. Почему подмена файла symlink-ом не доходит до renderer-а?
   - Строки: `src/main/images/copy-renderer.ts:192-204`
   - Ответ: renderer получает только байты, прочитанные из дескриптора, чьи device и inode сверены с путём; пути он не
     получает, а подменённый файл даёт 404 ещё до него.

## 7. Что нашёл review и что осталось

> VERIFIED: PR #2758 (worfy-polish/228: picture copies made outside main in a hidden renderer page), head d78a8a339. Round 1 had two reviewers (correctness, security), both VERIFIED. Round 2 is a hardening round asked by the orchestrator, with a narrow review, VERIFIED.
>
> Round 1
> - Routing per OS and type, and the fallback on error, empty copy or timeout, are right (protocol.ts:315-341). There is no double answer and no unhandled rejection. render-process-gone fails the pending jobs at once.
> - Headers, Content-Type and the watchdog label are unchanged on every `?width=` path.
> - Security. The hidden page runs with sandbox, contextIsolation and no nodeIntegration; CSP is default-src 'none'.
>   - webRequest lets only data: through. Navigation, window.open and permission requests are denied.
>   - The page gets only {id, width, bytes}, and the symlink-swap test is meaningful.
>   - The reply channel is contents.ipc.handle, bound to that webContents only, so a Card renderer cannot post a fake reply.
>   - Main checks only the type and size of a reply and never decodes it.
>
> Round 2 (delta 5e012127b..d78a8a339)
> - Readiness handshake: a job is sent only in the ready state, and ready is never received before load. Before ready, main makes the copy at once, with no 2 s wait. A page not ready within 10 s, or one that fails to load, gets no more jobs. The timer is cleared and unref'd.
> - Every fallback reason is warned at most once per 60 s, and the line carries no path.
> - `open` keeps the WebContentsView.
> - The abort test now fails without the pending delete.
> - A reply larger than the source goes to the fallback. setPermissionCheckHandler denies every permission check.
> - e2e test/e2e/picture-copies.spec.ts runs on Windows CI. It is bounded by ms(20_000) and passes only when the hidden page makes a 480 px copy. Its test counter exists only with WORFY_AGENT=fake. It does not touch card-runtime.spec.ts:204.
> - Mutants: round 1 had 4 red and 1 surviving; the survivor was closed in round 2. Round 2 had 2 of 2 red; the implementer reports 6 more red.
> - Commands: the named contract files by name, EXIT=0 (173/173); pnpm typecheck, EXIT=0; pnpm lint, EXIT=0.
>
> Noted (low, not blocking)
> - A page that failed readiness is not closed until the app quits; one renderer process stays alive.
> - The «reply ≤ source bytes» cap can refuse an honest copy of a tiny, highly compressed PNG. The copy then goes to the fallback, logged as `error`.
> - Reply size is now capped, so the security low about unbounded replies is closed.
> - Ticket item 3 is only partly met. The «before» timing of the synchronous path is not measured, because nativeImage needs the app. The Windows number comes from the CI line «[picture-copies] win32».
>
> Proof of the real path: the Windows e2e on the PR head (ci-ok).
>
> Review depth: medium — round 1 two lenses, round 2 narrow
> Review tokens: 252238
