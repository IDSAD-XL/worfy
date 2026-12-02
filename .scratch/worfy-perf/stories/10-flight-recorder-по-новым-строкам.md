# Code story — worfy-perf 10: Flight Recorder живого Run-а пересчитывает по новым строкам, а не всё заново

Kind: pr · Epic: worfy-perf · Ticket: 10 · PR: - · Language: ru

## 1. Что было не так

Пока окно держало живой Run открытым, main process каждые 5 s сверял хвосты, строил весь timeline заново, читал journal-ы
всех Run-ов и слал весь `RunView` в renderer. Wave без Session заставляла читать все transcript-ы папки целиком. На
heavy-user fixture с 400 прошлыми Run-ами старый сервис даёт p99 58 ms при пределе 50 ms.

- Требование: [Что происходит](../issues/10-flight-recorder-по-новым-строкам.md#что-происходит)

## 2. Шаг без нового ничего не считает

Code: `src/main/flight-recorder/service.ts:322-347` · key lines: 326, 328, 331, 334, 345

```ts
  private async step(): Promise<void> {
    for (const [key, entry] of [...this.open_.entries()]) {
      // A Run whose recompute is in flight (an open, a «Retry») is looked at on the next step.
      if (!entry.live || entry.busy !== null || entry.subscribers.size === 0) continue
      const journal = await this.journalSize(entry.run)
      const github = entry.githubAt !== null && this.now() - entry.githubAt >= GITHUB_READ_INTERVAL_MS
      if (journal === entry.journalSize && !github && !(await this.transcriptsGrew(entry))) continue
      let made: Recomputed
      try {
        made = await this.recompute(entry, false)
      } catch (error) {
        // The worker that reads the transcripts stopped, and stopped again: the next step asks it.
        if (workerStopped(error)) continue
        // The live timeline ends here: the subscribers get the last one, not live, with the reason; the
        // timer stops looking at this Run (the window may open it again).
        const reason = messageOf(error)
        console.warn(`[flight-recorder] the timeline of Run ${entry.run} could not be recomputed: ${reason}`)
        entry.live = false
        this.letGo(entry.run)
        if (entry.last === null) continue
        made = this.next(entry, { ...entry.last, timeline: { ...entry.last.timeline, live: false }, error: `the timeline could not be recomputed: ${reason}` }, null)
      }
      this.tell(key, entry, made)
    }
    this.sync()
  }
```

- Что делает: для каждого открытого живого Run-а сверяет размер journal-а, возраст ответа GitHub и `gen` фактов transcript-ов. Если ничего не изменилось, шаг кончается. Иначе пересчитывает и отдаёт окнам.
- Почему здесь: Ticket называет `service.ts`: пересчёт живого Run-а. Интервал 5 s не менялся.
- Без него: каждые 5 s считался бы timeline и весь view уходил бы в renderer.
- Требование: [Что строить, пункт 1](../issues/10-flight-recorder-по-новым-строкам.md#что-строить); [Что строить, пункт 3](../issues/10-flight-recorder-по-новым-строкам.md#что-строить)
- Риски и пробелы test-ов: выросший gate log — не повод для шага, как и раньше. Размер journal-а смотрится одним `stat` на шаг. Если worker остановился и при повторном вопросе, шаг ждёт следующего (5 s); что пропущено, держит следующий раздел.

## 3. Размер journal-а запоминается с view, который из него сделан

Code: `src/main/flight-recorder/service.ts:423-446` · key lines: 427, 434, 437, 439

```ts
  private recompute(entry: OpenRun, retry: boolean): Promise<Recomputed> {
    const run = async (): Promise<Recomputed> => {
      // Before the read: a line appended meanwhile is another size, and the next step takes it. Kept only with the view made
      // of it: after a compute that failed the next step computes again, whatever else says there is nothing new.
      const journalSize = await this.journalSize(entry.run)
      if (retry) {
        entry.profile = null
        entry.origin = undefined
      }
      let made: Computed
      try {
        made = await this.compute(entry.projectId, entry.run, entry, retry)
      } finally {
        // Let go meanwhile: what this computation left there goes too.
        if (!this.open_.has(`${entry.projectId}\n${entry.run}`)) this.letGo(entry.run)
      }
      entry.journalSize = journalSize
      entry.profile = made.profile
      entry.origin = made.origin
      entry.live = made.view.timeline.live
      entry.githubAt = made.view.github.state === 'unused' ? null : made.view.github.at
      entry.timeline = made.timeline
      return this.next(entry, made.view, made.timelinePatch)
    }
```

- Что делает: читает размер до пересчёта, а запоминает после удачного. Если окно закрыли, пока шёл пересчёт, хвост в worker-е отпускается и при ошибке.
- Почему здесь: Находка ревью, раунд 1; `service.ts` назван в Ticket-е. Порядок «размер до чтения» был и раньше.
- Без него: Run на Codex, у которого worker дважды остановился в одном шаге, навсегда терял последнюю строку journal-а, например `run-stopped`.
- Требование: [Что строить, пункт 1](../issues/10-flight-recorder-по-новым-строкам.md#что-строить)
- Риски и пробелы test-ов: пока worker не запускается, такой Run пересчитывается каждые 5 s, с чтением его истории.

## 4. Факты transcript-ов имеют номер, который меняется только с содержимым

Code: `src/main/usage/run-reads.ts:247-272` · key lines: 253, 257, 258, 263

```ts
  private ofTail(file: string, tail: Tail, run: TranscriptRun, platform: NodeJS.Platform): Promise<LiveFacts> {
    const key = keyOf(run, platform)
    const read = async (): Promise<LiveFacts> => {
      try {
        tail.files.begin()
        const { kept } = tail
        if (kept !== null && kept.key === key && (await tail.files.unchanged())) return kept
        const transcripts = await tail.files.read(run, this.options.env, platform)
        const { version } = tail.files
        // Read again, and nothing came of it: half a line, a file of the folder that is not the Run's.
        if (kept !== null && kept.key === key && kept.version === version) return kept
        const facts = { key, version, gen: `${this.thread}:${++this.gens}`, transcripts }
        tail.kept = facts
        return facts
      } catch (error) {
        // What the tail kept no longer matches a cursor: let go, the next read starts over.
        tail.files.lines.clear()
        tail.kept = null
        if (this.tails.get(file) === tail) this.tails.delete(file)
        throw error
      }
    }
    const answer = tail.busy.then(read, read)
    tail.busy = answer.catch(() => undefined)
    return answer
  }
```

- Что делает: один read за раз на Run. Если ни один файл прошлого чтения не изменился, отдаёт прошлый ответ; если файл менялся, но строк не прибавилось (полстроки), тоже прошлый ответ с прежним `gen`. Ошибка выбрасывает хвост целиком.
- Почему здесь: `run-reads.ts` — файл Ticket-а 09, в нём хвосты живого Run-а. Теперь один хвост служит и учёту лимитов, и Flight Recorder. Добавлен в «Где в коде» этим PR.
- Без него: два хвоста читали бы одни файлы, а полстроки вызывала бы пустой view.
- Требование: [Что строить, пункт 1](../issues/10-flight-recorder-по-новым-строкам.md#что-строить)
- Риски и пробелы test-ов: потерянное событие файла ловится за 60 s (`LOOK_AGAIN_MS`). Файл, переписанный на месте с теми же size и mtime, не перечитывается.

## 5. Что проверяется перед чтением

Code: `src/main/usage/run-reads.ts:113-120` · key lines: 115, 116, 118, 119

```ts
  /** Whether no file the last read looked at changed since, and the prompts are where they were. */
  async unchanged(): Promise<boolean> {
    const same = await Promise.all([...this.seen].map(async ([file, stamp]) => sameStamp(stamp, await this.fs.stat(file))))
    if (same.includes(false)) return false
    const version = this.prompts.version
    for (const prompt of this.asked) await this.prompts.times(prompt)
    return this.prompts.version === version
  }
```

- Что делает: сверяет stamp-ы всех файлов, на которые смотрело прошлое чтение, и повторяет поиск prompt-ов Wave без Session. Под индексом stamp-ы лежат в памяти worker-а.
- Почему здесь: Ticket: «без изменений — ничего»; координатор: «nothing new» — ни одного чтения файла.
- Без него: новый transcript, в котором prompt ближе к началу Wave, не сменил бы Session этого Wave, а удалённый остался бы в timeline: имя, которое исчезло, `WavePrompts.times` считает изменением.
- Требование: [Что строить, пункт 1](../issues/10-flight-recorder-по-новым-строкам.md#что-строить); [Что строить, пункт 2](../issues/10-flight-recorder-по-новым-строкам.md#что-строить)
- Риски и пробелы test-ов: цена растёт с числом файлов Run-а, а не со строками: на heavy-user fixture шаг без нового — 8 ms CPU worker-а.

## 6. Prompt Wave без Session ищется делением файла

Code: `src/main/flight-recorder/wave-prompts.ts:169-190` · key lines: 171, 174, 176, 180, 185

```ts
  private async search(file: string, prompt: WavePrompt, known: Found | undefined, stamp: Stamp): Promise<Found | null> {
    const { at, slackMs, text } = prompt
    let found = known === undefined || known.cursor === null ? await this.begin(file, prompt, stamp) : { ...known, stamp }
    while (found !== null && found.cursor !== null) {
      // Past the Wave's start only whether the file is still the one that was read is asked: no more than a line of it.
      const chunk = await this.tail(file, found.cursor, { maxBytes: found.past ? 1 : PROBE_BYTES })
      if (chunk.reset || chunk.cursor.fileId !== found.cursor.fileId) {
        found = await this.begin(file, prompt, stamp)
        continue
      }
      if (found.past) return found
      const near = wavePromptTimes(chunk.lines, text).filter((time) => Math.abs(Date.parse(time) - at) <= slackMs)
      found = {
        stamp,
        cursor: chunk.cursor,
        times: near.length === 0 ? found.times : [...found.times, ...near],
        past: chunk.lines.some((line) => (timeOf(line) ?? -Infinity) > at + slackMs + DISORDER_MS),
      }
      if (found.past || !chunk.more) return found
    }
    return found
  }
```

- Что делает: первый раз `begin` находит место за час до окна поиска (`startNear`, деление пополам по времени записей), дальше файл читается кусками 64 KB до часа после окна. Потом у файла спрашивается только, тот ли он ещё.
- Почему здесь: Ticket: «время prompt-ов без полного чтения всех transcript-ов: из индекса worker-а или по хвостам».
- Без него: для каждого Wave без Session каждый пересчёт читал бы все transcript-ы папки.
- Требование: [Что строить, пункт 2](../issues/10-flight-recorder-по-новым-строкам.md#что-строить)
- Риски и пробелы test-ов: запись, которая лежит вне порядка времени больше чем на час (`DISORDER_MS`), может быть пропущена. Порядок сверен с полным чтением на 20 случайных transcript-ах.

## 7. Journal разбирается с последней строки

Code: `src/main/flight-recorder/journal-tail.ts:70-80` · key lines: 73, 74, 77, 78

```ts
  /** What the Journal says now; a file that did not change since the last read is not opened. Throws when there is none. */
  async read(): Promise<JournalRead> {
    // Before the read: a line appended meanwhile is another size, and the next read takes it.
    const { size, mtimeMs } = await stat(this.file)
    if (this.last !== null && this.last.size === size && this.last.mtimeMs === mtimeMs) return this.last.read
    let cursor: TailCursor
    for (;;) {
      const chunk = await readNewLines(this.file, this.cursor)
      if (chunk.reset) {
        this.parsed = parseJournal('')
        this.project = undefined
```

- Что делает: файл с тем же size и mtime не открывается; иначе читается от курсора, а обрезанный или пересозданный разбирается заново.
- Почему здесь: Ticket называет журнал Run-а среди источников новых строк. Файл новый, добавлен в «Где в коде».
- Без него: каждый шаг разбирал бы весь journal.
- Требование: [Что строить, пункт 1](../issues/10-flight-recorder-по-новым-строкам.md#что-строить)
- Риски и пробелы test-ов: последняя строка без `\n` берётся на лету и не запоминается, как её видит полное чтение. Список Run-ов (`list`) по-прежнему читает journal-ы целиком.

## 8. Timeline считает worker

Code: `src/main/flight-recorder/run-timelines.ts:68-85` · key lines: 71, 74, 77, 82

```ts
  async runTimeline(question: TimelineQuestion, platform: NodeJS.Platform): Promise<TimelineAnswer> {
    const { file, run, known } = question
    const keep = question.keep && question.facts.run.live
    const live = keep && run !== null ? await this.reads.facts(file, run, platform) : null
    const read: Omit<RunTranscripts, 'usage'> | null = live?.transcripts ?? (run === null ? null : await this.reads.whole(run, platform))
    const { facts } = question
    const timeline = buildTimeline(read === null ? facts : { ...facts, work: [...read.work, ...facts.work], turns: [...read.turns, ...facts.turns], lost: [...read.lost, ...facts.lost] })
    const before = this.kept.get(file)
    const version = `${this.thread}:${++this.versions}`
    if (keep) this.kept.set(file, { version, timeline })
    else if (question.keep) await this.runClose(file)
    return {
      version,
      gen: live?.gen ?? null,
      timeline: before !== undefined && before.version === known ? { patch: diffTimeline(before.timeline, timeline) } : { whole: timeline },
      summary: summarize(timeline),
    }
  }
```

- Что делает: берёт факты хвоста, добавляет факты main (journal, gate, git, GitHub), строит timeline и summary, запоминает их с версией и отвечает разницей, если main назвал предыдущую версию, иначе целым timeline.
- Почему здесь: Ticket: хвосты держит worker Ticket-а 09. Почему `buildTimeline` тоже там — «Итог»: budget main thread. Файл новый, добавлен в «Где в коде».
- Без него: факты всех transcript-ов копировались бы в main, и `buildTimeline` шёл бы в main thread.
- Требование: [Что строить, пункт 1](../issues/10-flight-recorder-по-новым-строкам.md#что-строить); [Что строить, пункт 6](../issues/10-flight-recorder-по-новым-строкам.md#что-строить)
- Риски и пробелы test-ов: `buildTimeline` и `summarize` считаются по всем сохранённым фактам: новые строки ограничивают чтение и разбор, но не построение. Run на Codex читается целиком в main, как раньше.

## 9. Разница двух списков

Code: `src/shared/flight-recorder/patch.ts:35-62` · key lines: 41, 43, 45, 52, 60

```ts
export function diffList<T>(before: readonly T[], after: readonly T[], keyOf: (item: T) => string): ListPatch<T> | undefined {
  const pieces: ({ copy: [number, number] } | { put: T[] })[] = []
  let places: Map<string, number> | undefined
  /** Just past the item last copied: where the next one most likely is. */
  let next = 0
  for (const item of after) {
    let at: number | undefined = next < before.length && sameJson(before[next], item) ? next : undefined
    if (at === undefined) {
      places ??= new Map(before.map((each, index) => [keyOf(each), index]))
      const place = places.get(keyOf(item))
      if (place !== undefined && sameJson(before[place], item)) at = place
    }
    const last = pieces.at(-1)
    if (at === undefined) {
      if (last !== undefined && 'put' in last) last.put.push(item)
      else pieces.push({ put: [item] })
      // An item that changed in place: the one after it follows.
      if (next < before.length && keyOf(before[next]!) === keyOf(item)) next += 1
      continue
    }
    if (last !== undefined && 'copy' in last && last.copy[0] + last.copy[1] === at) last.copy[1] += 1
    else pieces.push({ copy: [at, 1] })
    next = at + 1
  }
  const only = pieces[0]
  if (after.length === before.length && (pieces.length === 0 || (pieces.length === 1 && only !== undefined && 'copy' in only))) return undefined
  return pieces
}
```

- Что делает: кусками: скопировать N элементов прошлого списка с такого места или вставить новые. Элемент, который не изменился, ищется сначала на ожидаемом месте, потом по ключу.
- Почему здесь: Ticket: «Renderer получает изменившееся». Файл новый и общий для main, worker-а и renderer-а, добавлен в «Где в коде».
- Без него: renderer получал бы весь timeline на каждом шаге.
- Требование: [Что строить, пункт 3](../issues/10-flight-recorder-по-новым-строкам.md#что-строить)
- Риски и пробелы test-ов: открытый span тянется до now, поэтому каждый такой span есть в каждом патче. Если ключ повторяется, элемент просто вставляется целиком.

## 10. Патч меняет view, номер которого называет

Code: `src/shared/ipc/runs.ts:252-266` · key lines: 255, 257, 262, 264

```ts
export function diffRunView(before: RunView & { rev: number }, after: RunView & { rev: number }, timeline: TimelinePatch = diffTimeline(before.timeline, after.timeline)): RunPatch {
  const set: RunPatch['set'] = {}
  for (const key of Object.keys(runChangesSchema.shape) as (keyof typeof set)[]) {
    if (after[key] !== undefined && !sameJson(before[key], after[key])) Object.assign(set, { [key]: after[key] })
  }
  return { projectId: after.projectId, run: after.run, from: before.rev, rev: after.rev, timeline, set, gone: GONE.filter((key) => before[key] !== undefined && after[key] === undefined) }
}

/** The view a patch makes of the view it names (`from`); throws for another view. */
export function applyRunPatch(view: RunView, patch: RunPatch): RunView {
  if (view.rev !== patch.from || view.projectId !== patch.projectId || view.run !== patch.run) throw new Error('a patch of a view that is not this one')
  const after = { ...view, ...patch.set, timeline: applyTimeline(view.timeline, patch.timeline), rev: patch.rev } as RunView
  for (const key of patch.gone) delete after[key]
  return after
}
```

- Что делает: `diffRunView` кладёт изменившиеся поля view, исчезнувшие поля и номера `from` и `rev`; `applyRunPatch` не берёт патч другого view.
- Почему здесь: Канал `runs` — граница main и renderer; `src/shared/ipc/runs.ts` добавлен в «Где в коде» этим PR.
- Без него: окно, которое пропустило одну посылку, показывало бы смесь двух view.
- Требование: [Что строить, пункт 3](../issues/10-flight-recorder-по-новым-строкам.md#что-строить)
- Риски и пробелы test-ов: `rev` начинается от часов main process: перевод часов назад между перезапусками main возможен, но окно тогда откроет Run заново.

## 11. Окно с другим view открывает Run заново

Code: `src/renderer/flight-recorder/store.ts:89-114` · key lines: 92, 98, 99, 105, 111

```ts
function onPatched(patch: RunPatch): void {
  const { projectId, run, view } = useRunHistory.getState()
  if (patch.projectId !== projectId || patch.run !== run) return
  if (view !== undefined && view.rev === patch.from) {
    onChanged(applyRunPatch(view, patch))
    return
  }
  // A change of a view that is not here: of one still on its way (the answer to the open), one that was lost, or an
  // older one than the view on screen, for which reopen() does nothing.
  missed = Math.max(missed, patch.rev)
  if (view !== undefined) void reopen()
}

/** Has main send the whole view of the Run on screen again, once, when what is on screen is older than main's. */
async function reopen(): Promise<void> {
  const mine = held
  if (reopening || mine === null || missed <= (useRunHistory.getState().view?.rev ?? -1)) return
  reopening = true
  missed = -1
  const result = await invoke('runs.open', { ...mine, patches: true })
  reopening = false
  // Let go meanwhile: its close went to main after this open. An open that failed is tried again at the next change.
  if (held === mine && result.ok) onChanged(result.value)
  // A change that came meanwhile, newer than the answer.
  void reopen()
}
```

- Что делает: патч своего view применяется. Другой запоминается как пропущенный, и окно один раз просит целый view; ответ не новее того, что на экране, не берётся.
- Почему здесь: Ticket называет `store.ts`: приём изменений timeline.
- Без него: после одной потерянной посылки timeline на экране остановился бы до следующего открытия.
- Требование: [Что строить, пункт 3](../issues/10-flight-recorder-по-новым-строкам.md#что-строить)
- Риски и пробелы test-ов: неудавшееся повторное открытие пробуется при следующем изменении. `DetailPanel.tsx:122` ставит ответ «Retry» без сверки номера; следующий патч это исправит.

## 12. Что сознательно не меняли

Интервал 5 s, `spans.ts`, `from-transcript.ts`, чтение законченного Run-а учётом лимитов, чтение Run-а на Codex, перечень
поводов для пересчёта (gate log сам по себе не повод). `heavy-user.ts` и `budget.ts` не тронуты; в budget test-е изменён
только сценарий `flight-recorder`, без чисел и пределов.

## 13. Как проверено

`test/contract/flight-recorder-live-steps.test.ts`: после 100 строк и после каждого из 30 случайных изменений (19 seed-ов, из
них 5 через настоящий worker) view окна равен view сервиса, созданного заново. На старом сервисе красные 31 из 36 test-ов файла,
какими они были тогда. Мутанты: 20 в первом раунде (16 красные сразу, на трёх выживших написаны test-ы, строка четвёртого
убрана) и 21 после ревью (один выжил, test добавлен).
Сценарий `flight-recorder`: старый сервис 58 / 147,4 ms, в повторе 65,5 / 140,5 ms — красный; новый с индексом 2,1 / 2,8 ms; новый без worker-а 52,1 /
185,7 ms. `pnpm lint`, `pnpm typecheck`, test-ы модулей — exit 0; gate fast — exit 0. Приложение и e2e не запускались.

## Проверить себя

1. Окно пропустило один патч. Откуда оно это узнаёт и что на экране через секунду?
   - Ответ: следующий патч называет `from`, которого у окна нет; окно один раз открывает Run заново и показывает целый view.
   - Строки: `src/renderer/flight-recorder/store.ts:89-114`
2. В transcript дописали полстроки. Что прочитает шаг и что получит renderer?
   - Ответ: файл откроется один раз; версия хвоста не изменится, `gen` останется прежним, и шаг ничего не отправит.
   - Строки: `src/main/usage/run-reads.ts:247-272`
3. Worker перезапустился между шагами. Почему окно не получит патч от чужого timeline?
   - Ответ: `known` назван по прошлому потоку, в новом такой версии нет, и ответ — целый timeline; view уходит целиком.
   - Строки: `src/main/flight-recorder/run-timelines.ts:68-85`

## 14. Что нашёл review и что осталось

> VERIFIED
>
> Head 18597a482. After 9fa157cd8 (round 2, VERIFIED by three reviewers, verdict above) only the ticket file changed: the trail entries written with braces are spelled out as plain paths, as the land rule for trails asks. Checked by the orchestrator: one file in the diff, evidence-check and story-check exit 0. No verification path is changed or added by this PR.
>
> Review depth: high — the ticket's line
> Review tokens: not measured
