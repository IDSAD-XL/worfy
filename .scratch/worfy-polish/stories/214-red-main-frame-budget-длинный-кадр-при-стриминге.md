# Code story — worfy-polish 214: Красный `main`: e2e бюджета кадров при стриминге Session ловит одиночный кадр 200–700 ms

Kind: pr · Epic: worfy-polish · Ticket: 214 · PR: - · Language: ru

## 1. Что было не так

Push run 47646074824 на `main` (b0c98678f) красный в попытке (254.2 ms) и в retry (233.7 ms). Review первого раунда PR #2740
показал по trace-у retry: кадр 233.7 ms — снимок DOM, который trace Playwright делает после `waitForFunction(done)` (136 ms),
а следующий медленный кадр — снимок перед остановкой записи кадров (117 ms). Trace приложения идёт со `snapshots: true`
(`test/e2e/helpers.ts:356`), и запись кадров начиналась и останавливалась `window.evaluate`: снимки вокруг этих вызовов
попадали в измеряемое окно. Сам test добавлял кадры 100–140 ms в начале и в конце каждой части. Начало CPU profile-а
читалось теми же снимающими вызовами, поэтому profile был сдвинут на +250…+280 ms и приписывал работу React не тому кадру.

- Требование: [Итог, четвёртый раунд](../issues/214-red-main-frame-budget-длинный-кадр-при-стриминге.md#четвёртый-раунд-2026-12-06-первый-cpu-profile-красного-retry)

## 2. Запись кадров — только через DevTools-сессию окна

Code: `test/e2e/frame-budget.ts:411-423` · key lines: 412,414,418

```ts
export async function recordFramesIn(inWindow: InWindow, slowMs: number, during: () => Promise<void>, now: () => number = Date.now): Promise<FramesTaken & { durationMs: number }> {
  await inWindow<void>(callIn(startFramesInWindow, slowMs))
  const started = now()
  const stop = (): Promise<FramesTaken> => inWindow<FramesTaken>(callIn(stopFramesInWindow))
  try {
    await during()
  } catch (error) {
    await stop().catch(() => undefined)
    throw error
  }
  const { intervals, slow } = await stop()
  return { intervals, slow, durationMs: now() - started }
}
```

- Что делает: начинает и останавливает запись кадров в окне через `inWindow` — в spec-е это `cdpEvaluate`, команда
  `Runtime.evaluate` DevTools-сессии окна, вокруг которой trace Playwright DOM не снимает. Остановка идёт и тогда, когда
  ожидание упало.
- Почему здесь: тикет называет `test/e2e/frame-budget.spec.ts` и `test/e2e/frame-budget.ts`; что снимки trace-а попадали в
  окно, записано в review PR #2740, раунд 1. `playwright*.config.ts` — путь проверки, а `test/e2e/helpers.ts` вне следа,
  поэтому trace со снимками остаётся, а измерение уходит от него.
- Без него: снимок DOM после вызова старта и перед вызовом остановки (100–140 ms на fixture heavy-user) лежит внутри
  измеряемого окна, и test краснеет от собственной работы.
- Требование: [Что строить, пункт 1](../issues/214-red-main-frame-budget-длинный-кадр-при-стриминге.md#что-строить)
- Риски и пробелы test-ов: unit test в `test/unit/frame-budget.test.ts` проверяет, что от старта до остановки идут только
  `Runtime.evaluate`, что кадры между ними взяты, и остановку при упавшем ожидании. Что e2e не зовёт `window.evaluate`
  внутри части, unit test не видит — это видно по spec-у (следующий шаг).

## 3. Ожидание конца turn-а — тоже через сессию

Code: `test/e2e/frame-budget.spec.ts:404-409` · key lines: 408

```ts
    const card = window.locator(`[data-testid="ticket-node"][data-epic="${shipped.epic}"][data-ticket="${shipped.num}"]`)
    await expect(card.getByTestId('ticket-agent-line')).toBeVisible({ timeout: ms(30_000) })
    console.info(`[frames] on screen at the shipped Ticket: ${await window.getByTestId('ticket-node').count()} Ticket cards, ${await window.getByTestId('session-node-line').count()} Session Node lines`)
    await measurePart('ticket', async () => {
      await waitInWindow(cdp.inWindow, 'globalThis.__worfyStream?.done === true', { pollMs: 100, timeoutMs: ms(120_000) })
    })
```

- Что делает: часть `ticket` ждёт конца turn-а опросом раз в 100 ms через ту же сессию, а не `waitForFunction` с тем же
  интервалом и тем же пределом 120 s.
- Почему здесь: снимок после `waitForFunction(done)` и был кадром 233.7 ms, на котором упал retry (review PR #2740, раунд 1).
- Без него: снимок DOM на 136 ms приходится ровно на конец turn-а, внутри измеряемого окна.
- Требование: [Что строить, пункт 1](../issues/214-red-main-frame-budget-длинный-кадр-при-стриминге.md#что-строить)
- Риски и пробелы test-ов: e2e локально не запускался (запрет брифа); что новый run не даёт снимков в окне, покажет CI.

## 4. Начало profile-а — между двумя чтениями той же сессии

Code: `test/e2e/frame-budget.ts:430-436` · key lines: 432,433,434

```ts
export async function startProfileAt(send: CdpSend): Promise<{ startAt: number; withinMs: number }> {
  const inWindow = cdpEvaluate(send)
  const before = await inWindow<number>(EPOCH_NOW)
  await send('Profiler.start')
  const after = await inWindow<number>(EPOCH_NOW)
  return { startAt: (before + after) / 2, withinMs: (after - before) / 2 }
}
```

- Что делает: читает время окна прямо до и прямо после `Profiler.start`, без других вызовов между ними, и кладёт начало
  profile-а на середину.
- Почему здесь: review PR #2740 (раунд 1, пункт 2) нашёл сдвиг +250…+280 ms при чтении через `window.evaluate`.
- Без него: строки `js over …` и `React renders …` говорят о работе соседнего кадра.
- Требование: [Итог, четвёртый раунд](../issues/214-red-main-frame-budget-длинный-кадр-при-стриминге.md#четвёртый-раунд-2026-12-06-первый-cpu-profile-красного-retry)
- Риски и пробелы test-ов: unit test проверяет порядок `Runtime.evaluate`, `Profiler.start`, `Runtime.evaluate` и середину.
  Время самого старта profile-а внутри этого промежутка не известно точнее, чем половина промежутка.

## 5. Компонент сэмпла — кадр стека прямо над вызовом React-а

Code: `test/e2e/frame-budget.ts:549-568` · key lines: 551,555,556,557,558,567

```ts
    let entry: ProfileFrame | undefined
    // The innermost component (or effect) on the stack: the frame right above React's call of it.
    let component: { frame: ProfileFrame; into: Map<string, number> } | undefined
    for (let id: number | undefined = node.id; id !== undefined; id = parentOf.get(id)) {
      const frameOf = byId.get(id)?.callFrame
      if (frameOf !== undefined && seen.ownCode(frameOf.url)) entry = frameOf
      const caller = byId.get(parentOf.get(id) ?? -1)?.callFrame.functionName
      if (component === undefined && frameOf !== undefined && caller !== undefined) {
        if (REACT_RENDERS.has(caller)) component = { frame: frameOf, into: renders }
        else if (REACT_EFFECTS.has(caller)) component = { frame: frameOf, into: effects }
      }
    }
    if (entry !== undefined) {
      const entryName = functionLabel(entry, seen.source)
      entries.set(entryName, (entries.get(entryName) ?? 0) + ms)
    }
    if (component !== undefined) {
      const componentName = functionLabel(component.frame, seen.source)
      component.into.set(componentName, (component.into.get(componentName) ?? 0) + ms)
    }
```

- Что делает: кладёт время сэмпла на компонент, который вызвал `renderWithHooks` или `renderWithHooksAgain`, либо на effect
  под `commitHookEffectListMount` или `commitHookEffectListUnmount`; строка кадра получает `React renders: …; React effects: …`.
- Почему здесь: тикет называет `test/e2e/frame-budget.ts`; `jsIn` уже обходит стек каждого сэмпла ради входа.
- Без него: строка называет функции React и не говорит, какой компонент рисуется.
- Требование: [Что строить, пункт 1](../issues/214-red-main-frame-budget-длинный-кадр-при-стриминге.md#что-строить)
- Риски и пробелы test-ов: unit test строит profile со стеками render, effect, effect очистки и вложенного render-а. Если
  React переименует эти функции, строка скажет `none`.

## 6. Что сознательно не меняли

Бюджет 200 ms, судья кадров, ожидания и timeout-ы test-а. `playwright*.config.ts` (путь проверки) и `test/e2e/helpers.ts`
(вне следа): trace со снимками остаётся для отладки, измерение просто уходит от его вызовов. Код приложения: кадры
отрисовки вне JavaScript (248.3 и 254.2 ms в попытке 1) PR не трогает, их причина не названа.

## 7. Как проверено

- `node scripts/vitest-electron.mjs test/unit/frame-budget.test.ts` — exit 0, 53 test-а; с каждым из пяти мутантов — exit 1.
- `pnpm typecheck`, `pnpm lint`, `gate fast` — exit 0.

## Проверить себя

1. Почему запись кадров идёт через `Runtime.evaluate` сессии DevTools, а не через `window.evaluate`?
   Answer: trace приложения снимает весь DOM вокруг `window.evaluate` и `waitForFunction`; снимок после старта и перед
   остановкой ложился внутрь измеряемого окна, а вокруг команды DevTools-сессии trace ничего не снимает.
   Lines: `test/e2e/frame-budget.ts:412-414`
2. Почему ожидание конца turn-а тоже пришлось заменить?
   Answer: снимок после `waitForFunction(done)` приходился ровно на конец turn-а, внутрь последней части, и был кадром
   233.7 ms, на котором упал retry.
   Lines: `test/e2e/frame-budget.spec.ts:407-408`
3. Почему между двумя чтениями времени вокруг `Profiler.start` не должно быть других вызовов?
   Answer: начало profile-а кладётся на середину промежутка; любой вызов между чтениями (тем более со снимком DOM) раздувает
   промежуток и сдвигает profile относительно кадров.
   Lines: `test/e2e/frame-budget.ts:432-435`

## 8. Что нашёл review и что осталось

> VERIFIED: NARROW round 2 — the frame recorder and the turn-end wait go through the window's own DevTools session, so Playwright's trace takes no DOM snapshot inside a measured window; the profile is aligned on Profiler.start
>
> Head f5cbff2a6, narrow re-review of round 1 (REJECTED: the failing 233.7 ms frame was the trace's DOM snapshot inside the measured window; the profile was aligned ~+260 ms off). This PR is the fix forward of the red main.
>
> Fixed:
> 1. Inside the measured windows only DevTools-session commands and the main-process app.evaluate remain; in playwright-core 1.63.0 CDPSession.send and ElectronApplication.evaluateExpression take no snapshot (coreBundle.js:4324, :4120), and _captureSnapshot returns at once for a call with no page (:25875). screenshot, dblclick and expect are outside the windows. returnByValue and awaitPromise are passed right; exceptionDetails becomes a thrown error; the wait keeps 100 ms polls and ms(120_000) and throws on failure. Only fixed strings and JSON.stringify(SLOW_FRAME_MS) are evaluated.
> 2. startAt is the middle of the reads right before and after Profiler.start, error half their difference — correct.
> Budget, expectations and timeouts are unchanged. The «Итог» numbers match both red logs (254.2, 248.3, 233.6, 147.8, 235.2, 229.6, 216.3, 214.8 ms); the snapshot match on the rerun is stated as a hypothesis; the 254.2/248.3 ms frames of attempt 1 (render outside JS) and the 216.3 ms frame with turn-end events stay open.
>
> Low (not blocking):
> - test/e2e/frame-budget.spec.ts:131 — the DevTools session (cdpOf) is no longer detached; launched.close() ends it with the app. Fix: detach in finally.
> - test/e2e/frame-budget.ts:357 — dropping `await sleep(pollMs)` survives (unit tests pass pollMs: 0); and Runtime.evaluate has no timeout of its own — a hung renderer now meets the 300 s test timeout with another message instead of waitForFunction's 120 s.
>
> Commands: vitest frame-budget.test.ts 53 passed EXIT=0; pnpm typecheck EXIT=0; pnpm lint EXIT=0; mutants: no throw on exceptionDetails — killed; no stop on a failed wait — killed; no sleep(pollMs) — survives. Not verified: the e2e itself (CI on the head proves it).
>
> Review depth: medium — ticket header (narrow round 2)
> Review tokens: 100 902

Code: `test/e2e/frame-budget.spec.ts:131-131` · key lines: 131

```ts
async function cdpOf(window: Page): Promise<WindowCdp> {
```

Code: `test/e2e/frame-budget.ts:357-357` · key lines: 357

```ts
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((done) => setTimeout(done, ms)),
```
