# Code story — worfy-polish 214: Красный `main`: e2e бюджета кадров при стриминге Session ловит одиночный кадр 200–700 ms

Kind: pr · Epic: worfy-polish · Ticket: 214 · PR: - · Language: ru

## 1. Что было не так

CI run 47720724299 (PR #2759) снова дал одиночные кадры 233–466 ms в частях `canvas` и `library`: долгий кадр анимации
без blocking-а, render 1–14 ms, script-а нет, CPU всех процессов низкий. Окно в таких кадрах не считает, а ждёт. Строки
медленных кадров не отличают ожидание стадии GPU или показа кадра (A) от остановки всего процесса или виртуальной машины
runner-а (B). Этот PR ничего не чинит: он добавляет на retry trace Chromium-а и три числа из него в строку медленного кадра.

- Требование: [Итог, новый красный run 2026-12-07](../issues/214-red-main-frame-budget-длинный-кадр-при-стриминге.md#итог)

## 2. Trace — только на retry, вокруг каждой части

Code: `test/e2e/frame-budget.spec.ts:497-512` · key lines: 499, 502, 508, 509

```ts
    const measurePart = async (name: string, during: () => Promise<void>): Promise<void> => {
      // Only a retry traces too, with the same gate as the profile: the first attempt keeps the timing it is judged by.
      const stopTrace = tracing ? await traceApp(app, cdp, name, test.info().outputPath(`trace-${name}.json`)) : null
      let part: Awaited<ReturnType<typeof recordFrames>>
      try {
        part = await recordFrames(cdp, async () => {
          stopReleases = await releaseDeltas(app)
          await during()
        })
        await stopReleases?.()
        stopReleases = undefined
      } finally {
        const trace = await stopTrace?.()
        if (trace) traces.push(trace)
      }
      parts.push({ name, ...part })
```

- Что делает: на retry (`tracing` — это `profilesAttempt(test.info().retry)`) перед записью кадров части запускает trace
  всех процессов через `contentTracing` Electron-а (`traceApp`) и ставит в окне метку `worfy-frames-trace`; после записи
  кадров и остановки потока дельт пишет trace в `trace-<часть>.json` вывода test-а. Остановка — в `finally`, так что trace
  не остаётся включённым, если часть упала. Буфер trace-а — `TRACE_BUFFER_KB` (32 MB вместо 100 MB по умолчанию у
  Electron-а), а файл больше `TRACE_READ_MAX_BYTES` (64 MB) test не читает и пишет об этом строку (`traceReadRefusal`):
  на CI Mac runner-е свободно 57–92 MB (review PR #2763, раунд 2).
- Почему здесь: бриф называет `measurePart` и тот же gate, что у profile-а; ticket называет `test/e2e/frame-budget.spec.ts`
  в разделе файлов. Первая попытка trace не пишет, чтобы судимая попытка сохранила свой тайминг (бриф, пункт 4).
- Без него: в следующем красном run-е опять не будет данных, чтобы отличить A от B.
- Требование: [Что строить, пункт 1](../issues/214-red-main-frame-budget-длинный-кадр-при-стриминге.md#что-строить)
- Риски и пробелы test-ов: unit test-ы этот код не гоняют, e2e локально не запускался. Сколько запись trace-а добавляет к
  кадрам retry и какого размера файлы, не измерено. Остановка trace-а идёт до снимка `screenshot`, вне измеряемого окна.

## 3. Три числа на кадр и время trace-а на часах кадров

Code: `test/e2e/frame-budget.ts:517-523` · key lines: 519, 521, 522

```ts
export function traceIn(frame: SlowFrame, trace: TraceSeen | undefined): string {
  if (trace === undefined) return 'trace: n/a, not recorded'
  const mark = trace.events.find((event) => event.name === TRACE_MARK)
  if (mark === undefined) return 'trace: n/a, no mark to put it on the epoch'
  const toEpoch = (ts: number): number => trace.markAt + (ts - mark.ts) / 1000
  return `trace: ${pipelineIn(frame, slicesOf(trace.events, toEpoch), mark.pid)}; ${offCpuIn(frame, trace.events, mark.pid, toEpoch)}; ${beginFrameGapIn(frame, trace.events, mark.pid, toEpoch)}`
}
```

- Что делает: находит в trace-е метку окна; её время в trace-е и её время на часах кадров (`markAt`) переводят любое время
  trace-а на часы кадров. Процесс метки — renderer окна: только его главный поток и его BeginFrame-ы идут в (b) и (c).
  Дальше три числа: (a) самая длинная стадия PipelineReporter-а renderer-а окна (процесс метки; review PR #2763, раунд 2),
  пересекающая кадр, и самая длинная стадия внутри неё;
  (b) время вне CPU главных потоков; (c) самый длинный промежуток между BeginFrame-ами.
- Почему здесь: бриф просит `traceIn` рядом с `cpuIn` в `test/e2e/frame-budget.ts`. Категорию `blink.user_timing` к
  списку брифа добавил этот PR: без неё метки в trace-е нет и время trace-а не на чём положить на кадры (так её предлагал
  разбор `214-stalls-analysis`).
- Без него: время trace-а (микросекунды монотонных часов) не сравнить со временем кадров (epoch из `performance.timeOrigin`).
- Требование: [Что строить, пункт 1](../issues/214-red-main-frame-budget-длинный-кадр-при-стриминге.md#что-строить)
- Риски и пробелы test-ов: test-ы гоняют `traceIn` на ручном JSON; что Electron 44 пишет PipelineReporter как вложенные
  async-события `b`/`e` с общим `id2`, а метку — с тем же `ts`, что её `startTime`, проверено не на настоящем trace-е.
  Если формат иной, строка скажет `n/a`, а не упадёт.

## 4. Время вне CPU — по задачам главных потоков

Code: `test/e2e/frame-budget.ts:478-495` · key lines: 480, 486, 490, 493, 495

```ts
  const lastEnd = new Map<string, number>()
  // The end of each kind's last task, on the epoch: a frame after it is past the trace's end (its buffer full), not idle.
  const lastEndAt = new Map<string, number>()
  for (const task of tasks) {
    const thread = `${task.pid}:${task.tid}`
    const kind = threads.get(thread)!
    off.set(kind, off.get(kind) ?? 0)
    // A task inside another of its thread is in that one's time already.
    if (task.ts < (lastEnd.get(thread) ?? -Infinity)) continue
    const dur = task.dur!
    lastEnd.set(thread, task.ts + dur)
    const startAt = toEpoch(task.ts)
    lastEndAt.set(kind, Math.max(lastEndAt.get(kind) ?? -Infinity, startAt + dur / 1000))
    const overlap = Math.min(frame.endAt, startAt + dur / 1000) - Math.max(frame.startAt, startAt)
    if (overlap <= 0 || dur <= 0) continue
    off.set(kind, off.get(kind)! + (Math.max(0, dur - task.tdur!) / 1000) * (overlap / (dur / 1000)))
  }
  const named = ['renderer', 'gpu', 'browser'].map((kind) => (off.has(kind) && frame.startAt < lastEndAt.get(kind)! ? `${kind} ${fixed(off.get(kind)!)} ms` : `${kind} n/a`))
```

- Что делает: для потоков `CrRendererMain` (окна), `CrGpuMain` и `CrBrowserMain` складывает `dur − tdur` внешних задач
  `toplevel`: время, когда поток выполнял задачу, но не был на CPU. От задачи, которая выходит за кадр, берётся доля,
  попавшая в кадр. Задача внутри другой задачи того же потока пропускается: её время уже в внешней. Кадр, который
  начался после конца последней задачи потока, читается `n/a`, а не 0 ms: trace к этому времени уже кончился, буфер полон
  (review PR #2763, раунд 2).
- Почему здесь: бриф, пункт 2 (b): `dur − tdur` главных потоков renderer-а, GPU и browser-а за кадр.
- Без него: «CPU процессов низкий» из `cpuIn` не говорит, ждал ли поток посреди задачи или просто был свободен.
- Требование: [Что строить, пункт 1](../issues/214-red-main-frame-budget-длинный-кадр-при-стриминге.md#что-строить)
- Риски и пробелы test-ов: простой между задачами сюда не входит: машина, вставшая, пока поток свободен, видна по (c) и по
  промежутку сэмплов profile-а, а не по (b). Если Chromium не пишет `tdur`, поток читается `n/a`.

## 5. Промежуток между сэмплами profile-а

Code: `test/e2e/frame-budget.ts:868-880` · key lines: 876, 879

```ts
function sampleGapIn(frame: SlowFrame, seen: ProfileSeen): string {
  const { profile } = seen
  let at = profile.startTime
  let previous: number | undefined
  let longest: number | undefined
  for (const delta of profile.timeDeltas ?? []) {
    at += delta
    const atMs = seen.startAt + (at - profile.startTime) / 1000
    if (previous !== undefined && previous < frame.endAt && atMs > frame.startAt) longest = Math.max(longest ?? 0, atMs - previous)
    previous = atMs
  }
  return longest === undefined ? 'profile: longest gap between samples n/a' : `profile: longest gap between samples ${fixed(longest)} ms`
}
```

- Что делает: самый длинный промежуток между двумя соседними сэмплами CPU profile-а renderer-а, задевающий кадр. Сегмент
  стоит перед `js over …`.
- Почему здесь: бриф, пункт 3. Сэмплер V8 работает в своём потоке каждую 1 ms, поэтому промежуток ≥ 100 ms значит, что стоял
  весь процесс renderer-а.
- Без него: сэмплы `(idle)` в кадре не отличают поток JavaScript, который ждал, от процесса, который не работал вовсе.
- Требование: [Что строить, пункт 1](../issues/214-red-main-frame-budget-длинный-кадр-при-стриминге.md#что-строить)
- Риски и пробелы test-ов: сегмент поставлен перед `js over …`, потому что test-ы `jsIn` проверяют конец строки; порядок
  сегментов строки — выбор реализации.

## 6. Что сознательно не меняли

Бюджет 200 ms, судья кадров, ожидания, timeout-ы, список частей и `REPORT_ONLY_PARTS` (`library`). Код приложения не тронут.
Новых пределов времени в `test/` нет. Новые test-ы — в отдельном файле `test/unit/frame-trace.test.ts`, потому что
`test/unit/frame-budget.test.ts` уже 999 строк.

## 7. Как проверено

- `node scripts/vitest-electron.mjs test/unit/frame-budget.test.ts test/unit/frame-trace.test.ts test/contract/test-timeout-scale.test.ts test/contract/ci-scope-e2e.test.ts`
  — exit 0, 149 test-ов. С каждым из восьми мутантов первого раунда и четырёх второго (нет предела буфера, нет предела
  чтения, 0 ms после конца trace-а, стадии любого процесса) `test/unit/frame-trace.test.ts` — exit 1.
- `pnpm typecheck`, `pnpm lint` — exit 0. gate fast не запускался: на этом Mac он зависает в test-е с `fs.watch`.

## Проверить себя

1. Зачем окну ставить метку `worfy-frames-trace`, если trace и так пишет время каждого события?
   Answer: время trace-а идёт по монотонным часам в микросекундах, а кадры — по epoch из `performance.timeOrigin`; метка
   есть в обоих, и разница её двух времён переводит trace на часы кадров. Ещё её процесс называет renderer окна.
   Lines: `test/e2e/frame-budget.ts:519-522`
2. Почему trace не пишется в первой попытке?
   Answer: судится первая попытка, и запись trace-а может удлинить кадры; trace нужен только для разбора красного run-а,
   а CI запускает retry только после красной попытки.
   Lines: `test/e2e/frame-budget.spec.ts:498-499`
3. Какое число говорит «стоял весь процесс или машина», а какое — «ждали GPU или показа кадра»?
   Answer: время вне CPU ≥ 150 ms сразу в двух процессах (или промежуток между сэмплами profile-а ≥ 100 ms) — весь процесс
   или машина; стадия показа или GPU ≥ 150 ms при малом времени вне CPU у renderer-а — ожидание GPU или показа.
   Lines: `test/e2e/frame-budget.ts:478-495`

## 8. Что нашёл review и что осталось

> VERIFIED: PR #2763 (worfy-polish/214: a Chromium trace on the retry of the frame-budget e2e), head db2b97369. Round 1 was reviewed at medium depth and VERIFIED with three lows. Round 2 fixes all three; the orchestrator read the delta.
>
> Round 1:
> - Risk to main checked. contentTracing starts before recordFrames (spec:489) and stops in finally after stopReleases (spec:499). The trace is parsed after all parts. Only the retry is traced, the same gate as the CPU profiler.
> - Budgets, REPORT_ONLY_PARTS = {library}, timeouts and expectations are unchanged.
> - Commands: 4 files by name EXIT=0 (146); pnpm typecheck EXIT=0; pnpm lint EXIT=0. Mutants: 2 of 2 red.
>
> Round 2 (delta 476738d71..db2b97369):
> - The trace buffer is capped at TRACE_BUFFER_KB = 32 MB (before: Electron's 100 MB default). A file over TRACE_READ_MAX_BYTES = 64 MB is not parsed; one line says so. Both caps are named constants in frame-budget.ts.
> - A frame after the thread's last task prints n/a instead of 0 ms. The fixture test that locked the 0 is fixed, and a frame between two tasks still reads 0 ms.
> - PipelineReporter stages are taken only from the window's renderer, the pid of the worfy-frames-trace mark.
> - Mutants (implementer): 4 of 4 red.
> - Commands (implementer): frame-trace, frame-budget (unit), test-timeout-scale and ci-scope-e2e by name, EXIT=0 (149); pnpm typecheck, EXIT=0; pnpm lint, EXIT=0; story-check, EXIT=0; evidence-check --changed, EXIT=0.
>
> Not verified locally: the real Electron 44 trace format (tdur on toplevel tasks, id2 on b/e pairs, which process writes PipelineReporter); a mismatch shows as n/a. Also not verified: the real file size and stop/parse time. The next red retry on CI shows them.
>
> Review depth: medium — round 1 reviewer, round 2 narrow (orchestrator, delta read)
> Review tokens: 103235
