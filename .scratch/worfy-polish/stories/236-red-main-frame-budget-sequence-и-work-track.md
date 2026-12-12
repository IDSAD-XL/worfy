# Code story — worfy-polish 236: Красный `main`: части sequence и work-track бюджета кадров дают одиночный кадр 200–385 ms

Kind: pr · Epic: worfy-polish · Ticket: 236 · PR: - · Language: ru

## 1. Что было не так

Часть `sequence` бюджета кадров (`test/e2e/frame-budget.spec.ts`) прокручивает Sequence view turn-а из 5638
вызовов с 60 Subagent-ами. В run-е 48352860936 у неё были кадры 265 и 385 ms при бюджете 200 ms. По профилю
retry-я кадр 385 ms — это пауза сборки мусора 333 ms на главном потоке renderer-а. Перед ней у главного потока не
было простоя. Самая большая работа JS в этой части — `yOf` компонента `Lifelines`: 2.65 s из 20.7 s, около 80 %
всей работы React в части. На каждом шаге прокрутки `Lifelines` перерисовывался, и для каждого lane-а Subagent-а
он дважды просматривал все строки turn-а.

- Требование: [Что происходит](../issues/236-red-main-frame-budget-sequence-и-work-track.md#что-происходит)

## 2. Линии жизни за один проход по строкам

Code: `src/renderer/agent-turn/sequence.ts:353-381` · key lines: 358, 367, 370

```ts
export function lifelinesOf(lanes: readonly Lane[], rows: readonly SequenceRow[], tops: readonly number[], rowHeight: number): Lifeline[] {
  const total = tops[tops.length - 1] ?? 0
  const latest: number[] = []
  let reached = -Infinity
  for (const row of rows) {
    if (row.kind !== 'section' && row.at !== null && row.at > reached) reached = row.at
    latest.push(reached)
  }
  const yOf = (at: number | null, fallback: number): number => {
    if (at === null) return fallback
    let low = 0
    let high = latest.length
    while (low < high) {
      const middle = (low + high) >> 1
      if (latest[middle]! >= at) high = middle
      else low = middle + 1
    }
    return low === latest.length ? total : tops[low]!
  }
  const afterRow = rows.findIndex((row) => row.after)
  const afterY = afterRow === -1 ? total : tops[afterRow]!
  return lanes
    .filter((lane) => lane.kind === 'subagent')
    .map((lane) => {
      const from = yOf(lane.start, 0)
      const to = lane.end === null ? total : Math.min(total, yOf(lane.end, total) + rowHeight)
      return { lane: lane.id, from, solidTo: Math.max(from, Math.min(to, afterY)), to }
    })
}
```

- Что делает: конец линии жизни — верх первой строки (не секции), чьё время не раньше нужного момента. Строки идут
  не по времени, поэтому функция строит нарастающий максимум их времени (`latest`). Этот максимум не убывает, и
  первая строка, где он достиг момента, — та самая первая строка. Её находит двоичный поиск. Нет такой строки —
  конец всей диаграммы, как раньше. Работа — lanes × log rows вместо lanes × rows.
- Почему здесь: `sequence.ts` — чистый модуль раскладки Sequence view (без DOM), а test-ы раскладки уже
  импортируют его (`sequenceOf`). Пункт 3 «Что строить» тикета называет синхронную обработку большого списка одной из
  возможных причин, а «Готово, когда» ждёт test на изменённую логику (разбиение работы, кеш, виртуализация).
- Без него: даже при одной перерисовке на layout каждая новая строка живого turn-а стоила бы lanes × rows шагов.
- Требование: [Что строить, пункты 2 и 3](../issues/236-red-main-frame-budget-sequence-и-work-track.md#что-строить)
- Риски и пробелы test-ов: результат сравнивается с прежним просмотром всех строк на одном наборе строк, написанном
  вручную. Случайных наборов нет.

## 3. Lifelines не перерисовываются на прокрутке

Code: `src/renderer/agent-turn/SequenceView.tsx:461-462` · key lines: 461, 462

```tsx
const Lifelines = memo(function Lifelines({ lanes, rows, tops, total }: { lanes: readonly Lane[]; rows: readonly SequenceRow[]; tops: readonly number[]; total: number }) {
  const lines = new Map(lifelinesOf(lanes, rows, tops, ROW_HEIGHT).map((line) => [line.lane, line]))
```

- Что делает: `Lifelines` — `memo`-компонент. Его props (`lanes`, `rows` из мемоизированного `layout`, `tops`,
  `total`) от прокрутки не зависят. Шаг прокрутки меняет только `view` у `Diagram`, и `Lifelines` при этом не
  перерисовывается.
- Почему здесь: тикет называет Sequence view в разделе «Где в коде»; почему `onScroll` перерисовывает весь
  `Diagram` — not recorded.
- Без него: на каждом шаге прокрутки снова строились бы `latest` и Map линий. Это дешевле прежнего, но всё равно
  проход по всем строкам на каждом шаге.
- Требование: [Что строить, пункт 2](../issues/236-red-main-frame-budget-sequence-и-work-track.md#что-строить)
- Риски и пробелы test-ов: `memo` сравнивает props по ссылке. Если `layout` или `tops` перестанут мемоизироваться,
  перерисовка на прокрутке вернётся, и это поймает test «a long turn works its lifelines out once per layout».

## 4. Что сознательно не меняли

- Сценарий части: скорость прокрутки, fixture и число Subagent-ов прежние. В `test/e2e/frame-budget.spec.ts`
  добавлена только запись о находке в шапке-комментарии. Заодно spec попал в изменённые пути, и
  `scripts/ci-scope.mjs` выбирает его для `macos-e2e` этого PR.
- Фоновые перерисовки по событиям потока в части work-track (Markdown, карточки Canvas, скрытый Session view) —
  это не код Work track, у них нужен свой тикет. Кадр 216.6 ms первой попытки нечем разобрать: у неё нет ни
  профиля, ни trace.
- Перерисовка строк `Row` на каждом шаге прокрутки: по профилю это малая доля рядом с `yOf`.

## 5. Как проверено

- `node scripts/vitest-electron.mjs test/unit/sequence-view.test.tsx` до правки — exit 1, три новых test-а красные
  (`lifelinesOf is not a function`); после правки — exit 0, 30 test-ов.
- Все 14 test-файлов, что импортируют `SequenceView`, `sequence`, `SessionView` или `ExternalSessionPanel` —
  exit 0, 389 test-ов.
- Mutant-ы, все красные: `Lifelines` без `memo`; `>` вместо `>=` в двоичном поиске; секции в нарастающем времени.
- `pnpm typecheck` — exit 0, `pnpm lint` — exit 0 (в нём `evidence-check --changed`).
- `EVENT=pull_request BASE=4ad39be81 node scripts/ci-scope.mjs` — exit 0, `macos-e2e-files` содержит
  `test/e2e/frame-budget.spec.ts`.
- Кадры части на CI Mac — только в `macos-e2e` этого PR; локально e2e не запускался.

## Проверить себя

1. Почему нельзя искать двоичным поиском прямо по времени строк, без `latest`?
   Ответ: строки идут не по времени, а `latest` — нарастающий максимум, он не убывает, и первая строка, где он
   достиг момента, совпадает с первой строкой со временем не раньше момента.
   Строки: `src/renderer/agent-turn/sequence.ts:358-370`
2. Почему секции не входят в `latest`?
   Ответ: конец линии ставится на строку шага, не на заголовок секции; так же считал и прежний `yOf`.
   Строки: `src/renderer/agent-turn/sequence.ts:358-358`
3. Что делает шаг прокрутки с `Lifelines` после правки и почему?
   Ответ: ничего: `memo` видит те же `lanes`, `rows`, `tops` и `total`, а прокрутка меняет только `view` у `Diagram`.
   Строки: `src/renderer/agent-turn/SequenceView.tsx:461-462`
