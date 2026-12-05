# Code story — worfy-polish 214: Красный `main`: e2e бюджета кадров при стриминге Session ловит одиночный кадр 200–700 ms

Kind: pr · Epic: worfy-polish · Ticket: 214 · PR: - · Language: ru

## 1. Что было не так

`test/e2e/frame-budget.spec.ts` падал на `main` с кадром 200–700 ms при p95 около 34 ms. По логам CI длинный кадр бывает
во всех трёх частях streaming run-а (Canvas, Session view, Ticket card). В красных run-ах кадров длиннее 100 ms около
1 %, а в двух run-ах больше (p99 115.7 и 134.9 ms). Test печатал только p95, p99 и максимум каждой части, поэтому лог не говорил, чем занят такой кадр. Разовый
замер в Node самой большой работы renderer-а на этой fixture (ответ `claudeHome.subagentsPushed` о 1700 Subagent-ах,
около 2.4 MB) дал около 12 ms на ответ: этого мало для 200–700 ms. Причина по коду не доказана, и PR добавляет запись
из пункта 1 ticket-а.

- Требование: [Что происходит](../issues/214-red-main-frame-budget-длинный-кадр-при-стриминге.md#что-происходит)

## 2. Медленные кадры запоминаются со временем по эпохе

Code: `test/e2e/frame-budget.spec.ts:117-125` · key lines: 121,122

```ts
    const tick = (now: number): void => {
      if (!state.on) return
      if (last !== undefined) {
        state.intervals.push(now - last)
        const origin = page.performance.timeOrigin
        if (now - last >= slowMs) state.slow.push({ startAt: origin + last, endAt: origin + now, ms: now - last })
      }
      last = now
      page.requestAnimationFrame(tick)
```

- Что делает: тот же цикл `requestAnimationFrame`, что считал интервалы. Каждый интервал от `SLOW_FRAME_MS` (100 ms)
  он кладёт отдельно, с началом и концом в миллисекундах от эпохи (`performance.timeOrigin` плюс время кадра).
- Почему здесь: Ticket называет этот файл. Время от эпохи нужно, чтобы кадр renderer-а и блок из лога watchdog-а main
  сравнивались в одной шкале.
- Без него: нельзя сказать, что пришло в длинном кадре: известна только его длина.
- Требование: [Что строить, пункт 1](../issues/214-red-main-frame-budget-длинный-кадр-при-стриминге.md#что-строить)
- Риски и пробелы test-ов: цикл работает только в окне Electron. Unit test его не запускает, а e2e локально не запускался
  (запрет brief-а).

## 3. Окно записывает long animation frame-ы

Code: `test/e2e/frame-budget.ts:300-324` · key lines: 313,314,320

```ts
  const take = (entries: unknown[]): void => {
    for (const entry of entries as Entry[]) {
      const end = entry.startTime + entry.duration
      longFrames?.push({
        startAt: origin + entry.startTime,
        ms: entry.duration,
        blockingMs: entry.blockingDuration ?? 0,
        renderMs: entry.renderStart ? end - entry.renderStart : 0,
        styleAndLayoutMs: entry.styleAndLayoutStart ? end - entry.styleAndLayoutStart : 0,
        scripts: (entry.scripts ?? []).map((script) => ({ invoker: script.invoker ?? '', type: script.invokerType ?? '', source: where(script), ms: script.duration })),
      })
    }
  }
  const observer = Observer === undefined || longFrames === null ? null : new Observer((list) => take(list.getEntries()))
  observer?.observe({ type: 'long-animation-frame' })
  page.__worfyWatch = {
    events,
    longFrames,
    stop: () => {
      // The entries the browser has not delivered yet: the last long frame of the run may be one of them.
      if (observer !== null) take(observer.takeRecords())
      observer?.disconnect()
      page.worfy.off(id)
    },
  }
```

- Что делает: часть `watchInWindow`, которая выполняется в окне. Она наблюдает записи Chromium `long-animation-frame`:
  сколько поток renderer-а был занят, сколько ушло на render, style и layout и какие script-ы шли. При остановке она
  забирает записи, которые браузер ещё не отдал (`takeRecords`). Без поддержки этого типа записи `longFrames` равен
  `null`, `observe` не вызывается, и строка скажет «not measured». Из событий окно слушает только `agent.event` (строки
  выше фрагмента).
- Почему здесь: Ticket просит в пункте 1 записать события стрима в длинном кадре. Long animation frame-ы отличают кадр,
  в котором занят renderer, от кадра, который ждал другой процесс. Это решение этого PR, в ticket-е его нет.
- Без него: даже со временем кадра неизвестно, чей это был кадр, renderer-а или main. Без `observe` записей нет вовсе, и
  каждый медленный кадр ложно читался бы как «renderer: no long animation frame».
- Требование: [Что строить, пункт 1](../issues/214-red-main-frame-budget-длинный-кадр-при-стриминге.md#что-строить)
- Риски и пробелы test-ов: Playwright отправляет функцию в окно её текстом. Unit test пересоздаёт её из текста и гоняет на
  поддельном окне. Его PerformanceObserver отдаёт записи только после `observe` типа `long-animation-frame` и держит
  неотданные для `takeRecords`. Настоящий Chromium функцию не исполнял: поддерживает ли Electron 44 этот тип, покажет
  первый CI run.

## 4. Main записывает остальные события окна, не трогая payload

Code: `test/e2e/frame-budget.ts:346-366` · key lines: 352,354,355,364

```ts
export function watchSentInMain(window: SendingWindow): void {
  const main = globalThis as unknown as { performance: { timeOrigin: number; now(): number }; __worfySent?: { events: StreamEventAt[]; own: SendingWindow['webContents']['send'] } }
  const contents = window.webContents
  const own = contents.send
  const events: StreamEventAt[] = []
  main.__worfySent = { events, own }
  contents.send = function (this: unknown, channel: string, ...args: unknown[]): void {
    const name = channel.startsWith('worfy:') ? channel.slice('worfy:'.length) : channel
    if (name !== 'agent.event') events.push({ at: main.performance.timeOrigin + main.performance.now(), name: `${name} (sent)` })
    own.call(this, channel, ...args)
  }
}

/** Runs in main: the events sent since watchSentInMain, the window's own `send` given back; none for one never watched. */
export function sentInMain(window: SendingWindow): StreamEventAt[] {
  const main = globalThis as unknown as { __worfySent?: { events: StreamEventAt[]; own: SendingWindow['webContents']['send'] } }
  const watch = main.__worfySent
  if (watch === undefined) return []
  window.webContents.send = watch.own
  delete main.__worfySent
  return watch.events
```

- Что делает: в main, на измеряемом окне, оборачивает `webContents.send`. Каждое событие, кроме `agent.event`,
  записывается по имени channel-а со временем отправки, и событие уходит дальше без изменений. `sentInMain` возвращает
  окну его `send`.
- Почему здесь: review раунда 1 нашёл, что listener на каждом channel-е в окне сам нагружает измерение: bridge копирует
  payload каждому listener-у в потоке renderer-а, а ответ о Subagent-ах — около 2.4 MB в секунду. Все события main
  отправляет через `send` окна (`src/main/ipc/index.ts`, `emit`).
- Без него: в строке медленного кадра не было бы событий других channel-ов, или их запись сама удлиняла бы кадры.
- Требование: [Что строить, пункт 1](../issues/214-red-main-frame-budget-длинный-кадр-при-стриминге.md#что-строить)
- Риски и пробелы test-ов: время — момент отправки в main, не приход в окно. Событие, отправленное в конце кадра, может
  прийти в окно в следующем. Обёртку проверяет unit test на поддельном окне; в настоящем Electron она не запускалась.

## 5. Одна строка на медленный кадр

Code: `test/e2e/frame-budget.ts:221-258` · key lines: 221,226,234,237,245

```ts
const overlaps = (frame: SlowFrame, at: number, ms: number): boolean => at < frame.endAt && at + ms > frame.startAt
const fixed = (value: number): number => Math.round(value)

function eventsIn(frame: SlowFrame, events: readonly StreamEventAt[]): string {
  const counts = new Map<string, number>()
  for (const event of events) if (event.at > frame.startAt && event.at <= frame.endAt) counts.set(event.name, (counts.get(event.name) ?? 0) + 1)
  if (counts.size === 0) return 'events: none'
  const sorted = [...counts].sort(([a, one], [b, other]) => other - one || a.localeCompare(b))
  return `events: ${sorted.map(([name, count]) => `${name} ×${count}`).join(', ')}`
}

function rendererIn(frame: SlowFrame, longFrames: readonly LongAnimationFrame[] | null): string {
  if (longFrames === null) return 'renderer: long animation frames not measured'
  const inFrame = longFrames.filter((each) => overlaps(frame, each.startAt, each.ms)).sort((a, b) => a.startAt - b.startAt)
  if (inFrame.length === 0) return 'renderer: no long animation frame'
  const one = (each: LongAnimationFrame): string => {
    const scripts = [...each.scripts].sort((a, b) => b.ms - a.ms).slice(0, 3)
    const named = scripts.length === 0 ? 'no script' : `scripts ${scripts.map((script) => `${script.invoker} ${fixed(script.ms)} ms at ${script.source || script.type}`).join(', ')}`
    return `a long animation frame of ${fixed(each.ms)} ms (blocking ${fixed(each.blockingMs)} ms, render ${fixed(each.renderMs)} ms, style and layout ${fixed(each.styleAndLayoutMs)} ms), ${named}`
  }
  return `renderer: ${inFrame.map(one).join('; ')}`
}

function mainIn(frame: SlowFrame, blocks: readonly MainBlock[]): string {
  const inFrame = blocks.filter((block) => overlaps(frame, block.at, block.ms)).sort((a, b) => a.at - b.at)
  if (inFrame.length === 0) return 'main: no block over 200 ms'
  return `main: ${inFrame.map((block) => `a block of ${block.ms} ms, ${block.label}`).join('; ')}`
}

/** One line per slow frame, in the order of time: its part, length and time, and what came in it. */
export function slowFrameLines(
  frames: readonly SlowFrame[],
  seen: { events: readonly StreamEventAt[]; longFrames: readonly LongAnimationFrame[] | null; mainBlocks: readonly MainBlock[] },
): string[] {
  return [...frames]
    .sort((a, b) => a.startAt - b.startAt)
    .map((frame) => `[frames] slow frame of ${round(frame.ms)} ms in part ${frame.part} at ${new Date(frame.startAt).toISOString()}: ${eventsIn(frame, seen.events)}; ${rendererIn(frame, seen.longFrames)}; ${mainIn(frame, seen.mainBlocks)}`)
}
```

- Что делает: для каждого медленного кадра считает события в нём по имени и называет long animation frame-ы renderer-а и
  блоки main, которые с ним пересекаются, в порядке времени. Пустой случай назван словами: «no long animation frame»
  значит, что поток renderer-а был свободен.
- Почему здесь: Ticket называет `test/e2e/frame-budget.ts` для судьи кадров. Чистая функция здесь проверяется unit
  test-ом без Playwright, как остальной код файла.
- Без него: записанные данные пришлось бы разбирать по сырым массивам в логе.
- Требование: [Что строить, пункт 1](../issues/214-red-main-frame-budget-длинный-кадр-при-стриминге.md#что-строить)
- Риски и пробелы test-ов: границы пересечения проверены mutant-ами (событие на конце кадра, запись, начатая до кадра).
  Блоки main короче 200 ms watchdog не пишет, и строка их не покажет.

## 6. Печать после streaming run-а и до вердикта

Code: `test/e2e/frame-budget.spec.ts:378-386` · key lines: 381,382,384,386

```ts
    const stats = frameStats(intervals)
    console.info(frameLine(FRAMES_SCENARIO, stats, durationMs))
    // What came in each slow frame. The watchdog writes a block at its next tick: one tick more, and its log has them all.
    const { events, longFrames } = await window.evaluate(seenInWindow)
    const sent = await measured.evaluate(sentInMain)
    const seen = { events: [...events, ...sent], longFrames }
    await delay(WATCHDOG_TICK_MS + 100)
    const slow = parts.flatMap((part) => part.slow.map((frame) => ({ part: part.name, ...frame })))
    for (const line of slowFrameLines(slow, { ...seen, mainBlocks: await mainBlocks(user.dataDir) })) console.info(line)
```

- Что делает: останавливает запись в окне и в main, складывает события обеих сторон, ждёт один tick watchdog-а (1 s),
  читает его лог из data folder fixture и печатает строки до `expect`, так что красный run их тоже покажет.
- Почему здесь: watchdog пишет блок на следующем tick-е (`src/main/perf/watchdog.ts`), поэтому без паузы последний блок мог
  не попасть в лог.
- Без него: строки печатались бы только у зелёного run-а или без блоков main.
- Требование: [Что строить, пункт 3](../issues/214-red-main-frame-budget-длинный-кадр-при-стриминге.md#что-строить)
- Риски и пробелы test-ов: пауза добавляет около 1.1 s к test-у. Timeout test-а (300 s) и бюджет 200 ms не менялись.

## 7. Что сознательно не меняли

Бюджет 200 ms, судья кадров, timeout-ы test-а и `test/perf/known/frames/`. Код renderer-а тоже не менялся: по чтению кода и
замеру в Node причина не доказана, и исправление вслепую могло бы скрыть её от следующего CI run.

## 8. Как проверено

- `node scripts/vitest-electron.mjs test/unit/frame-budget.test.ts` — exit 0, 36 test-ов. Новые test-ы были красными до
  кода: 10 в первом раунде, 7 в раунде review.
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.
- Шесть mutant-ов `test/e2e/frame-budget.ts` первого раунда, каждый красный (exit 1): событие на конце кадра не
  считается; пересечение без длины записи; четыре script-а вместо трёх; `agent.event` без типа; render считается от
  начала кадра; watch не отписывается.
- Шесть mutant-ов раунда review, каждый красный (exit 1): нет вызова `observe`; нет `takeRecords`; main записывает и
  `agent.event`; `sentInMain` не возвращает `send`; обёртка не передаёт событие дальше; `observe` без поддержки типа.
- e2e и приложение локально не запускались (запрет brief-а).

## Проверить себя

1. Медленный кадр напечатан с «renderer: no long animation frame». Что это говорит о причине?
   - Ответ: поток renderer-а в этом кадре не был занят долгой задачей, кадр ждал другой процесс (main или GPU), и смотреть надо
   на часть строки «main».
   - Строки: `test/e2e/frame-budget.ts:234-235`
2. Почему перед чтением лога watchdog-а test ждёт `WATCHDOG_TICK_MS + 100`?
   - Ответ: watchdog записывает блок не сразу, а на следующем своём tick-е; без паузы блок в конце run-а мог не попасть в лог.
   - Строки: `test/e2e/frame-budget.spec.ts:380-384`
3. Почему `watchInWindow` не может вызвать `overlaps` или другую функцию модуля?
   - Ответ: Playwright отправляет функцию в окно её текстом; имена вне её тела там не определены, и вызов упадёт.
   - Строки: `test/e2e/frame-budget.ts:300-314`

## 9. Что нашёл review и что осталось

> VERIFIED
>
> Round 2 (delta 5b4b3162c..862aef219). The med finding of round 1 is fixed: the fake observer (`test/unit/frame-budget.test.ts:347`) delivers entries only after `observe({ type: 'long-animation-frame' })`; mutant "no observe" → 3 of 36 red. `takeRecords()` before `disconnect()` has its own test. The main-side wrapper passes `this` and every argument on (`test/e2e/frame-budget.ts:355`), wraps only the measured window (`test/e2e/frame-budget.spec.ts:315`), sees every event (all go through `emit`, `src/main/ipc/index.ts:221`), adds only `startsWith` + `push` per send, and `sentInMain` restores the original `send`; mutant "send not restored" is red. The window listens only to `agent.event`, so no payload is copied per channel in the renderer.
>
> Not blocking (low):
> - `test/unit/frame-budget.test.ts:470` — the fake `webContents.send` keeps only the channel name: mutants "payload dropped" and "`this` dropped" survive the unit tests (the macOS e2e would catch both).
>
> Lens spec (round 1): VERIFIED — item 1 measurement present; budget 200 ms, timeouts and the judge unchanged.
>
> Commands: `node scripts/vitest-electron.mjs test/unit/frame-budget.test.ts` — exit 0, 36/36; `pnpm typecheck` — exit 0; eslint on 3 files — exit 0.
>
> Review depth: medium — the ticket
> Review tokens: 111997

Code: `test/unit/frame-budget.test.ts:347-347` · key lines: 347

```ts
          return {
```

Code: `test/e2e/frame-budget.ts:355-355` · key lines: 355

```ts
    own.call(this, channel, ...args)
```

Code: `test/e2e/frame-budget.spec.ts:315-315` · key lines: 315

```ts
    const measured = await app.browserWindow(window)
```

Code: `src/main/ipc/index.ts:221-221` · key lines: 221

```ts
  target.send(IPC_CHANNEL_PREFIX + definition.name, parsed.data)
```

Code: `test/unit/frame-budget.test.ts:470-470` · key lines: 470

```ts
    function fakeBrowserWindow() {
```
