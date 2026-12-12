# Code story — worfy-polish 214: Красный `main`: e2e бюджета кадров при стриминге Session ловит одиночный кадр 200–700 ms

Kind: pr · Epic: worfy-polish · Ticket: 214 · PR: - · Language: ru

## 1. Что было не так

Часть `ticket` e2e бюджета кадров (`test/e2e/frame-budget.spec.ts`) красила `macos-e2e`: в push run 47813598619 кадр
216,9 ms в попытке и 249,5 ms в retry. Trace retry-я назвал причину: главный поток renderer-а окна был вне CPU 149 ms
между BeginMainFrame и commit-ом, промежуток между BeginFrame-ами нормальный (18 ms). Это простой процесса или машины CI
Mac runner-а без скрипта, а не работа окна. Владелец 2026-12-08 решил: часть `ticket` — только отчёт, как часть
`library` по его решению 2026-12-06 (вариант а); шестого раунда диагностики нет.

- Требование: [Итог, раунд 6](../issues/214-red-main-frame-budget-длинный-кадр-при-стриминге.md#итог)

## 2. `ticket` — в наборе частей только для отчёта

Code: `test/e2e/frame-budget.ts:185-190` · key lines: 185, 189

```ts
export const REPORT_ONLY_PARTS: ReadonlySet<string> = new Set(['library', 'ticket'])

/** The parts the frame budget judges: every part but the report-only ones, in their order. */
export function checkedParts<Part extends { name: string }>(parts: readonly Part[], reportOnly: ReadonlySet<string> = REPORT_ONLY_PARTS): Part[] {
  return parts.filter((part) => !reportOnly.has(part.name))
}
```

- Что делает: в набор `REPORT_ONLY_PARTS` добавлен `'ticket'`. `checkedParts` (не менялся) отдаёт судье только части не
  из набора — теперь `canvas` и `session-view`. Интервалы части `ticket` не попадают в `frameStats` и `judgeFrames`.
- Почему здесь: бриф и ticket 229 (раунд 5) называют `REPORT_ONLY_PARTS` и `checkedParts` механизмом «только отчёт»;
  ticket называет `test/e2e/frame-budget.ts` в разделе файлов.
- Без него: одиночный простой runner-а в части `ticket` снова красит `macos-e2e` и `main`.
- Требование: [Готово, когда, пункт 2](../issues/214-red-main-frame-budget-длинный-кадр-при-стриминге.md#готово-когда)
- Риски и пробелы test-ов: длинный кадр из-за кода окна в части `ticket` теперь тоже не красит CI — его видно только в
  строках `[frames]`. Вернуть часть в проверку — ticket 230. Что `macos-e2e` станет зелёным, покажет только CI.

## 3. Строки части печатаются, как раньше

Code: `test/e2e/frame-budget.spec.ts:637-641` · key lines: 640, 641

```ts
    // The budget judges every part but the report-only ones (REPORT_ONLY_PARTS: `library`, by the owner's decision of
    // 2026-12-06, variant a; `ticket`, by the owner's decision of 2026-12-08: single no-script stalls of the CI Mac runner,
    // worfy-polish ticket 214). Both come back to the judge with worfy-polish ticket 230; their lines above still print.
    const judged = checkedParts(parts)
    for (const part of parts.filter((each) => !judged.includes(each))) console.info(`[frames] ${part.name}: report-only, not judged (worfy-polish ticket 230)`)
```

- Что делает: комментарий называет обе части и оба решения владельца; строка лога о части без суда теперь называет
  ticket 230, который вернёт обе части. Строки p95/p99/max, медленных кадров, памяти и trace-а печатаются раньше, по
  всем частям (`parts`), и не тронуты.
- Почему здесь: бриф просит поправить комментарий spec-а у `checkedParts`.
- Без него: комментарий и строка лога говорили бы, что `library` ждёт ticket 214, а `ticket` судится.
- Требование: [Готово, когда, пункт 2](../issues/214-red-main-frame-budget-длинный-кадр-при-стриминге.md#готово-когда)
- Риски и пробелы test-ов: строку лога ни один test не проверяет; e2e локально не запускался.

## 4. Unit test: медленный кадр в `ticket` не валит бюджет, в `canvas` и `session-view` валит

Code: `test/unit/frame-budget.test.ts:207-217` · key lines: 210, 211, 213, 215, 216

```ts
  it('a slow frame in part ticket does not fail the budget; one in canvas or session-view still does', () => {
    const options = { checkFrame: false, onTimeMs: 25.1, speedMs: 10 }
    const verdictWithSlow = (slowPart: string) => {
      const parts = ['canvas', 'session-view', 'ticket', 'library'].map((name) => ({ name, intervals: [16.7, 33.4, name === slowPart ? 249.5 : 50] }))
      return judgeFrames('s', frameStats(checkedParts(parts).flatMap((part) => part.intervals)), null, options)
    }
    expect(verdictWithSlow('ticket')).toEqual({ ok: true, failures: [], notes: [] })
    expect(verdictWithSlow('library').ok).toBe(true)
    expect(verdictWithSlow('canvas').failures).toEqual(['s: a frame of 249.5 ms, over the budget of 200 ms'])
    expect(verdictWithSlow('session-view').failures).toEqual(['s: a frame of 249.5 ms, over the budget of 200 ms'])
  })
```

- Что делает: собирает те же шаги, что spec (`checkedParts` → `frameStats` → `judgeFrames`), с одним кадром 249,5 ms
  (число из trace-а 2026-12-07) в одной из частей. В `ticket` и `library` бюджет зелёный, в `canvas` и `session-view` —
  красный с прежним текстом про 200 ms. Соседний test проверяет сам набор: `['library', 'ticket']`.
- Почему здесь: бриф, пункт 1 — случай судьи, красный до правки.
- Без него: test проверял бы только состав набора, а не то, что судья по-прежнему ловит кадр в судимых частях.
- Требование: [Готово, когда, пункт 2](../issues/214-red-main-frame-budget-длинный-кадр-при-стриминге.md#готово-когда)
- Риски и пробелы test-ов: test не проходит через Playwright; что spec зовёт именно `checkedParts(parts)`, видно только в
  diff-е spec-а.

## 5. Что сознательно не меняли

Бюджет 200 ms (`FRAME_BUDGET`), `judgeFrames`, все ожидания, `test.setTimeout` и прочие timeout-ы. Части `canvas` и
`session-view` судятся как раньше. Запись trace-а и CPU profile-а на retry осталась. Код приложения не тронут. В
`docs/features` и `docs/adr` части «только отчёт» не упомянуты, страницы не менялись.

## 6. Как проверено

- До правки `node scripts/vitest-electron.mjs test/unit/frame-budget.test.ts` — exit 1, два новых test-а красные.
- После: `node scripts/vitest-electron.mjs test/unit/frame-budget.test.ts test/unit/frame-trace.test.ts test/contract/test-timeout-scale.test.ts test/contract/ci-scope-e2e.test.ts test/unit/ticket-agent-line-layout.test.tsx`
  — exit 0, 155 test-ов.
- Mutant «убрать `'ticket'` из набора» и mutant «`checkedParts` судит и report-only части» — `test/unit/frame-budget.test.ts`
  exit 1, оба новых test-а красные.
- `pnpm typecheck`, `pnpm lint` — exit 0. gate fast не запускался: на этом Mac он зависает.

## Проверить себя

1. Почему кадр 249,5 ms в части `ticket` не считают ошибкой окна?
   Ответ: trace показал, что поток renderer-а был вне CPU 149 ms между BeginMainFrame и commit-ом при нормальных
   BeginFrame-ах — процесс ждал, а не выполнял JS; так же стояла часть `library`.
   Строки: `test/e2e/frame-budget.ts:178-183`
2. Какой длинный кадр всё ещё валит e2e после этой правки?
   Ответ: кадр больше 200 ms в части `canvas` или `session-view`: только их интервалы идут в `judgeFrames`.
   Строки: `test/unit/frame-budget.test.ts:213-216`
3. Пропадут ли числа части `ticket` из лога CI?
   Ответ: нет: строки частей печатаются по всем `parts`, а `checkedParts` выбирает только то, что идёт судье; для
   report-only части добавляется строка `report-only, not judged`.
   Строки: `test/e2e/frame-budget.spec.ts:640-641`

## 7. Что нашёл review и что осталось

> VERIFIED
>
> Review of PR #2790 (worfy-polish/214, part `ticket` of the frame-budget e2e report-only by the owner's decision 2026-12-08), head b4f037551, lens correctness.
>
> - `test/e2e/frame-budget.ts:185`: REPORT_ONLY_PARTS is {library, ticket}; `checkedParts` still excludes by exact name, so an unknown part is never report-only. The spec measures exactly canvas, session-view, ticket and library; canvas and session-view are still judged against FRAME_BUDGET 200 ms.
> - FRAME_BUDGET, judgeFrames, expectations, `test.setTimeout` and every timeout are unchanged; test-timeout-scale is green.
> - Mutants (each undone): `new Set(['library'])` back — red (2 of 69); `checkedParts` skipping session-view — red.
> - Tickets 214 and 230 and the code story: no done-item deleted, the 2026-12-07 trace numbers quoted as in 214's «Итог».
>
> Commands: vitest frame-budget, frame-trace, test-timeout-scale, ci-scope-e2e exit 0 (150 tests); pnpm typecheck exit 0; story-check exit 0.
> Not verified: e2e and CI (macos-e2e shows whether the part stops failing the job).
>
> Review depth: medium — ticket 214 header
> Review tokens: 66388

Code: `test/e2e/frame-budget.ts:185-185` · key lines: 185

```ts
export const REPORT_ONLY_PARTS: ReadonlySet<string> = new Set(['library', 'ticket'])
```
