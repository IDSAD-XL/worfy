# Code story — worfy-perf 02: Budget кадра renderer-а при стриминге: e2e на heavy-user fixture

Kind: pr · Epic: worfy-perf · Ticket: 02 · PR: - · Language: ru

## 1. Что было не так

Каждый `delta` стриминга заменяет весь объект `logs` store-а Session и будит всех подписчиков, в том числе пересчёт
деревьев Subagent-ов. Ни один test не мерил кадры renderer-а: рывки Canvas при стриминге видел только пользователь, и у
Ticket-а 06, который это чинит, не было числа «до».

- Требование: [Что происходит](../issues/02-budget-кадра-renderer-а-при-стриминге.md#что-происходит)

## 2. Сцена: heavy-user fixture с живой Session и всеми Project-ами

Code: `test/e2e/frame-budget.spec.ts:181-191` · key lines: 181, 183, 185, 186, 191

```ts
  const user = writeHeavyUser(root, { seed: SEED })
  // The fixture's Session runs: a `sleep` plays its Claude Code process, under the pid its registry entry names.
  const claude = spawn('sleep', ['600'], { stdio: 'ignore' })
  processes.push(claude)
  rmSync(join(user.claudeHome, 'sessions', `${user.session.pid}.json`))
  writeFileSync(
    join(user.claudeHome, 'sessions', `${claude.pid}.json`),
    JSON.stringify({ pid: claude.pid, sessionId: user.session.id, cwd: user.session.cwd, kind: 'interactive', entrypoint: 'cli', status: 'busy', version: '2.1.289', name: 'heavy' }),
  )
  // Every Project of the fixture is worfy's; the Workflow Project, the first, is open, zoomed out so the tree is on screen.
  dataFolder(user.dataDir, user.projects.map((project) => project.root), 0.45)
```

- Что делает: пишет fixture Ticket-а 01 в папку test-а, запускает `sleep` вместо процесса Claude Code и переписывает
  запись `sessions/<pid>.json` на его pid; регистрирует все 30 Project-ов, открыт Workflow Project, масштаб 0,45.
- Почему здесь: Ticket требует Project heavy-user fixture на Canvas с Session-ами и деревьями Subagent-ов. pid в записи
  fixture-а случайный, процесса с ним нет; живую Session так же делает `test/e2e/session-history-tail.spec.ts`, который
  Ticket называет образцом.
- Без него: Session fixture-а не шла бы, и замер мерил бы Canvas без живого дерева Subagent-ов.
- Требование: [Что строить, пункт 1](../issues/02-budget-кадра-renderer-а-при-стриминге.md#что-строить)
- Риски и пробелы test-ов: локально не запускался (бриф); что Node Session и идущие Subagent-ы видны, проверит первый
  прогон macos-e2e. Время записи fixture-а на runner-е macOS не измерено.

## 3. Стриминг в темпе ответа и замер кадров на всё его время

Code: `test/e2e/frame-budget.spec.ts:218-225` · key lines: 218, 219, 224, 225

```ts
    writer = startStreaming(user)
    const { intervals, durationMs } = await recordFrames(window, async () => {
      await window.evaluate(async (sessionId) => {
        const sent = await (globalThis as unknown as StreamPage).worfy.invoke('agent.send', { sessionId, text: 'stream an answer' })
        if (!sent.ok) throw new Error(sent.error)
      }, orchestrator)
      stopReleases = await releaseDeltas(app)
      await window.waitForFunction(() => (globalThis as unknown as StreamPage).__worfyStream?.done === true, undefined, { polling: 100, timeout: ms(120_000) })
```

- Что делает: включает writer fixture-а, начинает запись интервалов `requestAnimationFrame`, шлёт сообщение
  Orchestrator-у и из main отпускает по одному `delta` script-а fake agent-а каждые 20 ms, пока renderer не получит
  `result`.
- Почему здесь: мера кадра в spec — промежуток между callback-ами `requestAnimationFrame`, пока Session стримит. Темп
  задаёт `wait_release` script-а: без него fake agent выдал бы все 400 `delta` разом.
- Без него: test мерил бы окно без потока `delta`, то есть не то, что чинит Ticket 06.
- Требование: [Что строить, пункт 2](../issues/02-budget-кадра-renderer-а-при-стриминге.md#что-строить)
- Риски и пробелы test-ов: `delta` могут прийти в renderer слитыми; test требует хотя бы 40 из 400. Почему темп 20 ms —
  not recorded: он не измерен у настоящего Claude Code.

## 4. Кадр «вовремя» — полтора периода обновления экрана

Code: `test/e2e/frame-budget.ts:80-82` · key lines: 81

```ts
export function onTimeMs(refreshMs: number): number {
  return Math.max(FRAME_BUDGET.frameMs, round(refreshMs * ON_TIME_REFRESHES))
}
```

- Что делает: порог кадра — большее из 16 ms и 1,5 периода обновления, измеренного на пустом Canvas.
- Почему здесь: rAF приходит раз в обновление экрана, на 60 Hz ни один кадр не короче 16,7 ms; буквальные 16 ms были бы
  красными на пустом Canvas. 1,5 периода — обычная граница пропущенного кадра. Решение подтверждает владелец на приёмке
  (записано в «Итог»).
- Без него: `pnpm test:frames` был бы красным на любом коде, а замер шума всегда решал бы «только 200 ms».
- Требование: [Что строить, пункт 3](../issues/02-budget-кадра-renderer-а-при-стриминге.md#что-строить)
- Риски и пробелы test-ов: unit test-ы — 60 Hz и 120 Hz; экран с переменной частотой не проверен.

## 5. Решение о шуме CI — пустой Canvas, пять замеров

Code: `test/e2e/frame-budget.ts:107-125` · key lines: 108, 109, 111, 118, 121

```ts
export function frameNoiseDecision(recorded: boolean | null, emptyP99Ms: readonly number[], onTime: number, mode: string | undefined): FrameNoiseDecision {
  if (mode === 'full') return { checkFrame: true, failure: null, warning: null }
  const quiet = emptyP99Ms.length >= NOISE_WINDOWS && emptyP99Ms.every((p99) => p99 <= onTime)
  const measured = `the empty Canvas's p99 ${emptyP99Ms.join(', ')} ms`
  if (recorded === null) {
    return {
      checkFrame: quiet,
      failure: null,
      warning: `no recorded decision yet (RECORDED_FRAME_NOISE in test/e2e/frame-budget.ts): ${measured} against the frame on time of ${onTime} ms decides this run — ${quiet ? 'p99 of a frame is checked' : 'only frames over 200 ms are checked'}`,
    }
  }
  if (recorded && !quiet) {
    return { checkFrame: true, failure: `${measured} is over ${onTime} ms in at least one run: this runner disagrees with the recorded decision (CI checks the 16 ms part); its 16 ms verdict is not to be trusted`, warning: null }
  }
  if (!recorded && quiet) {
    return { checkFrame: false, failure: null, warning: `${measured} is quieter than the recorded decision (CI checks frames over 200 ms only): the 16 ms part stays unchecked here; the decision may be measured again` }
  }
  return { checkFrame: recorded, failure: null, warning: null }
}
```

- Что делает: `pnpm test:frames` проверяет 16 ms всегда. Без записанного решения прогон решает по своему пустому Canvas
  и предупреждает. С записанным «16 ms проверяется» шумный прогон красный; с записанным «только 200 ms» тихий прогон
  предупреждает.
- Почему здесь: spec, «Шум CI решает замер», и ответ владельца Q-a; форма та же, что у `noiseDecision` Ticket-а 01.
  Калибровочный прогон macos-e2e этого PR (CI run 46738202788) дал период экрана 22,4 ms и p99 пустого Canvas 38,1–40,8
  ms — выше порога 33,7 ms: `RECORDED_FRAME_NOISE` записан с `checksFrame: false`, в CI проверяется только 200 ms.
- Без него: шумный runner краснел бы без изменения кода, или 16 ms не проверялись бы нигде.
- Требование: [Что строить, пункт 4](../issues/02-budget-кадра-renderer-а-при-стриминге.md#что-строить)
- Риски и пробелы test-ов: на runner-е CI кадр 16 ms не проверяется вовсе; его проверяет только `pnpm test:frames` на
  настоящем экране, и в CI он не идёт.

## 6. Вердикт и ratchet Ticket-а 01

Code: `test/e2e/frame-budget.ts:142-152` · key lines: 145, 147, 148

```ts
export function judgeFrames(scenario: string, stats: Pick<FrameStats, 'p99Ms' | 'maxMs'>, known: KnownViolation | null, options: FrameJudgeOptions): Verdict {
  const failures: string[] = []
  const notes: string[] = []
  const withinBudget = stats.maxMs <= FRAME_BUDGET.maxMs && (!options.checkFrame || stats.p99Ms <= options.onTimeMs)
  if (known === null) {
    if (stats.maxMs > FRAME_BUDGET.maxMs) failures.push(`${scenario}: a frame of ${stats.maxMs} ms, over the budget of ${FRAME_BUDGET.maxMs} ms`)
    if (options.checkFrame && stats.p99Ms > options.onTimeMs) {
      failures.push(`${scenario}: p99 of a frame ${stats.p99Ms} ms, over the frame on time of ${options.onTimeMs} ms (${FRAME_BUDGET.frameMs} ms budget, one display refresh)`)
    }
    return { ok: failures.length === 0, failures, notes }
  }
```

- Что делает: без известного нарушения кадр > 200 ms красный всегда, p99 выше порога «вовремя» — только когда решение о
  шуме это проверяет. С файлом в `test/perf/known/frames/` предел — сохранённые числа плюс запас шума Ticket-а 01
  (`allowance`, `speedScale`), p99 сравнивается только при проверке 16 ms.
- Почему здесь: Ticket, пункт 5 — «ratchet тот же, что у Ticket-а 01». Файл в подпапке `frames`: `readKnown` budget
  test-а main thread читает каждый `.ts` из `test/perf/known/` как свой сценарий (Orchestrator 2026-12-01).
- Без него: сегодняшний код держал бы `ci-ok` красным до Ticket-а 06, или test не ловил бы рост.
- Требование: [Готово, когда](../issues/02-budget-кадра-renderer-а-при-стриминге.md#готово-когда)
- Риски и пробелы test-ов: файла известного нарушения нет: в CI run 46738202788 p99 стриминга 38,5 ms внутри шума
  пустого Canvas, максимум 41,2 ms. Восемь mutant-ов `test/e2e/frame-budget.ts` — все красные.

## 7. Импорты fixture-а запускают macos-e2e

Code: `scripts/ci-scope.mjs:186-190` · key lines: 188, 189, 190

```js
  // The heavy-user fixture and the budget's meter of worfy-perf ticket 01, which test/e2e/frame-budget.spec.ts
  // runs (ticket 02); scratch-gen.ts writes the fixture's Workflow folder.
  'test/contract/perf/budget.ts',
  'test/contract/perf/heavy-user.ts',
  'test/contract/scratch-gen.ts',
```

- Что делает: файлы fixture-а Ticket-а 01 становятся путями приложения: PR, который их меняет, гоняет e2e.
- Почему здесь: `test/contract/ci-workflow.test.ts` требует, чтобы каждый файл вне `test/e2e`, который импортирует e2e,
  был в `APP_FILES`; без правки он красный. Путь в след добавил Orchestrator (#2498).
- Без него: правка heavy-user fixture-а прошла бы PR без e2e кадров.
- Требование: [Где в коде](../issues/02-budget-кадра-renderer-а-при-стриминге.md#где-в-коде)
- Риски и пробелы test-ов: test проверяет только прямые импорты; `scratch-gen.ts` (его импортирует heavy-user) добавлен
  отдельно.

## 8. Что сознательно не меняли

`scripts/e2e-specs.table.json` (пункт 6) — Orchestrator 2026-12-01: принято без правки таблицы. Правило таблицы сузило бы
windows-e2e для путей store Session до одного spec-а и не дало бы прогона на macOS. Fixture и budget Ticket-а 01 не
правились. Файл известного нарушения не создан: сегодняшний код на runner-е CI в budget-е (Orchestrator 2026-12-01).

## 9. Как проверено

`node scripts/vitest-electron.mjs test/unit/frame-budget.test.ts` — сначала exit 1 (модуля нет), потом exit 0
(22 test-а). `test/contract/ci-workflow.test.ts` — exit 1 до правки `APP_FILES`, exit 0 после; все test-файлы, которые
читают `scripts/ci-scope.mjs`, — exit 0. `pnpm typecheck`, `pnpm lint` — exit 0. Сам e2e идёт только в CI macos-e2e:
calibration run 46738202788 — `ci-ok` зелёный; test закрепления `RECORDED_FRAME_NOISE` — exit 1 до записи, exit 0 после.

## Проверить себя

1. На пустом Canvas на экране 60 Hz все кадры по 16,7 ms. Почему test не считает их нарушением budget-а 16 ms?
   - Ответ: порог «вовремя» — большее из 16 ms и 1,5 периода обновления, то есть около 25 ms; 16,7 ms под ним.
   - Строки: `test/e2e/frame-budget.ts:80-82`
2. Если бы решение было записано как «16 ms проверяется», а прогон дал p99 пустого Canvas выше порога «вовремя», что было бы?
   - Ответ: прогон красный: его вердикт по 16 ms нельзя считать надёжным.
   - Строки: `test/e2e/frame-budget.ts:118-120`
3. Почему файл известного нарушения кадров лежит не прямо в `test/perf/known/`?
   - Ответ: `readKnown` там питает budget test main thread, у которого нет сценария кадров; подпапку он пропускает.
   - Строки: `test/e2e/frame-budget.ts:13-15`

## 10. Что нашёл review и что осталось

> VERIFIED
>
> Review depth: medium. Lens: correctness + tests, at 2b9273f63.
>
> Holds:
> - The e2e loads the real heavy-user fixture (Session node, running Subagent nodes, the writer appending) and measures rAF intervals while the fake agent streams; the CI log shows 400 deltas streamed, 450 frames over 9732 ms.
> - Background throttling is off for every e2e run (`WORFY_KEEP_PAINTING`, quiet mode → `backgroundThrottling: false` and the occluded-window switches); throttled 1 s intervals would break the 200 ms bound and turn the test red, not pass silently.
> - The 200 ms bound is enforced: `judgeFrames` pushes the failure (`frame-budget.ts:147`) and `expect(verdict.failures).toEqual([])` is hard (`frame-budget.spec.ts:245`); a 300 ms renderer stall is red.
> - A quiet run under the recorded "200 ms only" decision prints `[frames] WARNING` and does not fail (`frame-budget.ts:121-122`).
> - onTimeMs = max(16, 1.5 × refresh) agrees in code, ticket result and story.
> - `scripts/ci-scope.mjs` APP_FILES change is minimal and complete; `readKnown` skips the `frames` subfolder; the main-thread budget test is green.
> - Mutants red: the 200 ms bound doubled; the quiet-run warning branch disabled.
>
> Low (non-blocking): the refresh period is the empty Canvas's median rAF interval, not the display's (`frame-budget.spec.ts:171-172`; `screen.getPrimaryDisplay().displayFrequency` would be exact); the failure text and spec header say "one refresh" where the code uses 1.5 (`frame-budget.ts:149`, `frame-budget.spec.ts:26`); with ~85 frames per 2 s window the nearest-rank p99 is the single longest frame (`frame-budget.ts:68`); ticket item 5 is ticked though no known file exists (no violation) — an Orchestrator note would say it better.
>
> Ran (exit codes): frame-budget unit + ci-workflow + ci-scope-e2e 0 (395 passed); pnpm test:perf -t "budget" 0; pnpm typecheck 0; pnpm lint 0; story-check 0; evidence-check --changed 0.
