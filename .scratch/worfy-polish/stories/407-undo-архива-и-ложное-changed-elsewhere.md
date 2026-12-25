# Code story — worfy-polish 407: Undo на Canvas не возвращает лишнего и говорит понятно; заметка не пишет ложное «Changed elsewhere»

Kind: pr · Epic: worfy-polish · Ticket: 407 · PR: - · Language: ru

## 1. Что было не так

Undo архива возвращал Browser-ы и той Session, которой уже нет. Отказ undo удаления называл Node его id. Текст Note, который main принял перед самым закрытием окна Linked machine,
при следующем открытии считался несохранённым, если агент успел изменить Note.

- Требование: [Что происходит](../issues/407-undo-архива-и-ложное-changed-elsewhere.md#что-происходит)

## 2. Browser-ы только вернувшихся Session

Code: `src/renderer/canvas/history.ts:480-484` · key lines: 482

```ts
/** What of `back` an undo that made `layout` brings back: the Browsers of the Sessions that are there again. */
function broughtBack({ removed, kept }: BrowsersBack, layout: Layout): BrowsersBack {
  const here = (session: unknown): boolean => layout.nodes.some((node) => node.data.sessionId === session && !isArchived(node))
  return { removed: removed.filter((node) => here(node.data.openedBy)), kept: kept.filter(({ session }) => here(session)) }
}
```

- Что делает: оставляет из Browser-ов шага те, чья Session после undo есть в Layout и не в архиве; то же для Browser-ов, оставленных человеку.
- Почему здесь: ticket называет `history.ts`. Проверка стоит после undo самой Session, когда видно, кто вернулся.
- Без него: на Canvas появлялись бы Browser-ы без своей Session, а Browser человека получал бы `openedBy` исчезнувшей.
- Требование: [Что делаем](../issues/407-undo-архива-и-ложное-changed-elsewhere.md#что-делаем)
- Риски и пробелы test-ов: смотрит на копию Layout в окне, как и остальной undo; настоящий Browser в test-ах не открывается.

## 3. main говорит, что случилось и что делать

Code: `src/main/layout/trash.ts:304-306` · key lines: 305

```ts
    if (this.deps.layout.get(projectId).layout.nodes.some((each) => each.id === node.id)) {
      throw new Error(`Node ${node.id} is on the Canvas again; delete it, then restore this one from the Trash`)
    }
```

- Что делает: отказывает, когда Node с тем же id снова на Canvas, и называет выход. Id остаётся в тексте для журнала.
- Почему здесь: ticket называет эту строку и просит оставить id в журнале; журнал пишет обёртка IPC вместе с текстом ошибки.
- Без него: человек читал бы «remove it before restoring», не зная, что удалять и где взять прежний Node.
- Требование: [Что делаем](../issues/407-undo-архива-и-ложное-changed-elsewhere.md#что-делаем)
- Риски и пробелы test-ов: слова проверены test-ом через настоящие обработчики `trash.put` и `trash.restore`.

## 4. Окно ставит имя вместо id

Code: `src/renderer/canvas/history.ts:928-938` · key lines: 935, 937

```ts
export function trashReason(reason: string, { node, entry, title }: { node?: LayoutNode | undefined; entry?: TrashEntry | undefined; title?: string | null | undefined }): string {
  const kind = node?.kind ?? entry?.kind
  const shown = title ?? entry?.title ?? (node && nodeTitle(node))
  const said = failureReason('trash.put', failureReason('trash.restore', reason))
  const label = kind === undefined ? 'Node' : kindLabel(kind)
  // Without a title: "no such Note", and "this Node" beside words about its Session ("A Session runs on Node <id>").
  const nameAfter = (no: string): string =>
    shown != null ? `${no}${label} “${shown}”` : no !== '' ? `${no}such ${label}` : `this ${/\bSession\b/.test(said) ? 'Node' : label}`
  const ids: unknown[] = [node?.id, node?.data.cardId, entry?.nodeId, entry?.label]
  return said.replace(/(\bno )?(?:\ba )?\b(?:(?:Node|Card)(?: with id)?|entry) (\S+?)(?=[:;]? |$)/gi, (words, no: string | undefined, id: string) => (ids.includes(id) ? nameAfter(no ?? '') : words))
}
```

- Что делает: убирает имя канала и заменяет id Node-а, Card или записи Trash на вид и заголовок; без заголовка — «this Note» или «no such Note».
- Почему здесь: заголовок Session знает окно, а не main, поэтому замена в `history.ts`, рядом с toast-ом шага.
- Без него: toast показывал бы «Node session:3f2a…», и у старого worfy на другой машине тоже.
- Требование: [Что делаем](../issues/407-undo-архива-и-ложное-changed-elsewhere.md#что-делаем)
- Риски и пробелы test-ов: опирается на форму слов main («Node <id>», «Card with id <id>», «entry <label>»); её держит contract test.

## 5. Запись называет себя

Code: `src/renderer/canvas/nodes/note-unsaved.ts:124-131` · key lines: 125, 131

```ts
/** The id of a new write of a note's text; undefined in a window of this Machine, whose write is answered while it is there. */
export const newWrite = (): string | undefined => (windowMachine() === null ? undefined : crypto.randomUUID())

/** What a write puts into the note's data. */
export const textData = (text: string, write: string | undefined): { text: string; textWrite?: string } => (write === undefined ? { text } : { text, textWrite: write })

/** Whether main took the unsaved text: the note still has the id of its write, whatever its text is now. */
export const taken = (note: UnsavedNote, node: LayoutNode | undefined): boolean => note.write !== undefined && node?.data.textWrite === note.write
```

- Что делает: даёт записи из окна Linked machine свой id, который ложится в данные Note вместе с текстом, и узнаёт по нему принятый текст.
- Почему здесь: ticket называет `note-unsaved.ts`. По одному тексту принятую запись от потерянной не отличить: агент мог написать что угодно.
- Без него: оставалась бы пометка при каждой правке агента после закрытия окна.
- Требование: [Что делаем](../issues/407-undo-архива-и-ложное-changed-elsewhere.md#что-делаем)
- Риски и пробелы test-ов: запись с ещё одной Linked machine заменяет id, и вопрос остаётся: лишняя пометка, не потеря.

## 6. Id только у того текста, который отправлен

Code: `src/renderer/canvas/nodes/NoteNode.tsx:67-68` · key lines: 68

```tsx
  /** What was typed last, as the text main is not known to have. */
  const unsavedNow = useCallback((): UnsavedNote => ({ text: last.current, known: [...known.current], write: sent.current?.text === last.current ? sent.current.write : undefined }), [])
```

- Что делает: собирает несохранённый текст; id кладёт, только если последним отправлен ровно этот текст.
- Почему здесь: требование ticket-а не терять настоящий несохранённый текст; здесь текст попадает в хранилище.
- Без него: набранное после отправленного получило бы id принятой записи и пропало бы при следующем открытии.
- Требование: [Что делаем](../issues/407-undo-архива-и-ложное-changed-elsewhere.md#что-делаем)
- Риски и пробелы test-ов: падение worfy внутри паузы 200 ms проверено подменой хранилища, не настоящим процессом.

## 7. Когда пометка снимается

Code: `src/renderer/canvas/nodes/NoteNode.tsx:117-123` · key lines: 117, 120

```tsx
    if (kept !== undefined && (toldSaved(kept, text) || taken(kept, data.node))) {
      // main has it after all, or had it before someone else changed the note: the answer alone was lost. What is typed
      // meanwhile was typed over it, not over their text.
      known.current = [kept.text]
      noteSaved(key, kept.text)
      return
    }
```

- Что делает: забывает текст, который main принял; если человек уже печатает дальше, известным остаётся принятый текст, а не чужой.
- Почему здесь: копия Layout с этим id приходит сюда первой, при открытии окна.
- Без него: «Changed elsewhere» стояло бы до ответа повтора, а продолжение печати могло бы лечь поверх чужой правки.
- Требование: [Что делаем](../issues/407-undo-архива-и-ложное-changed-elsewhere.md#что-делаем)
- Риски и пробелы test-ов: проверено на настоящем Canvas с подставным main, не двумя машинами.

## 8. Что сознательно не меняли

- Окно на своей машине id не пишет: main отвечает ему, пока оно открыто.
- Правило «Changed elsewhere» и кнопка «Keep both» прежние: нет id или он другой — текст остаётся с пометкой.

## 9. Как проверено

- Test-ы Canvas, Layout, Note, Trash и всех, кто подменяет `src/renderer/ipc`, 303 файла: exit 0. Изменённые файлы с `--repeats 9`: exit 0 (`note-unsaved.test.tsx` двумя частями).
- `pnpm typecheck`, `pnpm lint`: exit 0. 33 mutant-а красные.
- gate fast не запускался: полный run делает CI. Две настоящие машины, окно Electron и Windows не проверялись.

## Проверить себя

### 1. Почему нельзя считать текст принятым, если он содержится в нынешнем тексте Note?
Ответ: агент мог переписать Note целиком, а человек мог сократить текст: совпадение слов не говорит, была ли запись. Id ложится одной операцией с текстом и доказывает её.
Строки: `src/renderer/canvas/nodes/note-unsaved.ts:130-131`

### 2. Что будет, если человек печатал дальше, а окно узнало, что прежний текст принят и уже изменён?
Ответ: известным остаётся только принятый текст, поэтому следующая запись поверх чужой правки получит отказ и покажет «Changed elsewhere».
Строки: `src/renderer/canvas/nodes/NoteNode.tsx:117-123`

### 3. Почему id остаётся в словах main, если человек его не видит?
Ответ: main пишет отказ в журнал, а имя вместо id ставит окно: только оно знает заголовок Session.
Строки: `src/renderer/canvas/history.ts:928-938`
