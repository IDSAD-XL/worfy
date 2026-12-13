# Code story — mutation-2026-12-13-r2 02: Stop, нажатый до отказа Limits со сбросом дальше 24 h, останавливает run Autopilot без ожидания

Kind: pr · Epic: mutation-2026-12-13-r2 · Ticket: 02 · PR: - · Language: ru

## 1. Что было не так

Mutation testing нашёл выжившего: в `limitsHit` условие `(run.cycle.stopping || run.stopRequested)` можно заменить на
`run.cycle.stopping`, и все test-ы остаются зелёными. Единственный test этого случая нажимает Stop, пока turn держится,
и шаг Stop успевает пройти раньше отказа, поэтому там уже стоит `cycle.stopping`. Случая, где отказ обработан раньше шага
Stop, не было. Код при этом верен; не хватало test-а, который держит вторую половину условия.

- Требование: [Что происходит](../issues/02-stop-до-отказа-limits-с-дальним-сбросом-останавливает-run.md#что-происходит)

## 2. Условие, которое держит новый test

Code: `src/main/autopilot/run.ts:3577-3581` · key lines: 3578

```ts
    // A Stop came before a refusal whose wait passes 24 h (worfy-retry ticket 05): no wait of days for it.
    if (plan.kind === 'at' && plan.far === true && (run.cycle.stopping || run.stopRequested)) {
      await this.feed(run, { type: 'stop', reason: 'user-stop' })
      return
    }
```

- Что делает: при отказе по Limits со сбросом дальше 24 h и включённом Auto-continue run кончается с `user-stop`, если
  Stop уже нажат — либо его шаг прошёл (`cycle.stopping`), либо он только запрошен (`stopRequested`, ставит
  `requestStop` синхронно в `stop()`).
- Почему здесь: Ticket называет `limitsHit` и условие `:3578`; код этот PR не меняет.
- Без него: Stop, чей шаг стоит в очереди позади обработки отказа, не мешает run-у уйти в ожидание: в journal пишется
  `waiting-until`, берётся keep-awake.
- Требование: [Что происходит](../issues/02-stop-до-отказа-limits-с-дальним-сбросом-останавливает-run.md#что-происходит)
- Риски и пробелы test-ов: случай, когда в момент шага Stop идёт turn (Stop становится graceful и run остаётся в
  ожидании), test не воспроизводит: его закрывает это же условие, а не шаг Stop.

## 3. Stop, чей шаг встаёт позади обработки отказа

Code: `test/contract/autopilot-limits-switch.test.ts:552-567` · key lines: 555, 556, 557, 563, 567

```ts
    // The click lands as the refused turn's result arrives: the run has queued the refusal's step and
    // not run it yet, so Stop is only requested and its own step waits behind the refusal's.
    let answer: Promise<AutopilotState> | null = null
    const unobserve = h.registry.observe((_sessionId, event) => {
      if (event.type !== 'result' || answer !== null) return
      answer = h.autopilot.stop(PROJECT)
    })
    h.releases.release('refusal')
    await until(() => h.state().status === 'stopped', 'the run to stop')
    unobserve()
    expect(answer).not.toBeNull()
    expect(await answer).toMatchObject({ status: 'stopped', reason: 'user-stop', resumesAt: null })
    expect(h.state()).toMatchObject({ reason: 'user-stop', resumesAt: null })
    const kinds = await h.kinds()
    expect(kinds).toContain('limits-hit')
    expect(kinds).not.toContain('waiting-until')
```

- Что делает: test подписывает свой observer на реестр Session-ов после старта run-а, поэтому событие `result`
  отказанного turn-а приходит к нему сразу за observer-ом run-а. Run уже поставил шаг обработки отказа в очередь
  (`run.enqueue`), а `stop()` синхронно ставит `stopRequested` и встаёт своим шагом позади. Затем test проверяет: run
  `stopped` с `user-stop`, `resumesAt: null`, в journal есть `limits-hit`, но нет `waiting-until`.
- Почему здесь: Ticket просит test рядом с test-ом Stop до отказа и порядок шагов, как у
  `test/contract/autopilot-limits.test.ts:473`; подписка на `result` — способ поставить Stop в момент между
  постановкой шага отказа и его выполнением, выбор этого PR.
- Без него: mutant `run.cycle.stopping` вместо `(run.cycle.stopping || run.stopRequested)` выживает.
- Требование: [Что делаем](../issues/02-stop-до-отказа-limits-с-дальним-сбросом-останавливает-run.md#что-делаем)
- Риски и пробелы test-ов: test опирается на порядок observer-ов реестра (порядок вставки в `Set`) и на то, что run
  подписан раньше test-а; если run начнёт подписываться позже, Stop придёт раньше постановки шага отказа, и test станет
  проверять другой порядок, оставаясь зелёным.

## 4. Как проверено

- `node scripts/vitest-electron.mjs test/contract/autopilot-limits-switch.test.ts` — exit 0, 21 из 21.
- С mutant-ом `run.cycle.stopping` (`run.ts:3578`) — exit 1, красный только новый test (`waiting-until` в journal).
- С mutant-ом «`requestStop` без `this.stopRequested = true`» — exit 1, красный только новый test.
- С mutant-ом «условие `:3578` → `false`» — exit 1, красные новый test и test Stop до отказа.
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0. Gate fast не запускался: по брифу он зависает на этом Mac.

## Проверить себя

1. Почему test нажимает Stop из observer-а реестра, а не после `release`?
   - Ответ: observer вызывается синхронно, когда приходит `result`, сразу после того, как run поставил шаг отказа в
     очередь; `stop()` успевает поставить только `stopRequested`, а его шаг встаёт позади. После `release` и ожидания
     отказ мог бы быть уже обработан.
   - Строки: `test/contract/autopilot-limits-switch.test.ts:552-567`
2. Почему в этом test-е `cycle.stopping` ещё не стоит, когда `limitsHit` проверяет условие?
   - Ответ: `cycle.stopping` ставит только шаг Stop в очереди run-а, а он стоит позади шага отказа; синхронно `stop()`
     ставит лишь `stopRequested`.
   - Строки: `src/main/autopilot/run.ts:3577-3581`

## 5. Что нашёл review и что осталось

> VERIFIED
>
> Ticket mutation-2026-12-13-r2 02 (Stop pressed before a Limits refusal with a far reset stops the Autopilot run). Test-only: no file under src/ changed, no existing test changed (only new tests). No sleep or timing bound added. The «Итог» line numbers and exit codes match.
>
> Mutants (`node scripts/vitest-electron.mjs <the PR's test file>`, each undone with git checkout): mutant «only `run.cycle.stopping`» (`run.ts:3578`) → exit 1, only the new test red; reviewer's own «another stop reason» (`run.ts:3579`) → exit 1; clean → exit 0 three runs in a row. The test is deterministic: `SessionRegistry` calls observers synchronously in subscription order (`src/main/agent/session/registry.ts:126`); the run's observer is subscribed at start (`run.ts:2660`), so the refusal step is queued before `stop()` sets `stopRequested` (`run.ts:1961`).
> pnpm install --frozen-lockfile exit 0.
>
> Review depth: medium — ticket mutation-2026-12-13-r2 02 (one reviewer for five test-only PRs)
> Review tokens: 90587 for the five PRs together
>
> Rebased onto main after the epic docs PR merged: `git range-diff` shows both commits identical (`=`); reviewed head 1a10cd54d, now 2a025176e.

Code: `src/main/agent/session/registry.ts:126-126` · key lines: 126

```ts
        for (const observer of this.observers) {
```
