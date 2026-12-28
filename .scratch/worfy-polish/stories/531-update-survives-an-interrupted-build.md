# Code story — worfy-polish 531: Update переживает прерванную сборку, не подменяет работающую копию и не жалуется зря

Kind: pr · Epic: worfy-polish · Ticket: 531 · PR: - · Language: ru

## 1. Что было не так

Выход из worfy во время git-шага оставлял в clone `index.lock`, и каждая следующая сборка падала на нём. worfy, открытый из Dock, пока новая копия
ещё копировалась, подменялся на ходу. «The Harness was not updated» возвращалось при каждом старте, даже когда Harness уже стоял.

- Требование: [Что получает человек](../issues/531-update-survives-an-interrupted-build.md#что-получает-человек)

## 2. Сначала узнать, не идёт ли ещё прежний шаг

Code: `src/main/update/build.ts:529-536` · key lines: 531, 534, 536

```ts
    const earlier = await this.earlierStep()
    if (this.stopped) return failed()
    if (earlier !== null) {
      const reason = `a build that worfy left behind is still at work (process ${earlier}): try again once it has ended`
      note(`${reason}. Nothing was changed in ${clone}.`)
      return failed({ reason })
    }
    this.cloneIsFree = true
```

- Что делает: ждёт до 10 секунд шаг, который оставил прежний worfy. Если он не кончился, сборка кончается с причиной и ничего не меняет. Это первое, что делает сборка: пока `cloneIsFree` не стал `true`, её конец не убирает ни `dist`, ни запись о шаге.
- Почему здесь: ticket требует убирать замки перед git-шагами и только когда собственной сборки нет. Первым этот вопрос стоит после review: раньше сборка без pnpm забывала о живом шаге.
- Без него: замок живого git был бы удалён, и два git писали бы в один index.
- Требование: [Что делаем](../issues/531-update-survives-an-interrupted-build.md#что-делаем)
- Риски и пробелы test-ов: шаг, который начал worfy без этого исправления, в состоянии не записан: его никто не ждёт.

## 3. Тот ли это процесс

Code: `src/main/update/left-process.ts:62-74` · key lines: 65, 72, 73

```ts
export async function stillRuns(started: StartedProcess, platform: NodeJS.Platform = process.platform, start: StartOf = startOf, uptime: () => number = systemUptime): Promise<boolean> {
  const windows = platform === 'win32'
  try {
    process.kill(windows ? started.pid : -started.pid, 0)
  } catch {
    // None there, or another user's (EPERM): not one worfy started.
    return false
  }
  const at = await start(started.pid, platform)
  const until = Date.parse(started.at) + SLACK_MS
  if (at === 'gone') return !windows && until >= Date.now() - uptime() * 1000
  return at === null || at <= until
}
```

- Что делает: спрашивает систему о процессе (вне Windows о всей его группе) и сравнивает время старта с записанным. Время неизвестно — процесс считается живым. Если лидера группы нет, запись старше старта системы считается законченной.
- Почему здесь: ticket требует не удалять замок живого процесса; почему вопрос вынесен в отдельный файл, говорит его начало: им пользуются и сборка, и перезапуск.
- Без него: чужая программа, получившая тот же pid, остановила бы все сборки.
- Требование: [Что делаем](../issues/531-update-survives-an-interrupted-build.md#что-делаем)
- Риски и пробелы test-ов: ветка Windows проверена с подставленным временем старта, на настоящем Windows не запускалась.

## 4. Какие замки и где

Code: `src/main/update/build.ts:617-631` · key lines: 620, 621, 625

```ts
  private removeLocks(clone: string): void {
    const git = join(clone, '.git')
    // A link in place of either leads out of worfy's own clone.
    if (!plainFolder(clone) || !plainFolder(git)) return
    for (const name of CLONE_LOCKS) {
      const lock = join(git, name)
      if (!existsSync(lock)) continue
      try {
        removeFile(lock)
        this.note(`${lock} was left by a git that was stopped, and is removed`)
      } catch (error) {
        this.note(`${lock} was left by a git that was stopped, and could not be removed: ${why(error)}`)
      }
    }
  }
```

- Что делает: убирает из `.git` файлы списка `CLONE_LOCKS` и пишет о каждом в `build.log`. Если clone или `.git` — ссылка, не трогает ничего.
- Почему здесь: ticket разрешает это только внутри clone worfy и называет первые четыре замка; замок ветки и замок reftable добавлены к ним.
- Без него: первый же git отвечает, что `index.lock` существует, и так при каждой сборке.
- Требование: [Что делаем](../issues/531-update-survives-an-interrupted-build.md#что-делаем)
- Риски и пробелы test-ов: test убивает настоящий git во время checkout. Повреждённые index или объекты после потери питания не чинятся.

## 5. Недоделанный clone

Code: `src/main/update/build.ts:168-177` · key lines: 170, 172, 175

```ts
function wholeRepository(clone: string): boolean {
  const git = join(clone, '.git')
  if (!existsSync(join(git, 'objects')) || !existsSync(join(git, 'refs'))) return false
  try {
    return readFileSync(join(git, 'HEAD'), 'utf8').trim() !== '' && readFileSync(join(git, 'config'), 'utf8').includes('[remote "origin"]')
  } catch (error) {
    // Only a file that is not there says so: one that cannot be read now is no reason to clone again.
    return (error as NodeJS.ErrnoException).code !== 'ENOENT'
  }
}
```

- Что делает: отвечает, целый ли `.git`: есть папки объектов и refs, непустой `HEAD` и remote. Если нет, сборка делает clone заново.
- Почему здесь: ticket требует, чтобы недоделанный clone чинился сам или делался заново.
- Без него: git без своего `HEAD` ищет репозиторий в папках выше и работает в нём.
- Требование: [Что делаем](../issues/531-update-survives-an-interrupted-build.md#что-делаем)
- Риски и пробелы test-ов: файл, который есть, но не читается, не повод делать clone заново: сборка упадёт на git и скажет об этом в log.

## 6. Последний взгляд перед заменой

Code: `scripts/install-stable.mjs:1271-1274` · key lines: 1273

```js
      if (platform === 'win32') cpSync(realpathSync(source), staging, { recursive: true })
      else run('ditto', [source, staging])
      refuseIfRunning()
      earlier = swapIn({ staging, target: logical, aside }, { there, rename: move })
```

- Что делает: после копирования ещё раз смотрит, не открыта ли копия, и только потом меняет папки. Такой же вызов стоит перед возвратом прежней версии.
- Почему здесь: ticket называет это место: прямо перед `swapIn`.
- Без него: копия, открытая за время копирования, теряет свои файлы на ходу.
- Требование: [Что делаем](../issues/531-update-survives-an-interrupted-build.md#что-делаем)
- Риски и пробелы test-ов: между взглядом и переименованием остаётся доля секунды. Script берётся из clone на новом commit-е, поэтому работает уже в том Update-е, который его приносит.

## 7. Итог, который пришёл после старта

Code: `src/main/update/restart.ts:426-442` · key lines: 430, 434, 441

```ts
  private async settleLate(helper: StartedProcess): Promise<void> {
    const { helperRuns = stillRuns, onLateResult } = this.options
    const deadline = Date.now() + HELPER_LIMIT_MS
    try {
      while (!existsSync(resultFile(this.options.dir)) && Date.now() < deadline && (await helperRuns(helper))) {
        await new Promise((resolve) => setTimeout(resolve, HELPER_LOOK_MS))
        if (this.quittingNow) return
      }
      if (this.quittingNow || saysDone(resultFile(this.options.dir))) return
      this.settleWith(true)
    } catch (error) {
      console.error('[update] the late result of the last restart could not be read', error)
    } finally {
      this.helperAtWork = false
    }
    onLateResult?.()
  }
```

- Что делает: копия, открытая слишком рано, ждёт итога процесса замены или его конца, не дольше 10 минут, и показывает итог в открытом окне. Пока она ждёт, новый перезапуск отклоняется. Итог «заменено» она оставляет новой копии.
- Почему здесь: ticket требует, чтобы человек видел, что делать; отказ появляется уже после старта этой копии.
- Без него: worfy молчит, а отказ виден только при следующем старте.
- Требование: [Что делаем](../issues/531-update-survives-an-interrupted-build.md#что-делаем)
- Риски и пробелы test-ов: настоящий перезапуск с Dock не запускался: test подставляет процесс и файл итога.

## 8. Чья запись о перезапуске

Code: `src/main/update/harness-after-update.ts:67-86` · key lines: 78, 80

```ts
function takeRecord(dir: string, bundled: string | undefined): RestartRecord | 'other-copy' | undefined {
  const file = restartFile(dir)
  if (!existsSync(file)) return undefined
  let record: RestartRecord | undefined
  try {
    record = readJsonFile(file, restartRecordSchema)
  } catch (error) {
    console.warn(`[update] ${file} could not be read`, error)
    return undefined
  }
  if (record === undefined || record.harnessTaken === true) return undefined
  if (!isRestartCopy(record, bundled)) return 'other-copy'
  try {
    writeJsonFile(file, restartRecordSchema, { ...record, harnessTaken: true })
  } catch (error) {
    console.warn(`[update] ${file} could not be marked as taken, so the Harness of the new copy is not installed by it`, error)
    return undefined
  }
  return record
}
```

- Что делает: отметку «Harness взят» ставит только копия, которую называет `restart.json`. Другая оставляет запись как есть.
- Почему здесь: ticket называет этот файл и требует, чтобы старая копия не помечала запись за новую.
- Без него: новая копия находит запись использованной и не ставит свой Harness.
- Требование: [Что делаем](../issues/531-update-survives-an-interrupted-build.md#что-делаем)
- Риски и пробелы test-ов: пробелов не найдено.

## 9. Когда жалоба на Harness кончается

Code: `src/main/update/harness-lag.ts:108-115` · key lines: 112, 114

```ts
    const { state } = await this.options.status()
    const behind = await harnessLag(state, this.options.client)
    const file = this.options.stateFile()
    const { harnessBehind: known, harnessAfterUpdate } = readUpdateState(file)
    const mended = state.kind === 'installed' && harnessAfterUpdate !== null
    if (known?.from === behind?.from && known?.to === behind?.to && !mended) return
    changeUpdateState((now) => ({ ...now, harnessBehind: behind, ...(mended ? { harnessAfterUpdate: null } : {}) }), file)
    this.options.onChange?.()
```

- Что делает: проверка, которая и так идёт при старте, раз в час и после каждой установки, сбрасывает поле, когда Harness стоит.
- Почему здесь: ticket требует сбросить поле, когда проверка видит `installed`.
- Без него: старая неудача показывается при каждом старте.
- Требование: [Что делаем](../issues/531-update-survives-an-interrupted-build.md#что-делаем)
- Риски и пробелы test-ов: пробелов не найдено.

## 10. Что сознательно не меняли

- Clone с повреждёнными файлами сам не чинится: страница Updates говорит удалить папку `repo`.
- Процесс, оставшийся от прежней сборки, worfy не останавливает, а ждёт и называет его pid.

## 11. Как проверено

- 47 test-файлов: все, что касаются Update-а, и те, что обязательны перед push, exit code 0. Изменённые test-ы ещё с `--repeats 9`: exit code 0.
- Типы и eslint: exit code 0. Каждое новое правило сломано по одному: 24 mutant-а до review и 13 после, все красные. Один из них сначала выжил, test исправлен.
- Каждое исправление после review красное на прежнем head: test-ы запущены со старыми файлами.
- Не запускались: e2e, настоящий перезапуск, Dock, Windows.

## Проверить себя

### 1. Почему сборка сначала ждёт прежний шаг, а не убирает замки сразу?
Ответ: замок может принадлежать живому git, который worfy оставил при падении. Убрать его значит пустить второй git в тот же index.
Строки: `src/main/update/build.ts:529-536`

### 2. Почему копия, открытая слишком рано, не рассказывает об удавшейся замене?
Ответ: замену расскажет новая копия, которую процесс поставил на место. Файл итога остаётся ей.
Строки: `src/main/update/restart.ts:426-442`

### 3. Что случится, если система не скажет, когда стартовал процесс с записанным pid?
Ответ: он считается живым. Сборка подождёт и откажет с его номером: лучше отказ, чем удалённый замок живого git.
Строки: `src/main/update/left-process.ts:62-74`
