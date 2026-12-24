# Code story — worfy-polish 393: Card, открытая в двух местах, не стирает данные старой копией

Kind: pr · Epic: worfy-polish · Ticket: 393 · PR: - · Language: ru

## 1. Что было не так

Card на Canvas и та же Card в focus mode, во вкладке Pinned Card или во втором окне — разные живые страницы. `data.set` заменяет всё значение, поэтому
страница, оставшаяся старой, стирала сделанное в другой. И страница удалённой Card успевала записать данные заново, после чего Restore отказывал.

- Требование: [Что происходит](../issues/393-card-открытая-дважды-не-стирает-свои-данные.md#что-происходит)

## 2. Какая копия старая

Code: `src/renderer/canvas/card-bridge.ts:141-159` · key lines: 143, 148, 152

```ts
      case 'data.get': {
        const value = await backend.dataGet(frame.cardId)
        held.set(frame.window, writesOf(frame.cardId))
        return okResponse(requestId, value)
      }
      case 'data.set': {
        const save = { cardId: frame.cardId, window: frame.window }
        saving.add(save)
        options.onMaybeStale?.()
        try {
          const { changed } = await backend.dataSet(frame.cardId, request.args.value)
          if (changed) written(frame.cardId)
        } finally {
          saving.delete(save)
        }
        held.set(frame.window, writesOf(frame.cardId))
        options.onMaybeStale?.()
        return okResponse(requestId, null)
      }
```

- Что делает: считает записи Card и запоминает за каждой страницей, на какой записи она читала или писала. Запись без ответа тоже учтена, в `saving`.
- Почему здесь: файл назван в ticket-е, через него идут все чтения и записи страниц этого окна. Счёт берётся, когда пришёл ответ main: ответы приходят в порядке работы main.
- Без него: окно не знает, что другая копия записала новее, и старая страница пишет своё значение поверх.
- Требование: [Что делаем](../issues/393-card-открытая-дважды-не-стирает-свои-данные.md#что-делаем)
- Риски и пробелы test-ов: порядок ответов и событий настоящего IPC и link не проверен, в test-ах main подставлен.

## 3. Когда копия загружается заново

Code: `src/renderer/canvas/card-copies.ts:55-61` · key lines: 57, 58, 59, 60

```ts
/** Whether the person has come to the copy between two looks at it. */
function came(before: Seen, now: Seen, staleness: Staleness): boolean {
  if (now.visible && !before.visible) return true
  if (now.pointer && !before.pointer && (!before.focus || !before.windowFocused || staleness === 'elsewhere')) return true
  if (now.focus && !before.focus && !before.pointer) return true
  return (now.pointer || now.focus) && now.windowFocused && !before.windowFocused
}
```

- Что делает: сравнивает два взгляда на старую копию и отвечает, пришёл ли к ней человек: она стала видимой, на неё пришёл указатель или фокус, или окно получило фокус, а человек уже на ней. Указатель при фокусе внутри считается, если окно было без фокуса или данные новее пришли из другого окна.
- Почему здесь: ticket просит загрузить копию прежде, чем человек снова работает в ней, и не трогать ту, где он сейчас. Только что устаревшая копия лишь запоминается, сравнивать её ещё не с чем. Правило про фокус внутри — решение review.
- Без него: либо старая копия стирает данные, либо две копии с таймером перезагружают друг друга по кругу.
- Требование: [Что делаем](../issues/393-card-открытая-дважды-не-стирает-свои-данные.md#что-делаем)
- Риски и пробелы test-ов: указатель, фокус и видимость в jsdom подставлены; в настоящем окне не проверено.

## 4. Второе окно и новый iframe

Code: `src/renderer/canvas/overlays/CardBridge.tsx:143-153` · key lines: 147, 148, 152

```ts
    const copies = watchCardCopies({
      copies: cardFrames,
      staleness: (copy) => current.staleness(copy),
      reload: (copy) => {
        current.retire(copy.window)
        reloadCardFrame(copy.element)
      },
    })
    const unsubscribe = subscribe('cardApi.dataChanged', ({ projectId: changedIn, cardId, screen }) => {
      if (changedIn === projectId && screen !== screenId()) current.dataWrittenElsewhere(cardId)
    })
```

- Что делает: перед заменой iframe перестаёт принимать сообщения старой страницы. Запись из другого окна узнаёт из события main, свою пропускает.
- Почему здесь: файла в списке ticket-а нет. Он знает iframe-ы и подписан на окно, а `card-bridge.ts` по замыслу не трогает DOM.
- Без него: запись из второго окна не замечалась бы, а старая страница успевала бы записать своё значение до замены.
- Требование: [Что делаем](../issues/393-card-открытая-дважды-не-стирает-свои-данные.md#что-делаем)
- Риски и пробелы test-ов: worfy на другой Machine старой версии события не шлёт, там всё как раньше.

## 5. Событие о записи

Code: `src/main/ipc/card-api.ts:100-104` · key lines: 101, 102

```ts
  defineHandler(cardApiDataSet, ({ projectId, cardId, value, screen }) => {
    const { bytes, changed } = cardDataStore().set(projectId, cardId, value)
    if (changed) toEveryWindow((client) => emit(client, cardApiDataChanged, { projectId, cardId, screen: screen ?? null }))
    return { bytes, changed }
  }),
```

- Что делает: после записи, которая изменила данные, говорит всем окнам, какая Card записана и каким окном, без самого значения.
- Почему здесь: ticket называет второе окно, а записи всех окон проходят через этот обработчик. Id окна едет в данных вызова, как у `layout.apply`: несколько окон другой Machine делят одно соединение.
- Без него: окно знало бы только о своих копиях.
- Требование: [Что делаем](../issues/393-card-открытая-дважды-не-стирает-свои-данные.md#что-делаем)
- Риски и пробелы test-ов: два настоящих окна не открывались.

## 6. Card, папки которой уже нет

Code: `src/main/cards/data.ts:29-37` · key lines: 36

```ts
export function cardThere(
  dataDir: string,
  cardId: string,
  links: RemoteLinkSyncOptions = { paths: nativePath },
  there = (path: string): boolean => lstatSync(path, { throwIfNoEntry: false }) !== undefined,
): boolean {
  const cards = links.paths.join(dataDir, CARDS_DIR)
  return !leadsToRemoteSync(cards, [dataDir], links) && there(links.paths.join(cards, cardId))
}
```

- Что делает: проверяет, на месте ли папка Card; `set` без неё отказывает до записи. Ссылка на сетевую папку Windows не открывается.
- Почему здесь: файл назван в ticket-е; второй пункт просит отказ, который ничего не создаёт.
- Без него: `card-data/<id>.json` появляется снова, и Restore отказывает.
- Требование: [Что делаем](../issues/393-card-открытая-дважды-не-стирает-свои-данные.md#что-делаем)
- Риски и пробелы test-ов: правила Windows проверены подстановкой `path.win32` и ссылок.

## 7. Что сознательно не меняли

- `window.worfy`: страница ничего не узнаёт о других копиях.
- Две копии, которые обе пишут сами, затирают запись друг друга: `data.set` заменяет значение целиком.
- Набранный и не сохранённый текст старой копии при загрузке теряется.

## 8. Как проверено

- `node scripts/vitest-electron.mjs` на 100 файлах test-ов вокруг Cards, Canvas, focus mode, корзины и Project panel — exit 0; пять изменённых файлов с `--repeats 9` — exit 0.
- `pnpm typecheck` — exit 0, `pnpm lint` — exit 0. 28 mutant-ов и ещё 33 после review красные, среди них «не загружать заново» и «не проверять папку», то есть прежнее поведение.
- gate fast и Electron не запускались: полный run делает CI.

## Проверить себя

### 1. Почему только что устаревшая копия не загружается сразу?
Ответ: человек может быть в ней, и он потерял бы набранное. А две копии с таймером перезагружали бы друг друга без конца.
Строки: `src/renderer/canvas/card-copies.ts:85-88`

### 2. Зачем считать запись, на которую main ещё не ответил?
Ответ: на медленной связи человек успевает выйти из focus mode и начать работу в старой копии раньше ответа.
Строки: `src/renderer/canvas/card-bridge.ts:146-154`

### 3. Что было бы, если не отключить старую страницу до замены iframe?
Ответ: React меняет iframe не сразу. Таймер старой страницы успел бы записать старое значение, и новая страница прочла бы его.
Строки: `src/renderer/canvas/overlays/CardBridge.tsx:146-149`
