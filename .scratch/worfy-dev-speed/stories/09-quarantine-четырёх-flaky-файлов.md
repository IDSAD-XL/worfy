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

## 2. close() не снимает trace у app, чей процесс вышел

Code: `test/e2e/helpers.ts:383-391` · key lines: 390, 391

```ts
        const gone = closeOptions.windowGone === true
        // An app whose process has exited (the test killed it, or it ended by itself) has no trace left to save:
        // Playwright removes the launch's artifacts folder, the live trace in it, as that process closes. Stopping the
        // trace then raced the removal: Playwright's zip of the trace failed on a file the removal had just taken,
        // before anything waited on that zip, and the Playwright worker counts such an unhandled rejection as the
        // test's failure and runs afterEach at once, while the test body still runs. autopilot-faults.spec.ts lost its
        // scratch folder, the run journal in it, that way (worfy-dev-speed 09).
        const ended = hasExited(child)
        await saveArtifacts(app, gone || ended ? null : window, tracing && !ended)
```

- Что делает: если процесс app уже вышел, `close()` не делает screenshot и не останавливает trace. Остальное идёт
  как раньше: quit, kill, удаление временных папок.
- Почему здесь: в trace упавшей попытки последний вызов перед ENOENT и `afterEach` — `Stop tracing` из
  `saveArtifacts` (`test/e2e/helpers.ts:215`). Ticket называет «код, на котором они падают» среди своих файлов.
- Без него: в редкий момент `tracing.stop` убитого app ещё получает список файлов trace. Zip Playwright
  (`localUtils.zip`) отклоняет свой promise раньше, чем кто-то на него ждёт. Worker засчитывает unhandled rejection
  как падение test-а и запускает `afterEach`, хотя тело test-а ещё идёт.
- Требование: [Что сделать, п. 3](../issues/09-quarantine-четырёх-flaky-файлов.md#что-сделать)
- Риски и пробелы test-ов: остаётся гонка, если app умрёт сам во время `tracing.stop` при обычном `close()`. Этот
  случай редкий, и test-ы Ticket-а его не задевают. Локально e2e не запускался; вердикт — `macos-e2e` на CI этого PR.

## 3. hasExited — тот же признак выхода, что ждут endApp и exited

Code: `test/e2e/end-app.ts:11-20` · key lines: 13, 18

```ts
/** Whether `child` has exited: its 'exit' has come, as endApp and exited wait for. */
export function hasExited(child: ChildProcess): boolean {
  return child.exitCode !== null || child.signalCode !== null
}

/** Resolves once `child` has exited; at once when it already has. */
export function exited(child: ChildProcess): Promise<void> {
  if (hasExited(child)) return Promise.resolve()
  return new Promise((done) => child.once('exit', () => done()))
}
```

- Что делает: говорит, пришло ли событие `exit` процесса. `endApp` ждёт этого события, поэтому после kill в
  `killedInWave1` признак уже `true`, и решение в `close()` не зависит от времени.
- Почему здесь: `end-app.ts` уже держит логику выхода процесса app, и его проверяет контрактный test
  `test/contract/e2e-end-app.test.ts`. Почему признак — `exit`, а не `close`: Playwright удаляет папку по `close`,
  а `close` приходит после `exit`, так что `exit` не опаздывает.
- Без него: `close()` нечем отличить убитый app от живого.
- Требование: [Что сделать, п. 3](../issues/09-quarantine-четырёх-flaky-файлов.md#что-сделать)
- Риски и пробелы test-ов: контрактный test проверяет признак на настоящих процессах. Что `close()` им пользуется,
  проверяет только e2e на CI.

## 4. Контрактный test признака выхода

Code: `test/contract/e2e-end-app.test.ts:143-152` · key lines: 147, 151

```ts
describe('hasExited', () => {
  it('is false while the process runs and true at once after endApp', async () => {
    const child = app()
    await new Promise((done) => child.once('spawn', done))
    expect(hasExited(child)).toBe(false)

    await endApp(child, child.pid)

    expect(hasExited(child)).toBe(true)
  })
```

- Что делает: процесс жив — `false`, сразу после `endApp` — `true`. Второй случай проверяет процесс, вышедший сам.
- Почему здесь: в файле лежат остальные test-ы `end-app.ts`.
- Без него: если поменяется `endApp` или признак, `close()` снова начнёт останавливать trace мёртвого app, и ни
  один быстрый test этого не поймает.
- Требование: [Готово, когда, п. 2](../issues/09-quarantine-четырёх-flaky-файлов.md#готово-когда)
- Риски и пробелы test-ов: сам flaky test здесь не воспроизводится: для этого нужен Electron, а локальный e2e
  запрещён.

## 5. Записи Quarantine сняты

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
- Риски и пробелы test-ов: если `macos-e2e` этого PR упадёт на этих test-ах, записи возвращаются.

## 6. Что сознательно не меняли

Timeout-ы не тронуты, retry не добавлен. `afterEach` спецификации тоже не трогали: удаление `scratch` верное,
ошибка была в том, что Playwright запускал `afterEach` слишком рано. Обёртки вокруг Playwright, которая ловила бы
его unhandled rejection, нет: она спрятала бы и настоящие ошибки test-а.

## 7. Как проверено

`pnpm test -- test/contract/e2e-end-app.test.ts` до `hasExited` — exit 1 («hasExited is not a function» ×2), после —
exit 0. `pnpm test -- test/contract/e2e-end-app.test.ts test/unit/quarantine.test.ts test/unit/e2e-*.test.ts` —
exit 0, 211 passed. `pnpm lint`, `pnpm typecheck` — exit 0. gate fast — exit 0, `[gate] green (fast)`.

## Проверить себя

1. Почему пропадал журнал, если app его только дописывает, а Playwright удаляет лишь свою папку artifacts?
   - Ответ: журнал удалял `afterEach` самого test-а. Worker Playwright запустил его раньше времени из-за unhandled
     rejection в zip trace, пока тело test-а ещё ждало `tracing.stop`.
   - Строки: `test/e2e/helpers.ts:383-391`
2. Почему признак выхода — событие `exit`, и почему после `endApp` он уже не зависит от времени?
   - Ответ: `endApp` ждёт `exit` процесса. Playwright удаляет папку artifacts по `close`, а `close` приходит после
     `exit`. Значит, к проверке в `close()` признак уже стоит.
   - Строки: `test/e2e/end-app.ts:11-20`
