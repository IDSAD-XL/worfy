# Code story — worfy-polish 214: Красный `main`: e2e бюджета кадров при стриминге Session ловит одиночный кадр 200–700 ms

Kind: pr · Epic: worfy-polish · Ticket: 214 · PR: - · Language: ru

## 1. Что было не так

После PR #2702 test `frame-budget` на `main` всё ещё красный: run 47569579016 (87116e42a) поймал кадры 248.9, 299.4 и
386.8 ms. Все они — в конце части `ticket`, когда обе Session заканчивают turn: сначала кадры с событиями конца turn-а
(`tool_result`, `subagent`, `background_tasks`, `result`, `state`, `text`), потом самый длинный кадр, в котором событий нет
совсем. Long animation frame-ы этих кадров — без задачи дольше 50 ms и без script-а. Работу запускает конец turn-а, а идёт
она уже после событий. По коду нашлась одна такая работа: строка агента на Ticket card пропадает в конце turn-а, и
источник Epic-ов раскладывал заново все Epic-и Project-а, а не только Epic этой карточки. Замер в Node на Mac: 5.3 ms на
10 Epic-ах по 50 Ticket-ов до правки, 0.59 ms после. Для кадра 250 ms этого мало, поэтому PR ещё и пишет CPU profile окна:
следующий красный run назовёт функции, которые занимают кадр.

