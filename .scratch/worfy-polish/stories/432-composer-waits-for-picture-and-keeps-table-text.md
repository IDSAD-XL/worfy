# Code story — worfy-polish 432: Поле сообщения: Send ждёт картинку, таблица вставляется текстом, IME не сохраняет Habit

Kind: pr · Epic: worfy-polish · Ticket: 432 · PR: - · Language: ru

## 1. Что было не так

Return сразу после вставки screenshot-а или текста отправлял сообщение без них, и они появлялись в пустом поле. Return сразу после «Mask» отправлял открытое значение. Ячейки таблицы вставлялись картинкой, «Insert as is» больше 500 значений давал отказ при Send, а Enter из IME сохранял недописанную Habit.

- Требование: [Что происходит и что делаем](../issues/432-composer-waits-for-picture-and-keeps-table-text.md#что-происходит-и-что-делаем)

## 2. Send говорит, чего ждёт

Code: `src/renderer/session/MessageInput.tsx:464-469` · key lines: 467, 468

```tsx
  const send = async () => {
    const message = text
    if (disabled || sending) return
    const wait = files.waitFor()
    if (wait !== undefined) return setError(wait)
    if (message.trim() === '' && files.now().length === 0 && comments === 0) return
```

- Что делает: спрашивает у черновика, есть ли что-то в пути. Если есть, ничего не отправляет, текст не трогает и показывает причину. Проверка стоит до проверки на пустое поле, поэтому причина видна и без текста.
- Почему здесь: файл назван в ticket-е; то же условие стоит в `send` у `SessionNode.tsx`.
- Без него: сообщение уходит без картинки, а она достаётся следующему.
- Требование: [Что происходит и что делаем](../issues/432-composer-waits-for-picture-and-keeps-table-text.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: пока открыто окно выбора файлов, Send тоже ждёт. Вызов main, который никогда не ответит, держал бы Send до перезагрузки окна.

## 3. Причина уходит сама

Code: `src/renderer/session/drafts.ts:727-730` · key lines: 729, 730

```ts
  const [shown, setShown] = useState(text)
  const subscribe = useCallback((listener: () => void) => listen(key, listener), [key])
  const wait = useSyncExternalStore(subscribe, () => waitFor(key))
  if (WAITS.has(problem) && problem !== wait) setProblem(null)
```

- Что делает: поле следит за тем, что в пути у его черновика. Причина ожидания исчезает, как только ждать больше нечего или ждём уже другого.
- Почему здесь: черновик общий для всех полей с одним ключом, и набор `arriving` уже лежал в этом файле.
- Без него: второе поле того же черновика показывало бы «Wait for the images to be read.» и после того, как картинка пришла.
- Требование: [Что происходит и что делаем](../issues/432-composer-waits-for-picture-and-keeps-table-text.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: два поля одного черновика проверены на `MessageInput`, не на плитке focus mode.

## 4. «Mask» тоже держит Send

Code: `src/renderer/session/composer/Masking.tsx:179-192` · key lines: 180, 191

```tsx
      onClick={() => {
        const release = hold()
        void masking
          .maskPiece(value)
          .then((answer) => {
            if ('error' in answer) {
              onError(answer.error)
              return
            }
            onError(null)
            update((current) => maskEverywhere(current, value, answer.placeholder))
          })
          .finally(release)
      }}
```

- Что делает: от нажатия до ответа main черновик ждёт. `finally` отпускает Send и после отказа.
- Почему здесь: это единственное ещё место, где ответ main меняет текст поля, пока человек может нажать Send. Review sheet закрывает окно собой.
- Без него: Enter до ответа отправляет значение, которое человек только что попросил скрыть.
- Требование: [Что происходит и что делаем](../issues/432-composer-waits-for-picture-and-keeps-table-text.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: два «Mask» подряд отдельно не проверены.

## 5. Текст, который только называет файл

Code: `src/renderer/session/attach-files.ts:44-47` · key lines: 44, 45, 46

```ts
function namesOf(text: string, files: readonly File[]): boolean {
  const names = new Set(files.flatMap(({ name }) => [name, name.replace(/\.[^.]+$/, '')]).map(sameName))
  return text.split(/[\r\n]+/).every((line) => line.trim() === '' || [line.trim(), lastPart(line.trim())].some((each) => names.has(sameName(each))))
}
```

- Что делает: отвечает, называет ли каждая строка текста один из файлов clipboard-а: именем, именем без расширения, путём или адресом `file:`. `:` и `/` в имени равны: Finder показывает одно вместо другого.
- Почему здесь: ticket требует, чтобы картинка, скопированная файлом, осталась картинкой.
- Без него: вставка файла из Finder давала бы его имя текстом.
- Требование: [Что происходит и что делаем](../issues/432-composer-waits-for-picture-and-keeps-table-text.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: настоящие clipboard-ы Finder и Explorer не проверялись.

## 6. Одно правило для трёх полей

Code: `src/renderer/session/attach-files.ts:67-73` · key lines: 72

```ts
export function pastedImages(clipboard: DataTransfer): File[] {
  const files = [...clipboard.files]
  const images = files.filter((file) => file.type.startsWith('image/'))
  if (images.length === 0) return []
  const [plain, html] = [clipboard.getData('text/plain'), clipboard.getData('text/html')]
  return namesOf(plain, files) || (html.trim() === '' ? isAddress(plain) : onlyPicture(html)) ? images : []
}
```

- Что делает: отдаёт картинки, которые вставка прикладывает, или ничего, и тогда поле вставляет текст.
- Почему здесь: ticket требует одно правило в одном месте; его зовут поле сообщения и оба поля комментариев.
- Без него: таблица приходит картинкой, которую Masking не проверяет.
- Требование: [Что происходит и что делаем](../issues/432-composer-waits-for-picture-and-keeps-table-text.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: без HTML один адрес считается адресом картинки. Ссылка, скопированная текстом рядом с картинкой и без HTML, уступит картинке: отличить их нечем.

## 7. Отказ при вставке, а не при Send

Code: `src/renderer/session/MaskingSheet.tsx:113-121` · key lines: 115, 116, 117

```tsx
    const asIs = [...new Set(maskedPieces(text).filter((piece) => left(piece.category) && !paste.text.includes(piece.placeholder)).map((piece) => piece.placeholder))]
    const whole = `${around()}\n${text}`
    const count = asIsIn(whole, masking.reveal, asIs).length
    if (asIs.length > 0 && count > MAX_SENT_AS_IS) {
      setRefused(`The message would send ${count} hidden values as they are, and it takes ${MAX_SENT_AS_IS} at most. Insert the paste masked, or cancel, choose Off on the shield and paste again.`)
      setInserting(false)
      return
    }
    masking.keepAsIs(asIs, whole)
```

- Что делает: считает значения, которые сообщение отправит как есть, вместе с уже выбранными, чьи placeholder-ы останутся в поле. Больше предела — вставка остаётся в review sheet с причиной.
- Почему здесь: ticket просит отказ при вставке; место выбрано потому, что только здесь известно, что станет «as is».
- Без него: main отказывает уже после Send словами схемы.
- Требование: [Что происходит и что делаем](../issues/432-composer-waits-for-picture-and-keeps-table-text.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: предел 2000 выбран по замеру `revealIn`; сам `revealIn` не тронут, файл у другого ticket-а.

## 8. Enter принадлежит IME

Code: `src/renderer/session/HabitsChip.tsx:77-79` · key lines: 78

```tsx
  const onKey = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
    event.preventDefault()
```

- Что делает: Enter во время композиции поле не трогает; следующий Enter сохраняет.
- Почему здесь: файл назван в ticket-е. То же условие добавлено ещё в девять файлов с однострочными полями.
- Без него: недописанная Habit уходит в store.
- Требование: [Что происходит и что делаем](../issues/432-composer-waits-for-picture-and-keeps-table-text.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: настоящий IME не запускался, test-ы шлют событие с `isComposing`.

## 9. Что сознательно не меняли

`src/renderer/pr-inbox/SearchBar.tsx` имеет тот же дефект IME, но файл у другого ticket-а. Формы с `onSubmit` и Esc во время композиции не тронуты.

- Требование: [Что происходит и что делаем](../issues/432-composer-waits-for-picture-and-keeps-table-text.md#что-происходит-и-что-делаем)

## 10. Как проверено

`node scripts/vitest-electron.mjs --repeats 9` на 16 изменённых файлах, 87 файлов test-ов вокруг, `pnpm typecheck`, eslint изменённых файлов — exit 0. На исходном `src` красные 34 test-а; 36 mutant-ов красные. После review-а: 4 test-файла с `--repeats 9`, ещё 19 mutant-ов красные.

- Требование: [Готово, когда](../issues/432-composer-waits-for-picture-and-keeps-table-text.md#готово-когда)

## Проверить себя

### 1. Почему ячейки таблицы вставляются текстом, а файл из Finder — картинкой, хотя у обоих есть и картинка, и текст?
Ответ: у файла каждая строка текста — его же имя, она ничего не добавляет. Строки таблицы ни одного файла не называют.
Строки: `src/renderer/session/attach-files.ts:44-47`

### 2. Почему предел считается вместе с `masking.reveal`, а не по одной вставке?
Ответ: main проверяет всё сообщение: две вставки, каждая в пределах, вместе дали бы отказ при Send.
Строки: `src/renderer/session/MaskingSheet.tsx:113-121`
