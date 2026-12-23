# Code story — worfy-polish 336: Диск заполнился во время сборки, и Update навсегда остаётся «Building app»

Kind: pr · Epic: worfy-polish · Ticket: 336 · PR: - · Language: ru

## 1. Что было не так

`pnpm package` заполнял диск, и запись `failed` падала с той же ошибкой. В файле оставалось `building`, а «Update worfy» отвечал, что сборка уже идёт.

- Требование: [Что происходит](../issues/336-полный-диск-оставляет-update-в-building.md#что-происходит)

## 2. Итог, который нельзя записать, остаётся в памяти

Code: `src/main/update/state.ts:50-58` · key lines: 52, 55

```ts
export function setUpdateBuild(build: UpdateState['build'], file: string = updateStateFile()): Error | null {
  try {
    changeUpdateState((state) => ({ ...state, build }), file)
    return null
  } catch (error) {
    unwritten.set(file, build)
    return error instanceof Error ? error : new Error(String(error))
  }
}
```

- Что делает: пишет сборку в состояние; если запись упала, держит её в памяти для этого файла. `readUpdateState` подставляет её, следующая удачная запись уносит в файл.
- Почему здесь: через `state.ts` состояние читают окна, «Update worfy», перезапуск и Health, поэтому поправка в одном месте видна всем.
- Без него: каждому читателю пришлось бы знать о втором источнике.
- Требование: [Что делаем](../issues/336-полный-диск-оставляет-update-в-building.md#что-делаем)
- Риски и пробелы test-ов: после выхода worfy память пропадает; тогда `building` из файла становится `idle`.

## 3. Одна сборка от первой записи до последней

Code: `src/main/update/build.ts:324-360` · key lines: 336, 346, 347, 356

```ts
  private async run(update: AvailableUpdate): Promise<void> {
    const { sha, version } = update
    const log = this.logFile
    const startedAt = this.now().toISOString()
    const progress: UpdateBuild = { phase: 'building', sha, version, startedAt }
    this.progress = progress
    let begun = false
    let end: UpdateBuild
    try {
      mkdirSync(this.options.dir, { recursive: true })
      writeFileSync(log, `worfy Update ${version} (${sha}), ${startedAt}\n`)
      this.write(progress)
      begun = true
      end = await this.build(update)
    } catch (error) {
      // A step that threw (the login shell's environment did not come, the state could not be
      // written) fails the build all the same: the state never stays `building`.
      console.error(`[update] the build of ${sha} failed`, error)
      end = { phase: 'failed', sha, version, ...(begun ? { log } : {}), reason: why(error) }
      if (!begun) {
        // The windows hear the start too, so that a second press is seen to fail again. The end waits
        // for the answer to that press, which would else come after it and bring `building` back.
        this.finish(progress)
        await new Promise((resolveTurn) => setImmediate(resolveTurn))
      }
    }
    // Stopped at quit: left `building`, and recover() makes it idle at the next start, so the
    // SHA is built again by itself rather than counted as failed.
    if (this.stopped) return
    // The room its app took goes first: the state needs some. One that did not begin has no app of its
    // own there, and the file may still name the one that is ready.
    if (end.phase === 'failed' && begun) {
      await removeTreeAsync(join(this.options.dir, 'repo', 'dist')).catch((error: unknown) => console.error('[update] the dist of the failed build could not be removed', error))
      if (this.stopped) return
    }
    this.finish(end)
  }
```

- Что делает: сборка, которая не началась, показывается начатой, потом `failed` с причиной. Начатая и неудачная сначала удаляет `dist`.
- Почему здесь: `build.ts` назван в Ticket-е. Начало показывается, чтобы второе нажатие на полном диске снова дало toast: он приходит при переходе из другой фазы.
- Без него: диск оставался бы занят половиной приложения, а сборка без начала была бы видна только в log.
- Требование: [Что делаем](../issues/336-полный-диск-оставляет-update-в-building.md#что-делаем)
- Риски и пробелы test-ов: ENOSPC подставлен в `node:fs`; настоящий том не заполнялся.

## 4. Строка log-а не роняет сборку

Code: `src/main/update/build.ts:395-401` · key lines: 397

```ts
  private note(text: string): void {
    try {
      appendFileSync(this.logFile, `${text}\n`)
    } catch (error) {
      console.error('[update] a line of build.log could not be written', error)
    }
  }
```

- Что делает: пишет строку в `build.log`, а когда места нет, пропускает её.
- Почему здесь: строки пишутся и в обработчике конца шага, где ошибку некому поймать.
- Без него: шаг не получал бы ответа, и сборка шла бы без конца.
- Требование: [Что делаем](../issues/336-полный-диск-оставляет-update-в-building.md#что-делаем)
- Риски и пробелы test-ов: на полном диске `build.log` неполон; причину говорит состояние.

## Проверить себя

### 1. Почему `dist` не удаляется, когда сборка не смогла начаться?
Ответ: своего `dist` у неё нет, там может лежать прежняя готовая сборка, и файл состояния всё ещё называет её готовой.
Строки: `src/main/update/build.ts:355`

### 2. Зачем `failed` ждёт `setImmediate`?
Ответ: ответ на нажатие несёт `building`; приди он после события `failed`, окно навсегда показало бы сборку.
Строки: `src/main/update/build.ts:347`
