# Code story — worfy-mobile 27: Уменьшенная картинка Result-а

Kind: pr · Epic: worfy-mobile · Ticket: 27 · PR: - · Language: ru

## 1. Что было не так

`results.file` отдавал картинку только целиком, до 8 MB. Сетка из 60 самых тяжёлых снимков этого репозитория — 26,5 MB по связи с телефоном.

- Требование: [Что строить](../issues/27-уменьшенная-картинка-result-а.md#что-строить)

## 2. Новая часть идёт через очередь

Code: `src/main/results/result-files.ts:137-145` · key lines: 139

```ts
  const small = SMALL_PARTS[part]
  if (small !== undefined) {
    const made = await copies.read(JSON.stringify([projectId, resultId, part]), async () => {
      const result = await deps.result(projectId, resultId)
      const file = result === null ? null : await pictureOf(deps, projectId, result.image, small)
      return file === null ? { status: 'missing' } : smallCopy(file, deps.resize)
    })
    return 'status' in made ? made : pieceOf(made, offset, length)
  }
```

- Что делает: находит картинку той же функцией `pictureOf`, что и целую. Чтение и уменьшение идут по четыре сразу.
- Почему здесь: папка `src/main/results/` названа в Ticket-е; пути и пределы у частей общие.
- Без него: 60 картинок читаются разом, и у последних предел в 2 s проходит в ожидании.
- Требование: [Готово, когда](../issues/27-уменьшенная-картинка-result-а.md#готово-когда)
- Риски и пробелы test-ов: копия не хранится; два запроса, пришедшие с разницей, делают её дважды.

## 3. У каждой картинки свой ответ

Code: `src/main/results/result-files.ts:122-130` · key lines: 126, 128

```ts
  let copy: Awaited<ReturnType<PictureResizer>>
  try {
    copy = await resize(whole.bytes, SMALL_PICTURE_WIDTH)
  } catch {
    return { status: 'no-copy' }
  }
  if (copy === null || copy.bytes.byteLength >= whole.bytes.byteLength) return whole
  if (copy.bytes.byteLength === 0) return { status: 'no-copy' }
  return { bytes: copy.bytes, extension: copy.type === 'image/png' ? '.png' : '.jpg', mtimeMs: whole.mtimeMs }
```

- Что делает: отдаёт копию, сам файл, если копия не нужна или не меньше его, или `no-copy`, если копии нет.
- Почему здесь: Ticket требует верный ответ для узкого снимка и для битого файла.
- Без него: битая картинка в 8 MB уходит на телефон целиком, а показать её нельзя.
- Требование: [Готово, когда](../issues/27-уменьшенная-картинка-result-а.md#готово-когда)
- Риски и пробелы test-ов: битый PNG не шире 600 точек отдаётся как есть: его ширину говорит заголовок, остальное не читается.

## 4. main картинку не декодирует

Code: `src/main/images/protocol.ts:414-422` · key lines: 415, 419

```ts
  const once = async (bytes: Uint8Array, width: number): Promise<Rendition | null> => {
    await parts.ready()
    try {
      return await withinTimeLimit((signal) => parts.offMain(bytes, width, signal))
    } catch (error) {
      if (error instanceof CopyLarger) return null
      throw error
    }
  }
```

- Что делает: ждёт, пока скрытый renderer готов, и отдаёт работу ему с пределом в 2 s. Отказ остаётся отказом, main копию не делает.
- Почему здесь: рядом живёт код копий для плиток окна, `pictureResizerFor`. Файла нет в списке Ticket-а.
- Без него: после запуска worfy скрытый renderer ещё не готов, и первые картинки сетки декодирует main.
- Требование: [Готово, когда](../issues/27-уменьшенная-картинка-result-а.md#готово-когда)
- Риски и пробелы test-ов: Quick Look и скрытый renderer в test-ах подменены; настоящий Electron не запускался.

## 5. Упавший renderer не забирает соседние копии

Code: `src/main/images/protocol.ts:424-434` · key lines: 429, 430

```ts
  let last: Promise<unknown> = Promise.resolve()
  const hidden: PictureResizer = async (bytes, width) => {
    try {
      return await once(bytes, width)
    } catch (error) {
      if (!(error instanceof CopyRendererGone)) throw error
      const again = last.then(() => once(bytes, width))
      last = again.catch(() => undefined)
      return again
    }
  }
```

- Что делает: если renderer исчез, пробует копию ещё раз. Вторые попытки идут по одной, поэтому картинка, которая его роняет, во второй раз роняет только себя.
- Почему здесь: повтор попросило review; здесь видно, что отказ пришёл от исчезнувшего renderer-а, а не от самой картинки.
- Без него: четыре копии делаются сразу, и три целые картинки получают `no-copy` из-за четвёртой.
- Требование: [Готово, когда](../issues/27-уменьшенная-картинка-result-а.md#готово-когда)
- Риски и пробелы test-ов: падение подменено. Другая картинка, которая тоже роняет renderer, может задеть чужую вторую попытку.

## 6. Что сознательно не меняли

- Плитки окна Linked machine по-прежнему берут целый файл: spec говорит «может взять», Ticket этого не просит.
- Плитки своей Machine по-прежнему получают копию от main, когда больше некому.

## 7. Как проверено

- Test-ы новых частей были красными до кода: 13 упавших, в круге 1 review ещё 4. После — 103 зелёных в трёх файлах; новые test-ы с `--repeats 9` — exit 0.
- Сценарий `results-small-pictures` в test-е главного потока, с `WORFY_PERF_BUDGET=full`: p99 4,2 ms, самая долгая задержка 8,3 ms. Без переменной он на Mac пропускается.
- 1184 картинки из `evidence/` уменьшены script-ом скрытого renderer-а в headless Chrome: медиана 21 KB вместо 144 KB.
- 18 mutant-ов за два круга, все красные. Проверка типов и eslint изменённых файлов — exit 0.
- Не запускались: полный `pnpm test`, gate fast, e2e, Windows, телефон.

## Проверить себя

1. Скрытый renderer не запустился вовсе. Что получит телефон на Windows и почему не копию от main?
   - Ответ: `no-copy`. Ожидание заканчивается, renderer отказывает, и отказ доходит до ответа. main не декодирует, чтобы сетка его не держала.
   - Строки: `src/main/images/protocol.ts:414-422`
2. Почему копия, которая больше исходника, не становится ответом `no-copy`?
   - Ответ: картинка цела, и отправить её саму дешевле. `CopyLarger` превращается в `null`, а `null` значит «отдать файл как есть».
   - Строки: `src/main/images/protocol.ts:418-421`, `src/main/results/result-files.ts:128-128`
