# Code story — worfy-agent-turn 04: Старый ход из файлов — чтение в worker-е индекса, Codex по запросу

Kind: pr · Epic: worfy-agent-turn · Ticket: 04 · PR: - · Language: ru

## 1. Что было не так

Модель хода Ticket-а 01 — чистая функция над событиями, но файлы хода никто не читал. Session view разбирает transcript
в main process, а ADR-0116 (пункт 7) отправляет тяжёлое чтение в worker индекса transcript-ов. Ход Orchestrator-а —
тысячи вызовов, файлы его Subagent-ов — десятки MB. У Codex старый ход читается из `codex app-server`, а начало, конец и
длительность хода Codex отбрасывались.

- Требование: [Что происходит](../issues/04-старый-ход-в-worker-е.md#что-происходит)

## 2. Место хода — делением файла по времени, чтение — до следующего сообщения

Code: `src/main/usage/transcript-index/turns.ts:118-145` · key lines: 122, 134, 141

```ts
export async function readAgentTurn(path: string, question: TurnQuestion, options: TurnReadOptions = {}): Promise<AgentTurnAnswer> {
  const tail = options.tail ?? readNewLines
  const at = 'at' in question ? question.at : await timeOfRecord(path, question.uuid, tail)
  if (at === null) return NO_TURN
  const start = await startNear(path, at - DISORDER_MS)
  if (start === null) return NO_TURN

  // The records from the turn's start to the next turn's, whole.
  const entries: TranscriptEntry[] = []
  let events: AgentEvent[] = []
  let turns: AgentTurn[] = []
  let index = -1
  const cursor = await eachLine(path, start, tail, (lines) => {
    for (const line of lines) {
      for (const entry of parseTranscriptLine(line)) {
        // The records before the turn's start: the slack of the halving.
        if (entries.length === 0 && (entryTime(entry) ?? -Infinity) < at) continue
        entries.push(entry)
      }
    }
    events = turnEventsOf(entries)
    turns = agentTurns(events)
    index = turnFrom(turns, at)
    return index !== -1 && index + 1 < turns.length
  })
  if (index === -1) return NO_TURN
  const turnStart = turns[index]!.start
  const next = turns[index + 1]?.start ?? null
```

- Что делает: находит начало чтения функцией `startNear` из Flight Recorder-а — делением файла пополам по времени, с
  запасом `DISORDER_MS` до начала хода. Записи раньше начала хода пропускает. Читает кусками по 1 MB и останавливается,
  как только модель видит следующий ход — сообщение человека после выбранного.
- Почему здесь: «worker находит место хода в файле делением пополам по времени» — «Что строить», пункт 1; файл
  `wave-prompts.ts` назван в Ticket-е образцом, поэтому его `startNear` экспортирован, а не скопирован. Запас
  `DISORDER_MS` взят оттуда же; почему для хода нужен именно час, не записано.
- Без него: ход в середине transcript-а Orchestrator-а читался бы с начала файла.
- Требование: [Что строить](../issues/04-старый-ход-в-worker-е.md#что-строить)
- Риски и пробелы test-ов: модель пересобирается после каждого куска, так что ход в 20 MB — 20 сборок по растущему
  списку; время на таком ходе не мерили. Mutant `startNear(path, -Infinity)` красный: test большого файла прочитал
  8,4 MB из 16,5 при пределе в четверть.

## 3. Subagent, который закончил после следующего сообщения

Code: `src/main/usage/transcript-index/turns.ts:146-160` · key lines: 151, 157, 158

```ts
  // Cut at the next message: what follows it is read only for the ends of the turn's Subagents.
  let kept = events
  let rest: AgentEvent[] = []
  if (next !== null) {
    const from = events.findIndex((event) => event.at === turnStart && mayStartTurn(event))
    const boundary = events.findIndex((event, at) => at > from && event.at === next && mayStartTurn(event))
    if (boundary !== -1) {
      kept = events.slice(0, boundary + 1)
      rest = events.slice(boundary + 1)
    }
  }
  const open = new Set(agentTurns(kept)[index]?.subagents.filter((subagent) => subagent.end === null).map((subagent) => subagent.taskId))
  const ends = next === null ? [] : await subagentEnds(path, cursor, tail, rest, open)
  const turn = agentTurns([...kept, ...ends])[index]
  if (turn === undefined) return NO_TURN
```

- Что делает: режет события на сообщении, которое начинает следующий ход. Для Subagent-ов хода без конца ищет их
  task-notification дальше по файлу — только строки с `task-notification`, пока каждый не закончил или файл не
  кончился. Модель Ticket-а 01 сама ставит такому Subagent-у `afterTurnEnd`.
- Почему здесь: Ticket требует test «Session с двумя Subagent-ами (один закончил после следующего сообщения)»;
  история 3 spec-а — видеть Subagent-ов, которые закончили после следующего сообщения.
- Без него: у Subagent-а, который закончил после следующего сообщения, не было бы времени конца.
- Требование: [Test-ы](../issues/04-старый-ход-в-worker-е.md#test-ы)
- Риски и пробелы test-ов: граница ищется по времени сообщения; другое событие той же миллисекунды перед ним не
  проверено. Mutant «`subagentEnds` не вызывается» красный в test-е двух Subagent-ов.

## 4. В окно — модель без входных данных вызовов

Code: `src/main/usage/transcript-index/turns.ts:52-70` · key lines: 55, 61, 66

```ts
export function turnForWindow(turn: AgentTurn): AgentTurnRead {
  return {
    ...turn,
    prompt: turn.prompt === null ? null : cut(turn.prompt, TURN_PROMPT_MAX),
    sections: turn.sections.map((section) => ({
      ...section,
      calls: section.calls.map((call) => ({
        id: call.id,
        name: call.name,
        argument: cut(call.argument, TURN_ARGUMENT_MAX),
        messageId: call.messageId,
        start: call.start,
        end: call.end,
        isError: call.isError,
        resultLine: call.resultLine === null ? null : cut(call.resultLine, TURN_ARGUMENT_MAX),
      })),
    })),
  }
}
```

- Что делает: из вызова в окно уходят имя, главный аргумент, времена, ошибка и первая строка результата. Аргумент и
  строка результата обрезаны до 500 символов, сообщение человека — до 2000. `input` вызова не уходит.
- Почему здесь: «В renderer уходит готовая модель, не события» — «Что строить», пункт 2; панель шага Ticket-а 05
  показывает tool, аргумент, начало, длительность и первую строку результата. Пределы 500 и 2000 — решение этого PR.
- Без него: `input` у Write и Edit — содержимое файлов, и ход длинной Session шёл бы в окно размером с эти файлы.
- Требование: [Что строить](../issues/04-старый-ход-в-worker-е.md#что-строить)
- Риски и пробелы test-ов: если виду понадобится полный аргумент, его придётся читать отдельно.

## 5. Канал: main не разбирает файлы, Codex — только по запросу

Code: `src/main/ipc/claude-home.ts:613-617` · key lines: 614, 615

```ts
  const turnOf = async (root: RegistryRoot, sessionId: string, question: TurnQuestion, path: string | null, askCodex: boolean): Promise<AgentTurnAnswer> => {
    if (path !== null) return turns.agentTurn(path, question)
    if (!askCodex || !codex.cached(rootPath(root)).some((session) => session.id === sessionId)) return NO_TURN
    return codexTurns.turn(sessionId, question)
  }
```

- Что делает: для Session Claude Code отдаёт путь transcript-а и вопрос порту индекса. В приложении это worker
  (`appTurnIndex`), main файлы хода не разбирает. Codex спрашивается только из `claudeHome.agentTurn` (`askCodex`) и
  только для thread-а из последнего списка Codex Session-ов Project-а. Подписка `claudeHome.watchAgentTurn` передаёт
  `false` и Codex не запускает. Её push-и идут через общий планировщик, а он шлёт ключ не чаще раза в секунду.
- Почему здесь: файл канала назван в Ticket-е; «Codex — только по запросу человека» — «Что строить», пункт 3; «Main
  thread не разбирает файлы хода» — пункт 4; «push — не чаще раза в секунду» — пункт 2.
- Без него: каждое изменение файлов Session запускало бы `codex app-server` для открытого хода Codex.
- Требование: [Что строить](../issues/04-старый-ход-в-worker-е.md#что-строить)
- Риски и пробелы test-ов: каналы помечены `local` — Linked machine вне Epic-а (spec, «Не в этом Epic-е»); маскирования
  для Linked machine нет, потому что канал туда не открыт. Mutant «`COLLECT_MS` и `GAP_MS` по 100 ms» красный в test-е
  push-а.

## 6. Времена хода Codex

Code: `src/main/vendors/codex/history.ts:312-326` · key lines: 315, 316, 317, 323

```ts
  const own = codexTurnOf(thread, prompt(turn.start)?.uuid)
  const timed = { ...turn, sections: [...turn.sections] }
  if (own !== undefined) {
    const first = own.items.find((item) => item.type === 'userMessage')?.id === prompt(turn.start)?.uuid
    const last = next === null || codexTurnOf(thread, prompt(next)?.uuid) !== own
    if (first && typeof own.startedAt === 'number') timed.start = own.startedAt * 1000
    if (last && typeof own.completedAt === 'number') {
      timed.end = own.completedAt * 1000
      const section = timed.sections.at(-1)
      if (section !== undefined && own.status !== 'inProgress') {
        const durationMs = own.durationMs ?? (timed.start === null ? 0 : timed.end - timed.start)
        timed.sections[timed.sections.length - 1] = { ...section, end: timed.end, result: { subtype: own.status, isError: own.status === 'failed', durationMs, interrupted: own.status === 'interrupted' } }
      }
    }
  }
```

- Что делает: находит ход Codex по item-у сообщения человека и кладёт на ход worfy начало `startedAt`, конец
  `completedAt` и `result` раздела с `durationMs` и статусом. Если в один ход Codex вписано второе сообщение, начало
  получает первый ход worfy, конец и `result` — последний. Ход `inProgress` остаётся без `result`.
- Почему здесь: «ход Codex возвращает начало, конец и длительность» — «Что строить», пункт 3; `history.ts` назван в
  Ticket-е. Как делить времена при втором сообщении в ходе Codex, не записано — решение этого PR.
- Без него: начало, конец и длительность хода Codex по-прежнему терялись бы.
- Требование: [Что строить](../issues/04-старый-ход-в-worker-е.md#что-строить)
- Риски и пробелы test-ов: Subagent Codex — одна полоса без шагов (`turns: null`), его transcript-а нет. Mutant «времена
  не кладутся» красный в обоих test-ах Codex.

## 7. Что сознательно не меняли

- Вид Sequence и вызов канала из renderer — Ticket 05.
- Список ходов Session для `‹ Prompt 5 of 6 ›`: ответ даёт только `next` — начало следующего хода.
- Feature pages: видимого поведения нет, страницы — Ticket 12.
- Кеш ответа в worker-е: подписка перечитывает ход при каждом изменении файлов, не чаще раза в секунду.

## 8. Как проверено

- `node scripts/vitest-electron.mjs test/contract/agent-turn-read.test.ts` — до модуля exit 1 (модуля нет); после —
  exit 0, 10 test-ов: worker собран как в приложении, Codex — на fake app-server.
- `node scripts/vitest-electron.mjs` по 54 test-файлам, которые импортируют затронутые модули — exit 0 (1096 test-ов).
- `pnpm test:perf` — exit 0 (35 test-ов).
- Четыре mutant-а — каждый красный.
- `pnpm typecheck`, `pnpm lint` — exit 0.

## Проверить себя

1. Почему подписка на ход Codex Session не запускает `codex app-server`, когда файлы Session меняются?
   - Ответ: подписка зовёт `turnOf` с `askCodex: false`, и без transcript-а Claude Code ответ — «не найдено».
   - Строки: `src/main/ipc/claude-home.ts:613-617`
2. Как старый ход узнаёт конец Subagent-а, который закончил после следующего сообщения человека?
   - Ответ: после границы хода читаются только task-notification-ы открытых Subagent-ов, и их `finished` добавляются к
     событиям хода перед сборкой модели.
   - Строки: `src/main/usage/transcript-index/turns.ts:157-159`
3. Какой ход worfy получает `durationMs` хода Codex, если в него вписано второе сообщение?
   - Ответ: последний — тот, после которого следующий ход worfy уже в другом ходе Codex или его нет.
   - Строки: `src/main/vendors/codex/history.ts:316-323`

## 9. Что нашёл review и что осталось

> VERIFIED
>
> PR #2822 (worfy-agent-turn 04), head 2cbe8dcb1, r2 = CI rework after r1 VERIFIED (570f9b9bb); delta verified by the orchestrator with git diff 570f9b9bb..2cbe8dcb1.
> - Delta is tests and the ticket only (4 files, +53/-8): test/fixtures/codex-scripts/turn-times.jsonl now uses only shapes of the pinned Codex recordings (rootTurnId a string, the two collabAgentToolCall items removed); the contract test agent-turn-read checks the Codex turn without a Subagent; the Codex Subagent lane case moved to the unit test codex-history.test.ts with an inline thread (mutant agentId: taskId, turns: [] red).
> - No product code changed; the r1 findings (all low) stand as written in 2822-r1.
> Implementer commands: codex-compat before the fix 1; codex-compat + agent-turn-read + codex-history (48) 0; 11 files reading codex-scripts (239) 0; pnpm typecheck 0; pnpm lint 0; story-check 0; evidence-check --changed 0.
>
> Review depth: medium — ticket 04
> Review tokens: not measured
