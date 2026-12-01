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

## 3. Ratchet: сохранённое число Linux CI с запасом шума

Code: `test/contract/perf/budget.ts:229-244` · key lines: 229, 231, 232, 233, 235

```ts
  const scale = speedScale(known.speedMs, options.speedMs)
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
  больше. Падение больше того же запаса и сценарий в budget-е — сообщения. Сохранённые числа — числа runner-а Linux CI
  (run 46697301979, `speedMs` 14,5). Перед сравнением они умножаются на множитель скорости из шага 4.
- Почему здесь: правило ratchet-а — spec, «Решено Orchestrator-ом», и Ticket, пункт 6. Числа Linux CI — находка
  ревью, круг 1: числа Mac-а сделали shard 4/4 красным на subagents (249 ms против предела 187,7 ms).
- Без него: известное нарушение краснело бы в CI без изменения кода, и `ci-ok` всех PR Epic-а был бы красным; или,
  без запаса, каждый шумный прогон.
- Требование: [Что строить](../issues/01-heavy-user-fixture-и-budget-test-main-thread.md#что-строить)
- Риски и пробелы test-ов: на runner-е subagents дал максимум 249 и 242,8 ms в двух попытках: запас 20 % (около
  50 ms) — на пределе разброса. Сообщение о падении печатается только при падении больше запаса, иначе оно шло бы в
  каждом прогоне.

## 4. Множитель скорости — от 1 до 2, медиана трёх замеров

Code: `test/contract/perf/budget.ts:131-143` · key lines: 137, 140, 142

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

- Что делает: множитель — отношение скорости этой машины к скорости runner-а, но не меньше 1 и не больше 2. Скорость
  сценария — медиана трёх замеров: в начале прогона, до и после сценария
  (`test/contract/main-thread-budget.test.ts:373`).
- Почему здесь: ревью, круг 1: множитель без предела и медленный из двух замеров позволяли одному медленному замеру
  спрятать регрессию. Ревью предлагало нижний предел 0,5; я взял 1 по замеру, причина — в комментарии фрагмента и в
  «Итог».
- Без него: один замер под нагрузкой (скорость втрое медленнее) поднимал предел limits втрое, и рост в 2 раза проходил
  зелёным. С пределом 0,5 быстрый Mac сжимал числа runner-а и краснел без изменения кода.
- Требование: [Что строить](../issues/01-heavy-user-fixture-и-budget-test-main-thread.md#что-строить)
- Риски и пробелы test-ов: на машине быстрее runner-а ratchet мягче, чем мог бы: регрессия до 20 % там не видна, её
  поймает CI. test-ы «bounds the speed scale to 1–2…» и «takes the median of the probes…» проверяют предел и медиану.

## 5. Решение о шуме CI записано константой

Code: `test/contract/perf/budget.ts:80-91` · key lines: 87, 89, 90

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
  начнут падать на test-е шума (шаг 6), и решение придётся мерить заново.

## 6. Прогон сверяет свой замер с записанным решением

Code: `test/contract/perf/budget.ts:110-129` · key lines: 111, 113, 114, 121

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
  `test/contract/main-thread-budget.test.ts:351-358` требует `decision.failure === null`.
- Почему здесь: ревью, круг 1, просило сделать несогласный прогон громким или красным. Красный — для случая, когда
  вердикт по 50 ms ненадёжен; предупреждение — когда проверка просто строже, чем нужно.
- Без него: несогласие runner-а с записанным решением было бы видно только в логе, который никто не читает.
- Требование: [Что строить](../issues/01-heavy-user-fixture-и-budget-test-main-thread.md#что-строить)
- Риски и пробелы test-ов: test «takes the recorded noise decision…» проверяет обе ветки и режим `full`. Ветка
  предупреждения в CI сейчас не достижима: записано «50 ms проверяется».

## 7. Fixture: transcript на основе `big-transcript.ts` плюс вызовы Subagent-ов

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
  числами spec, записанными в нём буквально (142 MiB, 1700, 30, 500), и один seed — те же файлы.

## 8. Сценарии идут только на Linux в CI и под `pnpm test:perf`

Code: `test/contract/main-thread-budget.test.ts:301-306` · key lines: 306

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

## 9. Отдельный project vitest, который идёт после остальных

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

## 10. Что сознательно не меняли

- `.github/workflows/ci.yml`: отдельного job-а нет, хватило project-а vitest.
- `tsconfig.test.node.json`: генератор и измеритель лежат в `test/contract/perf/`, а не в `test/perf/`, потому что
  tsconfig — verification path вне следа Ticket-а.
- Код main не меняли: Ticket только меряет.

## 11. Как проверено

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

## Проверить себя

1. Почему пустой сценарий не поймал нагрузку общего Mac-а, а сценарии на ней краснели?
   - Ответ: пустой сценарий меряет только опоздание таймера на свободном цикле, а нагрузка на CPU замедляет
     синхронную работу сценария. Поэтому ratchet умножает сохранённые числа на скорость машины, медиану трёх замеров.
   - Строки: `test/contract/perf/budget.ts:229-244`
2. Почему множитель скорости не опускается ниже 1 на Mac-е, который меряет скорость быстрее runner-а?
   - Ответ: замер скорости — только работа CPU, а сценарии читают файлы. Mac с замером 10,5 ms против 14,5 ms дал p99
     limits 207 ms против 204 ms на runner-е; множитель 0,72 делал его красным без изменения кода.
   - Строки: `test/contract/perf/budget.ts:131-143`
3. Что сделает CI run, у которого p99 пустого сценария в одном из прогонов 30 ms?
   - Ответ: test шума станет красным: записано «CI проверяет 50 ms», а этот runner шумнее порога 25 ms, и его вердикт
     по 50 ms ненадёжен.
   - Строки: `test/contract/perf/budget.ts:110-129`
4. Почему максимум блока равен длине сценария, когда у гистограммы нет ни одного отсчёта?
   - Ответ: отсчётов нет, только если цикл не ответил ни разу за всё время сценария, то есть весь сценарий — один блок.
   - Строки: `test/contract/perf/budget.ts:49-69`
