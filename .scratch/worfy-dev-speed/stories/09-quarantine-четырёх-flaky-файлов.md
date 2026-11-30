# Code story — worfy-dev-speed 09: Quarantine четырёх flaky-файлов и починка до срока

Kind: pr · Epic: worfy-dev-speed · Ticket: 09 · PR: - · Language: ru

## 1. Что было не так

PR 1 этого Ticket-а (#2403) отправил в Quarantine два test-а `autopilot-faults.spec.ts`: оба изредка падали в
`killedInWave1` на macOS. Сразу после SIGKILL app журнал Run-а пропадал, хотя poll только что видел его, а в той же
попытке Playwright писал ENOENT на файл trace своей папки artifacts. PR 2 (#2405) причину не нашёл. PR 3 нашёл её по
trace самого test-а (артефакт PR run-а 45751645917). `afterEach` начался, пока тело test-а ещё ждало
`tracing.stop` убитого app. Его вызвал unhandled rejection внутри Playwright: zip trace упал на файле, который
Playwright сам удалил при выходе процесса. `afterEach` удалил папку `scratch`, а с ней журнал, и тело test-а нашло
пустую папку.

- Требование: [Что сделать, п. 3](../issues/09-quarantine-четырёх-flaky-файлов.md#что-сделать)

## 2. close() берёт решение из artifactsToSave

Code: `test/e2e/helpers.ts:383-386` · key lines: 385, 386

```ts
        const gone = closeOptions.windowGone === true
        // Nothing of an app whose process has exited: its trace is gone with Playwright's artifacts folder (artifactsToSave).
        const save = artifactsToSave({ windowGone: gone, exited: hasExited(child), tracing })
        await saveArtifacts(app, save.screenshot ? window : null, save.stopTracing)
```

- Что делает: перед quit спрашивает `artifactsToSave`, делать ли screenshot и останавливать ли trace. Если процесс
  app уже вышел, `close()` не делает ни того, ни другого. Остальное идёт как раньше: quit, kill, удаление временных
  папок.
- Почему здесь: в trace упавшей попытки последний вызов перед ENOENT и `afterEach` — `Stop tracing` из
  `saveArtifacts` (`test/e2e/helpers.ts:215`). Ticket называет «код, на котором они падают» среди своих файлов.
- Без него: в редкий момент `tracing.stop` убитого app ещё получает список файлов trace. Zip Playwright
  (`localUtils.zip`) отклоняет свой promise раньше, чем кто-то на него ждёт. Worker засчитывает unhandled rejection
  как падение test-а и запускает `afterEach`, хотя тело test-а ещё идёт.
- Требование: [Что сделать, п. 3](../issues/09-quarantine-четырёх-flaky-файлов.md#что-сделать)
- Риски и пробелы test-ов: что `close()` пользуется функцией, проверяет только e2e на CI. Остаётся гонка, если app
  умрёт сам во время `tracing.stop` при обычном `close()`. Этот случай редкий, и test-ы Ticket-а его не задевают.

## 3. artifactsToSave — чистое решение «что сохранить»

Code: `test/e2e/end-app.ts:40-42` · key lines: 41

```ts
export function artifactsToSave(state: { windowGone: boolean; exited: boolean; tracing: boolean }): ArtifactsToSave {
  return { screenshot: !state.windowGone && !state.exited, stopTracing: state.tracing && !state.exited }
}
```

- Что делает: screenshot — только у живого app с окном; trace — только у живого app и только если launch его
  запускал.
- Почему здесь: review PR #2451 (round 1) потребовал вынести решение из `close()` в чистую функцию рядом с
  `hasExited`, чтобы проверить его контрактным test-ом. На Windows screenshot не смотрит на pid самого app: это
  осознанная уступка, записанная в «Итог» Ticket-а. Если Electron переживёт cmd.exe, окно может быть ещё живым, но
  screenshot его не будет сделан.
- Без него: guard в `close()` нечем проверить. Если убрать `!state.exited`, ни один быстрый test не покраснеет.
- Требование: [Готово, когда, п. 2](../issues/09-quarantine-четырёх-flaky-файлов.md#готово-когда)
- Риски и пробелы test-ов: mutant-ы, которые не учитывают `exited` для обоих полей, только для screenshot или только
  для trace, краснеют (exit 1).

## 4. hasExited — тот же признак выхода, что ждут endApp и exited

Code: `test/e2e/end-app.ts:11-14` · key lines: 13

```ts
/** Whether `child` has exited: its 'exit' has come, as endApp and exited wait for. */
export function hasExited(child: ChildProcess): boolean {
  return child.exitCode !== null || child.signalCode !== null
}
```

- Что делает: говорит, пришло ли событие `exit` процесса. `endApp` ждёт этого события, поэтому после kill в
  `killedInWave1` признак уже `true`, и решение в `close()` не зависит от времени.
- Почему здесь: `end-app.ts` уже держит логику выхода процесса app, и его проверяет контрактный test
  `test/contract/e2e-end-app.test.ts`. Почему признак — `exit`, а не `close`: Playwright удаляет папку по `close`,
  а `close` приходит после `exit`, так что `exit` не опаздывает.
- Без него: `close()` нечем отличить убитый app от живого.
- Требование: [Что сделать, п. 3](../issues/09-quarantine-четырёх-flaky-файлов.md#что-сделать)
- Риски и пробелы test-ов: контрактный test `describe('hasExited')` проверяет признак на настоящих процессах.

## 5. Контрактный test решения

Code: `test/contract/e2e-end-app.test.ts:165-172` · key lines: 167, 171

```ts
describe('artifactsToSave', () => {
  it('saves nothing of an app whose process has exited: no tracing.stop, no screenshot', () => {
    expect(artifactsToSave({ windowGone: false, exited: true, tracing: true })).toEqual({ screenshot: false, stopTracing: false })
    expect(artifactsToSave({ windowGone: true, exited: true, tracing: true })).toEqual({ screenshot: false, stopTracing: false })
  })

  it('saves the screenshot and the trace of a live app with its window', () => {
    expect(artifactsToSave({ windowGone: false, exited: false, tracing: true })).toEqual({ screenshot: true, stopTracing: true })
```

- Что делает: у вышедшего процесса нет ни `tracing.stop`, ни screenshot; у живого app с окном есть оба. Дальше в
  блоке: живой app без окна — только trace; trace, который не запускали, не останавливается; случай с настоящим
  `endApp`.
- Почему здесь: в файле лежат остальные test-ы `end-app.ts`.
- Без него: если поменять `close()` или признак, trace мёртвого app снова начнут останавливать, а живой app может
  потерять свои артефакты, и ни один быстрый test этого не поймает.
- Требование: [Готово, когда, п. 2](../issues/09-quarantine-четырёх-flaky-файлов.md#готово-когда)
- Риски и пробелы test-ов: сам flaky test здесь не воспроизводится: для этого нужен Electron, а локальный e2e
  запрещён.

## 6. Записи Quarantine сняты

Code: `test/e2e/autopilot-faults.spec.ts:58-65` · key lines: 58, 62, 64

```ts
    await endApp(child, await first.app.evaluate(() => process.pid))
    killed = true
  } finally {
    // After the kill: no window and no quit, only the launch's own folders to remove.
    await first.close(killed ? { windowGone: true } : {})
  }
  const [killedRun] = journals(world.dataDir)
  return (JSON.parse(killedRun!.split('\n')[0]!) as { run: string }).run
```

- Что делает: код `killedInWave1` не менялся. После kill `close()` больше не трогает trace, поэтому `afterEach`
  не может начаться раньше строки 64. Оба test-а снова объявлены через `test(...)`, файлы
  `test/quarantine/autopilot-faults-*.json` удалены.
- Почему здесь: п. 3 Ticket-а требует снять запись, когда исправление готово.
- Без него: test-ы остались бы в Quarantine до `until` 2026-12-13, и CI не проверил бы исправление.
- Требование: [Что сделать, п. 3](../issues/09-quarantine-четырёх-flaky-файлов.md#что-сделать)
- Риски и пробелы test-ов: зелёный `macos-e2e` этого PR причину не доказывает. Test падал примерно раз на 100
  job-ов. Доказывает пункт 3 «Готово, когда»: 14 дней push run-ов на `main` без падений.

## 7. Что сознательно не меняли

Timeout-ы не тронуты, retry не добавлен. `afterEach` спецификации тоже не трогали: удаление `scratch` верное,
ошибка была в том, что Playwright запускал `afterEach` слишком рано. Обёртки вокруг Playwright, которая ловила бы
его unhandled rejection, нет: она спрятала бы и настоящие ошибки test-а.

## 8. Как проверено

`pnpm test -- test/contract/e2e-end-app.test.ts` до `hasExited` — exit 1 («hasExited is not a function» ×2), после —
exit 0. Mutant-ы `artifactsToSave`, которые не учитывают `exited`, — exit 1. `pnpm test --
test/contract/e2e-end-app.test.ts test/unit/quarantine.test.ts test/unit/e2e-*.test.ts` — exit 0, 216 passed.
`pnpm lint`, `pnpm typecheck` — exit 0. gate fast — exit 0.

## Проверить себя

1. Почему пропадал журнал, если app его только дописывает, а Playwright удаляет лишь свою папку artifacts?
   - Ответ: журнал удалял `afterEach` самого test-а. Worker Playwright запустил его раньше времени из-за unhandled
     rejection в zip trace, пока тело test-а ещё ждало `tracing.stop`.
   - Строки: `test/e2e/helpers.ts:383-386`
2. Почему признак выхода — событие `exit`, и почему после `endApp` он уже не зависит от времени?
   - Ответ: `endApp` ждёт `exit` процесса. Playwright удаляет папку artifacts по `close`, а `close` приходит после
     `exit`. Значит, к проверке в `close()` признак уже стоит.
   - Строки: `test/e2e/end-app.ts:11-14`
3. Почему зелёный `macos-e2e` этого PR ещё не значит, что причина устранена?
   - Ответ: test падал примерно раз на 100 job-ов, так что один зелёный run ничего не различает. Доказательство —
     14 дней push run-ов на `main` без падений.
   - Строки: `test/e2e/autopilot-faults.spec.ts:58-65`

## 9. Что нашёл review и что осталось

> VERIFIED
> Consider: none
> Noted: [low] test/e2e/end-app.ts:36-37 — the comment's reason for declining the Windows finding is wrong: in playwright-core 1.63.0 the exit of the launched process (cmd.exe on Windows) disposes only the ElectronApplication dispatcher (coreBundle.js:44302, :55563-55566); the context and page dispatchers are children of the scope (:55557, :54205) and survive, and the CDP socket stays open while Electron lives — so on Windows a screenshot of a still-live window is skipped; the same claim is in the ticket summary (:225-228) and the Code story (:54); [low] the call in close() (test/e2e/helpers.ts:386) ignoring artifactsToSave turns no test red — the link is checked by reading only.
> Dismissed: none
> Round-1 med fixed: the decision is the pure function artifactsToSave (test/e2e/end-app.ts:37); close() uses its answer for both the screenshot and tracing.stop; 7/7 mutants of the function turn test/contract/e2e-end-app.test.ts red; the delta adds no other defect.
> Review depth: high — narrow round 2, one reviewer
> Review tokens: 69259
>
> After the round: head 97efde78b only rewrites the comment at test/e2e/end-app.ts:24-39, the ticket summary and the Code story to state the Windows trade-off honestly (checked by the Orchestrator: no code line changed between 4d070b590 and 97efde78b).

Code: `test/e2e/end-app.ts:36-37` · key lines: 36

```ts
 * missed it), its window may still be live and Playwright's context still open, but no screenshot of it is taken:
 * the exit of the started process decides for both. The trace is gone there as well (the artifacts folder goes with
```

Code: `test/e2e/helpers.ts:386-386` · key lines: 386

```ts
        await saveArtifacts(app, save.screenshot ? window : null, save.stopTracing)
```

Code: `test/e2e/end-app.ts:37-37` · key lines: 37

```ts
 * the exit of the started process decides for both. The trace is gone there as well (the artifacts folder goes with
```

Code: `test/e2e/end-app.ts:24-39` · key lines: 24

```ts
/**
 * What close() saves, from the state of the launch. `windowGone`: the caller says the window is gone. `exited`:
 * hasExited of the process Playwright started. `tracing`: the launch started a trace.
 *
 * An app whose process has exited (the test killed it, or it ended by itself) leaves nothing to save. Playwright
 * removes the launch's artifacts folder, the live trace in it, as that process closes; on macOS and Linux that
 * process is the app, so its window is gone too. Stopping the trace then raced the removal: Playwright's zip of the
 * trace failed on a file the removal had just taken, before anything waited on that zip, and the Playwright worker
 * counts such an unhandled rejection as the test's failure and runs afterEach at once, while the test body still
 * runs. autopilot-faults.spec.ts lost its scratch folder, the run journal in it, that way (worfy-dev-speed 09).
 *
 * The trade-off on Windows: the started process is cmd.exe over the app. If Electron outlives cmd.exe (a kill that
 * missed it), its window may still be live and Playwright's context still open, but no screenshot of it is taken:
 * the exit of the started process decides for both. The trace is gone there as well (the artifacts folder goes with
 * cmd.exe), and such an app is reported by the kill's own check (endApp), not by a screenshot.
 */
```
