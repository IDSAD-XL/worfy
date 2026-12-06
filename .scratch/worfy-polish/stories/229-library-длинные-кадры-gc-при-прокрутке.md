# Code story — worfy-polish 229: Library: длинные кадры при прокрутке — пауза сборщика мусора, а не отрисовка

Kind: pr · Epic: worfy-polish · Ticket: 229 · PR: - · Language: ru

## 1. Что было не так

После 225 часть `library` в `test/e2e/frame-budget.spec.ts` краснеет на push run-ах `main`: отдельные кадры 220–833 ms
при бюджете 200 ms. По CPU-профилям это паузы сборщика мусора renderer-а. Плитка Library снимает картинку вдали от
видимой области и ставит снова при возврате. Каждый ответ протокола картинок шёл с `no-store`, поэтому каждая новая
установка — новый запрос, новое декодирование копии и мусор от старой. Вторая причина — холодное уменьшение картинки
занимало main, а журнал watchdog-а писал его как `unknown`.

- Требование: [Что происходит](../issues/229-library-длинные-кадры-gc-при-прокрутке.md#что-происходит)

## 2. Копия с закреплённым адресом кэшируется окном

Code: `src/main/images/protocol.ts:505-511` · key lines: 505, 510

```ts
const renditionResponse = (rendition: Rendition | null, pinned: boolean): Response =>
  rendition === null
    ? notFound()
    : new Response(new Uint8Array(rendition.bytes), {
        status: 200,
        headers: { ...IMAGE_HEADERS, ...(pinned ? { 'Cache-Control': PICTURE_COPY_CACHE } : {}), 'Content-Type': rendition.type },
      })
```

- Что делает: ответ копии `?width=` получает `Cache-Control: private, max-age=3600` только с флагом `pinned`. Остальные
  заголовки (CSP, `nosniff`) те же. 404 и любой другой ответ остаются `no-store`.
- Почему здесь: ticket называет `renditionResponse` в разделе файлов: через неё идут все копии `?width=`. Chromium не
  берёт из своего кэша в памяти ответ с `no-store`, даже в том же документе: это сказано в «Что происходит» ticket-а.
- Без него: каждая повторная установка картинки плитки — новый запрос и новое декодирование копии ~400 KB.
- Требование: [Что строить, пункт 1](../issues/229-library-длинные-кадры-gc-при-прокрутке.md#что-строить)
- Риски и пробелы test-ов: contract test проверяет заголовок. Возьмёт ли Chromium копию из кэша на деле и уйдут ли паузы
  сборщика, test-ы не проверяют. Это покажет только e2e на CI.

## 3. Файл из папки закреплён только версией

Code: `src/main/images/protocol.ts:596-604` · key lines: 601, 603

```ts
      try {
        named = await (options.lstat ?? lstat)(file, { bigint: true })
      } catch {
        return notFound()
      }
      const key = `${named.dev}\0${named.ino}\0${named.size ?? ''}\0${named.mtimeNs ?? ''}\0${width}`
      // Kept by the window only at the version of the file (`?v=`): the name alone does not pin its bytes.
      return renditionResponse(await copies.make(key, width, type, () => readChecked(file, named, store.limit, options)), address.version !== null)
    }
```

- Что делает: копия файла с диска кэшируется окном, только если адрес несёт `?v=`. Копия из commit-а (ветка выше в
  том же обработчике) передаёт `true`: commit сам закрепляет байты. Если store читает папку при любом commit-е, запрос
  попадает сюда, и без `?v=` ответ остаётся `no-store`.
- Почему здесь: ticket требует, чтобы устаревшая копия не показывалась. Имя файла из папки байты не закрепляет: файл
  можно записать заново под тем же именем.
- Без него: снимок, переснятый под тем же именем, показывался бы до часа старой копией.
- Требование: [Что строить, пункт 1](../issues/229-library-длинные-кадры-gc-при-прокрутке.md#что-строить)
- Риски и пробелы test-ов: main не сверяет `?v=` с файлом; это обещание окна. Значение должно меняться при перезаписи
  файла (шаг 4).

## 4. Окно ставит версию — время файла

Code: `src/renderer/project-panel/ResultPicture.tsx:74-79` · key lines: 74, 77, 79

```tsx
  const version = image.commit === null ? Date.parse(result.at) : null
  return (
    <picture className="w-results__picture" data-testid="result-picture">
      {dark === null ? null : <source media={DARK_THEME} srcSet={pictureAtWidth(dark, TILE_PICTURE_WIDTH, version)} />}
      {/* Decoded off the main thread, so a scroll past large screenshots does not wait for them (worfy-polish ticket 225). */}
      <img className="w-results__image" src={pictureAtWidth(src, TILE_PICTURE_WIDTH, version)} alt="" decoding="async" loading="lazy" onError={() => setBroken(true)} />
```

- Что делает: у Result-а из папки (`commit` — null) в адрес копии идёт `?v=<время Result-а в ms>`. Для Evidence из папки
  это время файла на диске, у снимка в двух темах — более позднее из двух (`src/shared/results/rules.ts`). У Result-а
  из commit-а версии нет: адрес уже несёт commit.
- Почему здесь: ticket называет `ResultPicture.tsx` в разделе файлов; плитки Library, Results и In work рисуют картинку
  через него.
- Без него: в e2e Project без git, Evidence читается из папки, и без `?v=` копия не кэшировалась бы вовсе.
- Требование: [Что строить, пункт 1](../issues/229-library-длинные-кадры-gc-при-прокрутке.md#что-строить)
- Риски и пробелы test-ов: файл, переписанный со старым временем изменения (`cp -p`), получит тот же адрес. Время
  Result-а меняется, только когда список Result-ов прочитан заново; для перезаписи снимка это делает шаг 5.

## 5. Перезаписанный файл из папки — событие списка Result-ов

Code: `src/main/results/sources.ts:391-401` · key lines: 394, 397, 398

```ts
  private async filesMoved(projectId: string): Promise<boolean> {
    const kept = this.folderFiles.get(projectId)
    if (kept === undefined || kept.size === 0) return false
    const now = await Promise.all([...kept.keys()].map(async (real) => [real, (await lstat(real).catch(() => null))?.mtimeMs ?? -1] as const))
    let moved = false
    for (const [real, mtimeMs] of now) {
      if (kept.get(real) === mtimeMs) continue
      kept.set(real, mtimeMs)
      moved = true
    }
    return moved
```

- Что делает: чтение из папки запоминает реальный путь и время каждого файла, от которого взяло время. Опрос папок
  тем (раз в 2 s, пока список кто-то смотрит) делает `lstat` этих путей; другое время или пропавший файл — событие, и
  список читается заново. Новое время запоминается сразу: одна перемена — одно событие.
- Почему здесь: review раунда 1 показал, что watch Tickets не видит `evidence/` (`src/main/workflow/watch.ts`,
  `ticketsIgnored`), а прототипы этот модуль уже опрашивает тем же таймером.
- Без него: снимок, переснятый под тем же именем без правки Ticket-а, оставлял плитке старый адрес `?v=`, и окно до
  часа показывало старую копию из кэша.
- Требование: [Что строить, пункт 1](../issues/229-library-длинные-кадры-gc-при-прокрутке.md#что-строить)
- Риски и пробелы test-ов: новый файл, которого не было при чтении, этот опрос не замечает (как и до PR: плитки у него
  нет). Цена — `lstat` каждого файла Evidence из папки раз в 2 s в main; в e2e это около 300 файлов, не замерено.

## 6. Метка протокола в watchdog-е main

Code: `src/main/images/protocol.ts:631-634` · key lines: 633

```ts
export function installImageProtocol(locate: ImageStoreLocator): void {
  // Labelled for the watchdog of the main thread: a cold resize of a large picture is a block of `protocol:images`.
  protocol.handle(IMAGE_SCHEME, labelled(IMAGE_PROTOCOL_LABEL, createImageHandler(locate, {}, appLinkedImageSource)))
}
```

- Что делает: каждый запрос протокола идёт под меткой `protocol:images`. AsyncLocalStorage watchdog-а несёт её через
  `await`, до синхронного уменьшения картинки.
- Почему здесь: ticket просит метку обработчика в watchdog-е main; обработчик регистрируется только здесь.
- Без него: блок в 290–330 ms от холодного уменьшения картинки читается в журнале как `unknown`.
- Требование: [Что строить, пункт 3](../issues/229-library-длинные-кадры-gc-при-прокрутке.md#что-строить)
- Риски и пробелы test-ов: само уменьшение по-прежнему синхронное в main; перенос его из main — ticket 227.

## 7. Что сознательно не меняли

- Логика `KEEP_MARGIN` в `src/renderer/results/Library.tsx`: e2e проверяет, что картинка остаётся при короткой прокрутке
  назад (`data-frames-kept`). Кэш окна решает повторную установку без изменения этой логики.
- `test/e2e/`, бюджет кадров и timeout-ы.

## 8. Как проверено

- До правки: 8 новых и изменённых test-ов красные в трёх файлах — exit 1. Раунд 2: test перезаписи снимка в
  `test/contract/results-list.test.ts` красный до правки `sources.ts` — exit 1.
- `node scripts/vitest-electron.mjs` по 15 test-файлам затронутых модулей — exit 0, 446 test-ов.
- `pnpm typecheck` — exit 0, `pnpm lint` — exit 0, gate fast — exit 0, `[gate] green (fast)`.
- Mutant-ы, все красные: копия с диска закреплена всегда; копия из commit-а не закреплена; повторный ответ копии
  из commit-а без кэша; обработчик без метки; плитка без версии; опрос без `filesMoved`; чтение из папки не запоминает
  файлы.

## Проверить себя

1. Почему копия файла с диска без `?v=` остаётся `no-store`, хотя main и так узнаёт файл по device, inode, размеру и
   времени?
   Ответ: ключ main защищает только его собственный кэш копий; окно, взявшее ответ из своего кэша, main не спрашивает,
   и только новый адрес заставит его спросить.
   Строки: `src/main/images/protocol.ts:601-603`
2. Что закрепляет байты у Result-а из commit-а, и почему окно не ставит ему `?v=`?
   Ответ: commit в адресе; файл другого commit-а — другой адрес.
   Строки: `src/renderer/project-panel/ResultPicture.tsx:74`
3. Почему метка доходит до уменьшения картинки, которое идёт после `await`?
   Ответ: `labelled` запускает обработчик в AsyncLocalStorage watchdog-а, и метка следует за задачей через `await`.
   Строки: `src/main/images/protocol.ts:633`
