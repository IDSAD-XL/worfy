# Code story — worfy-polish 617: Подписи на схемах Guide не выходят за рамку своего блока

Kind: pr · Epic: worfy-polish · Ticket: 617 · PR: - · Language: ru

## 1. Что было не так

Все обычные блоки схем были одной ширины, 160 единиц, а заголовок блока не переносится. По замеру в headless Chrome на 102 схемах 11 текстов из 2689 кончались правее своего блока, дальше всех — «Установленный plugin» в Harness, на 13,3 единицы.

- Требование: [Что делаем](../issues/617-подписи-на-схемах-guide-в-рамке.md#что-делаем)

## 2. Обычный блок может задать свою ширину

Code: `src/renderer/guide/scene/model.ts:156-159` · key lines: 157, 158

```ts
export function boxOf(block: SceneBlock): Box {
  const height = { node: NODE_HEIGHT, tab: TAB_HEIGHT, chip: CHIP_HEIGHT }[block.shape ?? 'node']
  return { x: block.x, y: block.y, width: block.width ?? NODE_WIDTH, height }
}
```

- Что делает: ширина берётся из описания блока у любой формы, без неё — 160. Раньше обычный блок свою ширину не читал.
- Почему здесь: ticket называет `src/renderer/guide/`. По `boxOf` ставятся концы стрелок и проверяются наезды подписей, поэтому они сами следуют за новой шириной.
- Без него: ширина в описании схемы не действовала бы, стрелка упиралась бы не в край широкого блока.
- Требование: [Что делаем](../issues/617-подписи-на-схемах-guide-в-рамке.md#что-делаем)
- Риски и пробелы test-ов: ширина одна на оба языка, поэтому английский «Installed plugin» стоит в блоке с запасом.

## 3. Блок рисуется этой ширины

Code: `src/renderer/guide/scene/LivingScene.tsx:75-81` · key lines: 76, 79, 80

```tsx
function NodeShape({ title, note, width }: { title: string; note: string; width: number }) {
  const lines = noteLines(note, width)
  return (
    <>
      <rect className="w-guide-scene__node" width={width} height={NODE_HEIGHT} rx="8" />
      <path className="w-guide-scene__header" d={`M 0 8 a 8 8 0 0 1 8 -8 h ${width - 16} a 8 8 0 0 1 8 8 v ${HEADER_HEIGHT - 8} h ${-width} z`} />
      <line className="w-guide-scene__rule" x1="0" y1={HEADER_HEIGHT} x2={width} y2={HEADER_HEIGHT} />
```

- Что делает: рамка, шапка и линия под ней берут ширину блока; перенос подписи считается от неё же.
- Почему здесь: здесь рисуется обычный блок; ticket называет папку.
- Без него: стрелки шли бы к широкому блоку, а нарисован он был бы шириной 160.
- Требование: [Что делаем](../issues/617-подписи-на-схемах-guide-в-рамке.md#что-делаем)
- Риски и пробелы test-ов: в широких блоках четыре подписи встали в одну строку вместо двух.

## 4. Строка шага агента и карточка над ней

Code: `src/renderer/guide/topics/workflow/spec.ts:35-39` · key lines: 36, 39

```ts
    // The open Ticket's card is as wide as the bound agent's line under it.
    { id: 'ticketReady', x: 436, y: 168, group: 'workflow', width: 180 },
    // Right under the open Ticket's card, as parts of it: the bound agent's line (computed from its events, stored
    // nowhere) and the Changes button, whose view reads git and keeps nothing.
    { id: 'agentLine', x: 436, y: 232, group: 'agents', shape: 'chip', width: 180 },
```

- Что делает: «Running pnpm test · 12 s» помещается в плашку, карточка Ticket 02 той же ширины.
- Почему здесь: пункт 2 ticket-а называет эту подпись. Карточка расширена, чтобы правые края совпадали.
- Без него: подпись выходила за плашку на 9,5 единицы на обоих языках.
- Требование: [Что делаем](../issues/617-подписи-на-схемах-guide-в-рамке.md#что-делаем)
- Риски и пробелы test-ов: равенство двух ширин test не держит.

## 5. Драйвер Claude Code растёт только влево

Code: `src/renderer/guide/topics/vendors/spec.ts:76-77` · key lines: 77

```ts
    // Wider to the left alone: the label of the Edge to the Codex driver stands right of it.
    { id: 'claudeDriver', x: 390, y: 170, group: 'machine', width: 178 },
```

- Что делает: правый край остаётся на месте, левый уходит на 18 единиц; конец стрелки сверху сдвинут на 9, и она осталась прямой.
- Почему здесь: пункт 1 ticket-а называет эту подпись. При росте в обе стороны test наездов показал подпись соседней стрелки поверх блока.
- Без него: «Драйвер Claude Code» выходил за блок на 8,7 единицы.
- Требование: [Что делаем](../issues/617-подписи-на-схемах-guide-в-рамке.md#что-делаем)
- Риски и пробелы test-ов: прямизну стрелки test не держит, она видна на картинках.

## 6. Test без браузера

Code: `test/unit/guide-autopilot.test.tsx:141-154` · key lines: 148, 149, 151

```tsx
  it.each(diagrams)('%s: no title or note runs past the right side of its block', (_diagram, spec, labels) => {
    const past = spec.blocks.flatMap((block) => {
      const shape = block.shape ?? 'node'
      const { width } = boxOf(block)
      const title = labels[block.id]!
      const lines = shape === 'node' ? noteLines(labels[`${block.id}Note`] ?? '', width) : []
      const ends: [string, number][] = [
        [title, TITLES[shape].left + textWidth(title, TITLES[shape].size)],
        ...lines.map((line): [string, number] => [line, NOTE_LEFT + NOTE_WEIGHT * textWidth(line, lines.length === 1 ? 11 : 10.5)]),
      ]
      return ends.filter(([, end]) => end > width).map(([text, end]) => `${block.id}: "${text}" ends at ${Math.round(end)} of ${width}`)
    })
    expect(past).toEqual([])
  })
```

- Что делает: для каждой схемы каждого Topic-а складывает ширины символов и называет текст, который кончается за блоком.
- Почему здесь: в этом файле уже собраны схемы всех Topic-ов на обоих языках.
- Без него: следующий длинный заголовок снова заметил бы только человек.
- Требование: [Готово, когда](../issues/617-подписи-на-схемах-guide-в-рамке.md#готово-когда)
- Риски и пробелы test-ов: отступы и размеры шрифта повторены в test-е числами; если их изменят в `LivingScene.tsx` или `guide.css`, test этого не узнает. Ширины символов сняты с системного шрифта macOS.

## 7. Как проверено

- Замер в headless Chrome: до правки за край выходили 11 текстов, после — 0; то же при колонке 420 px и плотности экрана 2, а с Arial после правки тоже 0.
- На коде без правки красными были 16 test-ов, после неё `node scripts/vitest-electron.mjs` с 24 файлами — exit 0.
- Картинки Vendors и Workflow просмотрены в обеих темах.

- Требование: [Готово, когда](../issues/617-подписи-на-схемах-guide-в-рамке.md#готово-когда)

## Проверить себя

1. Почему test складывает ширины групп символов, а не умножает число символов на одно число?
   - Ответ: при одинаковых 18 символах «Другие отправители» шире «Claude Code, Codex»: первый выходил за край, второй нет.
   - Строки: `test/unit/guide-autopilot.test.tsx:23-34`
2. Почему блок «Драйвер Claude Code» расширен только влево?
   - Ответ: справа от него стоит подпись стрелки к драйверу Codex; при росте в обе стороны она легла бы на блок.
   - Строки: `src/renderer/guide/topics/vendors/spec.ts:76-77`
