# Code story — worfy-perf 01: Heavy-user fixture и budget test main thread в CI: генератор, сценарии, замер шума CI, известные нарушения

Kind: pr · Epic: worfy-perf · Ticket: 01 · PR: - · Language: ru

## 1. Что было не так

Пользователь с большой историей видит паузы worfy по 10–15 s, а `sample` main process показывает блоки main thread
около 6 s. Ни один test не меряет блоки main thread, и тяжёлых данных для такого test-а нет: есть только один большой
transcript в `test/big-transcript.ts`. Регрессию увидел бы только пользователь.

- Требование: [Что происходит](../issues/01-heavy-user-fixture-и-budget-test-main-thread.md#что-происходит)

## 2. Блок main thread — задержка таймера без разрешения

Code: `test/contract/perf/budget.ts:49-69` · key lines: 49, 57, 61, 67, 68

```ts
export const block = (nanoseconds: number): number => Math.max(0, nanoseconds / 1e6 - RESOLUTION_MS)
const round = (value: number): number => Math.round(value * 10) / 10

/**
 * The main-thread blocks while `run` runs. The histogram is enabled before the first line of `run`
 * and disabled after its promise settles, so a block at either end counts.
 */
export async function measureBlocks(run: () => Promise<void>): Promise<Blocks> {
  const histogram = monitorEventLoopDelay({ resolution: RESOLUTION_MS })
  histogram.enable()
  const started = performance.now()
  try {
    await run()
  } finally {
    histogram.disable()
  }
  const durationMs = performance.now() - started
  // A scenario shorter than one tick has no sample: its one block is its own duration.
  if (histogram.count === 0) return { p99Ms: round(durationMs), maxMs: round(durationMs), samples: 0, durationMs: round(durationMs) }
  return { p99Ms: round(block(histogram.percentile(99))), maxMs: round(block(histogram.max)), samples: histogram.count, durationMs: round(durationMs) }
}
```

- Что делает: включает гистограмму `monitorEventLoopDelay` на время сценария и отдаёт p99 и максимум блока. Из каждого
  значения вычитается разрешение 10 ms. Сценарий без единого тика (блок на всё время) считается одним блоком длиной во
  весь сценарий.
- Почему здесь: Ticket, «Что строить», пункт 2: задержка event loop, как у `perf_hooks.monitorEventLoopDelay`, p99 и
  максимум за сценарий. Вычитание разрешения записано в «Итог»: под Node из Electron гистограмма пишет весь интервал
  тика, и пустой цикл даёт 10–11 ms.
- Без него: пустой сценарий показывал бы p99 около 11 ms вместо 2 ms, и правило шума (25 ms) съедало бы почти
  половину запаса.
- Требование: [Что строить](../issues/01-heavy-user-fixture-и-budget-test-main-thread.md#что-строить)
- Риски и пробелы test-ов: test «the meter» проверяет блок 300 ms настоящим busy-wait, а не fake timers: таймер
  гистограммы нативный. Точность ограничена разрешением: блок короче 10 ms виден как 0–10 ms.

## 3. Ratchet: сохранённое число, пересчитанное на скорость машины

Code: `test/contract/perf/budget.ts:156-171` · key lines: 156, 158, 160, 163, 169

```ts
  const scale = known.speedMs > 0 && options.speedMs > 0 ? options.speedMs / known.speedMs : 1
  const compare = (name: string, measured: number, saved: number): void => {
    const here = round(saved * scale)
    const limit = round(allowance(here))
    if (measured > limit) {
      failures.push(`${scenario}: ${name} ${measured} ms, over the known ${here} ms (${saved} ms saved × speed ${scale.toFixed(2)}) plus the noise margin: limit ${limit} ms (ticket ${known.ticket})`)
    } else if (allowance(measured) < here) {
      // Fell by more than the noise margin: a drop within it is the noise of the run.
      notes.push(`${scenario}: ${name} fell to ${measured} ms from the known ${here} ms — ticket ${known.ticket} may lower the saved number`)
    }
  }
  compare('the longest block', blocks.maxMs, known.maxMs)
  compare('p99', blocks.p99Ms, known.p99Ms)
  if (withinBudget) notes.push(`${scenario}: within the budget — the file of ticket ${known.ticket} in test/perf/known/ can be deleted`)
  return { ok: failures.length === 0, failures, notes }
}
```

- Что делает: для сценария с файлом в `test/perf/known/` красный только рост больше запаса — 20 % или 20 ms, что
  больше. Падение больше того же запаса и сценарий в budget-е — сообщения. Сохранённые числа сначала умножаются на
  отношение скорости этой машины к скорости машины замера (`speedMs` в файле).
- Почему здесь: правило ratchet-а — spec, «Решено Orchestrator-ом», и Ticket, пункт 6. Пересчёт на скорость машины
  в Ticket-е не записан: это моё решение, причина — в «Итог». Числа Mac-а без него были бы «ростом» на каждом более
  медленном runner-е CI.
- Без него: известное нарушение с числами Mac-а краснело бы в CI без изменения кода, и `ci-ok` всех PR Epic-а был бы
  красным.
- Требование: [Что строить](../issues/01-heavy-user-fixture-и-budget-test-main-thread.md#что-строить)
- Риски и пробелы test-ов: эталонная работа (`machineSpeedMs`, около 10 ms) — грубая мера. Под нагрузкой общей машины
  блоки росли быстрее неё: в 2–2,8 раза при отношении скоростей 1,5. Скорость берётся до и после сценария, медленная из
  двух. Сообщение о падении печатается только при падении больше запаса, иначе оно шло бы в каждом прогоне.

## 4. Fixture: transcript на основе `big-transcript.ts` плюс вызовы Subagent-ов

Code: `test/contract/perf/heavy-user.ts:211-216` · key lines: 211, 213, 214

```ts
  const callBytes = calls.reduce((sum, text) => sum + Buffer.byteLength(text), 0)
  const seedWord = (turn: number): string => WORDS[(turn * 31 + options.seed) % WORDS.length]!
  const big = writeBigTranscript(transcript, { sessionId, cwd, bytes: Math.max(0, Math.round(HEAVY_USER.transcriptBytes * scale) - callBytes), answer: (turn) => `Answer number ${turn}: ${seedWord(turn)}` })
  for (let start = 0; start < calls.length; start += 500) appendFileSync(transcript, calls.slice(start, start + 500).join(''))
  count.files += 1
  count.bytes += big.size + callBytes
```

- Что делает: основу transcript-а пишет `writeBigTranscript`, размер — 142 MiB минус байты вызовов `Agent`. Вызовы
  с результатами и task-notification дописываются пачками по 500 строк. Seed попадает в ответы, поэтому другой seed
  даёт другие файлы.
- Почему здесь: Ticket, пункт 1: генератор пишет потоком и опирается на `test/big-transcript.ts`, а не повторяет его.
- Без него: Subagent-ы 1700 файлов не имели бы вызовов в transcript-е Session, и reader-ы Subagent-ов и Binding-ов
  читали бы другую форму, чем у владельца.
- Требование: [Что строить](../issues/01-heavy-user-fixture-и-budget-test-main-thread.md#что-строить)
- Риски и пробелы test-ов: основа `big-transcript.ts` датирована 2026-10-01 и без `usage`, поэтому учёт лимитов на
  fixture блокирует около 250 ms, а не 6 s, как у владельца (записано в «Итог»). Unit test проверяет размеры ±5 % и
  один seed — те же файлы.

## 5. Сценарии идут только на Linux в CI и под `pnpm test:perf`

Code: `test/contract/main-thread-budget.test.ts:299-304` · key lines: 304

```ts
/**
 * Where the scenarios run: on Linux in CI, where the noise rule measures the runner, and under
 * `pnpm test:perf` anywhere. A plain `pnpm test` elsewhere skips them: a Mac or a PC that runs other
 * work beside it measures that work, not worfy's (the meter and the verdict below still run).
 */
const RUNS_SCENARIOS = budgetMode(process.env) === 'full' || (process.env.CI === 'true' && process.platform === 'linux')
```

- Что делает: обычный `pnpm test` на Mac и на ПК пропускает сценарии. Test-ы измерителя, вердикта и файлов `known/`
  идут везде.
- Почему здесь: spec, «Шум CI решает замер»: шум меряется на runner-е Linux. Пропуск на других машинах — моё решение:
  при load average около 29 на общем Mac сценарии без изменений кода были красными.
- Без него: gate fast каждого implementer-а на загруженном Mac и gate full на ПК краснели бы от чужой нагрузки.
- Требование: [Что строить](../issues/01-heavy-user-fixture-и-budget-test-main-thread.md#что-строить)
- Риски и пробелы test-ов: budget на macOS и Windows в CI не проверяется. Числа Linux CI я не видел, их переносит
  Orchestrator.

## 6. Отдельный project vitest, который идёт после остальных

Code: `vitest.config.ts:109-125` · key lines: 117, 121

```ts
      {
        // The main-thread budget test (worfy-perf ticket 01) measures how long main's services hold the
        // event loop; any other test file running beside it on the same CPUs adds its own blocks.
        // Run alone in one process it is green; beside test-timeout-scale.test.ts alone its blocks
        // grew 1.5-2 times and two scenarios went red. So it is a project of its own whose group runs
        // after every other project of the run has finished (sequence.groupOrder), on a CI shard too.
        extends: true,
        test: {
          name: 'budget',
          environment: 'node',
          include: [MAIN_THREAD_BUDGET],
          testTimeout: ms(15_000),
          sequence: { groupOrder: 1 },
          globalSetup: ['test/global-setup-contract.ts'],
          setupFiles: ['test/setup-contract.ts'],
        },
      },
```

- Что делает: файл budget-а выходит из project-а `contract` и идёт в своём project-е группой 1, после всех project-ов
  группы 0 того же прогона.
- Почему здесь: Ticket разрешает отдельный project vitest, если budget test шумит из-за параллельных файлов, и
  называет `vitest.config.ts` в «Где в коде». Шум замерен (комментарий в фрагменте).
- Без него: в shard-е `linux-tests` файл шёл бы рядом с другими файлами shard-а, и его блоки росли бы от их работы.
- Требование: [Что строить](../issues/01-heavy-user-fixture-и-budget-test-main-thread.md#что-строить)
- Риски и пробелы test-ов: что `groupOrder` держит порядок и в shard-е CI, проверено только локально, в прогоне трёх
  файлов: project `budget` начался после двух других.

## 7. Что сознательно не меняли

- `.github/workflows/ci.yml`: отдельного job-а нет, хватило project-а vitest.
- `tsconfig.test.node.json`: генератор и измеритель лежат в `test/contract/perf/`, а не в `test/perf/`, потому что
  tsconfig — verification path вне следа Ticket-а.
- Код main не меняли: Ticket только меряет.

## 8. Как проверено

- `pnpm test:perf` — exit 0 (21 test, при load average около 17).
- `pnpm test -- test/unit/heavy-user-fixture.test.ts test/contract/main-thread-budget.test.ts test/contract/test-timeout-scale.test.ts` — exit 0.
- Красный сначала: без файлов `test/perf/known/` прогон файла budget-а — exit 1 (subagents и limits красные); unit
  test одного seed-а был красным, пока хэши включали имя временной папки.
- Mutation: запись `mutant.txt` в Project fixture внутри сценария делает test ADR 0005 красным. Пять мутантов
  `budget.ts` (без вычитания разрешения, `min` вместо `max` в запасе, обратное отношение скоростей, `<` вместо `<=` в
  правиле шума, `>=` вместо `>` в budget-е) — каждый делает красным свой test.

## Проверить себя

1. Почему пустой сценарий не поймал нагрузку общего Mac-а, а сценарии на ней краснели?
   - Ответ: пустой сценарий меряет только опоздание таймера на свободном цикле, а нагрузка на CPU замедляет
     синхронную работу сценария. Поэтому ratchet пересчитывает сохранённые числа на скорость машины, взятую до и после
     сценария.
   - Строки: `test/contract/perf/budget.ts:156-171`
2. Что случится в CI, если runner вдвое медленнее Mac-а, а сценарий flight-recorder на Mac-е занимал 150 ms?
   - Ответ: около 300 ms, больше 200 ms. Красным это не станет: у сценария есть файл `known/`, и сохранённые
     150 ms пересчитываются в 300 ms с запасом 20 %.
   - Строки: `test/contract/perf/budget.ts:156-171`
3. Почему максимум блока равен длине сценария, когда у гистограммы нет ни одного отсчёта?
   - Ответ: отсчётов нет, только если цикл не ответил ни разу за всё время сценария, то есть весь сценарий — один блок.
   - Строки: `test/contract/perf/budget.ts:49-69`
