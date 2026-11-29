# Code story — worfy-dev-speed 07: Обновление Stable на границе Wave — worfy перезапускается после Wave и продолжает Epic сам

Kind: pr · Epic: worfy-dev-speed · Ticket: 07 · PR: - · Language: ru

## 1. Что было не так

Готовый Update ставился только нажатием. «Restart when idle» перезапускал worfy в тишине, но Orchestrator, который ведёт
Wave-ы подряд, тишины не давал никогда, и ночью работа после Update не продолжалась. После старта продолжение получала
только Session, оборванная в ходе или с очередью; простаивавший Orchestrator не получал ничего.

- Требование: [Что сделать](../issues/07-обновление-stable-на-границе-wave.md#что-сделать)

## 2. Сообщение «finish this Wave» один раз на Update, потом wish «Restart when idle»

Code: `src/main/update/wave-boundary.ts:127-142` · key lines: 133, 139, 141

```ts
  private async begin(ready: { sha: string; version: string }): Promise<void> {
    const at = this.now()
    const projects: WaveBoundaryProject[] = []
    for (const project of await this.options.projects()) {
      if (this.stopped) return
      try {
        await this.options.send(project.projectId, waveBoundaryText(ready.version))
        projects.push(project)
      } catch (error) {
        this.log(`the Orchestrator of ${project.projectId} was not told to finish its Wave: ${messageOf(error)}`)
      }
    }
    changeUpdateState((state) => ({ ...state, waveBoundary: { sha: ready.sha, version: ready.version, at: at.toISOString(), projects, expired: false } }), this.options.stateFile())
    this.options.onChange?.()
    this.wait(ready.sha, WAVE_BOUNDARY_LIMIT_MS)
  }
```

- Что делает: каждому Orchestrator-у из списка `projects()` уходит waveBoundaryText; запись `waveBoundary` в
  `update/state.json` называет сборку, время и Project-ы с их Epic-ами; дальше — ожидание с пределом 3 h.
- Почему здесь: Ticket называет `src/main/update/` в своих файлах; модуль новый, рядом с `restart.ts` и `idle.ts`.
- Без него: Orchestrator не знал бы, что надо остановиться после Wave, и тишины не было бы.
- Требование: [Что сделать, п. 2](../issues/07-обновление-stable-на-границе-wave.md#что-сделать)
- Риски и пробелы test-ов: «Epic в работе» — Epic с большим числом Ticket-ов в `work`; Project без Ticket-а в работе
  сообщения не получает. Реальный `readWorkflow` и `Orchestrators.liveSession` в test-ах заменены stand-in-ами.

## 3. Предел 3 h: wish снимается, toast, перезапуска нет

Code: `src/main/update/wave-boundary.ts:143-170` · key lines: 150, 154, 164, 166

```ts

  /** Keeps the wish of "Restart when idle" for `sha`, at most `ms`; then expire. */
  private wait(sha: string, ms: number): void {
    if (ms <= 0) {
      this.expire(sha)
      return
    }
    const cancel = (this.options.timer ?? defaultTimer)(() => {
      if (this.waiting?.sha !== sha) return
      this.waiting = null
      this.expire(sha)
    }, ms)
    this.waiting = { sha, cancel }
    void this.options.restart('idle').then(
      (answer) => {
        if (answer.outcome === 'refused') this.log(`"Restart when idle" for the Wave boundary was refused: ${answer.reason}`)
      },
      (error: unknown) => this.log(`"Restart when idle" for the Wave boundary failed: ${messageOf(error)}`),
    )
  }

  /** The limit passed without a quiet: the wish goes, and the owner is told (`expired`). */
  private expire(sha: string): void {
    void this.options.restart('cancel').catch((error: unknown) => this.log(`the wish to restart could not be dropped: ${messageOf(error)}`))
    changeUpdateState((state) => (state.waveBoundary !== null && sameCommit(state.waveBoundary.sha, sha) ? { ...state, waveBoundary: { ...state.waveBoundary, expired: true } } : state), this.options.stateFile())
    this.log(`nothing was quiet within ${WAVE_BOUNDARY_LIMIT_MS / 3_600_000} h of the message: worfy does not restart by itself`)
    this.options.onChange?.()
  }
```

- Что делает: держит wish «Restart when idle» (прежний механизм тишины `idle.ts`); по таймеру снимает его и ставит
  `expired`, который читает toast в `src/renderer/update/toasts.ts`.
- Почему здесь: предел — п. 3 Ticket-а; почему именно 3 h — не записано.
- Без него: Update ждал бы тишины бесконечно, а владелец не знал бы, что перезапуска не будет.
- Требование: [Что сделать, п. 3](../issues/07-обновление-stable-на-границе-wave.md#что-сделать)
- Риски и пробелы test-ов: wish, который владелец нажал сам во время ожидания, предел снимает тоже.

## 4. `restart.json` называет Project-ы только у перезапуска, который ждал тишины

Code: `src/main/update/restart.ts:452-460` · key lines: 454, 458

```ts
      removeFile(resultFile(dir))
      before = existsSync(restartFile(dir)) ? readFileSync(restartFile(dir), 'utf8') : null
      const wave = action === 'install' && flight.untilIdle ? this.waveBoundaryOf(plan.record.sha) : undefined
      writeJsonFile(restartFile(dir), restartRecordSchema, {
        ...plan.record,
        cause: 'update',
        ...(wave === undefined ? {} : { waveBoundary: wave }),
        at: (this.options.now ?? (() => new Date()))().toISOString(),
      })
```

- Что делает: перезапуск через wish (`untilIdle`) для той же сборки, чьё ожидание не истекло, пишет `waveBoundary`;
  «Restart now» — нет.
- Почему здесь: Ticket называет `src/main/update/restart.ts`; п. 4 требует продолжения только после перезапуска по п. 3.
- Без него: старт после перезапуска не знал бы, кого и с каким Epic-ом продолжать.
- Требование: [Что сделать, п. 4](../issues/07-обновление-stable-на-границе-wave.md#что-сделать)
- Риски и пробелы test-ов: contract test «"Restart now" pressed while it waits» проверяет, что запись без Project-ов.

## 5. Продолжение простаивавшего Orchestrator-а с правилом часа и cap

Code: `src/main/agent/continuity.ts:392-411` · key lines: 393, 398, 399, 405, 408

```ts
        const continued = wave.continued(projectId, startedAt)
        if (continued.some((each) => each >= restart.at)) {
          outcomes.push(done('skipped', 'it was continued after this restart already'))
          continue
        }
        let reason: string | null = null
        if (startedAt - restart.at >= CONTINUE_WITHIN_MS) reason = 'worfy restarted more than an hour before it started again'
        else if (continued.length >= CONTINUE_CAP) reason = `worfy continued it ${CONTINUE_CAP} times within the hour already`
        if (reason !== null) {
          this.log(`worfy: the Orchestrator of ${projectId} was not continued with ${epic} after the restart at a Wave boundary: ${reason}`)
          outcomes.push(done('interrupted', reason))
          continue
        }
        // Counted before it starts, as for a record.
        wave.note(projectId, startedAt)
        const brief = await wave.brief(projectId, epic)
        const session = await this.deps.orchestrator(projectId)
        session.send(waveContinueText({ version: restart.version, epic, brief }))
        session.notice(`worfy: updated to ${restart.version} at ${at} (Wave boundary), sent "continue ${epic}"`)
        outcomes.push(done('continued', null))
```

- Что делает: после старта Orchestrator каждого Project-а из записи получает waveContinueText с текстом `wave-brief` и
  строку `notice`; повторный старт от того же перезапуска ничего не шлёт; час считается от `at` перезапуска, третий
  такой перезапуск за час остаётся без продолжения.
- Почему здесь: Ticket называет `src/main/agent/continuity.ts`; правило часа и cap 2 — ADR-0108.
- Без него: Orchestrator, простаивавший до перезапуска, не получил бы «continue» — у него нет записи в
  `live-sessions.json`. Поэтому счёт таких продолжений лежит в `update/state.json` (`waveContinued`).
- Требование: [Что сделать, п. 4](../issues/07-обновление-stable-на-границе-wave.md#что-сделать)
- Риски и пробелы test-ов: настоящий `wave-brief` (gh, Ticket-ы) в test-е заменён stand-in-ом; запуск через
  `harnessScriptCommand` проверен только typecheck-ом.

## 6. Правило Orchestrator-а

Code: `harness/hooks/rules/orchestrator.md:142-148` · key lines: 144, 145, 147

```md
## An Update at a Wave boundary

worfy may send `Update <version> is ready: finish this Wave, start no new one`. After it, start no
new implementer and no new Wave; take the Wave in work to merge and its report, save `wave-brief`
(skill `worfy:epic-wave`, section "5. Report"), then end the turn with no background task: worfy
restarts once nothing works. Its message `worfy updated to <version>; continue <epic>` resumes by
"How to resume a wave" of that skill and takes the next Wave.
```

- Что делает: называет шаг после сообщения: не запускать новых implementer-ов и Wave, довести Wave до merge и отчёта,
  сохранить `wave-brief`, закончить ход без background task; после «continue» — «How to resume a wave».
- Почему здесь: Ticket называет `harness/hooks/rules/orchestrator.md`; предел 10 000 знаков держит `rules-hooks.test.sh`.
- Без него: Orchestrator после сообщения мог бы взять следующую Wave, и тишина не наступила бы до предела.
- Требование: [Что сделать, п. 2](../issues/07-обновление-stable-на-границе-wave.md#что-сделать)
- Риски и пробелы test-ов: test проверяет текст правила, не поведение модели; поведение — ручной пункт (Ticket 11).

## 7. Что сознательно не меняли

Autopilot Run на границе Wave: его Orchestrator сообщения не получает и продолжается Run-ом, как в ADR-0108 (п. 5
Ticket-а). Механизм тишины `idle.ts` не менялся.

## 8. Как проверено

- `node scripts/vitest-electron.mjs test/unit/update-wave-boundary.test.ts test/contract/update-wave-boundary.test.ts
  test/unit/update-toasts.test.tsx test/unit/updates-block.test.tsx test/contract/app-settings.test.ts` — exit 1 без
  правки в `src/`, exit 0 с ней.
- `bash harness/hooks/tests/rules-hooks.test.sh` — exit 0; `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0.

## Проверить себя

1. Владелец нажал «Restart now», пока worfy ждал границы Wave. Получит ли простаивавший Orchestrator «continue» после
   старта?
   - Ответ: нет: `waveBoundary` пишется только у перезапуска через wish (`untilIdle`), а у «Restart now» его нет.
   - Строки: `src/main/update/restart.ts:454`
2. Почему счёт продолжений на границе Wave не берётся из `live-sessions.json`?
   - Ответ: перезапуск идёт в тишине, у простаивавшего Orchestrator-а записи там нет, поэтому счёт ведёт
     `update/state.json`, и повтор от того же перезапуска узнаётся по времени после `at`.
   - Строки: `src/main/agent/continuity.ts:392-395`
