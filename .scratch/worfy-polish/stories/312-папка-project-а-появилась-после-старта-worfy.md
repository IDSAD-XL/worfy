# Code story — worfy-polish 312: Папка Project-а, которая появилась после старта worfy, читается без перезапуска

Kind: pr · Epic: worfy-polish · Ticket: 312 · PR: - · Language: ru

## 1. Что было не так

Папки Project-а ещё нет, и старт скрипта с такой `cwd` кончается `ENOENT` — тем же кодом, что и отсутствие скрипта. worfy
решал, что Harness-а нет, брал Full mode и больше не спрашивал. В Silent mode оставалось «Project folder not found», в Full
mode Ticket-ы шли из рабочей папки, а за refs никто не следил.

- Требование: [Что происходит](../issues/312-папка-project-а-появилась-после-старта-worfy.md#что-происходит)

## 2. После неудачного старта runner смотрит на саму папку

Code: `src/main/workflow/profile.ts:280-282` · key lines: 281

```ts
    }).catch(async (error: unknown) => {
      throw (await isFolder(cwd)) ? error : new HarnessScriptStartError('NO_FOLDER', `${PROJECT_FOLDER_NOT_FOUND}: ${cwd}`)
    })
```

- Что делает: если скрипт не стартовал, а `cwd` не папка, отдаёт свою ошибку `NO_FOLDER` с путём папки. Иначе ошибка остаётся прежней.
- Почему здесь: `harnessScriptRunner` назван в «Где в коде»; через него идут и `profile`, и `ticket root`.
- Без него: в окне стояло бы `spawn …/node ENOENT`, то есть не та причина.
- Требование: [Что делаем](../issues/312-папка-project-а-появилась-после-старта-worfy.md#что-делаем)
- Риски и пробелы test-ов: код системы не проверяется вовсе: `ENOENT` приходит в callback, `ENOTDIR` node бросает из самого `execFile`. Какой из них даёт Windows, локально не проверено, но `catch` ловит оба.

## 3. «Нет скрипта» говорит только собственная проверка worfy

Code: `src/main/workflow/profile.ts:552-558` · key lines: 553, 555, 558

```ts
    // Only worfy's own look for the script says there is none: an ENOENT of the system comes after that look found it.
    const code = error instanceof HarnessScriptStartError ? error.code : null
    // With no Harness found this names <claudeHome>/bin/profile, where it was looked for before the plugin.
    if (code === 'ENOENT') return none(`there is no profile script at ${profilePath(options.claudeHome)}`)
    // The script is there, the environment has no node: a login shell captured again may have it.
    if (code === 'NODE_NOT_FOUND') return failed(`the profile script could not be run: ${NODE_NOT_FOUND}`, true)
    if (code === 'NO_FOLDER') return failed((error as Error).message)
```

- Что делает: `none`, то есть Full mode без повтора, даёт только `HarnessScriptStartError` с `ENOENT`: worfy сам посмотрел и файла скрипта не нашёл. `NO_FOLDER` и любой `ENOENT` системы — `failed`, и watcher спрашивает снова по прежнему расписанию.
- Почему здесь: `runProfile` назван в «Где в коде».
- Без него: папка, которая пришла между неудачным стартом и взглядом на неё, снова дала бы Full mode навсегда.
- Требование: [Что делаем](../issues/312-папка-project-а-появилась-после-старта-worfy.md#что-делаем)
- Риски и пробелы test-ов: старый Harness, у скрипта которого нет интерпретатора, теперь тоже `failed`, а не «нет скрипта».

## 4. Место Project-а в репозитории не запоминается, если git не стартовал

Code: `src/main/workflow/main-ref.ts:188-193` · key lines: 190

```ts
  const found = await place.catch(() => {
    // Not kept: the folder that comes a moment later is asked at once (worfy-polish ticket 312).
    if (places.get(key)?.place === place) places.delete(key)
    return null
  })
  if (found === null) return TREE
```

- Что делает: ответ «git не стартовал» не держит 60 секунд в cache, как настоящий ответ git.
- Почему здесь: в Ticket-е файла нет; найдено красным test-ом. Документы Project-а спрашивают то же место, пока папки нет, и watcher, ожив через 10 с, получал готовое «репозитория нет».
- Без него: в Full mode Ticket-ы читались бы из рабочей папки до следующего движения refs, хотя layout уже верный.
- Требование: [Что происходит](../issues/312-папка-project-а-появилась-после-старта-worfy.md#что-происходит)
- Риски и пробелы test-ов: время жизни cache для настоящих ответов git прежнее.

## 5. После каждого чтения watcher проверяет папку Project-а и папку git

Code: `src/main/workflow/watch.ts:725-731` · key lines: 729, 730

```ts
  private async checkFolder(): Promise<void> {
    const refs = this.refs
    const [folder, git] = await Promise.all([folderIdentity(this.options.root), refs === null ? null : folderIdentity(refs.common)])
    if (this.closed || this.refs !== refs) return
    if (folder === null || (refs !== null && git === null)) this.awaitFolder()
    else if (refs !== null && git !== refs.id) this.rewatchRefs()
  }
```

- Что делает: нет папки — ищет её каждые 2 с, как Tickets root. Папка git уже другая — делает watch refs заново. Папку git запоминает по device, inode и времени создания.
- Почему здесь: `src/main/workflow/watch.ts` назван в «Где в коде»; случай «исчезла и вернулась» — в «Готово, когда».
- Без него: после возвращения папки в Full mode refs не отслеживались, а в Silent mode ошибка стояла до следующей правки Ticket-а.
- Требование: [Готово, когда](../issues/312-папка-project-а-появилась-после-старта-worfy.md#готово-когда)
- Риски и пробелы test-ов: об исчезновении worfy узнаёт на ближайшем чтении, а не сразу. Настоящий диск проверен только при старте; что бывает при отключении, сказано в «Итоге».

## 6. Watch refs закрывается и делается заново

Code: `src/main/workflow/watch.ts:770-785` · key lines: 779, 780, 782, 783

```ts
  private async remakeRefs(read: 'always' | 'found'): Promise<void> {
    const previous = this.refsWatcher
    this.refs = null
    this.refsWatcher = null
    if (previous) {
      const at = this.watchers.indexOf(previous)
      if (at !== -1) this.watchers.splice(at, 1)
      await closeForGood(previous).catch((error: unknown) => console.error('[workflow] closing the branches watch failed', error))
    }
    if (!this.closed) await this.refsReady().catch((error: unknown) => console.error('[workflow] the branches watch was not made anew', error))
    if (read === 'found' && this.refs === null) return
    // What git said of the place of the Project while its folder was not whole does not count.
    forgetPlace(this.options.root)
    this.schedule('checkout')
    this.schedule('branches')
  }
```

- Что делает: закрывает прежний watch, ждёт готовности нового и только потом просит чтение. Повторный вопрос к git (`found`) без ответа чтения не просит. Место Project-а в репозитории спрашивается заново.
- Почему здесь: тот же файл; chokidar не ждёт папку, у которой пропали и родители.
- Без него: merge на вернувшейся папке остался бы невидим.
- Требование: [Готово, когда](../issues/312-папка-project-а-появилась-после-старта-worfy.md#готово-когда)
- Риски и пробелы test-ов: на Windows watch refs умеет переделывать и прежний `remakeBranches`; он уступает, если watch уже сменился. На Windows это проверяет только CI.

## 7. Пропавшая папка отличается от git, который не стартует

Code: `src/main/workflow/watch.ts:689-697` · key lines: 691, 694, 696

```ts
  private async commonDir(): Promise<string | null | undefined> {
    const { root } = this.options
    for (let ask = 0; ask < 2; ask += 1) {
      const common = await gitCommonDir(root)
      if (common !== undefined) return common
      if ((await folderIdentity(root)) === null) return undefined
    }
    return null
  }
```

- Что делает: `undefined` — папки нет, её ищут. `null` — смотреть не за чем. Если git не стартовал, а папка есть, его спрашивают ещё раз: папка могла прийти только что.
- Почему здесь: найдено на review. Без git в `PATH` прежняя правка находила папку, снова не могла спросить git и читала Project каждые 2 с.
- Без него: либо бесконечное чтение, либо refs без watch, когда папка пришла сразу после старта git.
- Требование: [Готово, когда](../issues/312-папка-project-а-появилась-после-старта-worfy.md#готово-когда)
- Риски и пробелы test-ов: если refs раньше отслеживались, а git ответа не даёт, `retryRefs` спрашивает его снова с растущей паузой до 5 минут. Папка, которая впервые появляется копированием, под это не попадает.

## 8. Что сознательно не меняли

- HANDOFF и ADR такого Project-а: их watcher не стартует без папки, и открывают его снова лишь смена списка Project-ов или view. Причина другая (`fs.watch`, а не ответ Harness-а), нужен свой Ticket.
- `src/main/ipc/eco-mode.ts` и другие вызовы `runHarnessScript`: они `cwd` не задают.
- `bin/epic-status`: перед ним worfy сам смотрит, есть ли папка, а потерянное чтение повторяет `checkFolder`.
- Расписание повторов: 10, 30, 60 с и дальше каждые 5 минут.

## 9. Как проверено

- `test/contract/project-folder-later.test.ts`, 18 test-ов на настоящих скриптах. 12 test-ов первого круга на прежнем `src/main/workflow` красные, exit 1. Test-ы на бесконечное чтение и на копирование красные на коде первого круга. На новом коде exit 0, с `--repeats 9` тоже.
- 21 mutant — все красные. Три сначала выжили, для них добавлены test-ы: git не стартовал, а папка пришла до первого чтения; репозиторий подменён между чтениями; `close()` во время повторных вопросов к git.
- Все test-ы, которые берут модули `src/main/workflow`, и test-ы документов: 100 файлов, exit 0. `pnpm lint`, `pnpm typecheck` — exit 0. gate fast не запускался: полный run — CI.

## Проверить себя

### 1. Почему worfy смотрит на папку, а не различает коды системы?
Ответ: `ENOENT` одинаков для пропавшей программы и пропавшей папки, а `ENOTDIR` приходит другим путём; ответ даёт только сама папка.
Строки: `src/main/workflow/profile.ts:280-282`

### 2. Harness-а нет вовсе, и папки тоже. Почему worfy не спрашивает снова?
Ответ: файла скрипта не нашла собственная проверка worfy, а это `none`: Full mode сразу. Саму папку при этом ищет watcher.
Строки: `src/main/workflow/profile.ts:552-558`

### 3. Папка вернулась. Почему watch refs делается заново, даже если это та же самая папка?
Ответ: watch chokidar не пережил её исчезновения; после возвращения он молчит, хотя папка на месте.
Строки: `src/main/workflow/watch.ts:770-785`
