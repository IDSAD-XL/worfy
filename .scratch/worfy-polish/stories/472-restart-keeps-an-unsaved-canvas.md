# Code story — worfy-polish 472: Перезапуск ради Update не теряет Canvas, который не записался

Kind: pr · Epic: worfy-polish · Ticket: 472 · PR: - · Language: ru

## 1. Что было не так

После ticket-а 464 worfy знает, какой Canvas не записан на диск, и пробует снова. Перезапуск ради Update этого не спрашивал: никто не работает, worfy перезапускается сам, и правки пропадают без человека. «Restart now» и обычный выход тоже молчали.

- Требование: [Что происходит и что делаем](../issues/472-restart-keeps-an-unsaved-canvas.md#что-происходит-и-что-делаем)

## 2. Canvas держит перезапуск, как работа

Code: `src/main/update/idle.ts:65-70` · key lines: 66

```ts
export function idle({ sessions, autopilot, unsaved, asking }: IdleSources): boolean {
  if ((unsaved?.() ?? []).length > 0 || asking?.() === true) return false
  if (sessions().some((session) => inTurn(session.state) || session.backgroundTasks > 0 || (session.openRequests ?? 0) > 0)) return false
  if (scheduledRunsInFlight() > 0) return false
  return autopilot().every(inQuietWait)
}
```

- Что делает: отвечает, что покоя нет, пока хоть один Canvas не записан или пока человека об этом спрашивают.
- Почему здесь: ticket называет `idle.ts` и просит, чтобы перезапуск, который ждёт покоя, ждал и записи Canvas. На это правило смотрят «Restart when idle» и граница Wave.
- Без него: worfy перезапускался бы сам, пока окно говорит, что правки не сохранены, или вместо выхода, о котором человека как раз спросили.
- Требование: [Что происходит и что делаем](../issues/472-restart-keeps-an-unsaved-canvas.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: Canvas Project-а, которого уже нет в списке, перезапуск не держит.

## 3. Прямо перед перезапуском Canvas-ы пишутся ещё раз

Code: `src/main/update/idle.ts:126-134` · key lines: 128, 132

```ts
  recheck(): boolean {
    try {
      this.options.sources.saveCanvases?.()
    } catch (error) {
      console.warn('[update] the Canvases could not be written before a restart', error)
    }
    this.update()
    return this.value
  }
```

- Что делает: пишет все Canvas-ы с правками и только потом смотрит, есть ли покой.
- Почему здесь: ticket просит не терять правки без человека. Правка последней четверти секунды ещё не пробовала записаться, и отказ о ней не известен.
- Без него: такая правка пропала бы: отказ стал бы виден только на выходе.
- Требование: [Что происходит и что делаем](../issues/472-restart-keeps-an-unsaved-canvas.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: на Windows занятый файл держит main до секунды.

## 4. «Restart now» спрашивает до helper-а

Code: `src/main/update/restart.ts:420-434` · key lines: 431

```ts
  private async installNow(flight: Flight): Promise<RestartAnswer> {
    const generation = this.generation
    const first = this.plan('install', flight.untilIdle ? 'last' : 'none')
    if ('outcome' in first) return first
    const env = await this.options.env()
    if (generation !== this.generation) return { outcome: 'cancelled' }
    const ahead = await this.aheadOfRunning(first.record)
    if (ahead !== null) return ahead
    if (generation !== this.generation) return { outcome: 'cancelled' }
    // The restart that waits for nothing to work asks nobody: launch() looks at the Canvases with the work.
    if (!flight.untilIdle && this.options.mayLose !== undefined) {
      if (!(await this.options.mayLose('restart')) || generation !== this.generation) return { outcome: 'cancelled' }
    }
    return this.launch(env, flight, first.record.sha)
  }
```

- Что делает: после проверок сборки спрашивает человека и только потом запускает helper. Перезапуск, который ждёт покоя, эту ветку обходит.
- Почему здесь: ticket просит спросить до перезапуска. `launch` пишет `restart.json` и запускает процесс, который ждёт выхода worfy, поэтому вопрос стоит перед ним.
- Без него: Cancel оставлял бы helper ждать выхода, которого не будет.
- Требование: [Что происходит и что делаем](../issues/472-restart-keeps-an-unsaved-canvas.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: отказ записать `restart.json` приходит уже после согласия. Если за время вопроса готова другая сборка, `launch` тоже отказывает и называет причину.

## 5. Roll back спрашивает, а не отказывает

Code: `src/main/update/restart.ts:481-492` · key lines: 488, 490

```ts
  private async rollbackAfter(confirm: (version: string) => Promise<boolean>): Promise<RestartAnswer> {
    const first = this.plan('rollback', 'fresh')
    if ('outcome' in first) return first
    if (!(await confirm(numberedVersion(first.record.version, first.number)))) return { outcome: 'cancelled' }
    const env = await this.options.env()
    // The world may have changed under the dialog: a roll back that is refused by now asks nothing.
    if (this.quittingNow) return QUITTING
    const again = this.plan('rollback', 'fresh')
    if ('outcome' in again) return again
    if (this.options.mayLose !== undefined && !(await this.options.mayLose('rollback'))) return { outcome: 'cancelled' }
    return this.launch(env, { kind: 'rollback', untilIdle: true })
  }
```

- Что делает: после диалога roll back ещё раз смотрит, не начал ли кто работать, и спрашивает о незаписанном Canvas. `plan` отказывает только из-за работы.
- Почему здесь: ticket просит спрашивать человека о потере, а не держать его. Roll back нужен как раз тогда, когда новая версия сломана.
- Без него: версию, которая не может записать Canvas, нельзя было бы покинуть: после каждого старта архив меняет Canvas, и отказ возвращается.
- Требование: [Что происходит и что делаем](../issues/472-restart-keeps-an-unsaved-canvas.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: человек видит два вопроса подряд, native-диалог и окно worfy; на экране это не проверено.

## 6. Выход спрашивает и приходит заново

Code: `src/main/quit-grace.ts:256-272` · key lines: 261, 263, 264, 270

```ts
  beforeQuit(event: { preventDefault(): void }): void {
    if (this.stage === 'released') return
    event.preventDefault()
    if (this.released !== null) return
    // Asked already: shown again, as its window may be closed or behind another one.
    if (this.question?.action === 'quit') return this.setView(this.viewValue)
    // The person was asked about a restart and quits instead: the restart is not made, and the quit asks for itself.
    this.answer(false)
    const asked = this.lossAgreed ? null : this.ask('quit')
    if (asked === null) return void this.leave('quit')
    void asked.then((lose) => {
      if (!lose || this.released !== null) return
      this.lossAgreed = true
      // As a new quit: the other listeners of `before-quit` stood back while the question was asked.
      this.deps.quit()
    })
  }
```

- Что делает: придерживает выход. Если Canvas не записан, показывает вопрос и ничего не останавливает. После согласия вызывает выход заново, и тот уже не спрашивает. Вопрос о перезапуске, который стоял, выход снимает.
- Почему здесь: ticket просит поступить с Quit так же, как с «Restart now», в том же окне. Координатор выхода уже владеет окном «Quitting worfy».
- Без него: правки пропадали бы молча, а Cancel заставал бы Session-ы уже остановленными.
- Требование: [Что происходит и что делаем](../issues/472-restart-keeps-an-unsaved-canvas.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: на настоящем Electron порядок событий не проверен: test-ы подставляют `before-quit`.

## 7. Update не считает вопрос выходом

Code: `src/main/ipc/update.ts:526-536` · key lines: 531

```ts
export function startUpdateChecks(): () => void {
  const service = appUpdate()
  // Kept for the whole run: the stop comes on will-quit, after before-quit.
  app.on('before-quit', () => {
    // The quit asks about a Canvas that is not saved, and Cancel keeps worfy open: agreed to, the quit comes here again.
    if (appQuitGrace()?.asking !== true) service.quitting()
  })
  // The switch "Install updates at a Wave boundary" turned on or off.
  appSettingsStore().on('changed', () => service.checkWaveBoundary())
  return service.start()
}
```

- Что делает: слушатель `before-quit` у Update ждёт, пока вопрос стоит.
- Почему здесь: Electron зовёт всех слушателей `before-quit`, даже когда первый отменил выход. `quitting()` необратимо выключает перезапуски.
- Без него: после Cancel на Quit любой «Restart now» отвечал бы «worfy is quitting» до следующего запуска.
- Требование: [Что происходит и что делаем](../issues/472-restart-keeps-an-unsaved-canvas.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: порядок двух слушателей держит test, который читает `src/main/index.ts`.

## 8. Что сознательно не меняли

Повтор записи и toast из ticket-а 464 остались прежними. Нажатие «Restart now» по-прежнему снимает «Restart when idle», и Cancel вопроса его не возвращает. Native-диалог roll back не изменён.

- Требование: [Что происходит и что делаем](../issues/472-restart-keeps-an-unsaved-canvas.md#что-происходит-и-что-делаем)

## 9. Как проверено

- `node scripts/vitest-electron.mjs` над 187 test-файлами затронутых модулей — exit 0.
- Изменённые test-ы с `--repeats 9`, по именам из `ci-scope.mjs`, — exit 0. С `src` базы 25 test-ов красные.
- 22 mutant-а красные; один сначала выжил (выход во время шагов согласованного перезапуска), test добавлен. После review ещё 23, все красные; один тоже сначала выжил.
- `pnpm typecheck` и eslint изменённых файлов — exit 0.
- Не проверено: окно на экране, e2e, настоящий полный диск, Windows.

- Требование: [Готово, когда](../issues/472-restart-keeps-an-unsaved-canvas.md#готово-когда)

## Проверить себя

### 1. Почему «Restart when idle» пишет Canvas-ы ещё раз, хотя уже знает о прошлых отказах?
Ответ: последняя правка могла ещё не пробовать записаться, и о её отказе никто не знает. Запись прямо перед взглядом делает отказ видимым до запуска helper-а.
Строки: `src/main/update/idle.ts:126-134`

### 2. Почему после согласия выход вызывается заново, а не продолжается с того же места?
Ответ: пока вопрос стоял, слушатель Update не считал это выходом. Новый выход доходит до него, и перезапуски выключаются до начала шагов.
Строки: `src/main/quit-grace.ts:256-272`

### 3. Что было бы, если бы «Restart now» спрашивал после запуска helper-а?
Ответ: Cancel оставлял бы процесс, который ждёт выхода worfy, и записанный `restart.json` о перезапуске, которого не было.
Строки: `src/main/update/restart.ts:420-434`
