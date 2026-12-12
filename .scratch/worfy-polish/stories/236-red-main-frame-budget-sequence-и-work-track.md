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

## 4. Три части бюджета — report-only (раунд 2)

Code: `test/e2e/frame-budget.ts:188-200` · key lines: 191, 192, 193, 195, 199

```ts
const REPORT_ONLY_WHY: ReadonlyMap<string, string> = new Map([
  ['library', 'worfy-polish ticket 230'],
  ['ticket', 'worfy-polish ticket 230'],
  ['live-turn', 'worfy-polish ticket 236, owner decision 2026-12-12'],
  ['work-track', 'worfy-polish ticket 236, owner decision 2026-12-12'],
  ['sequence', 'worfy-polish ticket 236, owner decision 2026-12-12'],
])
export const REPORT_ONLY_PARTS: ReadonlySet<string> = new Set(REPORT_ONLY_WHY.keys())

/** The line of a report-only part: its numbers print above it, and it says why they are not judged. */
export function reportOnlyLine(name: string): string {
  return `[frames] ${name}: report-only, not judged (${REPORT_ONLY_WHY.get(name) ?? 'not in REPORT_ONLY_PARTS'})`
}
```

- Что делает: части live-turn, work-track и sequence встают в `REPORT_ONLY_PARTS` рядом с ticket и library.
  `checkedParts` (без изменений) убирает их из судимых, и их медленные кадры run не валят. Цифры частей
  печатаются, как раньше, а `reportOnlyLine` у каждой report-only части называет причину: тикет и решение.
  `frame-budget.spec.ts` печатает эту строку вместо прежней, где у всех частей стояло `ticket 230`.
- Почему здесь: решение владельца 2026-12-12. С исправлением из шагов 2–3 `macos-e2e` PR-а (run 48957852517)
  дал sequence 318.3 / 238.6 ms и live-turn 200.3 ms, у большинства медленных кадров «blocking 0 ms, no script».
  Механизм report-only — тот же, что у ticket и library (worfy-polish 214, 230), и тикет называет
  `test/e2e/frame-budget.ts` в разделе «Где в коде».
- Без него: `frame-budget.spec.ts` на CI Mac падал бы на этих частях от кадров, которые не работа окна.
- Требование: [Что происходит, решение владельца](../issues/236-red-main-frame-budget-sequence-и-work-track.md#что-происходит)
- Риски и пробелы test-ов: на этих частях больше не поймать настоящую регрессию кадров — только по цифрам в логе.
  Session-view (334.5 ms в том же run-е) остаётся под бюджетом: решение владельца её не касается, и `ci-ok` может
  остаться красным из-за неё.

## 5. Что сознательно не меняли

- Сценарий части: скорость прокрутки, fixture и число Subagent-ов прежние. Бюджет 200 ms, timeout-ы и части
  canvas и session-view не менялись.
- Фоновые перерисовки по событиям потока в части work-track (Markdown, карточки Canvas, скрытый Session view) —
  это не код Work track, у них нужен свой тикет. Кадр 216.6 ms первой попытки нечем разобрать: у неё нет ни
  профиля, ни trace.
- Перерисовка строк `Row` на каждом шаге прокрутки: по профилю это малая доля рядом с `yOf`.
- Переводы feature pages в `docs/features/ru/`: правятся только английские страницы (ADR-0088).

## 6. Как проверено

- `node scripts/vitest-electron.mjs test/unit/sequence-view.test.tsx` до правки — exit 1, три новых test-а красные
  (`lifelinesOf is not a function`); после правки — exit 0, 30 test-ов.
- Все 14 test-файлов, что импортируют `SequenceView`, `sequence`, `SessionView` или `ExternalSessionPanel` —
  exit 0, 389 test-ов.
- Mutant-ы, все красные: `Lifelines` без `memo`; `>` вместо `>=` в двоичном поиске; секции в нарастающем времени.
- `pnpm typecheck` — exit 0, `pnpm lint` — exit 0 (в нём `evidence-check --changed`).
- `EVENT=pull_request BASE=4ad39be81 node scripts/ci-scope.mjs` — exit 0, `macos-e2e-files` содержит
  `test/e2e/frame-budget.spec.ts`.
- Раунд 2: `node scripts/vitest-electron.mjs test/unit/frame-budget.test.ts` до правки — exit 1, три test-а красные;
  после — `test/unit/frame-budget.test.ts` и `test/unit/frame-trace.test.ts` exit 0, 92 test-а. Mutant-ы красные:
  без `sequence` в `REPORT_ONLY_WHY`; одна причина `ticket 230` для всех частей.
- Кадры частей на CI Mac — только в `macos-e2e` этого PR; локально e2e не запускался.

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
4. Медленный кадр 318 ms в части sequence и такой же в session-view: какой из них валит run и почему?
   Ответ: только кадр session-view: sequence есть в `REPORT_ONLY_PARTS`, и `checkedParts` не отдаёт её кадры в бюджет.
   Строки: `test/e2e/frame-budget.ts:193-195`

## 7. Что нашёл review и что осталось

> VERIFIED
>
> Round 2 delta f856d4eaa..5f53bf0b5 checked by the Orchestrator — the owner's decision of 2026-12-12, not a review finding: the frame-budget parts live-turn, work-track and sequence are report-only like ticket and library.
> - test/e2e/frame-budget.ts: REPORT_ONLY_PARTS now comes from a map part → reason; `reportOnlyLine` prints the reason (ticket 230 for ticket/library unchanged, ticket 236 + owner decision for the three new ones). canvas and session-view stay judged; the 200 ms budget, timeouts and the scenario are unchanged.
> - test/e2e/frame-budget.spec.ts: comments and the report-only line only; the verdict code is unchanged.
> - test/unit/frame-budget.test.ts: a 318.3 ms frame in a report-only part does not fail the run, in canvas/session-view it does.
> Commands: node scripts/vitest-electron.mjs test/unit/frame-budget.test.ts test/unit/frame-trace.test.ts test/unit/sequence-view.test.tsx test/unit/sequence-live.test.tsx exit 0 (131).
>
> Review depth: medium — ticket worfy-polish 236, narrow round on the owner-decided delta
> Review tokens: not measured
