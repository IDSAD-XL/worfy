# Code story — worfy-polish 214: Красный `main`: e2e бюджета кадров при стриминге Session ловит одиночный кадр 200–700 ms

Kind: pr · Epic: worfy-polish · Ticket: 214 · PR: - · Language: ru

## 1. Что было не так

Первый PR этого ticket-а добавил строку на каждый медленный кадр streaming run-а. Красный push run 47560449178
напечатал 17 таких строк (кадры 100–332 ms во всех трёх частях). В них 25 long animation frame-ов renderer-а: у 24
blocking 0 ms, у одного 19 ms, render не больше 25 ms, script-а нет ни в одном; в main блоков больше 200 ms нет.
blocking 0 ms значит, что ни одна задача потока renderer-а не шла 50 ms и дольше. Поэтому ни script, ни пауза сборки
мусора этого потока (она идёт внутри задачи) кадр не удлиняли: поток ждал. Чего ждал — процесса GPU, compositor-а или
растеризации renderer-а, или кадр просто не запросили — строки не говорят. Этот PR добавляет запись, которая это
назовёт; исправления в коде нет.

- Требование: [Итог, второй PR](../issues/214-red-main-frame-budget-длинный-кадр-при-стриминге.md#второй-pr-красный-run-47560449178-и-запись-cpu-процессов)

## 2. Main замеряет CPU каждого процесса раз в 100 ms

Code: `test/e2e/frame-budget.ts:329-342` · key lines: 335,336,341

```ts
export function watchCpuInMain(electron: MetricsElectron, everyMs: number): void {
  const main = globalThis as unknown as { performance: { timeOrigin: number; now(): number }; __worfyCpu?: { samples: CpuSample[]; timer: ReturnType<typeof setInterval> } }
  const samples: CpuSample[] = []
  const sample = (): void => {
    const processes: CpuSample['processes'][number][] = []
    for (const metric of electron.app.getAppMetrics()) {
      const seconds = metric.cpu.cumulativeCPUUsage
      if (seconds !== undefined) processes.push({ pid: metric.pid, type: metric.type, seconds })
    }
    samples.push({ at: main.performance.timeOrigin + main.performance.now(), processes })
  }
  sample()
  main.__worfyCpu = { samples, timer: setInterval(sample, everyMs) }
}
```

- Что делает: выполняется в main через `app.evaluate` (Playwright передаёт первым аргументом модуль electron). Сразу и
  затем каждые `everyMs` запоминает накопленное время CPU (`cumulativeCPUUsage`, секунды с запуска процесса) каждого
  процесса приложения по pid и типу, со временем от эпохи. `cpuInMain` останавливает таймер и отдаёт замеры вместе с
  `app.getGPUFeatureStatus()`.
- Почему здесь: Ticket называет `test/e2e/frame-budget.ts`. Накопленное время, а не `percentCPUUsage`, потому что
  процент считается от прошлого вызова `getAppMetrics` любым кодом main, и индикатор памяти сбрасывал бы его (так
  написано в `node_modules/electron/electron.d.ts`). Время от эпохи — та же шкала, что у кадров renderer-а.
- Без него: строки медленного кадра не могут сказать, какой процесс был занят, пока поток renderer-а ждал.
- Требование: [Что строить, пункт 1](../issues/214-red-main-frame-budget-длинный-кадр-при-стриминге.md#что-строить)
- Риски и пробелы test-ов: unit test проверяет функцию с поддельным `app` и поддельными таймерами. Настоящий
  `getAppMetrics` в Electron 44 и то, что `app.evaluate` передаёт ей модуль, проверит только e2e на macOS runner-е:
  локально e2e не запускался (запрет brief-а). Замер раз в 100 ms немного нагружает main во время измерения.

## 3. Доля CPU каждого вида процесса вокруг медленного кадра

Code: `test/e2e/frame-budget.ts:280-294` · key lines: 281,282,288,292

```ts
function cpuIn(frame: SlowFrame, samples: readonly CpuSample[]): string {
  const before = samples.filter((each) => each.at <= frame.startAt).at(-1)
  const after = samples.find((each) => each.at >= frame.endAt)
  if (before === undefined || after === undefined) return 'cpu: not sampled'
  const spanMs = after.at - before.at
  const used = new Map<string, number>()
  for (const end of after.processes) {
    const start = before.processes.find((each) => each.pid === end.pid && each.type === end.type)
    if (start === undefined) continue
    const name = PROCESS_NAMES[end.type] ?? end.type.toLowerCase()
    used.set(name, (used.get(name) ?? 0) + end.seconds - start.seconds)
  }
  const shares = [...used].map(([name, seconds]) => ({ name, percent: Math.round(((seconds * 1000) / spanMs) * 100) })).sort((a, b) => b.percent - a.percent || a.name.localeCompare(b.name))
  return `cpu over the ${fixed(spanMs)} ms around it: ${shares.map((share) => `${share.name} ${share.percent} %`).join(', ')}`
}
```

- Что делает: берёт последний замер не позже начала кадра и первый не раньше его конца. Для каждого процесса, который
  есть в обоих, прибавляет потраченные секунды к его виду (`Browser` — main, `Tab` — renderer, `GPU` — gpu, остальные
  по типу). Печатает долю одного ядра за этот промежуток, самый занятый вид первым. Без замеров по обе стороны кадра —
  `cpu: not sampled`. `slowFrameLines` добавляет эту часть только когда замеры переданы, так что старые строки без них
  не меняются.
- Почему здесь: рядом с `rendererIn` и `mainIn`, которые описывают тот же кадр. Почему процесс без замера до кадра не
  считается: его накопленное время включает всю его жизнь, а не только этот промежуток.
- Без него: замеры есть, но связать их с кадром нечем. Как читать: gpu около 100 % — кадр ждал процесс GPU; renderer
  заметно занят при пустом потоке renderer-а — compositor или растеризация; всё низкое — кадр не запросили.
- Требование: [Что строить, пункт 1](../issues/214-red-main-frame-budget-длинный-кадр-при-стриминге.md#что-строить)
- Риски и пробелы test-ов: промежуток до двух интервалов замера длиннее кадра, поэтому доля размыта: для кадра
  150 ms промежуток до 350 ms. Чтение «кадр не запросили» по низкому CPU — вывод, а не измерение источника кадров.

## 4. Печать после streaming run-а

Code: `test/e2e/frame-budget.spec.ts:389-395` · key lines: 391,392,393

```ts
    const { events, longFrames } = await window.evaluate(seenInWindow)
    const sent = await measured.evaluate(sentInMain)
    const { samples: cpu, gpu } = await app.evaluate(cpuInMain)
    console.info(gpuStatusLine(gpu))
    const seen = { events: [...events, ...sent], longFrames, cpu }
    await delay(WATCHDOG_TICK_MS + 100)
    const slow = parts.flatMap((part) => part.slow.map((frame) => ({ part: part.name, ...frame })))
```

- Что делает: после трёх частей забирает замеры CPU из main, печатает строку `[frames] gpu feature status: …` (на GPU
  или программно runner композирует и растеризует) и передаёт замеры в строки медленных кадров. Замер начинается рядом
  с `watchSentInMain`, до первой части.
- Почему здесь: Ticket называет этот файл; здесь уже собирается всё, что пришло в медленных кадрах.
- Без него: запись идёт, но в лог CI не попадает.
- Требование: [Что строить, пункт 1](../issues/214-red-main-frame-budget-длинный-кадр-при-стриминге.md#что-строить)
- Риски и пробелы test-ов: e2e локально не запускался; первый вывод даст следующий run job-а `macos-e2e`.

## 5. Что сознательно не меняли

Бюджет 200 ms (`FRAME_BUDGET`), судья кадров (`judgeFrames`) и timeout-ы test-а те же. Записи в `test/perf/known/frames/`
нет. Код renderer-а не тронут: по записанному длинный кадр не от его потока, а ответ о Subagent-ах меняет PR #2700
(worfy-polish 216), его файлы этот PR не трогает. Флаги Chromium не добавлялись.

## 6. Как проверено

- `node scripts/vitest-electron.mjs test/unit/frame-budget.test.ts` — до правки 5 новых test-ов красные (exit 1),
  после — exit 0, 41 test.
- Три мутанта убиты: замер до кадра взят первым, а не последним; `setTimeout` вместо `setInterval`; процесс без замера
  до кадра посчитан.
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0; `gate fast` — exit 0.

## Проверить себя

1. Почему blocking 0 ms у long animation frame-а исключает паузу сборки мусора потока renderer-а?
   Answer: пауза идёт внутри задачи потока, и задача на 50 ms и дольше даёт blocking больше 0; в красном run-е blocking
   0 при кадре до 328 ms.
   Lines: `test/e2e/frame-budget.ts:280-294`
2. Почему замер читает `cumulativeCPUUsage`, а не `percentCPUUsage`?
   Answer: процент считается от прошлого вызова `getAppMetrics` любым кодом main, а накопленное время сравнивается
   между двумя своими замерами.
   Lines: `test/e2e/frame-budget.ts:329-342`
3. Что значит строка, где gpu, renderer и main около нуля?
   Answer: ни один процесс не был занят, кадр не запросили — источник кадров runner-а, а не работа приложения.
   Lines: `test/e2e/frame-budget.ts:280-294`
