# Code story — audit-2026-12-21 07: Законченный Run читается по prompt-ам Wave-ов и через `TranscriptCompactor`

Kind: pr · Epic: audit-2026-12-21 · Ticket: 07 · PR: - · Language: ru

## 1. Что было не так

Законченный Run ledger читал иначе, чем живой. Если Wave в Journal-е не называет Session (старые Journal-ы), prompt этой
Wave искали во всех transcript-ах папки проекта, и каждый читали целиком. Сырые строки файла копились в памяти до конца
чтения, вместе со всем выводом tool-ов, а строки всех файлов Subagent-ов держались, пока не прочитан последний. Ответы по
законченным Run-ам жили в cache столько же, сколько worker.

- Требование: [Что происходит](../issues/07-законченный-run-читается-по-prompt-ам-и-через-transcriptcompactor.md#что-происходит)

## 2. Законченный Run ищет prompt рядом со стартом Wave

Code: `src/main/usage/run-reads.ts:225-229` · key lines: 227, 228

```ts
  whole(run: TranscriptRun, platform: NodeJS.Platform): Promise<RunTranscripts> {
    this.fs.begin?.()
    const prompts = new WavePrompts(this.fs, this.options.tail)
    return readRunTranscripts(run, { env: this.options.env, homes: this.options.homes, platform, prompts: (prompt) => prompts.times(prompt) })
  }
```

- Что делает: читает Run целиком, а время prompt-а Wave без Session берёт у `WavePrompts`: он находит место в файле делением пополам и читает записи вокруг старта Wave. Теперь этот метод зовёт и `compute` для законченного Run-а; раньше он звал `readRunTranscripts` без `prompts`.
- Почему здесь: п. 1 «Что делаем» разрешает просто позвать `this.whole(run, platform)`; `whole` и `compute` названы в «Где в коде».
- Без него: для одной такой Wave читались бы целиком все `*.jsonl` папки проекта.
- Требование: [Готово, когда, п. 1](../issues/07-законченный-run-читается-по-prompt-ам-и-через-transcriptcompactor.md#готово-когда)
- Риски и пробелы test-ов: prompt, чья запись стоит в файле больше чем на час не по порядку времени, может не найтись; это ограничение `WavePrompts` уже действовало для живого Run-а, теперь действует и здесь. Test считает файлы, прочитанные целиком, и байты, прочитанные из остальных через `tail`; пробы деления пополам в эти байты не входят.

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

## 6. Cache держит последние 64 законченных Run-а

Code: `src/main/usage/run-reads.ts:202-217` · key lines: 204, 211, 212

```ts
  read(source: RunSource, platform: NodeJS.Platform): Promise<RunTranscripts> {
    const known = this.answers.get(source.file)
    this.answers.delete(source.file)
    if (known !== undefined && known.version >= source.version) {
      this.answers.set(source.file, known)
      return known.answer
    }
    const answer = this.compute(source, platform)
    this.answers.set(source.file, { version: source.version, live: source.live, answer })
    const ended = [...this.answers].filter(([, { live }]) => !live)
    for (const [file] of ended.slice(0, Math.max(0, ended.length - ENDED_RUNS_KEPT))) this.answers.delete(file)
    answer.catch(() => {
      if (this.answers.get(source.file)?.answer === answer) this.answers.delete(source.file)
    })
    return answer
  }
```

- Что делает: спрошенный ответ уходит в конец `Map`; после нового ответа самые давние законченные Run-ы сверх `ENDED_RUNS_KEPT` удаляются. Живые не считаются и не вытесняются.
- Почему здесь: п. 3 «Что делаем» просит LRU с N в константе с причиной; причина записана у константы: два Run-а на каждый день самого длинного периода, Month.
- Без него: память worker-а росла бы с каждым просмотренным периодом.
- Требование: [Готово, когда, п. 3](../issues/07-законченный-run-читается-по-prompt-ам-и-через-transcriptcompactor.md#готово-когда)
- Риски и пробелы test-ов: период, в котором законченных Run-ов больше 64, читает их заново на каждый вопрос; ответ верный, но медленнее. Это записано в комментарии `shortcut:`, test-а на скорость нет.

## 7. Что сознательно не меняли

- Без `prompts` в options `readRunTranscripts` по-прежнему читает всю папку: с этим чтением test-ы сверяют поиск prompt-ов.
- Строки transcript-а Orchestrator-а держатся до конца чтения Run-а, но уже сжатые.

## 8. Как проверено

- `node scripts/vitest-electron.mjs test/contract/ledger-live-run.test.ts test/contract/flight-recorder-transcripts.test.ts` — exit 1 до правки (5 красных).
- Те же файлы вместе с `test/contract/flight-recorder-live-steps.test.ts` и `test/contract/usage-service.test.ts` — exit 0 после.
- Десять mutant-ов (без prompt-ов, сжатие после чтения, без вытеснения, лишнее вытеснение и другие) — каждый даёт exit 1.
- `gate fast` — exit 2: lint и typecheck зелёные, в `pnpm test` 3 красных test-а в файлах, которых эта правка не касается. `test/contract/terminal-ai-zle.test.ts` и `test/unit/message-input-attach.test.tsx` в одиночку — exit 0; `test/contract/status-by-app-env.test.ts` в одиночку — exit 1, а без переменной `WORFY_STATUS_BY_APP`, которую worfy ставит своей Session, — exit 0.

## Проверить себя

### 1. Почему мало было прогнать готовый массив строк через `TranscriptCompactor`?
Ответ: к этому моменту весь файл уже лежал бы в памяти сырыми строками; сжимать надо каждую строку по мере чтения потока.
Строки: `src/main/flight-recorder/transcripts.ts:302-315`

### 2. Что держало бы строки Subagent-ов, если бы parse перенесли внутрь `inParallel`, а `TranscriptParses` оставили прежним?
Ответ: сам `TranscriptParses`: рядом с parse он хранит массив строк, чтобы живой Run читался дальше. Для разового чтения он создаётся с `keep = false`.
Строки: `src/main/flight-recorder/transcripts.ts:295-295`

### 3. Что будет с периодом, в котором законченных Run-ов больше 64?
Ответ: цифры останутся верными, но вытесненные Run-ы прочитаются заново на каждый вопрос.
Строки: `src/main/usage/run-reads.ts:202-217`
