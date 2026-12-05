# Code story — worfy-polish 214: Красный `main`: e2e бюджета кадров при стриминге Session ловит одиночный кадр 200–700 ms

Kind: pr · Epic: worfy-polish · Ticket: 214 · PR: - · Language: ru

## 1. Что было не так

`test/e2e/frame-budget.spec.ts` падал на `main` с кадром 200–700 ms при p95 около 34 ms. По логам CI длинный кадр бывает
во всех трёх частях streaming run-а (Canvas, Session view, Ticket card), а в красных run-ах около 1 % кадров длиннее
100 ms. Test печатал только p95, p99 и максимум каждой части, поэтому лог не говорил, чем занят такой кадр. Разовый
замер в Node самой большой работы renderer-а на этой fixture (ответ `claudeHome.subagentsPushed` о 1700 Subagent-ах,
около 2.4 MB) дал около 12 ms на ответ: этого мало для 200–700 ms. Причина по коду не доказана, и PR добавляет запись
из пункта 1 ticket-а.

- Требование: [Что происходит](../issues/214-red-main-frame-budget-длинный-кадр-при-стриминге.md#что-происходит)

## 2. Медленные кадры запоминаются со временем по эпохе

Code: `test/e2e/frame-budget.spec.ts:116-124` · key lines: 120,121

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

## 3. Окно записывает свои события и long animation frame-ы

Code: `test/e2e/frame-budget.ts:297-315` · key lines: 298,306,312,315

```ts
  const Observer = page.PerformanceObserver
  const longFrames: LongAnimationFrame[] | null = Observer?.supportedEntryTypes?.includes('long-animation-frame') === true ? [] : null
  const observer =
    Observer === undefined || longFrames === null
      ? null
      : new Observer((list) => {
          for (const entry of list.getEntries() as Entry[]) {
            const end = entry.startTime + entry.duration
            longFrames.push({
              startAt: origin + entry.startTime,
              ms: entry.duration,
              blockingMs: entry.blockingDuration ?? 0,
              renderMs: entry.renderStart ? end - entry.renderStart : 0,
              styleAndLayoutMs: entry.styleAndLayoutStart ? end - entry.styleAndLayoutStart : 0,
              scripts: (entry.scripts ?? []).map((script) => ({ invoker: script.invoker ?? '', type: script.invokerType ?? '', source: where(script), ms: script.duration })),
            })
          }
        })
  observer?.observe({ type: 'long-animation-frame' })
```

- Что делает: часть `watchInWindow`, которая выполняется в окне. Она подписывается на все event channel-ы
  `src/shared/ipc/` (строки выше) и на записи Chromium `long-animation-frame`: сколько поток renderer-а был занят, сколько
  ушло на render, style и layout и какие script-ы шли. Без поддержки этого типа записи `longFrames` равен `null`, и строка
  скажет «not measured».
- Почему здесь: Ticket просит в пункте 1 записать события стрима в длинном кадре. Long animation frame-ы отличают кадр,
  в котором занят renderer, от кадра, который ждал другой процесс. Это решение этого PR, в ticket-е его нет.
- Без него: даже со временем кадра неизвестно, чей это был кадр, renderer-а или main.
- Требование: [Что строить, пункт 1](../issues/214-red-main-frame-budget-длинный-кадр-при-стриминге.md#что-строить)
- Риски и пробелы test-ов: Playwright отправляет функцию в окно её текстом. Unit test пересоздаёт её из текста и гоняет на
  поддельном окне, поэтому зависимость от чего-то вне функции он поймает. Настоящий Chromium её не исполнял: поддерживает ли
  Electron 44 тип `long-animation-frame`, покажет первый CI run.

## 4. Одна строка на медленный кадр

Code: `test/e2e/frame-budget.ts:220-257` · key lines: 220,225,233,236,244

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

## 5. Печать после streaming run-а и до вердикта

Code: `test/e2e/frame-budget.spec.ts:380-386` · key lines: 383,384,386

```ts
    const stats = frameStats(intervals)
    console.info(frameLine(FRAMES_SCENARIO, stats, durationMs))
    // What came in each slow frame. The watchdog writes a block at its next tick: one tick more, and its log has them all.
    const seen = await window.evaluate(seenInWindow)
    await delay(WATCHDOG_TICK_MS + 100)
    const slow = parts.flatMap((part) => part.slow.map((frame) => ({ part: part.name, ...frame })))
    for (const line of slowFrameLines(slow, { ...seen, mainBlocks: await mainBlocks(user.dataDir) })) console.info(line)
```

- Что делает: останавливает запись в окне, ждёт один tick watchdog-а (1 s), читает его лог из data folder fixture и
  печатает строки до `expect`, так что красный run их тоже покажет.
- Почему здесь: watchdog пишет блок на следующем tick-е (`src/main/perf/watchdog.ts`), поэтому без паузы последний блок мог
  не попасть в лог.
- Без него: строки печатались бы только у зелёного run-а или без блоков main.
- Требование: [Что строить, пункт 3](../issues/214-red-main-frame-budget-длинный-кадр-при-стриминге.md#что-строить)
- Риски и пробелы test-ов: пауза добавляет около 1.1 s к test-у. Timeout test-а (300 s) и бюджет 200 ms не менялись.

## 6. Что сознательно не меняли

Бюджет 200 ms, судья кадров, timeout-ы test-а и `test/perf/known/frames/`. Код renderer-а тоже не менялся: по чтению кода и
замеру в Node причина не доказана, и исправление вслепую могло бы скрыть её от следующего CI run.

## 7. Как проверено

- `node scripts/vitest-electron.mjs test/unit/frame-budget.test.ts` — exit 0, 33 test-а; новые 10 были красными до кода.
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.
- Шесть mutant-ов `test/e2e/frame-budget.ts`, каждый красный (exit 1): событие на конце кадра не считается; пересечение без
  длины записи; четыре script-а вместо трёх; `agent.event` без типа; render считается от начала кадра; watch не отписывается.
- e2e и приложение локально не запускались (запрет brief-а).

## Проверить себя

1. Медленный кадр напечатан с «renderer: no long animation frame». Что это говорит о причине?
   - Ответ: поток renderer-а в этом кадре не был занят долгой задачей, кадр ждал другой процесс (main или GPU), и смотреть надо
   на часть строки «main».
   - Строки: `test/e2e/frame-budget.ts:232-233`
2. Почему перед чтением лога watchdog-а test ждёт `WATCHDOG_TICK_MS + 100`?
   - Ответ: watchdog записывает блок не сразу, а на следующем своём tick-е; без паузы блок в конце run-а мог не попасть в лог.
   - Строки: `test/e2e/frame-budget.spec.ts:382-384`
3. Почему `watchInWindow` не может вызвать `overlaps` или другую функцию модуля?
   - Ответ: Playwright отправляет функцию в окно её текстом; имена вне её тела там не определены, и вызов упадёт.
   - Строки: `test/e2e/frame-budget.ts:297-315`
