# Code story — worfy-polish 228: Копии картинок для плиток вне main: Windows, Linux и `.jpeg`

Kind: pr · Epic: worfy-polish · Ticket: 228 · PR: - · Language: ru

## 1. Что было не так

После тикета 227 копию картинки не шире 480 px вне main делал только Quick Look, и только для PNG на macOS. На Windows
и Linux, и для `.jpg`/`.jpeg` на любой ОС, `nativeImage` декодировал снимок 4–7,5 MB синхронно в main, и каждая новая
плитка Library при прокрутке держала main. У вызова Quick Look не было предела времени.

- Требование: [Что происходит](../issues/228-копии-картинок-вне-main-на-windows-и-для-jpeg.md#что-происходит)

## 2. Какой путь получает какая картинка

Code: `src/main/images/protocol.ts:339-342` · key lines: 340, 341

```ts
export function pictureResizerFor(platform: NodeJS.Platform, parts: PictureResizers): PictureResizer {
  const offMain = offMainResizer({ offMain: parts.offMain, fallback: parts.inMain })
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

## 3. Предел времени и запасной путь

Code: `src/main/images/protocol.ts:296-325` · key lines: 299, 301, 303, 320, 322, 324

```ts
export function withinTimeLimit<T>(work: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController()
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      const late = new Error(`no copy of the picture within ${PICTURE_COPY_TIME_LIMIT_MS} ms`)
      controller.abort(late)
      reject(late)
    }, PICTURE_COPY_TIME_LIMIT_MS)
    Promise.resolve()
      .then(() => work(controller.signal))
      .then(resolve, reject)
      .finally(() => clearTimeout(timer))
  })
}

/**
 * The copy made outside main (worfy-polish ticket 228), and `fallback` — nativeImage in main — when it is not: the
 * hidden renderer failed, gave a copy of no bytes, or did not answer within PICTURE_COPY_TIME_LIMIT_MS.
 */
export function offMainResizer(system: { offMain: OffMainResize; fallback: PictureResizer }): PictureResizer {
  return async (bytes, width) => {
    let copy: Rendition | null
    try {
      copy = await withinTimeLimit((signal) => system.offMain(bytes, width, signal))
    } catch {
      return system.fallback(bytes, width)
    }
    return copy !== null && copy.bytes.byteLength === 0 ? system.fallback(bytes, width) : copy
  }
}
```

- Что делает: ждёт копию не дольше `PICTURE_COPY_TIME_LIMIT_MS` (2000 ms), затем отдаёт работу `nativeImage` в main и
  через `AbortSignal` говорит renderer-у забыть задание. Ошибка и пустая копия — тоже запасной путь; `null` («картинка
  не шире») — нет: её отдаёт сама картинка. Тот же `withinTimeLimit` обёрнут вокруг вызова Quick Look в `thumbnailResizer`.
- Почему здесь: пункт 2 «Что строить» — синхронный путь остаётся запасным при таймауте, ошибке и пустой картинке, и тот
  же предел получает Quick Look; бриф требует именованную константу в `src`.
- Без него: зависший renderer или Quick Look держал бы плитку без картинки навсегда. Mutant без таймера — красные оба
  test-а времени ожидания (renderer и Quick Look); mutant без проверки пустой копии — красный test запасного пути.
- Требование: [Что строить](../issues/228-копии-картинок-вне-main-на-windows-и-для-jpeg.md#что-строить)
- Риски и пробелы test-ов: время идёт по подменённым часам (`vi.useFakeTimers`), сам предел в test-ах не задан. Почему
  выбрано именно 2000 ms — not recorded; первая копия запуска включает старт renderer-а, и на медленной машине она может
  уйти в запасной путь.

## 4. Скрытый renderer: без окна, без сети, без Node

Code: `src/main/images/copy-renderer.ts:120-126` · key lines: 122, 123, 124, 125

```ts
  const start = (): { contents: WebContents; ready: Promise<void> } => {
    const copies = session.fromPartition(COPY_RENDERER_PARTITION)
    copies.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !details.url.startsWith('data:') }))
    copies.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
    const view = new WebContentsView({
      webPreferences: { preload, sandbox: true, contextIsolation: true, nodeIntegration: false, session: copies, backgroundThrottling: false, spellcheck: false },
    })
