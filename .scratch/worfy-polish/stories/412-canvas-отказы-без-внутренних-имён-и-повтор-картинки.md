# Code story — worfy-polish 412: Canvas: отказы без внутренних имён, картинка с Linked machine загружается сама после обрыва

Kind: pr · Epic: worfy-polish · Ticket: 412 · PR: - · Language: ru

## 1. Что было не так

Отказ undo говорил «layout.apply failed: …», Session в Trash стояла под своим id, отказ вернуть картинку называл файл, а картинка с Linked machine после короткого обрыва связи оставалась плашкой.

- Требование: [Что происходит](../issues/412-canvas-отказы-без-внутренних-имён-и-повтор-картинки.md#что-происходит)

## 2. Отказ без имени канала

Code: `src/renderer/canvas/useLayout.ts:111-121` · key lines: 119, 120

```ts
export async function sendLayoutOp(projectId: string, op: LayoutOpInput, screen?: string): Promise<SendAnswer> {
  const readOnly = readOnlyNow()
  if (readOnly !== null) return readOnly
  const result = await invoke('layout.apply', screen === undefined ? { projectId, op } : { projectId, op, screen })
  if (result.ok) {
    acceptLayoutState(result.value)
    return { revision: result.value.revision }
  }
  console.error(`layout.apply ${op.op} failed:`, result.error)
  return readableReason(failureReason('layout.apply', result.error))
}
```

- Что делает: отдаёт причину отказа без «layout.apply failed: » и без «layout.apply: » перед «Mini is unreachable». Консоль получает ответ main целиком.
- Почему здесь: файл назван в ticket-е; через эту функцию идут жесты Canvas и их undo.
- Без него: toast говорит «Undo did not finish: layout.apply failed: …».
- Требование: [Что делаем](../issues/412-canvas-отказы-без-внутренних-имён-и-повтор-картинки.md#что-делаем)
- Риски и пробелы test-ов: отказы `layout.restoreBatch` и `canvasImage.add` идут другими файлами и ещё могут показать имя канала.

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

Code: `src/main/layout/trash.ts:319-326` · key lines: 322, 324

```ts
    if (image?.moved === true) {
      const to = join(imagesDirOf(this.deps.dataDirOf(projectId)), image.file)
      const place = placeOf(to, this.deps.dataDirOf(projectId))
      if (place === 'away') throw new Error(`The images folder leads off this machine, or cannot be checked; the image is not put back`)
      // The person cannot tell one file from another: the start-up sweep (sweepImages) takes away the one no Node shows.
      if (place === 'taken') throw new Error("The picture of this image is in worfy's data folder again; restart worfy, which deletes a picture no Node shows, then restore the image from the Trash")
      back.push({ from: join(dir, image.file), to })
    }
```

- Что делает: отказ не называет файл и говорит, как освободить место: перезапустить worfy.
- Почему здесь: файл назван в ticket-е; при старте `sweepImages` удаляет картинки, которых не показывает ни один Node.
- Без него: человек читает «An image file <id>.png exists again; delete it» и не знает, где этот файл.
- Требование: [Что делаем](../issues/412-canvas-отказы-без-внутренних-имён-и-повтор-картинки.md#что-делаем)
- Риски и пробелы test-ов: файл моложе 10 минут при старте остаётся, тогда нужен ещё один перезапуск. Связка с настоящим перезапуском test-ом не пройдена.

## 5. Картинка загружается снова

Code: `src/renderer/canvas/nodes/ImageNode.tsx:49-61` · key lines: 52, 54, 55, 59

```tsx
  const linked = useLinked()
  // The address a failed load was for, why it failed once main has told, and what the window knew of the link then:
  // a Node whose file changes tries again.
  const [failed, setFailed] = useState<{ src: string; status: ImageStatus; revision: number | undefined } | null>(null)
  // `ok` counts too: main was asked why a moment after the load failed, and the Machine may have been back by then.
  const lostLink = failed !== null && (failed.status === 'unreachable' || failed.status === 'ok')
  if (lostLink && failed.revision !== linked?.revision && linked?.machines.some((each) => each.id === windowMachine() && each.online && each.sharing !== 'no')) setFailed(null)
  const shown = src !== null && failed?.src !== src
  const failure = IMAGE_FAILURE_TEXT[src !== null && failed?.src === src ? failed.status : 'missing']
  const onError = (address: string) => {
    setFailed({ src: address, status: 'missing', revision: linked?.revision })
    void imageFailure(address).then((status) => setFailed((current) => (current?.src === address ? { ...current, status } : current)))
  }
```

- Что делает: запоминает, что окно знало о связи, когда загрузка не удалась. Пришло новое состояние связи, Machine на связи и открыла доступ — плашка снимается, и картинка запрашивается заново.
- Почему здесь: файл назван в ticket-е; короткий обрыв не меняет epoch, поэтому окно само не загружается заново.
- Без него: плашка «the Linked machine is not reachable» остаётся, хотя связь есть.
- Требование: [Что делаем](../issues/412-canvas-отказы-без-внутренних-имён-и-повтор-картинки.md#что-делаем)
- Риски и пробелы test-ов: две настоящие машины не проверялись. Если ответа не было 30 секунд, а состояние связи не менялось, повтора нет.

## 6. Что сознательно не меняли

`ipcTrash.send` в `history.ts`: его отказ идёт только в консоль. Причины «Image too large» и пропавшего файла повтора не вызывают.

- Требование: [Что делаем](../issues/412-canvas-отказы-без-внутренних-имён-и-повтор-картинки.md#что-делаем)

## 7. Как проверено

`node scripts/vitest-electron.mjs --repeats 9` на изменённых файлах, 176 файлов test-ов вокруг, `pnpm typecheck`, `pnpm lint` — exit 0. Без исправления красные 14 test-ов; 15 mutant-ов красные.

- Требование: [Готово, когда](../issues/412-canvas-отказы-без-внутренних-имён-и-повтор-картинки.md#готово-когда)

## Проверить себя

### 1. Почему причина `ok` тоже вызывает новую загрузку картинки?
Ответ: main спрашивают уже после неудачи, и к этому времени связь могла вернуться; тогда main отдаёт картинку, хотя первая загрузка не удалась.
Строки: `src/renderer/canvas/nodes/ImageNode.tsx:53-55`

### 2. Почему битая картинка на Linked machine не запрашивается без конца?
Ответ: новая загрузка идёт только после нового состояния связи, а каждая неудача запоминает то, при котором случилась.
Строки: `src/renderer/canvas/nodes/ImageNode.tsx:55-59`
