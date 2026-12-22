# Code story — audit-2026-12-21 07: Законченный Run читается по prompt-ам Wave-ов и через `TranscriptCompactor`

Kind: pr · Epic: audit-2026-12-21 · Ticket: 07 · PR: - · Language: ru

## 1. Что было не так

Законченный Run ledger читал иначе, чем живой. Если Wave в Journal-е не называет Session (старые Journal-ы), prompt этой
Wave искали во всех transcript-ах папки проекта, и каждый читали целиком. Сырые строки файла копились в памяти до конца
чтения, вместе со всем выводом tool-ов, а строки всех файлов Subagent-ов держались, пока не прочитан последний. Ответы по
законченным Run-ам жили в cache столько же, сколько worker.

- Требование: [Что происходит](../issues/07-законченный-run-читается-по-prompt-ам-и-через-transcriptcompactor.md#что-происходит)

## 2. Законченный Run ищет prompt рядом со стартом Wave

Code: `src/main/usage/run-reads.ts:237-243` · key lines: 240, 241, 242

```ts
  whole(run: TranscriptRun, platform: NodeJS.Platform): Promise<RunTranscripts> {
    this.fs.begin?.()
    // The folder is listed anew: this answer is kept, and a transcript whose event was lost would be missing from it for good.
    const list = (dir: string): Promise<string[]> => (this.fs.again?.(dir), this.fs.list(dir))
    const prompts = new WavePrompts({ list, stat: (file) => this.fs.stat(file) }, this.options.tail)
    return readRunTranscripts(run, { env: this.options.env, homes: this.options.homes, platform, prompts: (prompt) => prompts.times(prompt) })
  }
```

- Что делает: читает Run целиком, а время prompt-а Wave без Session берёт у `WavePrompts`: он находит место в файле делением пополам и читает записи вокруг старта Wave. Теперь этот метод зовёт и `compute` для законченного Run-а; раньше он звал `readRunTranscripts` без `prompts`. Имена файлов папки перед этим берутся заново (`again`): ответ хранится, и transcript, о котором индекс не узнал, пропал бы из него насовсем.
- Почему здесь: п. 1 «Что делаем» разрешает просто позвать `this.whole(run, platform)`; `whole` и `compute` названы в «Где в коде».
- Без него: для одной такой Wave читались бы целиком все `*.jsonl` папки проекта.
- Требование: [Готово, когда, п. 1](../issues/07-законченный-run-читается-по-prompt-ам-и-через-transcriptcompactor.md#готово-когда)
- Риски и пробелы test-ов: prompt, который стоит в файле после записей на два часа позже него, больше не находится; это ограничение `WavePrompts` уже действовало для живого Run-а, теперь действует и здесь. Test считает файлы, прочитанные целиком, и байты, прочитанные из остальных через `tail`; пробы деления пополам в эти байты не входят.

## 3. Строка сжимается, пока файл читается

Code: `src/main/flight-recorder/transcripts.ts:302-315` · key lines: 307, 308

```ts
async function streamed(file: string, take: (line: string) => string | null): Promise<string[] | null> {
  const lines: string[] = []
  try {
    const stream = createReadStream(file, { encoding: 'utf8' })
    for await (const line of createInterface({ input: stream, crlfDelay: Infinity })) {
      const taken = line === '' ? null : take(line)
      if (taken !== null) lines.push(taken)
    }
  } catch (error) {
    if (missing(error)) return null
    throw error
  }
  return lines
}
```

- Что делает: читает файл потоком и сразу отдаёт каждую строку в `take`; в массив попадает только его ответ.
- Почему здесь: `streamLines` назван в «Где в коде»; поток и обработка `ENOENT` остались в одном месте для обоих способов чтения.
- Без него: пришлось бы сначала собрать все сырые строки, а потом сжимать, и файл всё равно побывал бы в памяти целиком.
- Требование: [Что делаем, п. 2](../issues/07-законченный-run-читается-по-prompt-ам-и-через-transcriptcompactor.md#что-делаем)
- Риски и пробелы test-ов: test на transcript-е больше 16 MB сравнивает `bytesRead` потока с уже сжатыми байтами; отставание должно быть меньше 1/8 файла. Сам размер heap test не измеряет.

## 4. По умолчанию — один `TranscriptCompactor` на файл

Code: `src/main/flight-recorder/transcripts.ts:321-325` · key lines: 322, 324

```ts
const compactLines: ReadLines = (file) => {
  if (!file.endsWith('.jsonl')) return streamLines(file)
  const compactor = new TranscriptCompactor()
  return streamed(file, (line) => compactor.line(line))
}
```

- Что делает: для `.jsonl` создаёт свой compactor и оставляет от строки только то, что нужно фактам; `.meta.json` Subagent-а читается как есть.
- Почему здесь: п. 2 «Что делаем» просит `new TranscriptCompactor()` на файл; compactor помнит вызовы агентов своего файла, их результаты идут ниже.
- Без него: в parse уходили бы сырые строки с выводом tool-ов.
- Требование: [Что делаем, п. 2](../issues/07-законченный-run-читается-по-prompt-ам-и-через-transcriptcompactor.md#что-делаем)
- Риски и пробелы test-ов: ответ сверяется с чтением сырых строк на ночном Run-е с Subagent-ами и на fixture ledger-а; поле, которого compactor не знает, но которое понадобится фактам потом, потеряется и для законченных Run-ов.

## 5. Файл Subagent-а разбирается сразу после чтения

Code: `src/main/flight-recorder/transcripts.ts:383-386` · key lines: 385

```ts
    if (lines === null && metaLines === null) return null
    // Parsed here, not once every file is read: the lines of the files read are not held while the others are.
    return { id, meta, parse: parses.subagent(file, lines ?? []), usage: parses.responsesOf(file, lines ?? [], { session, subagent: id }) }
  })
```

- Что делает: parse и список ответов модели строятся внутри `inParallel`, наружу строки не выходят. `TranscriptParses(false)`, который `readRunTranscripts` берёт по умолчанию, их тоже не запоминает.
- Почему здесь: п. 2 «Что делаем»: «agent-файл разбирается сразу внутри `inParallel`»; `subagentFiles` назван в «Где в коде».
- Без него: строки всех agent-файлов Run-а лежали бы в памяти, пока не прочитан последний.
- Требование: [Что делаем, п. 2](../issues/07-законченный-run-читается-по-prompt-ам-и-через-transcriptcompactor.md#что-делаем)
- Риски и пробелы test-ов: test на 200 Subagent-ах вызывает сборку мусора и считает живые массивы строк: не больше 32 при 16 чтениях сразу. Для живого Run-а строки по-прежнему хранятся, это его tail.

## 6. Cache держит последние 64 законченных Run-а, но не трогает Run-ы вопроса, на который отвечает

Code: `src/main/usage/run-reads.ts:222-229` · key lines: 225, 227, 228

```ts
  answered(sources: readonly (RunSource | null)[]): void {
    for (const source of sources) {
      const known = source === null ? undefined : this.answers.get(source.file)
      if (known !== undefined) known.waited = false
    }
    const idle = [...this.answers].filter(([, { live, waited }]) => !live && !waited)
    for (const [file] of idle.slice(0, Math.max(0, idle.length - Math.max(ENDED_RUNS_KEPT, sources.length)))) this.answers.delete(file)
  }
```

- Что делает: вытеснение идёт только здесь, когда ответ на вопрос ledger-а готов. Run-ы этого вопроса перестают ждать (`waited`); из тех, кого не ждёт никто, остаются последние спрошенные: 64 или столько, сколько было в вопросе. Живые Run-ы не вытесняются.
- Почему здесь: п. 3 «Что делаем» просит LRU с N в константе с причиной. Ledger спрашивает каждый Run дважды: сначала `readRun`, потом все подряд для view. Первая версия вытесняла прямо в `read`, и review нашло, что при 65 Run-ах и больше view перечитывал их все: 28,3 с против 1,9 с на 70 Run-ах при пределе вопроса 30 с. Вызовы стоят в `transcript-index/protocol.ts` и `usage/service.ts`; этих файлов в «Где в коде» нет, но конец вопроса виден только там.
- Без него: либо память worker-а росла бы с каждым просмотренным периодом, либо большой период читался бы дважды и мог никогда не уложиться в предел.
- Требование: [Готово, когда, п. 3](../issues/07-законченный-run-читается-по-prompt-ам-и-через-transcriptcompactor.md#готово-когда)
- Риски и пробелы test-ов: вопрос, который упал до view, оставляет свои Run-ы ждущими, пока не ответят на вопрос с ними же; это записано в комментарии `shortcut:`. Время test-ы не меряют, они считают открытые transcript-ы.

## 7. Что сознательно не меняли

- Без `prompts` в options `readRunTranscripts` по-прежнему читает всю папку: с этим чтением test-ы сверяют поиск prompt-ов.
- Строки transcript-а Orchestrator-а держатся до конца чтения Run-а, но уже сжатые.

## 8. Как проверено

- `node scripts/vitest-electron.mjs test/contract/ledger-live-run.test.ts test/contract/flight-recorder-transcripts.test.ts` — exit 1 до правки (5 красных).
- Те же файлы вместе с `test/contract/flight-recorder-live-steps.test.ts` и `test/contract/usage-service.test.ts` — exit 0 после.
- Mutant-ы: десять в первом раунде и девять во втором (вытеснение ждущих, предел без числа Run-ов вопроса, без `again`, без вызова в worker-е или в service и другие) — каждый даёт exit 1.
- CI на Windows покраснел на test-е потока: fixture там с CRLF, а test считал конец строки за один байт. С CRLF в fixture это повторено на Mac (не хватает тех же 13 байт); теперь test сам ставит LF. Reader ничего не теряет: остальные test-ы файла с CRLF зелёные.
- Результат `gate fast` — в описании PR.

## Проверить себя

### 1. Почему мало было прогнать готовый массив строк через `TranscriptCompactor`?
Ответ: к этому моменту весь файл уже лежал бы в памяти сырыми строками; сжимать надо каждую строку по мере чтения потока.
Строки: `src/main/flight-recorder/transcripts.ts:302-315`

### 2. Что держало бы строки Subagent-ов, если бы parse перенесли внутрь `inParallel`, а `TranscriptParses` оставили прежним?
Ответ: сам `TranscriptParses`: рядом с parse он хранит массив строк, чтобы живой Run читался дальше. Для разового чтения он создаётся с `keep = false`.
Строки: `src/main/flight-recorder/transcripts.ts:295-295`

### 3. Почему вытеснять нельзя прямо в `read`, хотя это обычный LRU?
Ответ: view обходит Run-ы в том же порядке, в каком их прочли `readRun`; если их больше предела, нужный Run каждый раз только что вытеснен, и весь период читается второй раз внутри одного вопроса.
Строки: `src/main/usage/run-reads.ts:222-229`
