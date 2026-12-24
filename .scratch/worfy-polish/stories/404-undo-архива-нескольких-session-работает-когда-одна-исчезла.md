# Code story — worfy-polish 404: Undo архива нескольких Session работает, когда одной из них уже нет

Kind: pr · Epic: worfy-polish · Ticket: 404 · PR: - · Language: ru

## 1. Что было не так

Несколько Session вернули из архива вместе, потом одна исчезла. ⇧⌘Z получал отказ main целиком, ⌘Z останавливался на полпути, шаг выбрасывался, а toast называл Node его id. Тикет 395 исправил это только для `moveMany`.

- Требование: [Что происходит](../issues/404-undo-архива-нескольких-session-работает-когда-одна-исчезла.md#что-происходит)

## 2. Одна отправка для всех шагов

Code: `src/renderer/canvas/history.ts:830-843` · key lines: 832, 837, 840

```ts
async function sendLeft(channel: LayoutChannel, op: LayoutOpInput): Promise<SendAnswer> {
  let layout = channel.layout()
  let left = leftOf(op, layout)
  while (left !== undefined) {
    const answer = await channel.send(left)
    const refusal = refusalOf(answer)
    if (refusal === undefined) return answer
    layout = (await channel.mainNow?.())?.layout ?? channel.layout()
    const sent = left
    left = leftOf(sent, layout)
    if (left !== undefined && footprintOf(left).size === footprintOf(sent).size) return named(refusal, sent, layout, channel)
  }
  return NODES_GONE
}
```

- Что делает: отправляет операцию без Node-ов, которых в Layout нет. После отказа сверяется с Layout main: если Node-ов стало меньше, повторяет, иначе отдаёт причину с названиями вместо id.
- Почему здесь: файл назван в ticket-е; это обобщённая `sendMoves` тикета 395, на который ticket ссылается.
- Без него: одна исчезнувшая Session отменяет undo и redo всех остальных.
- Требование: [Что делаем](../issues/404-undo-архива-нескольких-session-работает-когда-одна-исчезла.md#что-делаем)
- Риски и пробелы test-ов: main в test-ах — настоящий `LayoutStore` без IPC; окно приложения не запускалось. Удаление в Trash идёт своим каналом, его отказ по-прежнему содержит id.

## 3. Жест из нескольких операций

Code: `src/renderer/canvas/history.ts:691-703` · key lines: 699, 702

```ts
function combine(steps: readonly HistoryStep[]): HistoryStep {
  const each = async (list: readonly HistoryStep[], direction: 'undo' | 'redo'): Promise<string | undefined> => {
    let first: string | undefined
    let gone = 0
    // Every part runs, even after one was refused; the first refusal is the step's answer. A part
    // whose Nodes are gone is left out, unless they all are.
    for (const step of list) {
      const error = await step[direction]()
      if (error === NODES_GONE) gone += 1
      else first ??= error
    }
    return first ?? (gone === list.length ? NODES_GONE : undefined)
  }
```

- Что делает: часть жеста, чьи Node-ы исчезли, не считается отказом. Отказ — только когда исчезли Node-ы всех частей.
- Почему здесь: «Restore all» отправляет по одной `restore` на Session, и правки одной операции для него мало.
- Без него: в окне undo и redo восстановления нескольких Session по-прежнему теряли бы шаг.
- Требование: [Что делаем](../issues/404-undo-архива-нескольких-session-работает-когда-одна-исчезла.md#что-делаем)
- Риски и пробелы test-ов: правило действует на любой жест, не только на архив: шаг из нескольких `move` с одним исчезнувшим Node-ом теперь тоже выполняется.

## 4. Что сознательно не меняли

- `src/main/layout/store.ts`: main по-прежнему отказывает всей операции.
- Undo archive, все Session которого уже вернули из архива, как и раньше, ничего не отправляет и считается выполненным.

## 5. Как проверено

- `node scripts/vitest-electron.mjs test/unit/history.test.ts test/unit/screen-channel.test.tsx --repeats 9` — exit 0; на прежнем коде 13 test-ов `history.test.ts` красные.
- 344 файла test-ов Canvas, Layout и Session — exit 0. `pnpm typecheck` — exit 0, `pnpm lint` — exit 0. 15 mutant-ов красные. gate fast не запускался: полный run делает CI.

## Проверить себя

### 1. Почему повторная отправка не бесконечна?
Ответ: повтор идёт только тогда, когда Node-ов стало меньше, чем было отправлено; при том же числе возвращается отказ, а без Node-ов цикл заканчивается.
Строки: `src/renderer/canvas/history.ts:833-842`

### 2. Когда жест из нескольких частей всё же выбрасывается?
Ответ: когда main отказал части по другой причине или когда исчезли Node-ы всех частей.
Строки: `src/renderer/canvas/history.ts:697-702`
