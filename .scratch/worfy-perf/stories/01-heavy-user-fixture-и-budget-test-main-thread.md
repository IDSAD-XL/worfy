# Code story — worfy-perf 01: Heavy-user fixture и budget test main thread в CI: генератор, сценарии, замер шума CI, известные нарушения

Kind: pr · Epic: worfy-perf · Ticket: 01 · PR: - · Language: ru

## 1. Что было не так

Пользователь с большой историей видит паузы worfy по 10–15 s, а `sample` main process показывает блоки main thread
около 6 s. Ни один test не меряет блоки main thread, и тяжёлых данных для такого test-а нет: есть только один большой
transcript в `test/big-transcript.ts`. Регрессию увидел бы только пользователь.

- Требование: [Что происходит](../issues/01-heavy-user-fixture-и-budget-test-main-thread.md#что-происходит)

## 2. Блок main thread — задержка таймера без разрешения

Code: `test/contract/perf/budget.ts:66-86` · key lines: 66, 74, 78, 84, 85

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

## 3. Ratchet: сохранённое число Linux CI с запасом шума

Code: `test/contract/perf/budget.ts:274-289` · key lines: 274, 276, 277, 278, 280

```ts
  const scale = speedScale(known.speedMs, options.speedMs)
  const compare = (name: string, measured: number, saved: number): void => {
    const here = round(saved * scale)
    const limit = round(allowance(saved) * scale)
    if (measured > limit) {
      failures.push(`${scenario}: ${name} ${measured} ms, over the known ${here} ms (${saved} ms saved × speed ${scale.toFixed(2)}) plus the noise margin: limit ${limit} ms (ticket ${known.ticket})`)
    } else if (allowance(measured / scale) < saved) {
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

- Что делает: для сценария с файлом в `test/perf/known/` красный только рост больше запаса шума (шаг 6: 50 % или
  25 ms, что больше). Предел — сохранённое число плюс запас, умноженные на множитель скорости из шага 7: запас тоже в
  ms эталонного runner-а. Падение больше того же запаса и сценарий в budget-е — сообщения. Сохранённые числа — числа
  runner-а Linux CI (run 46697301979, `speedMs` 14,5).
- Почему здесь: правило ratchet-а — spec, «Решено Orchestrator-ом», и Ticket, пункт 6. Числа Linux CI — находка
  ревью, круг 1: числа Mac-а сделали shard 4/4 красным на subagents (249 ms против предела 187,7 ms). Множитель на
  весь предел, а не только на число, — круг CI (run 46706889574), причина в «Итог».
- Без него: известное нарушение краснело бы в CI без изменения кода, и `ci-ok` всех PR Epic-а был бы красным; или,
  без запаса, каждый шумный прогон.
- Требование: [Что строить](../issues/01-heavy-user-fixture-и-budget-test-main-thread.md#что-строить)
- Риски и пробелы test-ов: запас 50 % мягче прежних 20 %: рост известного нарушения меньше чем в полтора раза CI не
  видит. Test «turns red on a scenario three times slower…» держит рост втрое красным; test «scales the saved numbers
  and their margin…» держит запас 25 ms умноженным на скорость.

## 4. Budget — числа владельца на эталонном runner-е, умноженные на скорость машины

Code: `test/contract/perf/budget.ts:262-272` · key lines: 265, 266, 268, 270, 271

```ts
export function judge(scenario: string, blocks: Pick<Blocks, 'p99Ms' | 'maxMs'>, known: KnownViolation | null, options: JudgeOptions): Verdict {
  const failures: string[] = []
  const notes: string[] = []
  const budgetBy = budgetScale(options.speedMs)
  const budget = { p99Ms: round(BUDGET.p99Ms * budgetBy), maxMs: round(BUDGET.maxMs * budgetBy) }
  const scaled = budgetBy > 1 ? ` (${BUDGET.p99Ms} / ${BUDGET.maxMs} ms on the reference runner × speed ${budgetBy.toFixed(2)})` : ''
  const withinBudget = blocks.maxMs <= budget.maxMs && (!options.checkP99 || blocks.p99Ms <= budget.p99Ms)
  if (known === null) {
    if (blocks.maxMs > budget.maxMs) failures.push(`${scenario}: a block of ${blocks.maxMs} ms, over the budget of ${budget.maxMs} ms${scaled}`)
    if (options.checkP99 && blocks.p99Ms > budget.p99Ms) failures.push(`${scenario}: p99 ${blocks.p99Ms} ms, over the budget of ${budget.p99Ms} ms${scaled}`)
    return { ok: failures.length === 0, failures, notes }
```

- Что делает: сценарий без файла `known/` меряется против 50 ms и 200 ms, умноженных на отношение скорости машины к
  эталонному runner-у (`REFERENCE`: run 46697301979, 14,5 ms), в пределах 1–2. На эталоне и на любой машине быстрее
  budget ровно 50 / 200 ms. Красный вердикт называет множитель.
- Почему здесь: CI run 46706889574 шёл на runner-е медленнее эталона в 1,54 раза (скорость 22,3 ms). binding-signals
  дал p99 56,3 и 76,6 ms при budget-е 50 ms, который не умножался, хотя числа `known/` умножались. Brief круга CI:
  budget владельца — числа на эталонной машине.
- Без него: budget test — условие merge на `main` — краснел бы на каждом медленном runner-е без изменения кода.
- Требование: [Готово, когда](../issues/01-heavy-user-fixture-и-budget-test-main-thread.md#готово-когда)
- Риски и пробелы test-ов: на медленном runner-е binding-signals идёт у самого budget-а: 76,6 ms при пределе 76,9 ms.
  Одна попытка выше — и сценарий повторяется (шаг 5). Множитель — замер только CPU; на runner-е 1,54 раза p99
  binding-signals вырос в 2,3–3,2 раза.

## 5. Лучший из трёх прогонов, только после красного

Code: `test/contract/main-thread-budget.test.ts:374-389` · key lines: 382, 384, 387, 388

```ts
    for (;;) {
      const runStarted = performance.now()
      speeds.push(machineSpeedMs())
      const streaming = startStreaming(user)
      try {
        runs.push(await measureBlocks(scenario))
      } finally {
        await streaming.stop()
      }
      speeds.push(machineSpeedMs())
      console.info(reportLine(runs.length === 1 ? name : `${name} (run ${runs.length})`, runs.at(-1)!, medianOf(speeds)))
      verdict = judge(name, bestOf(runs), known.get(name) ?? null, { checkP99: checkP99(), speedMs: medianOf(speeds) })
      // Another run only after a red one, and only while it fits in the test's time limit with room to spare.
      const runMs = performance.now() - runStarted
      if (verdict.ok || runs.length >= SCENARIO_RUNS || performance.now() - started + 1.5 * runMs > SCENARIO_LIMIT_MS) break
    }
```

- Что делает: сценарий, красный после прогона, идёт ещё раз, всего до трёх прогонов (`SCENARIO_RUNS`). Вердикт берёт
  наименьший p99 и наименьший максимум из прогонов (`bestOf`). Следующий прогон не начинается, если он не поместится
  в предел времени test-а (`ms(15_000)`, как у project-а `budget`). Скорость — медиана всех замеров test-а.
- Почему здесь: лучший из N — обычный способ убрать шум бенчмарка: шум общего runner-а только добавляет к блоку. В
  run 46706889574 p99 одного сценария в двух попытках расходился до 1,5 раза (limits: 142,8 и 216,2 ms).
- Без него: один шумный прогон делал бы test красным; повтор vitest (`retry`) помечал бы такой test как flaky.
- Требование: [Готово, когда](../issues/01-heavy-user-fixture-и-budget-test-main-thread.md#готово-когда)
- Риски и пробелы test-ов: зелёный с первого прогона сценарий идёт один раз, так что время прогона растёт только у
  красных. Сам цикл проверен мутантом с budget-ом 0,5 / 1 ms: три прогона и строка «best of 3 runs», вердикт
  красный. Предел времени не поднят.

## 6. Запас шума ratchet-а — из двух CI run-ов

Code: `test/contract/perf/budget.ts:222-234` · key lines: 231, 234

```ts
/**
 * The noise margin of the ratchet, in ms of the machine that saved the number: 50 % of it or 25 ms,
 * whichever is more (it was 20 % or 20 ms). Taken from the two CI runs of the Linux runner
 * (46697301979 at speed 14.5 ms, 46706889574 at 22.3 ms): over its saved number × the speed scale, a
 * known scenario read up to 1.46 times (flight-recorder p99: 106.3 ms against 47.3 × 1.54), and a
 * number under 50 ms grew by up to 25.6 ms (binding-signals p99: 76.6 / 1.54 = 49.8 against 24.2).
 * A scenario three times slower than its saved number on the same machine stays red: three times is
 * past 1.5 times, and past the number plus 25 ms for any number over 12.5 ms.
 */
export const NOISE_MARGIN = { share: 0.5, floorMs: 25 } as const

/** A saved number plus the noise margin. */
export const allowance = (savedMs: number): number => savedMs + Math.max(savedMs * NOISE_MARGIN.share, NOISE_MARGIN.floorMs)
```

- Что делает: запас — 50 % сохранённого числа или 25 ms, что больше (было 20 % или 20 ms).
- Почему здесь: в run 46706889574 flight-recorder дал p99 106,3 и 99,1 ms при пределе 92,7 ms (47,3 × 1,54 + 20).
  Наибольшее превышение числа × скорость в двух run-ах — 1,46 раза; запас 50 % его покрывает, и рост втрое остаётся
  красным.
- Без него: flight-recorder краснел бы на медленном runner-е в обеих попытках.
- Требование: [Готово, когда](../issues/01-heavy-user-fixture-и-budget-test-main-thread.md#готово-когда)
- Риски и пробелы test-ов: запас взят из двух run-ов; более медленный или шумный runner может выйти за него. Test
  «passes every scenario of both Linux CI runs…» прогоняет все попытки обоих run-ов через правило, по одной, без
  лучшего из трёх. Test «pins the rule…» держит константы.

## 7. Множитель скорости — от 1 до 2, медиана трёх замеров

Code: `test/contract/perf/budget.ts:148-160` · key lines: 154, 157, 159

```ts
/**
 * The bounds of the speed scale: the probe is CPU work only and tells little about the reads of the
 * I/O scenarios. The known numbers come from the Linux CI runner, the reference; a faster machine
 * keeps them as they are (min 1): the Mac probes at 10.5 ms against the runner's 14.5 ms, yet its p99
 * of limits was 207 ms against 204 ms there, and a scale of 0.72 turned it red with no change of code.
 */
export const SPEED_SCALE = { min: 1, max: 2 } as const

/** The factor on a known violation's saved numbers: this machine's speed over the saved one, within SPEED_SCALE. */
export function speedScale(savedSpeedMs: number, speedMs: number): number {
  if (!(savedSpeedMs > 0) || !(speedMs > 0)) return 1
  return Math.min(SPEED_SCALE.max, Math.max(SPEED_SCALE.min, speedMs / savedSpeedMs))
}
```

- Что делает: множитель — отношение скорости этой машины к скорости runner-а, но не меньше 1 и не больше 2. Он же
  умножает budget (шаг 4). Скорость сценария — медиана замеров: в начале прогона, до и после каждого прогона
  сценария (`test/contract/main-thread-budget.test.ts:374-389`).
- Почему здесь: ревью, круг 1: множитель без предела и медленный из двух замеров позволяли одному медленному замеру
  спрятать регрессию. Ревью предлагало нижний предел 0,5; я взял 1 по замеру, причина — в комментарии фрагмента и в
  «Итог».
- Без него: один замер под нагрузкой (скорость втрое медленнее) поднимал предел limits втрое, и рост в 2 раза проходил
  зелёным. С пределом 0,5 быстрый Mac сжимал числа runner-а и краснел без изменения кода.
- Требование: [Что строить](../issues/01-heavy-user-fixture-и-budget-test-main-thread.md#что-строить)
- Риски и пробелы test-ов: на машине быстрее runner-а ratchet мягче, чем мог бы: регрессия до 20 % там не видна, её
  поймает CI. test-ы «bounds the speed scale to 1–2…» и «takes the median of the probes…» проверяют предел и медиану.

## 8. Решение о шуме CI записано константой

Code: `test/contract/perf/budget.ts:97-108` · key lines: 104, 106, 107

```ts
/**
 * What the empty scenario measured on the Linux CI runner, and the decision taken from it (the CI
 * noise rule): whether CI checks the 50 ms part. A run does not decide again; it compares its own
 * measure with this one (noiseDecision).
 */
export const RECORDED_NOISE = {
  // Every p99 of the empty scenario at 1.1 ms or less, far under NOISE_P99_MS: CI checks 50 ms and 200 ms.
  checksP99: true,
  /** The run that measured it: GitHub Actions run, job linux-tests (4/4), 2026-12-01. */
  run: '46697301979',
  emptyP99Ms: [0.1, 0.2, 0.1, 0.1, 1.1] as readonly number[],
} as const
```

- Что делает: хранит пять p99 пустого сценария с runner-а Linux CI и решение из них: CI проверяет 50 ms и 200 ms.
- Почему здесь: Ticket, пункт 5, и spec, «Шум CI решает замер»: решение и числа — в «Итог». Ревью, круг 1: решение
  принималось заново в каждом прогоне, поэтому шумный прогон молча выключал проверку 50 ms.
- Без него: в шумном прогоне p99 ≤ 50 ms переставал проверяться, и никто бы этого не увидел.
- Требование: [Что строить](../issues/01-heavy-user-fixture-и-budget-test-main-thread.md#что-строить)
- Риски и пробелы test-ов: замер — один CI run, 5 прогонов по 600 ms. Если runner-ы GitHub станут шумнее, прогоны
  начнут падать на test-е шума (шаг 9), и решение придётся мерить заново.

## 9. Прогон сверяет свой замер с записанным решением

Code: `test/contract/perf/budget.ts:127-146` · key lines: 128, 130, 131, 138

```ts
export function noiseDecision(recorded: boolean, emptyP99Ms: readonly number[], mode: string | undefined): NoiseDecision {
  if (mode === 'full') return { checkP99: true, failure: null, warning: null }
  if (emptyP99Ms.length === 0) return { checkP99: recorded, failure: null, warning: null }
  const quiet = checksP99(emptyP99Ms, undefined)
  if (recorded && !quiet) {
    return {
      checkP99: true,
      failure: `the empty scenario's p99 ${emptyP99Ms.join(', ')} ms is over ${NOISE_P99_MS} ms: this runner disagrees with the recorded decision (CI checks p99 ≤ 50 ms, run ${RECORDED_NOISE.run}); its 50 ms verdicts are not to be trusted`,
      warning: null,
    }
  }
  if (!recorded && quiet) {
    return {
      checkP99: false,
      failure: null,
      warning: `the empty scenario's p99 ${emptyP99Ms.join(', ')} ms is quieter than the recorded decision (CI checks 200 ms only, run ${RECORDED_NOISE.run}): p99 ≤ 50 ms stays unchecked here; the decision may be measured again`,
    }
  }
  return { checkP99: recorded, failure: null, warning: null }
}
```

- Что делает: `pnpm test:perf` проверяет 50 ms всегда. В CI прогон берёт записанное решение. Прогон шумнее записанного
  «50 ms проверяется» падает. Прогон тише записанного «только 200 ms» печатает `[perf] WARNING`. Test шума в
  `test/contract/main-thread-budget.test.ts:356-363` требует `decision.failure === null`.
- Почему здесь: ревью, круг 1, просило сделать несогласный прогон громким или красным. Красный — для случая, когда
  вердикт по 50 ms ненадёжен; предупреждение — когда проверка просто строже, чем нужно.
- Без него: несогласие runner-а с записанным решением было бы видно только в логе, который никто не читает.
- Требование: [Что строить](../issues/01-heavy-user-fixture-и-budget-test-main-thread.md#что-строить)
- Риски и пробелы test-ов: test «takes the recorded noise decision…» проверяет обе ветки и режим `full`. Ветка
  предупреждения в CI сейчас не достижима: записано «50 ms проверяется».

## 10. Fixture: transcript на основе `big-transcript.ts` плюс вызовы Subagent-ов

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
  fixture блокирует около 300 ms, а не 6 s, как у владельца (записано в «Итог»). Unit test сверяет размеры ±5 % с
  числами spec, записанными в нём буквально (142 MiB, 1700, 30, 500), и один seed — те же файлы. Записи хранят cwd
  — абсолютный путь временной папки. Test «один seed — те же файлы» заменяет его на `<root>` и в форме строки JSON:
  на Windows обратные косые там удвоены, и без этого 152 файла JSON двух прогонов расходились (круг CI, job
  windows 2/3).

## 11. Сценарии идут только на Linux в CI и под `pnpm test:perf`

Code: `test/contract/main-thread-budget.test.ts:306-311` · key lines: 311

```ts
/**
 * Where the scenarios run: on Linux in CI, where the noise rule measures the runner, and under
 * `pnpm test:perf` anywhere. A plain `pnpm test` elsewhere skips them: a Mac or a PC that runs other
 * work beside it measures that work, not worfy's (the meter and the verdict below still run).
 */
const RUNS_SCENARIOS = budgetMode(process.env) === 'full' || (process.env.CI === 'true' && process.platform === 'linux')
```

- Что делает: обычный `pnpm test` на Mac и на ПК пропускает сценарии и печатает причину. Test-ы измерителя, вердикта
  и файлов `known/` идут везде. На Linux в CI `afterAll` падает, если прошли не все 9 сценариев.
- Почему здесь: spec, «Шум CI решает замер»: шум меряется на runner-е Linux. Пропуск на других машинах — моё решение:
  при load average около 29 на общем Mac сценарии без изменений кода были красными.
- Без него: gate fast каждого implementer-а на загруженном Mac и gate full на ПК краснели бы от чужой нагрузки.
- Требование: [Что строить](../issues/01-heavy-user-fixture-и-budget-test-main-thread.md#что-строить)
- Риски и пробелы test-ов: budget на macOS и Windows в CI не проверяется.

## 12. Отдельный project vitest, который идёт после остальных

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
- Риски и пробелы test-ов: в CI run 46697301979 пустой сценарий на shard-е дал p99 не выше 1,1 ms, то есть рядом
  ничего не шло.

## 13. Что сознательно не меняли

- `.github/workflows/ci.yml`: отдельного job-а нет, хватило project-а vitest.
- `tsconfig.test.node.json`: генератор и измеритель лежат в `test/contract/perf/`, а не в `test/perf/`, потому что
  tsconfig — verification path вне следа Ticket-а.
- Код main не меняли: Ticket только меряет.

## 14. Как проверено

- CI run 46697301979, job `linux-tests` (4/4): пять p99 пустого сценария 0,1–1,1 ms и числа всех сценариев; они в
  `RECORDED_NOISE`, в файлах `known/` и в «Итог».
- `pnpm test:perf` с числами Linux в `known/` — exit 0, 25 test-ов.
- Test-ы модулей (`test/contract/main-thread-budget.test.ts`, `test/unit/heavy-user-fixture.test.ts`,
  `test/unit/stale-leftovers.test.ts`) — exit 0; `tsc -p tsconfig.test.node.json` и eslint — exit 0.
- Красный сначала, круг 1: файл budget-а — exit 1 (`speedScale is not a function`); предел 1 — exit 1 («expected
  0.7241379310344828 to be 1»); test размеров с генератором на 170 Subagent-ов — exit 1; test stale leftovers без
  новых префиксов — exit 1.
- Mutation, круг 0: запись `mutant.txt` в Project fixture делает test ADR 0005 красным; пять мутантов `budget.ts`
  красные. Круг 1: семь мутантов красные — без предела множителя, последний замер вместо медианы, обе ветки несогласия
  выключены, `checkP99` от тихого прогона, transcript 14 MiB вместо 142, префиксы убраны.
- Круг CI (run 46706889574 красный в двух job-ах). Правило проверено на всех попытках обоих run-ов Linux CI (test
  «passes every scenario of both Linux CI runs…», арифметика — в «Итог»). Красный сначала: новый test Windows-пути
  с прежней заменой `<root>` — exit 1. Мутанты красные: budget без множителя, запас 20 % / 20 ms, запас 25 ms без
  множителя, `bestOf` с наибольшим p99. Цикл лучшего из трёх — мутантом budget-а 0,5 / 1 ms под `pnpm test:perf`.
  `pnpm test:perf` — exit 0, 30 test-ов.

## Проверить себя

1. Почему пустой сценарий не поймал нагрузку общего Mac-а, а сценарии на ней краснели?
   - Ответ: пустой сценарий меряет только опоздание таймера на свободном цикле, а нагрузка на CPU замедляет
     синхронную работу сценария. Поэтому ratchet умножает сохранённые числа на скорость машины, медиану замеров.
   - Строки: `test/contract/perf/budget.ts:274-289`
2. Почему множитель скорости не опускается ниже 1 на Mac-е, который меряет скорость быстрее runner-а?
   - Ответ: замер скорости — только работа CPU, а сценарии читают файлы. Mac с замером 10,5 ms против 14,5 ms дал p99
     limits 207 ms против 204 ms на runner-е; множитель 0,72 делал его красным без изменения кода.
   - Строки: `test/contract/perf/budget.ts:148-160`
3. Что сделает CI run, у которого p99 пустого сценария в одном из прогонов 30 ms?
   - Ответ: test шума станет красным: записано «CI проверяет 50 ms», а этот runner шумнее порога 25 ms, и его вердикт
     по 50 ms ненадёжен.
   - Строки: `test/contract/perf/budget.ts:127-146`
4. Почему максимум блока равен длине сценария, когда у гистограммы нет ни одного отсчёта?
   - Ответ: отсчётов нет, только если цикл не ответил ни разу за всё время сценария, то есть весь сценарий — один блок.
   - Строки: `test/contract/perf/budget.ts:66-86`
5. Почему budget 50 ms не умножается на скорость Mac-а, который быстрее эталонного runner-а?
   - Ответ: множитель не опускается ниже 1: на машине быстрее эталона budget — ровно числа владельца, сжимать их по
     замеру только CPU нельзя.
   - Строки: `test/contract/perf/budget.ts:148-163`

## 15. Что нашёл review и что осталось

> VERIFIED
>
> Round 3 (narrow) — the CI rework after run 46706889574, at f3fdb52df. Lens: correctness of the budget rule + tests.
>
> Holds: the Windows fix is real — `hashes` compares every file's full text after the `<root>` replacement, and the Windows-path test (`heavy-user-fixture.test.ts:97`) goes red without the JSON-escaped form. Regressions stay red: a known scenario 3× slower at the same speed (flight-recorder 141.9 > 72.3, 671.4 > 335.7), and a scenario with no known file at 2× the budget on the reference runner. The speed probe runs before and after each run with streaming stopped, so a scenario cannot raise its own budget; `speedScale` stays within 1–2 (NaN/≤0 → 1, Infinity → 2). Best of 3 takes the minimum per number, so a deterministic regression is red in every run; a rerun starts only after a red run and only while it fits in ms(15_000) — no timeout raised. Arithmetic recomputed for every try of runs 46697301979 and 46706889574 matches «Итог»; the tightest is binding-signals 76.6 against 76.9 ms. Constants pinned by a test. Mutants red: `neutral` without the JSON form, scale without the lower bound, scale without the upper bound.
>
> Accepted by the orchestrator: ratchet margin 50 % or 25 ms (was 20 %/20 ms) and the budget scaled by machine speed against the reference run.
>
> Low (non-blocking): the ticket's ratchet item and spec still say 20 %/20 ms, and the spec does not mention the speed scaling — the orchestrator updates them in a docs PR; `SCENARIO_LIMIT_MS` in `main-thread-budget.test.ts:75` copies the budget project's `testTimeout` in `vitest.config.ts:120`.
>
> Ran (exit codes): vitest-electron on heavy-user-fixture, main-thread-budget, stale-leftovers 0; pnpm test:perf 0; pnpm typecheck 0; pnpm lint 0; story-check 0; evidence-check --changed 0.

Code: `vitest.config.ts:120-120` · key lines: 120

```ts
          testTimeout: ms(15_000),
```
