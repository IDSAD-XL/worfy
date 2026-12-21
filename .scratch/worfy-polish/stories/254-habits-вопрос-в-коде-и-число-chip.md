# Code story — worfy-polish 254: Habits: вопрос в коде и устаревшее число chip-а

Kind: pr · Epic: worfy-polish · Ticket: 254 · PR: - · Language: ru

## 1. Что было не так

Два дефекта Habits после worfy-habits 06 и 07. Первый: `trailingQuestion` резал сообщение агента по пустым строкам и не
читал Markdown, поэтому сообщение, которое кончается fenced code block-ом с `WHERE id = ?`, цитатой `> Why does it
crash?` или ссылкой с `?` в конце URL, считалось вопросом: появлялось «Don't ask this again», и draft Habit-а делался из
кода. Второй: chip «Habits · N» перечитывал список только после своей записи и при открытии popover-а, и запись в другом
chip-е, через «Don't ask this again» или Habit всех Project-ов из chip-а другого Project-а оставляли старое число.

- Требование: [Что происходит](../issues/254-habits-вопрос-в-коде-и-число-chip.md#что-происходит)

## 2. Fenced block читается целиком

Code: `src/renderer/session/asking.ts:31-40` · key lines: 38, 39

```ts
/**
 * The fence that opens a block on `line` inside a list item whose text starts at column `item` (0 outside a list), or
 * null. As in CommonMark, the fence stands at most 3 spaces past that column, and a backtick fence has no backtick after
 * it on the line: «```npm test``` passes» is inline code.
 */
function openingFence(line: string, item: number): string | null {
  const [, spaces = '', fence = '', rest = ''] = FENCE.exec(line) ?? []
  if (fence === '' || spaces.length > item + 3) return null
  return fence.startsWith('`') && rest.includes('`') ? null : fence
}
```

- Что делает: строка с fence из трёх и больше backtick-ов или тильд открывает блок кода; он идёт до закрывающего fence
  того же символа и не короче, или до конца текста, вместе с пустыми строками внутри. Внутри list item fence ищется от
  колонки текста item-а, а не только с 0–3 пробелами. Три backtick-а, после которых на той же строке есть ещё backtick, —
  inline code, а не fence.
- Почему здесь: ticket называет `src/renderer/session/asking.ts` в «Где в коде»; правило «вопрос — последний абзац
  прозы» записано в «Что делаем», пункт 1; list item и backtick в info string — находки review round 1 (CommonMark).
- Без него: пустая строка внутри блока делала его хвост отдельным «абзацем», блок в list item читался как проза, а
  «```npm test``` passes. Shall I merge?» открывал незакрытый блок и прятал вопрос.
- Требование: [Что делаем, пункт 1](../issues/254-habits-вопрос-в-коде-и-число-chip.md#что-делаем)
- Риски и пробелы test-ов: indented code block (4 пробела вне списка) не распознаётся — его хвост с `?` по-прежнему
  вопрос; tab в отступе считается одним символом.

## 3. Цитата кончается на list item и heading

Code: `src/renderer/session/asking.ts:92-97` · key lines: 94, 95, 96, 97

```ts
    const starts = listItem(line)
    // A line left of the item's text that starts no item of its own leaves the list.
    if (starts !== null) item = starts
    else if (line.length - line.trimStart().length < item) item = 0
    const plain = starts === null && !HEADING.test(line)
    const next: Block['kind'] = QUOTE.test(line) || (kind === 'quote' && plain) ? 'quote' : 'prose'
```

- Что делает: запоминает колонку текста текущего list item (для fence выше) и сбрасывает её на строке левее; цитату
  продолжает только простая строка (ленивое продолжение CommonMark), а list item или heading после цитаты — снова проза.
- Почему здесь: находка review round 1: «> quoted\n- Shall I pick B?» в первом round-е перестал быть вопросом, а до
  ticket-а был им.
- Без него: вопрос в list item или heading сразу после цитаты теряется.
- Требование: [Что делаем, пункт 1](../issues/254-habits-вопрос-в-коде-и-число-chip.md#что-делаем)
- Риски и пробелы test-ов: lazy continuation абзаца внутри list item (строка без отступа) выводит из списка раньше, чем
  CommonMark; на вопрос это не влияет.

## 4. Вопрос — последний абзац прозы, без inline code и адресов ссылок

Code: `src/renderer/session/asking.ts:108-127` · key lines: 111, 118, 126

```ts
/** The blocks of `text` and the index of its last paragraph of prose, past the code blocks and quotes after it; -1 for none. */
function lastProse(text: string): { all: Block[]; at: number } {
  const all = blocks(text)
  return { all, at: all.findLastIndex((block) => block.kind === 'prose') }
}

/**
 * A paragraph without the addresses of its links: `[text](address)` keeps its text, `<scheme:address>` goes. A bare
 * address keeps a «?» at its end, which GitHub's Markdown does not take into the link either.
 */
const withoutAddresses = (paragraph: string): string => paragraph.replace(/\]\([^)\s]*(?:\s+"[^"]*")?\)/g, ']').replace(/<[a-z][a-z0-9+.-]*:[^<>\s]*>/gi, '')

/** The last paragraph of prose of `text` when it ends with a question mark, else null. */
export function trailingQuestion(text: string): string | null {
  const { all, at } = lastProse(text)
  const last = all[at]?.text
  if (last === undefined) return null
  // Inline code goes first: a «?» inside it (`WHERE id = ?`) is code, not the end of a sentence.
  return /[?？]$/.test(withoutAddresses(last.replace(CODE_SPAN, '')).replace(CLOSERS, '')) ? last : null
}
```

- Что делает: блоки кода и цитаты в конце сообщения пропускаются; вопросом считается последний абзац прозы перед ними,
  если он кончается на «?» после удаления inline code и адресов ссылок. «Here is the query:» с блоком SQL — не вопрос; «Should I kill
  that process?» с блоком команды после него — вопрос, и draft делается из прозы, а не из кода. `beforeQuestion` отдаёт
  блоки до этого абзаца.
- Почему здесь: правило «пропустить fenced block или цитату в конце, `?` в URL ссылки не считать» записано в «Что
  делаем», пункт 1; почему голый URL оставлен по правилу GFM — там же.
- Без него: `)` и backtick из `CLOSERS` срезались, и `?` в конце URL или inline code читался как конец фразы.
- Требование: [Что делаем, пункт 1](../issues/254-habits-вопрос-в-коде-и-число-chip.md#что-делаем)
- Риски и пробелы test-ов: reference-style ссылка (`[1]: https://…?` последней строкой) — проза и не разбирается.

## 5. main сообщает о каждой записи

Code: `src/main/ipc/habits.ts:32-47` · key lines: 34, 40, 45

```ts
    defineHandler(habitsAdd, ({ projectId, ...habit }) => {
      const added = deps.store.addHabit(projectId, habit)
      deps.changed({ projectId, scope: added.scope })
      return { habit: added }
    }),
    defineHandler(habitsUpdate, ({ projectId, id, ...change }) => {
      const updated = deps.store.updateHabit(projectId, id, change)
      // A change of scope moves the Habit between this Project's file and every Project's: either way, every chip reads.
      deps.changed({ projectId, scope: change.scope === undefined ? updated.scope : 'all' })
      return { habit: updated }
    }),
    defineHandler(habitsRemove, ({ projectId, id }) => {
      const removed = deps.store.removeHabit(projectId, id)
      deps.changed({ projectId, scope: removed.scope })
      return {}
    }),
```

- Что делает: после записи, которая прошла, handler зовёт `deps.changed`; в приложении это `habits.changed`
  (`eventChannel`, `local`) во все окна с Project-ом и файлом, который изменился. Отказ store-а бросает раньше вызова, и
  события нет. Чтобы знать scope удалённого Habit-а, `removeHabit` store-а теперь возвращает его.
- Почему здесь: это единственные вызовы записи store-а (`test/contract/habits-store.test.ts`), значит ни одна запись не
  пройдёт мимо события. Событие без handler-а и без Habit-а в payload — так закреплено правило «писать Habit может только
  окно владельца».
- Без него: chip другой Session того же Project-а не узнаёт о записи.
- Требование: [Что делаем, пункты 2 и 3](../issues/254-habits-вопрос-в-коде-и-число-chip.md#что-делаем)
- Риски и пробелы test-ов: сбой второй записи при смене scope (Habit остаётся в обоих файлах) события не даёт; список
  перечитает chip, который писал, остальные — при следующем событии или открытии.

## 6. Chip перечитывает список по событию

Code: `src/renderer/session/HabitsChip.tsx:134-140` · key lines: 137, 138

```tsx
  // A write made elsewhere (worfy-polish 254): another chip of this Project, «Don't ask this again», or a Habit of every
  // Project changed in a chip of another Project. main says which file changed; the list is read again, nothing written.
  useEffect(() => {
    return subscribe('habits.changed', (change) => {
      if (change.scope === 'all' || change.projectId === projectId) void reload()
    })
  }, [projectId, reload])
```

- Что делает: каждый смонтированный chip слушает `habits.changed` и перечитывает `habits.list`, когда изменился файл
  всех Project-ов или файл его Project-а; открытый popover следует за списком. Подписка снимается при размонтировании.
- Почему здесь: ticket называет `src/renderer/session/HabitsChip.tsx`; chip сам не хранит Habit-ов и всегда читает
  store main.
- Без него: число и popover показывают старый список до следующего открытия.
- Требование: [Что делаем, пункт 2](../issues/254-habits-вопрос-в-коде-и-число-chip.md#что-делаем)
- Риски и пробелы test-ов: chip, который писал сам, читает список дважды (после записи и по событию) — лишнее чтение
  двух маленьких файлов.

## 7. Что сознательно не меняли

- Composer bar: ничего нового на нём, chip остаётся внутри pickers (раскладку проверяет windows-e2e).
- `docs/features/ru/habits.md` нет; по ADR-0088 перевод не считается.

## 8. Как проверено

- `node scripts/vitest-electron.mjs test/unit/habits-dont-ask.test.tsx test/unit/habits-chip.test.tsx
  test/contract/habits-store.test.ts test/contract/habits-propose.test.ts` — exit 0; новые test-ы сначала были красными.
- Мутанты: пропуск fenced block-а убран — 2 test-а красные; chip игнорирует событие — 2 test-а красные. Round 2: цитата продолжается любой строкой, fence только с 0–3 пробелами, backtick в info string разрешён, inline code не убирается — каждый даёт красный test.
- `gate fast` — exit 0 (lint, typecheck, `pnpm test`).

## Проверить себя

1. Почему смена scope Habit-а приходит как `scope: 'all'`, даже если Habit уходит в файл Project-а?
   - Строки: `src/main/ipc/habits.ts:37-42`
   - Ответ: Habit покидает файл всех Project-ов, и chip-ы других Project-ов должны его убрать из списка.
2. Что покажет «Don't ask this again» для «Should I kill it?» с блоком команды после вопроса?
   - Строки: `src/renderer/session/asking.ts:108-127`
   - Ответ: кнопка есть, вопрос — абзац прозы перед блоком; код не попадает ни в вопрос, ни в текст «до вопроса».
3. Почему событие не нарушает правило «Habit пишет только окно владельца»?
   - Строки: `src/main/ipc/habits.ts:32-47`
   - Ответ: это событие из main в окна без handler-а; payload — только `projectId` и `scope`, по нему можно лишь перечитать
     список.