```

- Что делает: при первой копии создаёт `WebContentsView` (не кладётся ни в одно окно) на своей in-memory session:
  каждый запрос, кроме самой `data:` страницы, отменяется, разрешения отклоняются; `sandbox`, `contextIsolation`, без
  `nodeIntegration`. Страница уменьшает картинку `createImageBitmap` и `OffscreenCanvas.convertToBlob` — JPEG качества
  `RENDITION_JPEG_QUALITY` или PNG, если у какого-то пикселя альфа меньше 255, как `encodeRendition` в main.
- Почему здесь: тикет требует скрытый renderer «без сети, без `nodeIntegration`, с `sandbox`; один на приложение,
  создаётся при первой копии». Не `BrowserWindow` с `show: false`, как предлагал бриф: скрытое окно считалось бы окном
  приложения — на Windows и Linux не пришёл бы `window-all-closed` (`src/main/index.ts`), и закрытие последнего окна
  не завершало бы worfy.
- Без него: копию вне main на Windows и Linux делать негде — `nativeImage` недоступен в `utilityProcess`, а
  `createThumbnailFromPath` на Windows работает в main (раздел «Что происходит» тикета).
- Требование: [Что строить](../issues/228-копии-картинок-вне-main-на-windows-и-для-jpeg.md#что-строить)
- Риски и пробелы test-ов: Electron подменён; что Chromium на `data:` странице с preload приложения действительно
  получает задание и отвечает, проверяет только настоящее приложение. Mutant `webRequest`, пропускающий сеть, — красный.

## 5. Renderer получает байты, не путь

Code: `src/main/images/copy-renderer.ts:150-161` · key lines: 152, 153, 157, 158, 159, 160

```ts
    async resize(bytes, width, signal) {
      signal.throwIfAborted()
      const current = (open ??= start())
      await current.ready
      signal.throwIfAborted()
      if (current.contents.isDestroyed()) throw new Error('the renderer of the copies is gone')
      const id = next++
      return new Promise<Rendition | null>((resolve, reject) => {
        pending.set(id, { resolve, reject })
        signal.addEventListener('abort', () => pending.delete(id) && reject(signal.reason instanceof Error ? signal.reason : new Error(String(signal.reason))), { once: true })
        current.contents.send(IPC_CHANNEL_PREFIX + COPY_JOB_CHANNEL, { id, width, bytes: own(bytes) } satisfies CopyJob)
      })
```

- Что делает: в сообщении только номер задания, ширина и байты, которые обработчик прочитал `readChecked` из
  дескриптора со сверенными device и inode; `own` отрезает байты от большего буфера, чтобы сообщение не несло его
  целиком. Задание, чьё время вышло, удаляется, и поздний ответ ничего не меняет.
- Почему здесь: тикет — «байты берутся только из `readChecked`… путь к файлу Worker не получает»; бриф — ArrayBuffer
  через IPC.
- Без него: renderer, открывающий файл по пути, прочитал бы и подменённый после проверки файл. Contract test с подменой
  файла symlink-ом перед `open` даёт 404 и ни одного вызова renderer-а; mutant с целым буфером — красный.
- Требование: [Готово, когда](../issues/228-копии-картинок-вне-main-на-windows-и-для-jpeg.md#готово-когда)
- Риски и пробелы test-ов: сообщение копируется в main V8-сериализатором — 0,6 ms на 7,5 MB на этом Mac; на Windows
  строку печатает CI, здесь число не записано.

## 6. Как проверено

- Unit- и contract-тесты модулей (`image-protocol`, `copy-renderer`, `evidence-image-protocol`, `canvas-image-protocol`,
  `linked-image-protocol`, `results-list`, `library-view`, `project-panel-results`, `test-timeout-scale`) — 221 test, exit 0.
- `pnpm typecheck` — exit 0, `pnpm lint` (с `evidence-check --changed`) — exit 0.
- gate fast — exit 2: lint и typecheck зелёные; test остановлен на `test/contract/getting-started-state.test.ts`, чей
  worker 27 минут стоял в `open` внутри `fs.watch`. Этот файл отдельно виснет и с базовым `protocol.ts`.

## Проверить себя

1. Почему скрытый renderer — `WebContentsView` без окна, а не скрытый `BrowserWindow`?
   - Строки: `src/main/images/copy-renderer.ts:120-126`
   - Ответ: скрытое окно считалось бы окном приложения: на Windows и Linux закрытие последнего окна worfy больше не
     вызвало бы `window-all-closed` и не завершало бы приложение.
2. Что увидит плитка, если скрытый renderer завис, и сколько она будет ждать?
   - Строки: `src/main/images/protocol.ts:296-325`
   - Ответ: через `PICTURE_COPY_TIME_LIMIT_MS` (2 s) копию сделает `nativeImage` в main, как до тикета; renderer по
     `AbortSignal` забудет задание.
3. Почему подмена файла symlink-ом не доходит до renderer-а?
   - Строки: `src/main/images/copy-renderer.ts:150-161`
   - Ответ: renderer получает только байты, прочитанные из дескриптора, чьи device и inode сверены с путём; пути он не
     получает, а подменённый файл даёт 404 ещё до него.
