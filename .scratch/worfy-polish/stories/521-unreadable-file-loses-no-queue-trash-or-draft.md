# Code story — worfy-polish 521: Очереди сообщений, Trash и черновик review не теряются от одного нечитаемого файла

Kind: pr · Epic: worfy-polish · Ticket: 521 · PR: - · Language: ru

## 1. Что было не так

worfy считал файл, который не смог прочитать, пустым и писал поверх него. Так пропадали очередь сообщений в `live-sessions.json` и все прежние комментарии черновика review при выходе. Удаление Card переносило файлы раньше, чем записывало, что удалено: после crash-а посередине их не было ни на Canvas, ни в Trash, а через три дня они стирались.

- Требование: [Что делаем](../issues/521-unreadable-file-loses-no-queue-trash-or-draft.md#что-делаем)

## 2. Каждая запись читается отдельно

Code: `src/shared/agent/live-sessions.ts:94-104` · key lines: 98, 100

```ts
export function liveSessionsIn(file: z.output<typeof liveSessionsListsSchema>): { sessions: LiveSession[]; runs: LiveSession[]; refused: string[] } {
  const refused: string[] = []
  const read = (records: readonly unknown[]): LiveSession[] =>
    records.flatMap((record) => {
      const parsed = liveSessionSchema.safeParse(record)
      if (parsed.success) return [parsed.data]
      refused.push(z.prettifyError(parsed.error).replace(/\s*\n\s*/gu, ' '))
      return []
    })
  return { sessions: read(file.sessions), runs: read(file.runs ?? []), refused }
}
```

- Что делает: разбирает записи по одной. Плохая попадает в `refused` с причиной, остальные идут дальше.
- Почему здесь: ticket требует, чтобы одна плохая запись не отбрасывала остальные. Причина пишется без текста сообщения, чтобы он не попал в log.
- Без него: одна запись новой сборки после Roll back стоила бы очередей всех Session Project-а.
- Требование: [Что делаем](../issues/521-unreadable-file-loses-no-queue-trash-or-draft.md#что-делаем)
- Риски и пробелы test-ов: смысл записи, которая подходит под схему, но испорчена, не проверяется.

## 3. Непрочитанный файл не считается пустым

Code: `src/main/agent/live-sessions.ts:380-408` · key lines: 385, 386, 395, 396, 401, 407

```ts
  private read(projectId: string): void {
    if (this.left.has(projectId)) return
    const file = this.fileOf(projectId)
    if (file === null) return
    const load = (): ReturnType<typeof liveSessionsIn> & { aside: string | null } => {
      const found = liveSessionsIn(readJsonFile(file, liveSessionsListsSchema) ?? { version: LIVE_SESSIONS_VERSION, sessions: [] })
      return { ...found, aside: found.refused.length === 0 ? null : copyAside(file) }
    }
    let found: ReturnType<typeof load>
    try {
      // main waits for it once: each event of a Session asks again.
      found = readAgain(load, { wait: !this.unread.has(projectId) })
    } catch (error) {
      const problem = reasonOf(error)
      if (this.unread.get(projectId) !== problem) console.warn(`[agent] ${LIVE_SESSIONS_FILE} of ${projectId} could not be read; no Session of it is continued, and it is not written until it can be read`, error)
      this.unread.set(projectId, problem)
      if (!this.trying.has(projectId)) void this.tryAgain(projectId)
      return
    }
    this.left.set(projectId, found.sessions)
    this.leftRuns.set(projectId, found.runs)
    const late = this.unread.delete(projectId)
    if (late) this.late.add(projectId)
    if (found.aside !== null)
      console.warn(`[agent] ${found.refused.length} of the records in ${LIVE_SESSIONS_FILE} of ${projectId} could not be read and are left out; the file with them is kept as ${found.aside}: ${found.refused.join('; ')}`)
    // Written without them now: the next start would make one more copy. After a refusal, what this run recorded meanwhile
    // waits for the first read that goes through, also one a question made: nothing else may write it before the quit.
    if (late || found.aside !== null) this.schedule(projectId, found.aside !== null)
  }
```

- Что делает: `readJsonFile` откладывает файл, который не разобрать, `copyAside` хранит копию файла с плохой записью. При отказе системы Project помечен как непрочитанный, и чтение повторится. После копии файл сразу пишется без плохой записи. После отказа первое удачное чтение сразу пишет и то, что накопилось, кто бы его ни вызвал: иначе сообщение, поставленное в очередь за это время, терялось при выходе.
- Почему здесь: ticket просит откладывать тем же путём, что и остальные файлы, и не запоминать пустой список. Чтение стоит до первой записи Project-а.
- Без него: следующий turn записал бы файл без очередей прошлого запуска.
- Требование: [Что делаем](../issues/521-unreadable-file-loses-no-queue-trash-or-draft.md#что-делаем)
- Риски и пробелы test-ов: отказ системы в test-ах подставлен; настоящий EBUSY на Windows не проверен. Записи, прочитанные позже, продолжаются только со следующего старта.

## 4. Попытки повторяются сами

Code: `src/main/agent/live-sessions.ts:639-654` · key lines: 643, 645, 647, 650

```ts
  private async tryAgain(projectId: string): Promise<void> {
    const row = Symbol(projectId)
    this.trying.set(projectId, row)
    for (let tried = 0; ; tried++) {
      await pause(YES_PAUSES_MS[tried] ?? YES_PAUSES_MS[YES_PAUSES_MS.length - 1]!, this.stopping.signal)
      if (this.stopped || this.trying.get(projectId) !== row) return
      if (this.unread.has(projectId)) this.schedule(projectId)
      const slot = this.slots.get(projectId)
      if (slot !== undefined && slot.yes === 0 && slot.wanted !== slot.written) await (slot.writing ??= this.drain(projectId, slot))
      const waits = this.unread.has(projectId) || (slot !== undefined && slot.yes === 0 && slot.wanted !== slot.written)
      // A Project taken out of the list has no file any more.
      if (waits && this.fileOf(projectId) !== null) continue
      if (this.trying.get(projectId) === row) this.trying.delete(projectId)
      return
    }
  }
```

- Что делает: с паузами от 0,1 до 4 секунд снова читает файл или пишет его, пока не удастся, worfy не закроют или Project не уберут из списка. Пока «да» на запрос разрешения ждёт этот файл (`slot.yes`), запись остаётся за ним.
- Почему здесь: ticket просит паузы, как у прежнего `writeAgain`; он заменён этим циклом, чтобы у чтения и записи был один порядок попыток.
- Без него: после отказа диска записи ждали бы следующего изменения, и crash до него их терял.
- Требование: [Что делаем](../issues/521-unreadable-file-loses-no-queue-trash-or-draft.md#что-делаем)
- Риски и пробелы test-ов: первый вариант test-ов не замечал пропажи условия `slot.yes === 0` в попытке; для него добавлен отдельный test.

## 5. Сначала запись, потом файлы

Code: `src/main/layout/trash.ts:329-334` · key lines: 330, 332

```ts
      // Before the files: an entry without it is in no list, so a crash after the first move would hide them.
      writeJsonFile(join(dir, ENTRY_FILE), storedEntrySchema, entry)
      for (const { from: here, to: place } of this.filesOf(projectId, dir, entry)) {
        this.move(place, here)
        moved.push({ from: place, to: here })
      }
```

- Что делает: пишет `entry.json` и только потом переносит папку Card, её данные или картинку.
- Почему здесь: порядок задан ticket-ом. Trash показывает только записи с `entry.json`.
- Без него: crash после первого переноса оставлял файлы в записи, которой нет ни в одном списке.
- Требование: [Что делаем](../issues/521-unreadable-file-loses-no-queue-trash-or-draft.md#что-делаем)
- Риски и пробелы test-ов: crash показан остановкой после каждого шага. Потеря питания не покрыта: fsync нет.

## 6. Старт заканчивает оборванное

Code: `src/main/layout/trash.ts:483-500` · key lines: 487, 489, 493, 498

```ts
  private finishCut(projectId: string, dir: string, entry: StoredEntry, onCanvas: () => readonly LayoutNode[] | null): boolean {
    const files = this.filesOf(projectId, dir, entry)
    if (files.length === 0) return false
    const node = onCanvas()?.find((each) => each.id === entry.node.id)
    if (node === undefined || cardIdOf(node) !== cardIdOf(entry.node) || imageFileOf(node) !== imageFileOf(entry.node)) return false
    const here = files.filter(({ from }) => nodeCardFiles.there(from))
    if (here.some(({ to }) => placeOf(to, this.deps.dataDirOf(projectId)) !== 'free')) return false
    try {
      for (const { from, to } of here) {
        mkdirSync(join(to, '..'), { recursive: true })
        this.move(from, to)
      }
    } catch (error) {
      throw new Error('its deletion was cut short, and its files could not be put back', { cause: error })
    }
    this.fs.removeTree(dir)
    return true
  }
```

- Что делает: если Node записи ещё на Canvas и показывает ту же Card или картинку, возвращает её файлы на место и удаляет запись. Если место занято, не трогает ничего.
- Почему здесь: ticket просит при старте приводить такие записи в порядок. Node уходит из Layout последним, поэтому Node на Canvas значит, что удаление не закончено.
- Без него: Card осталась бы на Canvas пустой, а её файлы лежали бы в Trash.
- Требование: [Что делаем](../issues/521-unreadable-file-loses-no-queue-trash-or-draft.md#что-делаем)
- Риски и пробелы test-ов: то же правило убирает остаток оборванного Restore. Перенос между разными дисками отдельно не проверен.

## 7. Невидимое не стирается

Code: `src/main/layout/trash.ts:462-470` · key lines: 463, 464, 467, 469

```ts
        if (labelTime(label) >= oldest) continue
        if (entry === undefined && !holdsNothing(dir)) throw new Error(`its ${ENTRY_FILE} is missing or cannot be read, so the Trash never showed it`)
        if (entry !== undefined && this.filesOf(projectId, dir, entry).some(({ from }) => nodeCardFiles.there(from)) && (labelTime(label) <= lostAt || onCanvas() === null))
          throw new Error(`${LAYOUT_FILE} cannot be read, or was set aside after this deletion: whether a crash cut it short is not known, and its files may be the only copy`)
        // Its Node is in no Layout yet: the entry alone knows it, and has the files that did not move.
        if (entry !== undefined && this.filesOf(projectId, dir, entry).some(({ from, to }) => !nodeCardFiles.there(from) && placeOf(to, this.deps.dataDirOf(projectId)) === 'taken'))
          throw new Error('a crash cut its Restore short: some of its files are back in their place, its Node is not; restore it from the Trash once more')
        this.fs.removeTree(dir)
        done.removed.push(label)
```

- Что делает: старую запись без читаемого `entry.json` не удаляет, а называет в `refused`, если в ней что-то есть. Запись с файлами остаётся и тогда, когда `layout.json` не читается или был отложен после удаления: Node мог ещё быть на Canvas. Остаётся и запись, чей Restore оборвал crash до возврата Node.
- Почему здесь: ticket: `purge` не стирает то, что человек не мог увидеть.
- Без него: через три дня worfy стирал файлы, о которых человек не знал.
- Требование: [Что делаем](../issues/521-unreadable-file-loses-no-queue-trash-or-draft.md#что-делаем)
- Риски и пробелы test-ов: запись без `entry.json` и запись до отложенного `layout.json` остаются навсегда, и log называет их при каждом старте. Вторую Trash показывает, хотя её tooltip обещает три дня.

## 8. Выход не принимает отказ за отсутствие черновика

Code: `src/main/github/pr-review-draft.ts:806-841` · key lines: 817, 821, 833, 838

```ts
  flushSync(): void {
    this.ended = true
    // One for all the drafts: worfy stands still meanwhile, and after a folder's second each of the others gets one try.
    const patience = { ms: REFUSED_MS }
    for (const [file, pending] of [...this.pending]) {
      this.drop(file)
      let written = false
      try {
        mkdirSync(dirname(file), { recursive: true })
        withLockSync(file, patience, () => {
          // Only a file that is not there is no draft: taking a refused one for that would leave these changes alone in it.
          const text = readAgain(() => {
            try {
              return readFileSync(file, 'utf8')
            } catch (error) {
              if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
              throw error
            }
          })
          const draft = applied(text, pending.changes, file, pending.repo, pending.pr, this.warn)
          if (draft === null) return
          const tmp = `${file}.${randomUUID()}.tmp`
          writeFileSync(tmp, serialize(draft))
          renameSync(tmp, file)
          written = true
        })
      } catch (error) {
        if (written) {
          this.warn(`[pr-review] ${file} was written at quit, but its lock could not be removed: ${reasonOf(error)}`)
          continue
        }
        const lost = pending.changes.length
        this.warn(`[pr-review] ${file} was not written at quit: ${reasonOf(error)}; ${lost} ${lost === 1 ? 'change' : 'changes'} waiting for it ${lost === 1 ? 'is' : 'are'} lost`)
      }
    }
  }
```

- Что делает: пустым черновик считается только при ENOENT. Другой отказ пережидается 0,15 секунды, потом файл остаётся как был, а log говорит, сколько изменений потеряно. Записанный черновик, чей lock не удалился, потерянным не называется.
- Почему здесь: ticket называет это место: при выходе прежний код считал любую ошибку чтения отсутствием файла.
- Без него: на диск ложился черновик из одного последнего комментария вместо всех.
- Требование: [Что делаем](../issues/521-unreadable-file-loses-no-queue-trash-or-draft.md#что-делаем)
- Риски и пробелы test-ов: изменения, ждавшие записи, всё же теряются, но не молча.

## 9. Отключённый диск не значит «истории нет»

Code: `src/main/masking/store.ts:441-450` · key lines: 447

```ts
async function tells(folder: string): Promise<boolean> {
  try {
    await stat(folder)
    return true
  } catch (error) {
    const link = await lstat(folder).catch(() => null)
    if (link !== null || (await stat(dirname(folder)).catch(() => null)) === null) throw error
    return false
  }
}
```

- Что делает: ошибка, если папка ведёт в никуда или нет и той папки, где она лежит. Папка, удалённая с подключённого диска, ошибкой не считается. Так проверяется папка Vendor-а, а в ней `projects` у Claude Code, `sessions` и `archived_sessions` у Codex. Глубже, при обходе, то же говорит `linkLeads`: ссылка без цели значит «не известно».
- Почему здесь: подозрение из пункта 5 подтвердилось: такая папка читалась как пустая история.
- Без него: worfy удалял таблицы Masking живых Session, пока том не подключён.
- Требование: [Что делаем](../issues/521-unreadable-file-loses-no-queue-trash-or-draft.md#что-делаем)
- Риски и пробелы test-ов: настоящий том не отключали. Если после отключения на месте тома осталась пустая папка, а история лежала прямо в ней, это выглядит как удалённая история, и таблицы удалятся. Пока в папках истории лежит ссылка без цели, таблицы этого Vendor-а не удаляются.

## 10. Камеры потерянного списка остаются

Code: `src/main/layout/viewports.ts:111-122` · key lines: 113

```ts
  prune(): void {
    const data = this.loaded
    if (data === undefined || this.options.listLost?.() === true) return
    const listed = new Set(this.options.projectIds())
    let removed = false
    for (const projectId of [...data.keys()]) {
      if (listed.has(projectId) || ofLinkedMachine(projectId)) continue
      data.delete(projectId)
      removed = true
    }
    if (removed) this.changed()
  }
```

- Что делает: ничего не удаляет, если рядом со списком Project-ов есть отложенный нечитаемый файл.
- Почему здесь: подозрение из пункта 5 подтвердилось: после потери списка пропадали камеры всех Project-ов.
- Без него: Project, добавленный снова, открывался бы не там, где его оставили.
- Требование: [Что делаем](../issues/521-unreadable-file-loses-no-queue-trash-or-draft.md#что-делаем)
- Риски и пробелы test-ов: пока отложенный файл лежит на диске, камеры удалённых Project-ов копятся.

## 11. Неизвестное сообщение держит worktree

Code: `src/main/agent/live-sessions.ts:510-515` · key lines: 511, 514

```ts
  messageWaits(projectId: string, nodeId: string): MessageWaits {
    if (this.notRead(projectId)) return 'not read'
    const waiting = [...this.before(projectId), ...this.runsLeft(projectId), ...(this.held.get(projectId)?.values() ?? [])]
    if (!waiting.some((record) => record.nodeId === nodeId && record.queue.items.length > 0)) return false
    return this.late.has(projectId) ? 'next start' : 'continue'
  }
```

- Что делает: пока файл не прочитан, отвечает «не прочитан», а не «ничего не ждёт». Прочитанный с опозданием файл отличает: Continue появится на Node только после следующего старта.
- Почему здесь: это нашёл review. Ответ читает Remove worktree и по нему выбирает слова отказа. При старте о том же спрашивает `waits` из `run-queue.ts`, а run, который оборвал рестарт, сначала ждёт файл три секунды (`readSoon`).
- Без него: worktree scheduled run-а удалялся, хотя в файле ждало сообщение к его Session.
- Требование: [Что делаем](../issues/521-unreadable-file-loses-no-queue-trash-or-draft.md#что-делаем)
- Риски и пробелы test-ов: пока файл не читается, остаются worktree всех run-ов Project-а, и тех, кому никто не писал.

## 12. Что сознательно не меняли

- Отложенный файл worfy сам обратно не читает: он лежит рядом под именем `.unreadable-<time>`.
- fsync перед заменой файла не добавлен: потеря питания остаётся как раньше.

- Требование: [Что делаем](../issues/521-unreadable-file-loses-no-queue-trash-or-draft.md#что-делаем)

## 13. Как проверено

- На коде до исправления 28 test-ов из пяти файлов этого ticket-а красные; с исправлением эти файлы: exit 0.
- 12 изменённых test-файлов после слияния с main: exit 0.
- 183 test-файла тронутых модулей одним запуском: exit 1 из-за двух файлов, `autopilot-limits` и `jira-context`: в них истекало время под нагрузкой Mac. Каждый отдельно: exit 0.
- 23 mutant-а: 22 красные сразу, один выжил, для него добавлен test.
- После review: 8 изменённых test-файлов: exit 0. 235 файлов тронутых модулей одним запуском: exit 1 из-за одного test-а `jira-context`, который не дождался ответа под нагрузкой; отдельно этот файл: exit 0.
- Ещё 24 mutant-а в исправлениях после review, среди них два, что выжили в нём: все красные.
- После второго раунда: test-ы на потерянную очередь красные без исправления; 249 файлов тронутых модулей: exit 0; новые и изменённые test-ы с `--repeats 9`: exit 0; 17 mutant-ов: 15 красные сразу, для двух добавлены test-ы.
- Проверка типов и `pnpm lint` после всех изменений: exit 0.

- Требование: [Готово, когда](../issues/521-unreadable-file-loses-no-queue-trash-or-draft.md#готово-когда)

## Проверить себя

### 1. Почему worfy, не прочитав файл, не пишет даже новые записи, а ждёт?
Ответ: запись заменяет файл целиком. Пока не известно, что в нём, она стёрла бы очереди прошлого запуска; новые записи добавляются, когда файл прочитан, в крайнем случае при выходе.
Строки: `src/main/agent/live-sessions.ts:380-408`

### 2. По чему видно при старте, что удаление Card оборвано, а не закончено?
Ответ: Node уходит с Canvas последним шагом. Если он там и показывает ту же Card, удаление не закончено, и файлы возвращаются.
Строки: `src/main/layout/trash.ts:483-500`

### 3. Почему обычные попытки записи уступают «да» на запрос разрешения?
Ответ: «да» после неудачной записи ещё и удаляет файл. Обычная попытка в тот же миг заняла бы его очередь, и удаление отложилось бы, а с ним и «да».
Строки: `src/main/agent/live-sessions.ts:639-654`
