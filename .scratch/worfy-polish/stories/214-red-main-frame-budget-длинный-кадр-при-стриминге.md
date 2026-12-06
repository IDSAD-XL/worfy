# Code story — worfy-polish 214: Красный `main`: e2e бюджета кадров при стриминге Session ловит одиночный кадр 200–700 ms

Kind: pr · Epic: worfy-polish · Ticket: 214 · PR: - · Language: ru

## 1. Что было не так

Push run 47646074824 на `main` (b0c98678f) — первый красный run, retry которого записал CPU profile окна. Кадр 233.7 ms в
конце turn-а Session — работа React: 164 ms из 235 начаты microtask-ом React-а (он вызывает `processRootScheduleInMicrotask`), то есть
синхронной отрисовкой обновлений store-ов. Но строка кадра называет пять функций с наибольшим собственным временем, а это
функции React (`commitHostUpdate`) и мелочь по 10 ms; остальные 128 ms размазаны. Какой компонент рисуется, строка не
говорит, и весь profile после run-а пропадает. Исправлять вслепую нечего: самое дорогое место кода worfy в строке —
10 ms из 233.7.

- Требование: [Итог, четвёртый раунд](../issues/214-red-main-frame-budget-длинный-кадр-при-стриминге.md#четвёртый-раунд-2026-12-06-первый-cpu-profile-красного-retry)

## 2. Компонент сэмпла — кадр стека прямо над вызовом React-а

Code: `test/e2e/frame-budget.ts:432-451` · key lines: 434,438,439,440,441,450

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

- Что делает: идя по стеку сэмпла от листа вверх, находит первый кадр, который вызвал `renderWithHooks` или
  `renderWithHooksAgain` (render компонента), либо `commitHookEffectListMount` или `commitHookEffectListUnmount` (effect), и
  кладёт время сэмпла на этот компонент или effect. Строка кадра получает `React renders: …; React effects: …`, по три самых
  долгих.
- Почему здесь: тикет называет `test/e2e/frame-budget.ts` — судья кадров и строки медленных кадров; `jsIn` уже обходит стек
  каждого сэмпла ради входа. Что React вызывает компонент только из этих функций и что bundle их имена сохраняет — проверено
  по собранному `index-YpvLiJoi.js` того же commit-а (Итог, четвёртый раунд).
- Без него: следующий красный retry снова назовёт функции React и не скажет, какой компонент рисуется в конце turn-а.
- Требование: [Что строить, пункт 1](../issues/214-red-main-frame-budget-длинный-кадр-при-стриминге.md#что-строить)
- Риски и пробелы test-ов: test `test/unit/frame-budget.test.ts` («names the React component…») строит profile со стеками
  render, effect и вложенного render-а; мутанты «внешний компонент вместо внутреннего» и «effect считается render-ом» его
  краснят. Что имена React-а в сборке останутся такими же после обновления React, test не проверяет: тогда строка скажет
  `none`.

## 3. Весь profile — в вывод test-а

Code: `test/e2e/frame-budget.spec.ts:460-466` · key lines: 464,465

```ts
    const profiled = stopProfile === undefined ? null : await stopProfile()
    // The whole profile goes with the test's output (CI keeps it with a failed run): the lines name five functions of
    // a slow frame, DevTools (Performance, Load profile) opens all of it. Epoch of its start: the line below.
    if (profiled !== null) {
      writeFileSync(test.info().outputPath('renderer.cpuprofile'), JSON.stringify(profiled.profile))
      console.info(`[frames] js profile: renderer.cpuprofile in the test's output, started at ${new Date(profiled.startAt).toISOString()}`)
    }
```

- Что делает: на retry, где profile пишется, кладёт его целиком в папку вывода test-а и печатает время его начала по эпохе,
  чтобы сопоставить сэмплы со строками медленных кадров.
- Почему здесь: тикет называет `test/e2e/frame-budget.spec.ts`; в artifact упавшего run-а 47646074824 эта папка уже лежала
  (снимки `frames-*.png` пишутся туда же).
- Без него: строка кадра — единственное, что остаётся от profile-а; всё, что не попало в пятёрку, теряется.
- Требование: [Что строить, пункт 1](../issues/214-red-main-frame-budget-длинный-кадр-при-стриминге.md#что-строить)
- Риски и пробелы test-ов: unit test-а на запись файла нет, это e2e; размер файла на runner-е не мерен (сэмпл раз в 1 ms за
  около 19 s streaming run-а).

## 4. Что сознательно не меняли

Код приложения: причина кадра — широкая синхронная перерисовка React, но компонент не назван, а `keepOutKey` (10 ms) или
перепривязка d3-drag (11 ms) кадр под 200 ms не опустят. Бюджет 200 ms, судья кадров и timeout-ы. Trace Playwright со
снимками DOM (`test/e2e/helpers.ts:356`), который даёт кадры до 152 ms в начале частей, — вне следа тикета.

## 5. Как проверено

- `node scripts/vitest-electron.mjs test/unit/frame-budget.test.ts` — exit 0, 49 test-ов; с каждым из двух мутантов — exit 1.
- `gate fast` — exit 0 (lint, typecheck, test).

## Проверить себя

1. Почему компонент — кадр прямо над `renderWithHooks`, а не самый внешний кадр кода renderer-а, как вход?
   Answer: самый внешний кадр конца turn-а — microtask React-а, он один на всю работу; компонент же React вызывает из
   `renderWithHooks`, и всё, что он вызвал, лежит выше него на стеке.
   Lines: `test/e2e/frame-budget.ts:438-441`
2. Почему при вложенном render-е берётся внутренний компонент?
   Answer: обход идёт от листа вверх и берёт первое совпадение (`component === undefined`), то есть ближайший к сэмплу
   компонент, который и делал эту работу.
   Lines: `test/e2e/frame-budget.ts:439-440`
3. Почему profile пишется в файл, хотя строка кадра уже его разбирает?
   Answer: строка показывает пять функций и три входа; работа конца turn-а размазана по функциям короче 10 ms, и разобрать
   её можно только по всему дереву вызовов.
   Lines: `test/e2e/frame-budget.spec.ts:463-465`
