# Code story — worfy-polish 394: Заметка на Canvas Linked machine не теряет набранный текст при обрыве связи

Kind: pr · Epic: worfy-polish · Ticket: 394 · PR: - · Language: ru

## 1. Что было не так

Note очищала неотправленный текст до ответа main, а `apply` на Canvas не говорил, что запись отклонена. После обрыва связи поле возвращалось к последнему
сохранённому тексту, и набранное исчезало молча.

- Требование: [Что происходит](../issues/394-заметка-linked-machine-не-теряет-набранное-при-обрыве.md#что-происходит)

## 2. Отказ отличается от успеха

Code: `src/renderer/canvas/nodes/NoteNode.tsx:72-82` · key lines: 79, 80

```tsx
    known.current = [...known.current, value]
    inFlight.current += 1
    void ops
      .apply({ op: 'patchData', id, data: { text: value } })
      .catch((error: unknown) => String(error))
      .then((refusal) => {
        inFlight.current -= 1
        if (typeof refusal === 'string') keepUnsaved(key, { text: last.current, known: [...known.current], reason: refusal })
        else noteSaved(key, value)
        if (inFlight.current === 0) setSettled((count) => count + 1)
      })
```

- Что делает: при отказе сохраняет последний набранный текст, причину и список текстов, которые main может иметь: его собственный и отправленные отсюда.
- Почему здесь: ticket называет `NoteNode.tsx` и просит, чтобы `apply` вернул причину. Любой отказ идёт одним путём.
- Без него: поле снова показало бы старый текст, а набранное пропало бы.
- Требование: [Что делаем](../issues/394-заметка-linked-machine-не-теряет-набранное-при-обрыве.md#что-делаем)
- Риски и пробелы test-ов: две записи одного окна проверены в разном порядке ответов; на настоящей связи — нет.

## 3. Чужой текст не затирается

Code: `src/renderer/canvas/nodes/note-unsaved.ts:151-157` · key lines: 152, 153, 155

```ts
  if (now === note.text) return saved(projectId, nodeId, note)
  if (changedElsewhere(note, now)) return
  keepUnsaved(key, { ...note, known: [now, note.text] })
  const refusal = await applyLayoutOp(projectId, { op: 'patchData', id: nodeId, data: { text: note.text } })
  if (refusal === undefined) return saved(projectId, nodeId, note)
  const left = unsavedNote(key)
  if (left !== undefined) keepUnsaved(key, { ...left, reason: refusal })
```

- Что делает: сравнивает только что прочитанный текст main с известными. Чужой — ничего не пишет; известный или пустой — пишет.
- Почему здесь: ticket требует того же правила, что у `textVersion` в `update_node`. Здесь хранятся сами тексты, а не их hash.
- Без него: повтор после обрыва молча заменил бы правку другого человека или агента.
- Требование: [Что делаем](../issues/394-заметка-linked-machine-не-теряет-набранное-при-обрыве.md#что-делаем)
- Риски и пробелы test-ов: между чтением и записью остаётся один вызов; правка ровно в этот момент будет заменена. Проверка прежнего текста в main — отдельный ticket.

## 4. Когда проверка нужна ещё до первого отказа

Code: `src/renderer/projects/useProjects.ts:218-223` · key lines: 222

```ts
export function followedNow(): boolean {
  const machine = windowMachine()
  if (machine === null) return true
  const info = useLinkedStore.getState().linked?.machines.find((candidate) => candidate.id === machine)
  return info === undefined || (info.online && info.epoch === loadedEpoch && !reloading)
}
```

- Что делает: говорит, следит ли окно за своей машиной сейчас. Если нет, Note не пишет напрямую, а идёт через проверку из шага 3.
- Почему здесь: по `docs/features/link.md` вызовы короткого обрыва ждут связи и выполняются потом, а окно узнаёт о чужих правках только после перезагрузки.
- Без него: вызов, который дождался связи, лёг бы поверх чужой правки.
- Требование: [Что делаем](../issues/394-заметка-linked-machine-не-теряет-набранное-при-обрыве.md#что-делаем)
- Риски и пробелы test-ов: пока worfy не заметил обрыв, машина считается доступной; тогда текст спасает отказ из шага 2.

## 5. Что сознательно не меняли

- Протокол main и `layout.apply` прежние: версия текста не передаётся, и старая сборка на другой машине работает как раньше.
- Одновременная правка при целой связи: побеждает последняя запись.
- Повтор идёт только для Project-а, чей Canvas открыт.

## 6. Как проверено

- `test/unit/note-unsaved.test.tsx` и `test/unit/note-node.test.tsx` с `--repeats 9`: exit 0. 123 файла test-ов Canvas и `useProjects`: exit 0.
- `pnpm typecheck`, `pnpm lint`: exit 0. 41 mutant красный, один выжил: он меняет только первый кадр.
- gate fast не запускался: полный run делает CI. Настоящая вторая машина, окно Electron и Windows не проверялись.

## Проверить себя

### 1. Ответ на запись потерян, но main её выполнил. Почему Note не скажет «Changed elsewhere»?
Ответ: отправленный текст попадает в список известных до ответа, и повтор узнаёт в нём свой.
Строки: `src/renderer/canvas/nodes/NoteNode.tsx:72-82`

### 2. Почему проверка читает Layout заново, а не берёт копию окна?
Ответ: копия окна может быть снята до обрыва, и чужой правки в ней нет.
Строки: `src/renderer/canvas/nodes/note-unsaved.ts:170-181`

### 3. Человек печатает дальше, пока повтор ждёт ответа. Что станет с новым текстом после удачной записи?
Ответ: запись снимается, только если текст в ней тот же, что сохранён; новый остаётся несохранённым и уйдёт со следующим повтором.
Строки: `src/renderer/canvas/nodes/note-unsaved.ts:108-111`