- Требование: [Итог, третий раунд](../issues/214-red-main-frame-budget-длинный-кадр-при-стриминге.md#третий-раунд-2026-12-06-конец-turn-а-session)

## 2. Ключ Epic-а — только его Ticket-ы

Code: `src/renderer/canvas/sources/epics.ts:433-455` · key lines: 435,436,445,453

```ts
function ofEpic<T>(record: Readonly<Record<string, T>> | undefined, epic: string): [string, T][] {
  return Object.entries(record ?? {})
    .filter(([key]) => key.slice(0, key.lastIndexOf('/')) === epic)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
}

/**
 * The card context as `epic`'s cards read it, as one string, to tell a new one from the same: what every card reads
 * (the Stage names, the repositories) and the Epic's own Tickets' part of the per-Ticket records. A Ticket's agent line
 * comes and goes with each turn of its Session (ticket-agent-line.ts): with every Ticket's part in every Epic's key, the
 * end of one turn laid out every Epic of the Project again (worfy-polish ticket 214).
 */
const cardsKey = (cards: CardContext | undefined, epic: string): string =>
  JSON.stringify([
    cards?.stages ?? null,
    cards?.severalRepos ?? null,
    cards?.repoNames ?? null,
    ofEpic(cards?.reviewChips, epic),
    ofEpic(cards?.sideEffects, epic),
    ofEpic(cards?.limits, epic),
    ofEpic(cards?.agentLines, epic),
    ofEpic(cards?.returns, epic),
  ])
```

- Что делает: строка `inputs.cards` каждого Epic-а теперь собирается из того, что читают все карточки (имена Stage-ей,
  репозитории), и из записей по Ticket-ам (строки агента, review chip-ы, side effects, limits, returns), но только для
  Ticket-ов этого Epic-а. Ключ записи — `<epic>/<num>`, Epic — всё до последнего `/`. Записи сортируются по ключу, так что
  та же строка в другом порядке ключей — тот же ключ. Epic, чья строка не изменилась, `buildEpicNodes` берёт из кэша и не
  считает заново высоты карточек, ключ ELK и раскладку рамки.
- Почему здесь: тикет называет Ticket card-ы со строкой агента на пути стриминга. Строку `cardsKey` читает только
  `buildEpicNodes`, когда решает, изменились ли входы Epic-а.
- Без него: конец turn-а любой Session с привязанным Ticket-ом раскладывает заново все Epic-и Project-а (около 500 Ticket-ов
  на fixture heavy-user), хотя изменилась одна карточка.
- Требование: [Что строить, пункт 2](../issues/214-red-main-frame-budget-длинный-кадр-при-стриминге.md#что-строить)
- Риски и пробелы test-ов: test `test/unit/ticket-agent-line-layout.test.tsx` считает, для каких Epic-ов вызван `elkKey`; до
  правки он красный (4 из 5). Сколько времени это даёт на runner-е, test не меряет: замер на Mac — 5.3 ms → 0.59 ms. Рамки
  других Epic-ов всё равно сдвигаются, если рамка выше в колонке стала ниже: это раскладка колонки, PR её не трогает.

## 3. Что JavaScript окна делал в медленном кадре

Code: `test/e2e/frame-budget.ts:408-424` · key lines: 411,413,423

```ts
  for (let index = 0; index < samples.length; index++) {
    at += deltas[index] ?? 0
    const atMs = seen.startAt + (at - profile.startTime) / 1000
    if (atMs <= frame.startAt || atMs > frame.endAt) continue
    // The sample stands for the time until the next one; the last one for one interval.
    const ms = (deltas[index + 1] ?? PROFILE_SAMPLE_US) / 1000
    const node = byId.get(samples[index]!)
    if (node === undefined) continue
    sampled += ms
    const name = functionLabel(node.callFrame, seen.source)
    self.set(name, (self.get(name) ?? 0) + ms)
    // The outermost frame of worfy's code on the sample's stack: what started this work.
    let entry: ProfileFrame | undefined
    for (let id: number | undefined = node.id; id !== undefined; id = parentOf.get(id)) {
      const frameOf = byId.get(id)?.callFrame
      if (frameOf !== undefined && seen.ownCode(frameOf.url)) entry = frameOf
    }
```

- Что делает: каждый сэмпл CPU profile-а окна переводится на время эпохи и, если он внутри медленного кадра, считается
  за время до следующего сэмпла. Время копится по функции, в которой сэмпл стоял (сюда же попадают `(idle)`,
  `(garbage collector)` и `(program)`), и по внешней функции кода renderer-а на его стеке — тому, что запустило работу.
  Строка медленного кадра получает часть `js over <N> ms sampled: …; entries of worfy's code: …`.
- Почему здесь: тикет (пункт 1) велит добавить в test запись, если причину не видно из того, что он уже пишет. Long
  animation frame-ы не называют script в кадрах конца turn-а, а CPU процессов говорит только, что renderer занят.
- Без него: следующий красный run опять покажет «renderer занят, script-а нет», и причину снова придётся угадывать.
- Требование: [Что строить, пункт 1](../issues/214-red-main-frame-budget-длинный-кадр-при-стриминге.md#что-строить)
- Риски и пробелы test-ов: unit test-ы держат подсчёт на собранном вручную profile-е; мутанты (самая внутренняя функция
  вместо внешней, вес сэмпла по времени до него, сэмплы вне кадра) красные. Что Playwright даёт сессию DevTools окну
  Electron на runner-е и сколько стоит сэмпл раз в 1 ms, локально не проверено: e2e идёт только в CI. Без сессии test печатает
  `[frames] js profile: not recorded (…)` и судит кадры как раньше. React собран в тот же bundle: у работы, которую
  планирует его scheduler (`performWorkUntilDeadline`), входом будет функция React, а не код worfy.

## 4. Profile — только на retry, на время streaming run-а

Code: `test/e2e/frame-budget.spec.ts:389-392` · key lines: 391,392

```ts
    await app.evaluate(watchCpuInMain, CPU_SAMPLE_MS)
    // Only a retry samples the renderer (profilesAttempt): the first attempt is measured as the empty Canvas was, clean.
    if (profilesAttempt(test.info().retry)) stopProfile = await profileWindow(window)
    else console.info('[frames] js profile: not on the first attempt; a retry records it')
```

- Что делает: profile запускается только на retry (`profilesAttempt` в `test/e2e/frame-budget.ts`: `retry > 0`). Первая
  попытка меряет кадры без него. `profileWindow` открывает сессию DevTools окна и запускает profile с сэмплом раз в 1 ms;
  его начало кладётся посередине между временем окна до и после `Profiler.start`, погрешность печатается. Остановка — после
  трёх частей run-а, ещё раз в `finally`, и сразу, если после старта что-то упало.
- Почему здесь: review PR #2716, раунд 1: сэмпл раз в 1 ms шёл внутри измеряемой части каждой попытки, а пустой Canvas
  меряется без него, и цену сэмплов никто не мерил. CI делает retry только после красной попытки.
- Без него: profile на первой попытке сам может добавить кадрам время внутри бюджета 200 ms.
- Требование: [Что строить, пункт 1](../issues/214-red-main-frame-budget-длинный-кадр-при-стриминге.md#что-строить)
- Риски и пробелы test-ов: решение держит unit test `profilesAttempt`, мутант `retry >= 0` красный. Кадры retry с
  profile-ом могут быть чуть длиннее, чем без него. Бюджет 200 ms, судья кадров и timeout-ы test-а не менялись.

## 5. Что сознательно не меняли

Бюджет 200 ms, `judgeFrames` и `test.setTimeout`; записи в `test/perf/known/frames/` нет. Другие кандидаты конца turn-а —
полный ответ `claudeHome.watchSubagents`, `ledger.read` по смене `costUsd`, проход Canvas-а по всем Node-ам на новый массив
любого источника — в «Итог» тикета названы, но не тронуты: их цену покажет строка `js …` следующего красного run-а.

## 6. Как проверено

- `node scripts/vitest-electron.mjs test/unit/ticket-agent-line-layout.test.tsx` — exit 1 до правки (4 из 5), exit 0 после.
- `node scripts/vitest-electron.mjs test/unit/frame-budget.test.ts test/unit/ticket-agent-line-layout.test.tsx` — exit 0.
- 26 test-файлов модулей `sources/epics.ts` и `test/e2e/frame-budget.ts` — exit 0; `pnpm typecheck` и `pnpm lint` — exit 0.
- Мутанты (8) красные. Test `frame-budget` локально не запускался: e2e идёт только в CI.

## Проверить себя

1. Почему конец turn-а одной Session раскладывал заново все Epic-и, хотя изменилась одна карточка?
   Answer: строка входов каждого Epic-а включала записи по Ticket-ам всего Project-а, так что пропавшая строка агента меняла
   ключ у всех Epic-ов; теперь `ofEpic` оставляет в ключе только Ticket-ы этого Epic-а.
   Lines: `src/renderer/canvas/sources/epics.ts:435-453`
2. Почему вход работы — самая внешняя функция кода renderer-а на стеке, а не та, в которой стоял сэмпл?
   Answer: функция сэмпла — чаще всего внутренности React или сборки; внешняя функция renderer-а — это listener IPC, callback
   rAF или таймер, который эту работу начал, и по нему видно, какое событие конца turn-а её запустило.
   Lines: `test/e2e/frame-budget.ts:421-423`
3. Почему каждый сэмпл весит время до следующего, а не до предыдущего?
   Answer: сэмпл говорит, что поток был в этой функции с этого момента; время до следующего сэмпла он и представляет, а
   время до предыдущего принадлежит прошлому сэмплу.
   Lines: `test/e2e/frame-budget.ts:412-413`

## 7. Что нашёл review и что осталось

> VERIFIED
>
> Narrow round 2 of worfy-polish/214 (branch worfy-polish/214-turn-end) on head 0c56685c5530882c48b54efa46c2d9b6858e1887. Lens: perf. In round 1 the correctness lens gave VERIFIED.
> - Round 1 finding closed. The CPU profile starts only on a retry: `test/e2e/frame-budget.spec.ts:391` calls `profilesAttempt(test.info().retry)` (`test/e2e/frame-budget.ts:319`, `retry > 0`). The first attempt opens no CDP session; the only `newCDPSession` is in `profileWindow` (`:188`). The mutant `retry >= 0` is red.
> - If the profile start fails, the catch now stops the profile and detaches (`frame-budget.spec.ts:214-215`).
> - «Итог» now says the fix saves JS work, not React redraws, and that React scheduler entries show as React functions. `test/unit/ticket-agent-line-layout.test.tsx:86-93` checks identity with `toBe`.
> - Noted (low): with `retries: CI_RETRIES` the retry that records the profile is the deciding attempt. «Итог» says so.
>
> This PR does not fix the frames over 200 ms, and ticket 214 stays open: its cause is not yet proven. After the land, 214 is re-blocked until a red run with a `js …` profile line names the functions.
>
> Commands: `node scripts/vitest-electron.mjs test/unit/frame-budget.test.ts test/unit/ticket-agent-line-layout.test.tsx` exit 0 (53 tests); the mutant: exit 1.
>
> Review depth: medium — ticket header
> Review tokens: 108431

Code: `test/e2e/frame-budget.spec.ts:391-391` · key lines: 391

```ts
    if (profilesAttempt(test.info().retry)) stopProfile = await profileWindow(window)
```

Code: `test/e2e/frame-budget.ts:319-319` · key lines: 319

```ts
export const profilesAttempt = (retry: number): boolean => retry > 0
```

Code: `test/unit/ticket-agent-line-layout.test.tsx:86-93` · key lines: 86

```tsx
    // The same objects, as before this ticket too (polish 152 kept the Nodes of a frame laid out alike): what the change
    // saves is the work of laying b and c out, not a redraw of their cards.
    for (const epic of ['b', 'c']) {
      const before = ids(during, epic)
      const after = ids(ended, epic)
      expect(after).toHaveLength(before.length)
      after.forEach((node, index) => expect(node).toBe(before[index]))
    }
```
