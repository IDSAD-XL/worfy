# Code story — worfy-polish 412: Canvas: отказы без внутренних имён, картинка с Linked machine загружается сама после обрыва

Kind: pr · Epic: worfy-polish · Ticket: 412 · PR: - · Language: ru

## 1. Что было не так

Отказ undo говорил «layout.apply failed: …», Session в Trash стояла под своим id, отказ вернуть картинку называл файл, а картинка с Linked machine после короткого обрыва связи оставалась плашкой.

- Требование: [Что происходит](../issues/412-canvas-отказы-без-внутренних-имён-и-повтор-картинки.md#что-происходит)

## 2. Отказ без имени канала

Code: `src/shared/ipc/channels.ts:203-207` · key lines: 204, 206

```ts
export function shownReason(channel: string, error: string): string {
  const said = failureReason(channel, error)
  const prefix = `${channel}: `
  return (said.startsWith(prefix) ? said.slice(prefix.length) : said).replace(MACHINE_ID, (_id, at: number) => (at === 0 ? 'The Machine' : 'the Machine'))
}
```

- Что делает: отдаёт причину отказа без «layout.apply failed: », без «layout.apply: » перед «Mini is unreachable» и без id Machine. Через неё идут отказы Layout, Trash, архива, вставки картинки и чтения Note.
- Почему здесь: рядом с `failureReason`, который не изменён: по нему link отличает слова handler-а от остальных отказов и маскирует только их.
- Без него: toast говорит «Undo did not finish: layout.apply failed: …».
- Требование: [Что делаем](../issues/412-canvas-отказы-без-внутренних-имён-и-повтор-картинки.md#что-делаем)
- Риски и пробелы test-ов: остальной renderer этой функцией не пользуется, там имя канала ещё возможно.

## 3. Строка Trash без id

Code: `src/renderer/canvas/overlays/TrashPopover.tsx:103-106` · key lines: 104, 105

```tsx
              <span className="w-trash__kind">{kindLabel(entry.kind)}</span>
              <span className="w-trash__title" title={entry.title ?? `${kindLabel(entry.kind)} ${UNTITLED}`}>
                {entry.title ?? UNTITLED}
              </span>
```

- Что делает: вместо id пишет «without a title» после вида Node-а, а в tooltip — вид и эти слова.
- Почему здесь: файл и строка названы в ticket-е.
- Без него: Session в списке стоит под id, и tooltip повторяет id.
- Требование: [Что делаем](../issues/412-canvas-отказы-без-внутренних-имён-и-повтор-картинки.md#что-делаем)
- Риски и пробелы test-ов: запись Trash не хранит заголовок Session, поэтому так названа и Session, у которой на Canvas заголовок был.

## 4. Что делать, когда файл картинки снова на месте

Code: `src/main/layout/trash.ts:319-330` · key lines: 322, 324, 328

```ts
    if (image?.moved === true) {
      const to = join(imagesDirOf(this.deps.dataDirOf(projectId)), image.file)
      const place = placeOf(to, this.deps.dataDirOf(projectId))
      if (place === 'away') throw new Error(`The images folder leads off this machine, or cannot be checked; the image is not put back`)
      const from = join(dir, image.file)
      if (place === 'free') back.push({ from, to })
      // The person cannot tell one file from another: the start-up sweep (sweepImages) takes away the one no Node shows,
      // once it is SWEEP_GRACE_MS old. Without a copy in the entry the file is this image's own, left there by a restore
      // that broke off and could not move it back: it is where it belongs.
      else if (placeOf(from, this.deps.dataDirOf(projectId)) !== 'free')
        throw new Error(`The picture of this image is in worfy's data folder again; restart worfy in ${SWEEP_GRACE_MS / 60_000} minutes or later, which deletes a picture no Node shows, then restore the image from the Trash`)
    }
```

- Что делает: отказ не называет файл и говорит, как освободить место: перезапустить worfy через 10 минут или позже. Если в записи файла нет, файл в папке картинок считается возвращённым.
- Почему здесь: файл назван в ticket-е; при старте `sweepImages` удаляет картинки, которых не показывает ни один Node.
- Без него: человек читает «An image file <id>.png exists again; delete it» и не знает, где этот файл. После оборвавшегося возврата отказ оставлял единственную копию на удаление.
- Требование: [Что делаем](../issues/412-canvas-отказы-без-внутренних-имён-и-повтор-картинки.md#что-делаем)
- Риски и пробелы test-ов: перезапуск до Restore по-прежнему удалит единственную копию. Связка с настоящим перезапуском test-ом не пройдена.

## 5. Картинка загружается снова

Code: `src/renderer/canvas/nodes/ImageNode.tsx:49-64` · key lines: 52, 54, 55, 61, 63

```tsx
  const linked = useLinked()
  // The address a failed load was for, why it failed once main has told, and what the window knew of the link then:
  // a Node whose file changes tries again. `again`: main serves the image by now, so it loads once more.
  const [failed, setFailed] = useState<{ src: string; status: ImageStatus | 'again'; revision: number | undefined } | null>(null)
  // `ok` counts too: the second load may have failed as the link broke off again.
  const lostLink = failed !== null && (failed.status === 'unreachable' || failed.status === 'ok')
  if (lostLink && failed.revision !== linked?.revision && linked?.machines.some((each) => each.id === windowMachine() && each.online && each.sharing !== 'no')) setFailed(null)
  const plate = failed !== null && failed.src === src && failed.status !== 'again' ? failed.status : null
  const shown = src !== null && plate === null
  const failure = IMAGE_FAILURE_TEXT[plate ?? 'missing']
  const onError = (address: string) => {
    // A Linked machine may be back between the failure and the question why; one more load per failure, so a broken image does not go on for ever.
    const once = imagesOfLinkedMachine() && !(failed?.src === address && failed.status === 'again')
    setFailed({ src: address, status: 'missing', revision: linked?.revision })
    void imageFailure(address).then((status) => setFailed((current) => (current?.src === address ? { ...current, status: status === 'ok' && once ? 'again' : status } : current)))
  }
```

- Что делает: запоминает, что окно знало о связи, когда загрузка не удалась. Пришло новое состояние связи, Machine на связи и открыла доступ — плашка снимается, и картинка запрашивается заново. Ответ `ok` сразу после неудачи даёт ещё одну загрузку, один раз.
- Почему здесь: файл назван в ticket-е; короткий обрыв не меняет epoch, поэтому окно само не загружается заново.
- Без него: плашка «the Linked machine is not reachable» остаётся, хотя связь есть.
- Требование: [Что делаем](../issues/412-canvas-отказы-без-внутренних-имён-и-повтор-картинки.md#что-делаем)
- Риски и пробелы test-ов: две настоящие машины не проверялись. Если ответа не было 30 секунд, а состояние связи не менялось, повтора нет.

## 6. Что сознательно не меняли

`ipcTrash.send` в `history.ts`: его отказ идёт только в консоль. Причины «Image too large» и пропавшего файла повтора не вызывают.

- Требование: [Что делаем](../issues/412-canvas-отказы-без-внутренних-имён-и-повтор-картинки.md#что-делаем)

## 7. Как проверено

`node scripts/vitest-electron.mjs --repeats 9` на изменённых файлах, 176 файлов test-ов вокруг, `pnpm typecheck`, `pnpm lint` — exit 0. Без исправления красные 14 test-ов, в раунде 1 ещё 12; mutant-ы красные: 15 и 16.

- Требование: [Готово, когда](../issues/412-canvas-отказы-без-внутренних-имён-и-повтор-картинки.md#готово-когда)

## Проверить себя

### 1. Почему ответ `ok` сразу после неудачи вызывает новую загрузку?
Ответ: main спрашивают уже после неудачи, и к этому времени связь могла вернуться; тогда main отдаёт картинку, хотя первая загрузка не удалась.
Строки: `src/renderer/canvas/nodes/ImageNode.tsx:60-63`

### 2. Почему битая картинка на Linked machine не запрашивается без конца?
Ответ: сразу после неудачи она загружается один раз, дальше только после нового состояния связи: неудача запоминает то, при котором случилась.
Строки: `src/renderer/canvas/nodes/ImageNode.tsx:55-63`
