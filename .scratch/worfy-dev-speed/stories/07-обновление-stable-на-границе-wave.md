# Code story — worfy-dev-speed 07: Обновление Stable на границе Wave — worfy перезапускается после Wave и продолжает Epic сам

Kind: pr · Epic: worfy-dev-speed · Ticket: 07 · PR: - · Language: ru

## 1. Что было не так

Готовый Update ставился только нажатием. «Restart when idle» перезапускал worfy в тишине, но Orchestrator, который ведёт
Wave-ы подряд, тишины не давал никогда, и ночью работа после Update не продолжалась. После старта продолжение получала
только Session, оборванная в ходе или с очередью; простаивавший Orchestrator не получал ничего.

- Требование: [Что сделать](../issues/07-обновление-stable-на-границе-wave.md#что-сделать)

## 2. Сначала запись, потом сообщение «finish this Wave» каждому Orchestrator-у

Code: `src/main/update/wave-boundary.ts:153-172` · key lines: 156, 160, 163, 165, 171

```ts
  private async begin(ready: { sha: string; version: string }): Promise<void> {
    const at = this.now()
    const file = this.options.stateFile()
    changeUpdateState((state) => ({ ...state, waveBoundary: { sha: ready.sha, version: ready.version, at: at.toISOString(), projects: [], expired: false } }), file)
    for (const project of await this.options.projects()) {
      if (this.stopped) return
      try {
        await this.options.send(project.projectId, waveBoundaryText(ready.version))
      } catch (error) {
        this.log(`the Orchestrator of ${project.projectId} was not told to finish its Wave: ${messageOf(error)}`)
        continue
      }
      changeUpdateState(
        (state) => (state.waveBoundary !== null && sameCommit(state.waveBoundary.sha, ready.sha) ? { ...state, waveBoundary: { ...state.waveBoundary, projects: [...state.waveBoundary.projects, project] } } : state),
        file,
      )
    }
    this.options.onChange?.()
    this.wait(ready.sha, WAVE_BOUNDARY_LIMIT_MS)
  }
```

- Что делает: запись `waveBoundary` в `update/state.json` появляется до первого сообщения; Project попадает в неё только
  после того, как его сообщение ушло; дальше — ожидание с пределом 3 h.
- Почему здесь: Ticket называет `src/main/update/` в своих файлах; модуль новый, рядом с `restart.ts` и `idle.ts`.
  Порядок «запись до сообщений» и «Project после send» — находки review round 1.
- Без него: после падения worfy посреди рассылки ушло бы второе сообщение; Orchestrator, которому сообщение не дошло,
  получил бы после перезапуска «continue», не получив «finish this Wave».
- Требование: [Что сделать, п. 2](../issues/07-обновление-stable-на-границе-wave.md#что-сделать)
- Риски и пробелы test-ов: Project, которому сообщение не ушло до падения, остаётся без сообщения. «Epic в работе» —
  Epic с большим числом Ticket-ов в `work`; реальный `readWorkflow` в test-ах заменён stand-in-ом.

## 3. Неудачная установка кончает ожидание

Code: `src/main/update/wave-boundary.ts:127-137` · key lines: 128, 130, 132

```ts
    const told = state.waveBoundary
    if (failedInstall(state, ready.version)) {
      // The helper refused the swap and started this copy again: a new wish would run it again at the first quiet.
      this.drop()
      if (told !== null && sameCommit(told.sha, ready.sha) && !told.expired) {
        changeUpdateState((now) => (now.waveBoundary === null ? now : { ...now, waveBoundary: { ...now.waveBoundary, expired: true, failed: true } }), this.options.stateFile())
        this.log(`the install of ${ready.version} failed: the wait for a Wave boundary ends, worfy does not restart by itself`)
        this.options.onChange?.()
      }
      return
    }
```

- Что делает: если последняя установка этой версии не удалась (помощник отказал в замене и снова запустил старую
  копию), ожидание кончается с `failed` и wish «Restart when idle» больше не ставится.
- Почему здесь: находка review round 1 (high): без этого каждый следующий старт ставил wish, и помощник запускался снова
  при первой тишине, до конца 3 h.
- Без него: петля перезапусков, каждый из которых может оборвать Session, которую продолжает continuity.
- Требование: [Что сделать, п. 3](../issues/07-обновление-stable-на-границе-wave.md#что-сделать)
- Риски и пробелы test-ов: версия сравнивается по строке `lastRestart.version`; ранняя неудача той же версии (ручной
  «Restart now») тоже не даёт начать ожидание.

## 4. Предел 3 h и чей wish снимается

Code: `src/main/update/wave-boundary.ts:175-216` · key lines: 176, 186, 187, 197, 209, 213

```ts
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
    if (this.options.pending?.() === true) return
    this.ours = true
    void this.options.restart('idle').then(
      (answer) => {
        if (answer.outcome === 'refused') this.log(`"Restart when idle" for the Wave boundary was refused: ${answer.reason}`)
      },
      (error: unknown) => this.log(`"Restart when idle" for the Wave boundary failed: ${messageOf(error)}`),
    )
  }

  /** The limit passed without a quiet: the wait's own wish goes, and the owner is told (`expired`). */
  private expire(sha: string): void {
    this.cancelOurs()
    changeUpdateState((state) => (state.waveBoundary !== null && sameCommit(state.waveBoundary.sha, sha) ? { ...state, waveBoundary: { ...state.waveBoundary, expired: true } } : state), this.options.stateFile())
    this.log(`nothing was quiet within ${WAVE_BOUNDARY_LIMIT_MS / 3_600_000} h of the message: worfy does not restart by itself`)
    this.options.onChange?.()
  }

  /** Ends the wait of this run, if any: its limit and its own wish. */
  private drop(): void {
    if (this.waiting === null) return
    this.waiting.cancel()
    this.waiting = null
    this.cancelOurs()
  }

  private cancelOurs(): void {
    if (!this.ours) return
    this.ours = false
    void this.options.restart('cancel').catch((error: unknown) => this.log(`the wish to restart could not be dropped: ${messageOf(error)}`))
  }
```

- Что делает: ставит wish «Restart when idle», если владелец его ещё не нажал (`pending`), и помнит, что wish свой
  (`ours`). Конец 3 h, выключенный переключатель и ушедшая сборка снимают только свой wish; нажатие владельца
  (`ownerAsked` из `UpdateService.restart`) делает wish владельцевым.
- Почему здесь: предел — п. 3 Ticket-а; почему именно 3 h — не записано. Правило «снимать только свой» — находка review
  round 1.
- Без него: ожидание снимало бы «Restart when idle», который владелец нажал сам.
- Требование: [Что сделать, п. 3](../issues/07-обновление-stable-на-границе-wave.md#что-сделать)
- Риски и пробелы test-ов: нажатие «Restart when idle» в другом окне доходит через тот же `UpdateService.restart`;
  нажатие в обход сервиса (нет такого) не учитывалось бы.

## 5. `restart.json` называет Project-ы у любой установки этой сборки во время ожидания

Code: `src/main/update/restart.ts:530-533` · key lines: 532

```ts
  private waveBoundaryOf(sha: string): RestartRecord['waveBoundary'] {
    const wave = readUpdateState(this.options.stateFile()).waveBoundary
    return wave !== null && !wave.expired && sameCommit(wave.sha, sha) ? wave.projects : undefined
  }
```

- Что делает: установка той сборки, которой ждут, пока ожидание не кончилось, — по тишине или по «Restart now», —
  пишет `waveBoundary`; после конца ожидания или для другой сборки — нет.
- Почему здесь: Ticket называет `src/main/update/restart.ts`; «Restart now» тоже — находка review round 1: Orchestrator,
  который уже закончил Wave и простаивает, иначе не получил бы обещанного «continue».
- Без него: старт после перезапуска не знал бы, кого и с каким Epic-ом продолжать.
- Требование: [Что сделать, п. 4](../issues/07-обновление-stable-на-границе-wave.md#что-сделать)
- Риски и пробелы test-ов: contract test-ы на «Restart now» во время ожидания, после его конца и для другой сборки.

## 6. Продолжение простаивавшего Orchestrator-а с правилом часа и cap

Code: `src/main/agent/continuity.ts:392-415` · key lines: 392, 397, 402, 403, 409, 412

```ts
        if (leftToRecord.has(projectId)) {
          outcomes.push(done('skipped', 'it was cut off in a turn, and its record of live Sessions decided already'))
          continue
        }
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
  строку `notice`. Пропускается Orchestrator, оборванный в ходе или Run-а: его решает запись `live-sessions.json`; запись
  только с очередью продолжению не мешает. Повтор от того же перезапуска ничего не шлёт; час — от `at` перезапуска;
  третий такой перезапуск за час остаётся без продолжения; счёт ведётся по каждому Project-у отдельно.
- Почему здесь: Ticket называет `src/main/agent/continuity.ts`; правило часа и cap 2 — ADR-0108.
- Без него: Orchestrator, простаивавший до перезапуска, не получил бы «continue» — у него нет записи в
  `live-sessions.json`. Поэтому счёт таких продолжений лежит в `update/state.json` (`waveContinued`).
- Требование: [Что сделать, п. 4](../issues/07-обновление-stable-на-границе-wave.md#что-сделать)
- Риски и пробелы test-ов: настоящий `wave-brief` (gh, Ticket-ы) в contract test-е заменён stand-in-ом; запуск через
  команду Harness-скрипта проверен unit test-ом со stand-in-ом.

## 7. Правило Orchestrator-а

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

## 8. Что сознательно не меняли

Autopilot Run на границе Wave: его Orchestrator сообщения не получает и продолжается Run-ом, как в ADR-0108 (п. 5
Ticket-а). Механизм тишины `idle.ts` не менялся.

## 9. Как проверено

- Новые test-ы каждого круга — exit 1 без правки в `src/`, exit 0 с ней.
- Mutant-ы решений (22 в round 2: cap по Project-у и окну часа, правило часа, запись только после send, немедленный
  конец старого ожидания, `expired` и `sameCommit` в `restart.ts`, неудачная установка, чей wish) — каждый красный.
- `bash harness/hooks/tests/rules-hooks.test.sh` — exit 0; `pnpm lint`, `pnpm typecheck` — exit 0.

## Проверить себя

1. Установка сборки не удалась, worfy снова запустился в тишине. Почему помощник не запускается ещё раз?
   - Ответ: `lastRestart` с `ok: false` для этой версии кончает ожидание с `failed`, и wish «Restart when idle» не
     ставится.
   - Строки: `src/main/update/wave-boundary.ts:128-136`
2. Владелец нажал «Restart when idle» во время ожидания, а 3 h прошли. Что станет с его wish-ем?
   - Ответ: останется: после нажатия `ours` ложно, и конец ожидания не зовёт `restart('cancel')`.
   - Строки: `src/main/update/wave-boundary.ts:212-216`

## 10. Что нашёл review и что осталось

> VERIFIED
>
> CI fix of PR #2402 (worfy-dev-speed/07), head 3ff6b6d11 (rebased on main; commits 1–5 unchanged by `git range-diff`). Depth: the Orchestrator's own check of a one-line fix.
>
> The red run 46235062647 on 48a8539a0 failed `test/e2e/update-settings.spec.ts:98`, `test/e2e/toolbar.spec.ts:294` (macos-e2e) and `test/e2e/footer.spec.ts:165` (windows-e2e): the specs send an Update snapshot without the new `waveBoundary` field, `drawWaveBoundary` threw on `wave.expired`, and the throw stopped the Update store's other listeners, so the chip and Settings never saw the build. Fix: `src/renderer/update/toasts.ts:266` `state.waveBoundary ?? null`; `test/unit/update-toasts.test.tsx:418` pins it (red before the fix with the CI's TypeError, green after). The implementer's runs: 59 update/continuity/restart/toast unit+contract files 1600 passed (exit 0), lint and typecheck exit 0, gate fast green.
>
> Review depth: medium — CI fix after round 2
> Review tokens: 0

Code: `test/e2e/update-settings.spec.ts:98-98` · key lines: 98

```ts
test('"Check now" shows the Available update; with "Update automatically" off nothing is built', async () => {
```

Code: `test/e2e/toolbar.spec.ts:294-294` · key lines: 294

```ts
test('in the smallest window with the sidebar open the toolbar is no wider than the window, during an Update build too; at 1600 px the labels are back', async () => {
```

Code: `test/e2e/footer.spec.ts:165-165` · key lines: 165

```ts
test('Install from the popover opens the consent dialog and takes the red dot away; an Update of worfy gives the chip an amber dot and "Update worfy" in the popover', async () => {
```

Code: `src/renderer/update/toasts.ts:266-266` · key lines: 266

```ts
    const wave = state.waveBoundary ?? null
```

Code: `test/unit/update-toasts.test.tsx:418-418` · key lines: 418

```tsx
  it('a snapshot without the field (one sent as it is, not through the schema) draws the other toasts and throws nothing', () => {
```
