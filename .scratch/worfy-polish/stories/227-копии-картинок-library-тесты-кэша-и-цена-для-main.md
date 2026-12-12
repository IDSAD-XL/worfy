# Code story — worfy-polish 227: Копии картинок для плиток Library: test-ы кэша и сверки файла, уменьшение без блокировки main

Kind: pr · Epic: worfy-polish · Ticket: 227 · PR: - · Language: ru

## 1. Что было не так

После тикета 225 плитка Results и Library просит у протокола `worfy-image://` копию картинки не шире 480 px, main
делает её через `nativeImage` и держит копии в памяти до 48 MB. Review раунда 4 PR #2734 нашёл три свойства этого кода
без test-ов (mutant каждого оставался зелёным): предел 48 MB, ключ файла с размером и временем изменения и сверку
device и inode в `readChecked` для адреса с `?width=`. Кроме того, декод, `resize` и `toPNG` шли в main синхронно, а
Evidence `.jpeg` отдавался целиком, без копии.

- Требование: [Что происходит](../issues/227-копии-картинок-library-тесты-кэша-и-цена-для-main.md#что-происходит)

## 2. Подмена файла symlink-ом — отказ и для адреса с шириной

Code: `test/contract/evidence-image-protocol.test.ts:514-534` · key lines: 518, 519, 520, 530, 532

```ts
  it('refuses a file put in place by a symlink between the check and the open, with a width as without one (worfy-polish 227)', async () => {
    const { calls, resize } = counting()
    const shot = join(tickets, 'demo', 'evidence', '12-shot.png')
    // The open the handler does: just before it, the screenshot becomes a symlink to a file outside the store.
    const swapping: ImageFileOptions['open'] = async (path) => {
      renameSync(shot, `${shot}.old`)
      symlinkSync(join(scratch, 'outside', 'secret.png'), shot)
      return open(path, 'r')
    }
    const restore = () => {
      unlinkSync(shot)
      renameSync(`${shot}.old`, shot)
    }
    const tiles = createImageHandler((store) => evidenceImageStore(store, projects()), { resize, open: swapping })
    const plain = await tiles({ url: address('demo/evidence/12-shot.png'), method: 'GET' })
    restore()
    const sized = await tiles({ url: at(address('demo/evidence/12-shot.png'), TILE_PICTURE_WIDTH), method: 'GET' })
    restore()
    expect([plain.status, sized.status]).toEqual([404, 404])
    expect(calls).toEqual([])
  })
```

- Что делает: подменяет `open` обработчика так, что прямо перед открытием скриншот становится symlink-ом на файл вне
  хранилища, — настоящая подмена между проверкой пути и `open`. Адрес без параметра и адрес с `?width=` должны оба
  ответить 404, а resizer не должен вызываться. Рядом ещё два test-а этого тикета: 60 файлов с копиями по ~1 MB (первый
  вытеснен и уменьшается снова, последний ещё в памяти) и `writeFileSync` на месте с тем же inode (новая копия).
- Почему здесь: тикет называет этот файл и три test-а пункта 1; test подмены для пути без параметра уже был только в
  виде подменённого `lstat`.
- Без него: mutant без сверки device и inode в `readChecked` оставался зелёным — с `?width=` отдавалось содержимое
  symlink-а (`[404, 200]` на mutant-е).
- Требование: [Что строить](../issues/227-копии-картинок-library-тесты-кэша-и-цена-для-main.md#что-строить)
- Риски и пробелы test-ов: на Windows test создаёт symlink на файл, как и соседние test-ы файла; если у runner-а нет
  такого права, упадут они все, не только этот.

## 3. macOS: QuickLook уменьшает PNG вне main, на своей копии байтов

Code: `src/main/images/protocol.ts:257-277` · key lines: 259, 262, 266, 268, 269, 271, 273

```ts
export function thumbnailResizer(system: ThumbnailSystem): PictureResizer {
  return async (bytes, width) => {
    const size = pngSize(bytes)
    if (size === null) return system.fallback(bytes, width)
    if (size.width <= width) return null
    const box = { width, height: Math.max(1, Math.round((size.height * width) / size.width)) }
    let folder: string | null = null
    let picture: Awaited<ReturnType<ThumbnailSystem['thumbnail']>>
    try {
      folder = await mkdtemp(nativePath.join(system.temp(), 'worfy-thumbnail-'))
      const file = nativePath.join(folder, 'picture.png')
      await writeFile(file, bytes, { flag: 'wx', mode: 0o600 })
      picture = await system.thumbnail(file, box)
    } catch {
      return system.fallback(bytes, width)
    } finally {
      if (folder !== null) await rm(folder, { recursive: true, force: true }).catch(() => undefined)
    }
    return picture.isEmpty() ? system.fallback(bytes, width) : encodeRendition(picture)
  }
}
```

- Что делает: на macOS (`appPictureResizer`) PNG шире 480 px уходит в `nativeImage.createThumbnailFromPath` — QuickLook
  делает картинку в своём процессе, main только ждёт промис. QuickLook получает не путь хранилища, а файл в своей
  временной папке вызова (`mkdtemp` в `os.tmpdir()`), куда записаны байты, уже прочитанные `readChecked` из
  проверенного дескриптора; папка удаляется после. Рамка задаётся в пропорциях картинки из заголовка PNG
  (`pngSize`). Не PNG, ошибка QuickLook или пустая картинка — синхронный `resizeWithNativeImage`.
- Почему здесь: тикет предлагает `createThumbnailFromPath`, бриф требует, чтобы сверка device/inode охраняла то, что
  ему отдаётся. Исходный код Electron 44.10.2 показывает: на macOS QuickLook открывает файл по пути сам и идёт по
  symlink-ам, а `NSImage` результата получает размер запрошенной рамки, а не пропорции; на Windows вызов синхронный в
  main (`IThumbnailCache::GetThumbnail` до resolve), поэтому Windows и Linux остались на синхронном пути. Подробно — в
  «Итог» тикета.
- Без него: каждый новый большой скриншот держит main на декоде, `resize` и кодировании; с путём хранилища — файл,
  подменённый symlink-ом после проверки, попал бы в плитку.
- Требование: [Что строить](../issues/227-копии-картинок-library-тесты-кэша-и-цена-для-main.md#что-строить)
- Риски и пробелы test-ов: test-ы подменяют QuickLook (`thumbnail`): настоящий `createThumbnailFromPath` в vitest не
  работает (`nativeImage` в Node режиме Electron падает с SIGSEGV), его проверяют только e2e на macOS CI. Не проверено,
  что QuickLook для битого PNG вернёт ошибку, а не иконку файла (`RepresentationTypeAll`). Запись 4–8 MB во временную
  папку — цена каждой новой копии; файл живёт до конца вызова.

## 4. Копия — JPEG, PNG только при прозрачности

Code: `src/main/images/protocol.ts:210-216` · key lines: 211, 213, 215

```ts
export function encodeRendition(picture: ScaledPicture): Rendition {
  const pixels = picture.toBitmap()
  for (let at = 3; at < pixels.length; at += 4) {
    if (pixels[at] !== 255) return { bytes: picture.toPNG(), type: 'image/png' }
  }
  return { bytes: picture.toJPEG(RENDITION_JPEG_QUALITY), type: 'image/jpeg' }
}
```

- Что делает: уменьшенная копия кодируется в JPEG качества 80; если у неё есть пиксель с альфой меньше 255 — в PNG.
  Тип копии теперь задаёт resizer, а ответ протокола несёт его в `Content-Type`.
- Почему здесь: тикет просит «копию кодировать дешевле, чем PNG (`toJPEG`)», бриф — «PNG, где альфа важна». Проверка по
  пикселям копии, а не по заголовку файла — выбор этого PR (записан в «Итог»).
- Без него: копия оставалась PNG — дороже кодировать в main и больше байтов на плитку.
- Требование: [Что строить](../issues/227-копии-картинок-library-тесты-кэша-и-цена-для-main.md#что-строить)
- Риски и пробелы test-ов: test подменяет картинку (`toBitmap`, `toJPEG`, `toPNG`); формат `toBitmap` документация
  Electron не называет; 4 байта на пиксель с альфой последней — формат N32 Skia (BGRA или RGBA), test его не проверяет.

## 5. Копию получает любая картинка хранилища

Code: `src/main/images/protocol.ts:646-650` · key lines: 649, 650

```ts
    // A copy no wider than the width: of any picture the store serves (an Evidence `.jpeg` too), for a GET (the head of
    // the file); a clip is served as without a width.
    const asked = nativePath.extname(address.name).toLowerCase()
    const type = typesOf(store)[asked] ?? 'application/octet-stream'
    const width = address.width !== null && request.method === 'GET' && type.startsWith('image/') ? address.width : null
```

- Что делает: ширина учитывается для любого типа `image/*`, который отдаёт это хранилище, — у хранилища Evidence это и
  `.jpeg`. Клипы (`video/*`) по-прежнему отдаются как без ширины.
- Почему здесь: тикет называет это место (выбор расширений) и пункт 3.
- Без него: Evidence `.jpeg` отдавался плитке целиком (mutant с прежним условием — красный).
- Требование: [Что строить](../issues/227-копии-картинок-library-тесты-кэша-и-цена-для-main.md#что-строить)
- Риски и пробелы test-ов: на macOS `.jpeg` идёт синхронным путём в main (QuickLook получает только PNG), так что
  большой JPEG по-прежнему держит main на время своей копии.

## 6. Как проверено

- Три test-а пункта 1 — зелёные на коде, каждый красный на своём mutant-е: без вытеснения (`if (true) break`), ключ
  без размера и времени, без сверки device/inode в `readChecked`. Ещё mutant-ы: прежнее условие ширины (красный test
  `.jpeg`), временная папка не удаляется (красные два test-а `thumbnailResizer`).
- Unit- и contract-тесты затронутых модулей (10 файлов, 307 test-ов) — exit 0; `pnpm typecheck` и `pnpm lint` — exit 0.
- gate fast — exit 2: один test вне изменения (`test/contract/getting-started-state.test.ts`) превысил timeout 45 s
  (287 s) под нагрузкой полного прогона; отдельно этот файл — exit 0.
- Время до и после — в «Итог» тикета; время самого `nativeImage` локально не измерено (Node режим Electron).

## Проверить себя

1. Почему QuickLook получает не путь файла в хранилище, а копию байтов во временной папке?
   - Строки: `src/main/images/protocol.ts:266-269`
   - Ответ: QuickLook открывает файл по пути сам, в своём процессе, и идёт по symlink-ам; байты же прочитаны из
     дескриптора, чей device и inode сверены с путём, так что подмена файла после проверки до QuickLook не доходит.
2. Зачем рамка QuickLook считается из заголовка PNG, а не задаётся квадратом 480 × 480?
   - Строки: `src/main/images/protocol.ts:259-262`
   - Ответ: картинка результата получает размер рамки целиком, так что квадратная рамка исказила бы пропорции снимка.
3. Почему копия с прозрачным пикселем остаётся PNG?
   - Строки: `src/main/images/protocol.ts:211-215`
   - Ответ: у JPEG нет альфы — прозрачный пиксель стал бы на плитке чёрным.

## 7. Что нашёл review и что осталось

> VERIFIED: narrow re-review of PR #2749 (worfy-polish/227) after the merge of main (225 back with 229, #2751), head c5eff68ed.
>
> - The merge changed no line of 227's own code. The protocol.ts diff of 227 over its base is the same before and after the merge, except the import of IMAGE_VERSION_PARAM. Every other src file equals main 601f79902.
> - Every `?width=` path goes through renditionResponse (src/main/images/protocol.ts:587-593):
>   - a commit address is always pinned (:657, :666);
>   - a folder file is pinned only with `?v=` (:686);
>   - the async resizer, JPEG and QuickLook paths meet in `make` (:567-581) and set no headers;
>   - errors answer notFound() with no-store, and HEAD gets no width (:650).
> - The main-side rendition cache key is dev+inode+size+mtimeNs (:684), so a stale copy is never served from main.
> - The watchdog label rides AsyncLocalStorage (src/main/perf/watchdog.ts:63-77) over the whole handler (:716), the resize await included.
> - Mutant: forcing pinned=true at :686 turns two 229 tests red (evidence-image-protocol.test.ts:609, :621), so the changed fake resizer still catches a regression.
> - Commands: 5 contract files by name EXIT=0 (140/140); pnpm typecheck EXIT=0.
>
> Noted (low, not blocking): no test reads the Content-Type of a copy served from the main-side cache. A mutant that sets type image/png there survives. The code itself keeps the type in Rendition.
>
> Review depth: medium — narrow, merge delta only
> Review tokens: 81019

Code: `src/main/images/protocol.ts:587-593` · key lines: 587

```ts
const renditionResponse = (rendition: Rendition | null, pinned: boolean): Response =>
  rendition === null
    ? notFound()
    : new Response(new Uint8Array(rendition.bytes), {
        status: 200,
        headers: { ...IMAGE_HEADERS, ...(pinned ? { 'Cache-Control': PICTURE_COPY_CACHE } : {}), 'Content-Type': rendition.type },
      })
```

Code: `src/main/perf/watchdog.ts:63-77` · key lines: 63

```ts
const tasks = new AsyncLocalStorage<string>()

/** Runs `task` under `label`: a block in it, or in anything it awaits or schedules, is written with that label. */
export function runLabelled<R>(label: string, task: () => R): R {
  const frames = running
  if (frames === undefined) return tasks.run(label, task)
  // The synchronous part is a frame of its own: the callback it runs in began without the label (a timer whose
  // function is labelled(), an IPC call Electron makes from native code outside any callback).
  const id = frames.enter(label)
  try {
    return tasks.run(label, task)
  } finally {
    frames.leave(id)
  }
}
```
