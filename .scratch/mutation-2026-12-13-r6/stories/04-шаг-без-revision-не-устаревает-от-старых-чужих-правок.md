# Code story — mutation-2026-12-13-r6 04: Шаг без revision не устаревает от старых чужих правок

Kind: pr · Epic: mutation-2026-12-13-r6 · Ticket: 04 · PR: - · Language: ru

## 1. Что было не так

Каждый шаг history Canvas-а несёт метку `Mark` (`src/renderer/canvas/history.ts`). Она помечает шаг устаревшим,
если другой экран изменил его Node-ы. При создании метка вызывает `catchUp` и догоняет чужие правки, которые пришли
раньше ответа main; отличить старые правки от новых она может только по revision Layout-а из ответа. Ответ без
revision `catchUp` пропускает. Mutant M4 убирал этот ранний выход, и test-ы оставались зелёными: канал `mine` в
test-ах всегда отвечает с revision. Код при этом верен: PR добавляет только test.

- Требование: [Что происходит](../issues/04-шаг-без-revision-не-устаревает-от-старых-чужих-правок.md#что-происходит)

## 2. Канал без revision: старая чужая правка не делает шаг устаревшим

Code: `test/unit/history.test.ts:1027-1042` · key lines: 1033, 1038, 1039, 1040

```ts
  it("another screen's change made before the step does not make it out of date when main's answer carries no revision", async () => {
    // A channel that applies the operation as `mine` does but does not tell the revision (SendAnswer undefined).
    const blind: LayoutChannel = {
      send: (op) => {
        sends.push(op)
        store.apply(SCREENS, op, screenId())
        return Promise.resolve(undefined)
      },
      layout: () => here(),
    }
    make('n', 0)
    other({ op: 'move', id: 'n', x: 0, y: 100 })
    expect(await applyRecorded(SCREENS, { op: 'move', id: 'n', x: 0, y: 300 }, blind)).toBeUndefined()
    expect(await steps().undo()).toBe(true)
    expect(place('n')).toEqual({ x: 0, y: 100 })
  })
```

- Что делает: канал `blind` применяет операцию в store с id этого экрана, как `mine`, но отвечает `undefined`.
  Другой экран двигает Node `n` до шага; потом шаг через `blind`; ⌘Z (`undo()`) отвечает `true` и возвращает `n` на
  место чужой правки.
- Почему здесь: Ticket называет блок `history: changes made on another screen` и test-образец «another screen's
  change made before the step does not make it out of date»; новый test стоит сразу после образца.
- Без него: mutant M4 (убран `if (this.revision === undefined) return` в `catchUp`) зелёный — свежий шаг сразу
  устаревал бы от чужой правки, сделанной до него, и ⌘Z отвечал бы `'skipped'`.
- Требование: [Что делаем](../issues/04-шаг-без-revision-не-устаревает-от-старых-чужих-правок.md#что-делаем)
- Риски и пробелы test-ов: проверен только ответ на создание шага; `moved(undefined)` после undo/redo идёт через
  тот же `catchUp`, отдельного test-а на него нет.

## 3. Что сознательно не меняли

Код `src/renderer/canvas/history.ts` и существующие test-ы не менялись. Канал `mine` не трогали: новый канал объявлен
внутри test-а.

## 4. Как проверено

- `node scripts/vitest-electron.mjs test/unit/history.test.ts` без mutant-ов — exit 0, 59 из 59.
- Mutant M4 (убран ранний выход в `catchUp`) — exit 1, падает только новый test.
- Mutant `revisionOf(answer) ?? 0` в `applyRecorded` — exit 1, падает только новый test.
- Mutant `this.revision !== undefined` вместо `=== undefined` в `catchUp` — exit 1, падают новый test и test
  «another screen's change that reaches this one before main's answer to the step still makes it out of date».
- `pnpm typecheck`, `pnpm lint` — exit 0.

## Проверить себя

1. Почему канал в test-е сам применяет операцию в store, а не только отвечает `undefined`?
   - Ответ: undo должен действительно вернуть Node на место чужой правки; без применения Layout не менялся бы, и
     проверка места `n` ничего не доказывала бы.
   - Строки: `test/unit/history.test.ts:1031-1033`
2. Какой ответ ⌘Z был бы с mutant-ом M4 и почему?
   - Ответ: `'skipped'`: без revision `see` не отсекает правку другого экрана, сделанную до шага, а она задела тот же
     Node `n`.
   - Строки: `test/unit/history.test.ts:1038-1040`
