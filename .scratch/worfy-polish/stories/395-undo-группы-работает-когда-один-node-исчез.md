# Code story — worfy-polish 395: ⌘Z после «Tidy up» возвращает остальные Node-ы, когда один из них исчез

Kind: pr · Epic: worfy-polish · Ticket: 395 · PR: - · Language: ru

## 1. Что было не так

После «Tidy up» один из Node-ов исчезал из Layout. ⌘Z называл его main, main отказывал всей группе, а шаг выбрасывался с записью только в консоль: прежние места остальных терялись.

- Требование: [Что происходит](../issues/395-undo-группы-работает-когда-один-node-исчез.md#что-происходит)

## 2. Группа без исчезнувших Node-ов

Code: `src/renderer/canvas/history.ts:788-802` · key lines: 793, 795, 800

```ts
async function sendMoves(channel: LayoutChannel, op: Extract<LayoutOpInput, { op: 'moveMany' }>): Promise<SendAnswer> {
  let { moves } = op
  let layout = channel.layout()
  let refused: SendAnswer
  for (;;) {
    const left = moves.filter(({ id }) => nodeOf(layout, id) !== undefined)
    if (left.length === 0) return NODES_GONE
    if (refused !== undefined && left.length === moves.length) return refused
    moves = left
    const answer = await channel.send({ ...op, moves })
    if (refusalOf(answer) === undefined) return answer
    refused = answer
    layout = (await channel.mainNow?.())?.layout ?? channel.layout()
  }
}
```

- Что делает: отправляет только те Node-ы, которые есть в Layout. После отказа сверяется с Layout самого main и повторяет без исчезнувших; если все на месте, отдаёт отказ.
- Почему здесь: файл назван в ticket-е, а правило main «Nodes never overlap» ticket просит оставить. Через эту функцию идут и undo, и redo группы.
- Без него: один исчезнувший Node лишает прежнего места всю группу.
- Требование: [Что делаем](../issues/395-undo-группы-работает-когда-один-node-исчез.md#что-делаем)
- Риски и пробелы test-ов: main в test-ах — настоящий `LayoutStore`, но без IPC; окно приложения не запускалось.

## 3. Отказ виден человеку

Code: `src/renderer/canvas/history.ts:223-226` · key lines: 225

```ts
function showRefused(projectId: string, direction: Direction, reason: string): void {
  const what = direction === 'undo' ? 'Undo' : 'Redo'
  showToast({ kind: 'error', key: `undo-refused:${projectId}`, projectId, text: `${what} did not finish: ${reason}`, testId: 'undo-refused' })
}
```

- Что делает: показывает toast с причиной, один на Project.
- Почему здесь: рядом стоит toast пропущенного шага, `historyOf` передаёт в `History` оба.
- Без него: ⌘Z ничего не делает, и человек не знает почему.
- Требование: [Что делаем](../issues/395-undo-группы-работает-когда-один-node-исчез.md#что-делаем)
- Риски и пробелы test-ов: причина — слова main, в ней бывает id Node-а. Вид toast-а на экране не снимался.

## 4. Что сознательно не меняли

- `src/main/layout/store.ts`: main по-прежнему отказывает всей группе.
- Шаг, Node которого изменил или удалил другой экран, выбрасывается целиком, как решено в ADR-0053.

## 5. Как проверено

- `node scripts/vitest-electron.mjs test/unit/history.test.ts --repeats 9` — exit 0; на прежнем коде 9 test-ов красные.
- 180 файлов test-ов Canvas и Layout — exit 0. `pnpm typecheck` — exit 0, `pnpm lint` — exit 0. 10 mutant-ов красные. gate fast не запускался: полный run делает CI.

## Проверить себя

### 1. Почему после отказа группу можно отправить ещё раз?
Ответ: main отказывает группе целиком и ничего не двигает. Повтор идёт только тогда, когда Node-ов стало меньше, поэтому он не бесконечен.
Строки: `src/renderer/canvas/history.ts:793-801`

### 2. Почему шаг не забывает исчезнувший Node?
Ответ: список фильтруется при каждой отправке, а операция шага остаётся полной. Вернувшийся Node следующий redo двигает вместе с остальными.
Строки: `src/renderer/canvas/history.ts:789-793`

### 3. Почему в toast-е «did not finish», а не «refused»?
Ответ: у жеста из нескольких операций отказать может одна часть, остальные к этому времени уже отменены.
Строки: `src/renderer/canvas/history.ts:222-226`
