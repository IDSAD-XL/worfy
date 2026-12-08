# Code story — worfy-agent-turn 01: Модель хода и parser — разделы, вызовы, parallel, retry, Subagent-ы

Kind: pr · Epic: worfy-agent-turn · Ticket: 01 · PR: - · Language: ru

## 1. Что было не так

Sequence (вид хода как sequence diagram) нужна модель хода: разделы, вызовы с началом и концом, parallel, retry,
Subagent-ы. Её не было. Parser событий клал `messageId` ответа модели в `text` и `thinking`, но не в `tool_use`, а
usage ответа из файла transcript-а не брал. Без `messageId` у вызова нельзя собрать вызовы одного ответа, без usage —
токены старого хода.

- Требование: [Что происходит](../issues/01-модель-хода-и-parser.md#что-происходит)

## 2. Parser: `messageId` у `tool_use`

Code: `src/shared/transcript/parse.ts:296-301` · key lines: 301

```ts
    } else if (block.type === 'text' && typeof block.text === 'string') {
      events.push({ type: 'text', text: block.text, messageId, parentToolUseId: null, synthetic })
    } else if (block.type === 'thinking' && typeof block.thinking === 'string') {
      events.push({ type: 'thinking', text: block.thinking, messageId, parentToolUseId: null })
    } else if (block.type === 'tool_use' && typeof block.id === 'string' && typeof block.name === 'string') {
      events.push({ type: 'tool_use', id: block.id, name: block.name, input: block.input, parentToolUseId: null, ...(messageId === '' ? {} : { messageId }) })
```

- Что делает: вызов из файла получает id ответа модели, как уже получали `text` и `thinking`. Live то же делает
  `mapAssistant` в `src/shared/vendors/claude/events.ts`. Поле в схеме `AgentEvent` необязательное: Codex ответа не
  называет.
- Почему здесь: Ticket называет эти файлы в «Где в коде»; spec, «Решено советником», «Parallel»: worfy читает
  `message.id`, но в `tool_use` не кладёт.
- Без него: вызовы одного ответа не собрать в группу (`responses` модели).
- Требование: [Что строить, пункт 1](../issues/01-модель-хода-и-parser.md#что-строить)
- Риски и пробелы test-ов: поле меняет JSON live-событий. Две записанные базы (`test/fixtures/sdk-events/claude.json`,
  `test/fixtures/auto-approve/off-baseline.json`) переписаны в этом PR. Если где-то ещё live-события сравниваются
  байт в байт, это покажет только полный прогон CI.

## 3. Parser: usage ответа

Code: `src/shared/transcript/parse.ts:90-104` · key lines: 90, 95

```ts
    usage: record.type === 'assistant' ? usageOf(record.message) : undefined,
  })
}

/** The usage of an assistant record's message; undefined when it has none. */
function usageOf(message: unknown): ResponseUsage | undefined {
  const usage = isObject(message) ? message.usage : undefined
  if (!isObject(usage)) return undefined
  return {
    inputTokens: num(usage.input_tokens) ?? 0,
    outputTokens: num(usage.output_tokens) ?? 0,
    cacheCreationInputTokens: num(usage.cache_creation_input_tokens) ?? 0,
    cacheReadInputTokens: num(usage.cache_read_input_tokens) ?? 0,
  }
}
```

- Что делает: у записи ответа модели `TranscriptEntry` получает `usage`: четыре числа токенов, не число — 0. Ответ
  записан строками по блоку, у каждой своя usage. `responseUsages` сводит их в одну на ответ: берёт наибольшее число
  каждого поля.
- Почему здесь: факты spec-а (`docs/product/affectui/notes/fit-agent-turn.md`, раздел 1) предлагают держать usage в
  мета записи, рядом с событием. Так событие `AgentEvent` не меняется.
- Без него: токены старого хода пришлось бы читать вторым разбором файла.
- Требование: [Что строить, пункт 1](../issues/01-модель-хода-и-parser.md#что-строить)
- Риски и пробелы test-ов: «наибольшее из строк» верно, пока Claude Code пишет в каждую строку usage ответа на тот
  момент. Как у учёта лимитов (`ResponseList`); если формат изменится, test этого не заметит.

## 4. Отчёт Subagent-а начинает раздел — но не всегда

Code: `src/shared/agent-turn/model.ts:329-342` · key lines: 329, 337, 341

```ts
    const sameRecord = previous?.type === 'subagent' && previous.phase === 'started' && previous.taskId === event.taskId && (previous.at ?? null) === at
    if (known !== undefined) {
      if (known.nested) return
      if (sameRecord) known.subagent.background = false
      known.subagent.end = at
      known.subagent.status = event.status
      known.subagent.description ??= event.description
    }
    const report = !sameRecord && known?.subagent.background !== false && vendor !== 'codex'
    if (report) {
      const turn = currentTurn(at)
      const section = turn.sections.at(-1) as OpenSection
      if (!live || section.closed) startSection(turn, { kind: 'report', taskId: event.taskId, toolUseId: event.toolUseId }, at)
    }
```

- Что делает: конец background-задачи — отчёт, с него начинается раздел. Не отчёт: синхронный Subagent (старт и конец
  из одной записи файла), задача Codex (Codex сам ждёт своих Subagent-ов) и вложенный Subagent. Live отчёт начинает
  раздел, только если у прошлого раздела был `result`: пришедший посреди хода Claude Code берётся в этот ход. В файле
  `result` нет, и отчёт — своя запись хода.
- Почему здесь: spec, «Слова» и «Решение», пункт 2: раздел — от сообщения человека или от отчёта Subagent-а до
  `result`. Различие live и файла записано в фактах (`fit-agent-turn.md`, раздел 1): строки «Turn finished» у хода из
  файла нет.
- Без него: синхронный reviewer или задача Codex дробили бы ход на лишние разделы, а live-отчёт посреди хода резал бы
  идущий ход Claude Code.
- Требование: [Что строить, пункт 2](../issues/01-модель-хода-и-parser.md#что-строить)
- Риски и пробелы test-ов: режим live выбирается по наличию `init` или `result` в событиях. Отчёт в файле, пришедший
  посреди хода (`queued_command` вида `task-notification`), parser не разбирает: конец такого Subagent-а из файла не
  виден. Названия `turnOrigin` модель не читает; сверка с ними — только в contract test.

## 5. Parallel — только по пересечению интервалов

Code: `src/shared/agent-turn/model.ts:398-415` · key lines: 405

```ts
function parallelOf(calls: readonly TurnCall[], openEnd: number): string[][] {
  const timed = calls.flatMap((call) => (call.start === null ? [] : [{ id: call.id, start: call.start, end: call.end ?? Math.max(openEnd, call.start) }]))
  timed.sort((a, b) => a.start - b.start)
  const groups: string[][] = []
  let group: string[] = []
  let groupEnd = -Infinity
  for (const call of timed) {
    if (call.start < groupEnd) {
      group.push(call.id)
    } else {
      if (group.length > 1) groups.push(group)
      group = [call.id]
    }
    groupEnd = Math.max(groupEnd, call.end)
  }
  if (group.length > 1) groups.push(group)
  return groups
}
```

- Что делает: вызовы по началу; следующий входит в группу, если начался раньше конца самого позднего вызова группы.
  Вызов, который начался ровно в конце другого, — не parallel. Вызов без результата открыт до конца раздела, а в
  последнем идущем разделе — до «сейчас».
- Почему здесь: spec, «Решено советником», «Parallel», возражение 2 критика: общий `messageId` — «один ответ», а не
  «одновременно».
- Без него: два вызова одного ответа один за другим попали бы в рамку `parallel ×2`.
- Требование: [Что строить, пункт 2](../issues/01-модель-хода-и-parser.md#что-строить)
- Риски и пробелы test-ов: вызов без времени (`at` нет) в группы не входит. Прерванный вызов старого файла без
  результата открыт до конца раздела и может собрать в группу всё после себя.

## 6. Retry — сразу после ошибки

Code: `src/shared/agent-turn/model.ts:418-432` · key lines: 423

```ts
function retriesOf(calls: readonly TurnCall[]): string[][] {
  const chains: string[][] = []
  let chain: TurnCall[] = []
  for (const call of calls) {
    const last = chain.at(-1)
    if (last !== undefined && last.isError === true && last.name === call.name && last.argument === call.argument) {
      chain.push(call)
      continue
    }
    if (chain.length > 1) chains.push(chain.map((each) => each.id))
    chain = [call]
  }
  if (chain.length > 1) chains.push(chain.map((each) => each.id))
  return chains
}
```

- Что делает: цепочка — вызов с ошибкой и следующие сразу за ним вызовы того же tool с тем же главным аргументом
  (`mainArgument`: command, file_path, pattern, url…). Повтор после удачи, другой аргумент или другой tool цепочку
  кончают.
- Почему здесь: spec, «Решено советником», «Retry».
- Без него: история 2 spec-а («трижды подряд прогонял один test после ошибки») не видна.
- Требование: [Что строить, пункт 2](../issues/01-модель-хода-и-parser.md#что-строить)
- Риски и пробелы test-ов: главный аргумент сравнивается целиком; команда, отличная одним флагом, — уже не retry.

## 7. Что сознательно не меняли

- Шагов Subagent-а модель не строит: вызов с `parentToolUseId` — не вызов хода. Live-шаги берёт store
  (`worfy-agent-activity/05`), это пункт 4 Ticket-а.
- Сводку compaction в файле parser по-прежнему отдаёт как `notice` вида `user`: transcript её показывает как раньше.
  Строкой compaction её делает только `turnEventsOf` для модели.
- Токены в модели хода пока не лежат: `responseUsages` готов для Ticket-а 04 (чтение старого хода в worker) и
  Ticket-а 07 (время на ходе).
- Feature pages не правились: видимого поведения нет.

## 8. Как проверено

- `node scripts/vitest-electron.mjs test/unit/agent-turn-model.test.ts test/contract/transcript-parse.test.ts` — до
  правки exit 1 (модуля нет), после — exit 0, 65 test-ов.
- Все test-файлы, которые импортируют затронутые модули: 61 contract и 82 unit. Красными были
  `test/unit/claude-events.test.ts` и `test/contract/auto-approve-claude.test.ts` (их записи без `messageId`); после
  правки записей — exit 0.
- `pnpm typecheck` exit 0, `pnpm lint` exit 0. Gate и полный `pnpm test` по брифу не запускались.
- Mutant-ы, все красные: parser без `messageId` у `tool_use`; `<=` вместо `<` в `parallelOf`; parallel по общему
  `messageId`; retry без условия `isError`. Раунд 2: `call.end ?? call.start` в `parallelOf` (открытый live-вызов и
  прерванный вызов) и отметка прерывания как сообщение человека — тоже красные.

## Проверить себя

1. Почему два вызова с общим `messageId` не попадают в `parallel`?
   - Ответ: общий `messageId` значит один ответ модели, а не одновременность; parallel считается только по
     пересечению интервалов «вызов → результат».
   - Строки: `src/shared/agent-turn/model.ts:405`
2. Почему live-отчёт Subagent-а, пришедший посреди хода Claude Code, не начинает раздел, а в файле начинает?
   - Ответ: live раздел кончается `result`, и отчёт до него Claude Code берёт в идущий ход; в файле `result` нет, а
     отчёт, с которого начинается ход, — своя запись.
   - Строки: `src/shared/agent-turn/model.ts:341`
3. Как модель отличает синхронного Subagent-а от background в файле, где `isBackgrounded` нет?
   - Ответ: у синхронного старт и конец идут из одной записи — подряд и с одним временем.
   - Строки: `src/shared/agent-turn/model.ts:329`

## 9. Что нашёл review и что осталось

> VERIFIED
>
> Round 2 of PR #2800 (worfy-agent-turn/01), head 82e77d3cb, checked by the Orchestrator against the r1 findings.
>
> - model.ts:399 [r1 med]: two unit tests added — a live call still running is parallel to a call that started and returned meanwhile; an interrupted call with no result is open to the end of its section only. Mutant `call.end ?? call.start` now red: 2 of 21 fail (agent-turn-model.test.ts:165, :180).
> - model.ts:165 [r1 med]: retry-compaction.jsonl has a `[Request interrupted by user]` record and a test asserts two turns. Mutant removing `!INTERRUPT_NOTICE.test(event.text)` now red: 3 of 21 fail.
> - model.ts:298 [r1 low]: the Session's own background Bash (`local_bash` with its call in the section) is no Subagent on both paths, live and file; its end is a report.
> - Mutants run by me, each undone with git checkout; tree clean.
>
> Commands: node scripts/vitest-electron.mjs agent-turn-model, transcript-parse, auto-approve-claude exit 0 (84 tests); implementer: pnpm typecheck, pnpm lint, story-check, evidence-check exit 0.
> Still not verified (from r1): whether the SDK sends a Subagent's prompt as a user message.
>
> Review depth: medium — ticket 01 header
> Review tokens: not measured
