# Code story — worfy-agent-activity 01: Spike: откуда брать шаги Subagent-ов — поток Session, `task_progress` или хвост файла transcript-а

Kind: pr · Epic: worfy-agent-activity · Ticket: 01 · PR: - · Language: ru

## 1. Что было не так

Ticket-ы 04 и 05 строят строку статуса и шаги Subagent-а, но не знали, откуда их брать. Было известно только, что шаги
foreground Subagent-а Claude Code приходят в поток Session с `parentToolUseId`. Про background Subagent-а, поля
`task_progress` и задержку файла transcript-а никто не проверял. Spike отвечает на эти вопросы одним запуском скрипта и
записывает выбор источника в «Итог» Ticket-а. Код приложения PR не меняет.

- Требование: [Что происходит](../issues/01-spike-откуда-брать-шаги-subagent-ов.md#что-происходит)

## 2. Session без настроек пользователя и с пределом цены

Code: `scripts/spikes/subagent-steps/probe.ts:245-262` · key lines: 249, 256, 257, 261, 262

```ts
  const options: Options = {
    cwd,
    model: MODEL,
    // Nothing of the user's: no settings, hooks, CLAUDE.md, plugins or MCP servers.
    settingSources: [],
    plugins: [],
    strictMcpConfig: true,
    mcpServers: {},
    permissionMode: 'bypassPermissions',
    allowDangerouslySkipPermissions: true,
    pathToClaudeCodeExecutable: bundledClaude(),
    env: cleanEnv(),
    thinking: { type: 'disabled' },
    // The Subagent's tools come out of this set too.
    tools: ['Agent', 'Bash'],
    maxTurns: MAX_TURNS,
    maxBudgetUsd: MAX_BUDGET,
    agentProgressSummaries: setup.summaries,
```

- Что делает: запускает Session на бинарнике Claude Code из пакета SDK, без настроек, hook-ов, plugin-ов и MCP-серверов
  пользователя, без thinking. `maxBudgetUsd` ограничивает цену случая, `agentProgressSummaries` включается только в
  случае `summaries`.
- Почему здесь: Ticket велит взять образец `scripts/spikes/compaction/`; там же записано, что thinking и connector-ы
  claude.ai без этих настроек подняли цену первого прогона до 1,41 $. Предел цены и модель называет brief.
- Без него: в Session пришли бы hook-и и правила пользователя, цена была бы не ограничена.
- Требование: [Что строить](../issues/01-spike-откуда-брать-шаги-subagent-ов.md#что-строить)
- Риски и пробелы test-ов: test-а у скрипта нет — он ручной и в CI не идёт. Проверен одним запуском Orchestrator-а.

## 3. Background-случай ждёт конца Subagent-а после конца хода

Code: `scripts/spikes/subagent-steps/probe.ts:297-305` · key lines: 298, 299, 301, 302

```ts
  const budgetMs = (setup.seconds * setup.count + 120) * 1000
  await waitFor(() => results().length > 0, budgetMs)
  if (setup.background) {
    // The turn ends at once; the Subagent's end comes as a task-notification and starts a turn of its own.
    await waitFor(() => arrivals.some((a) => a.m.type === 'system' && a.m.subtype === 'task_notification'), budgetMs)
    await waitFor(() => results().length > 1, 90_000)
  }
  // The last rows of the files, then nothing more.
  await sleep(3000)
```

- Что делает: для background Subagent-а не закрывает Session после первого `result`, а ждёт task-notification и ход,
  который она начинает.
- Почему здесь: главный вопрос Ticket-а — приходят ли шаги background Subagent-а в поток. Они могут прийти только
  после `result` хода, пока Session ждёт ввода.
- Без него: Session закрылась бы на первом `result`, и шаги background Subagent-а не успели бы прийти — spike ответил бы
  «нет» неверно.
- Требование: [Что строить](../issues/01-spike-откуда-брать-шаги-subagent-ов.md#что-строить)
- Риски и пробелы test-ов: первая task-notification в потоке может быть не Subagent-а, а его вызова Bash (они тоже
  задачи `local_bash`); тогда скрипт ждёт второго `result` до 90 с. В запуске это обошлось: второй `result` пришёл.

## 4. Шаги в потоке и задержка файла

Code: `scripts/spikes/subagent-steps/probe.ts:335-354` · key lines: 335, 341, 352, 354

```ts
  const withParent = arrivals.filter((a) => typeof a.m.parent_tool_use_id === 'string')
  const steps = withParent.flatMap((a) =>
    blocksOf(a.m)
      .filter((b) => b.type === 'tool_use' || b.type === 'tool_result')
      .map((b) => ({ at: a.at, kind: `${String(a.m.type)}/${String(b.type)}`, tool: b.type === 'tool_use' ? b.name : undefined, id: String(b.id ?? b.tool_use_id), parent_is_agent_call: agentIds.has(String(a.m.parent_tool_use_id)) })),
  )
  const streamToolUse = new Map(steps.filter((s) => s.kind === 'assistant/tool_use').map((s) => [s.id, s.at]))
  const progress = sys('task_progress')
  const started = sys('task_started')
  const taskIds = new Set(started.map((a) => String(a.m.task_id)))
  const lastResult = arrivals.filter((a) => a.m.type === 'result').at(-1)?.m

  const fileFacts = [...files.values()].map((w) => {
    const uses = [...w.toolUses.entries()].map(([id, u]) => ({
      tool: u.name,
      file_seen_ms: u.seenAt,
      // How long after the row's own timestamp the file had it (upper bound: the poll interval adds up to POLL_MS).
      delay_after_row_ms: u.rowAt === null ? null : u.seenEpoch - u.rowAt,
      // How long after the same call arrived in the SDK stream the file had it; null when it never arrived there.
      delay_after_stream_ms: streamToolUse.has(id) ? u.seenAt - (streamToolUse.get(id) ?? 0) : null,
```

- Что делает: находит в потоке шаги Subagent-а (блоки `tool_use` и `tool_result` сообщений с `parent_tool_use_id`) и для
  каждого `tool_use` в файле Subagent-а считает, насколько позже он появился в файле — относительно `timestamp` строки и
  относительно прихода в поток.
- Почему здесь: это вопросы 1 и 3 Ticket-а; одно id вызова связывает поток и файл.
- Без него: выбор между потоком и хвостом файла держался бы на догадке о задержке.
- Требование: [Что строить](../issues/01-spike-откуда-брать-шаги-subagent-ов.md#что-строить)
- Риски и пробелы test-ов: опрос файла раз в 200 мс входит в задержку, так что цифры — верхняя граница с точностью до
  200 мс.

## 5. Что сознательно не меняли

Разбор SDK-сообщений (`src/shared/vendors/claude/events.ts`) и чтение notification-ов Codex
(`src/main/vendors/codex/items.ts`) не тронуты: Ticket только выбирает источник, строят его Ticket-ы 04 и 05. Настоящий
Codex не запускался: ответ для него взят из типов протокола и записи живого Codex в `test/fixtures/codex-messages/`.

- Требование: [Где в коде](../issues/01-spike-откуда-брать-шаги-subagent-ов.md#где-в-коде)

## 6. Как проверено

`pnpm lint` — exit 0, `pnpm typecheck` — exit 0 (скрипт в него не входит; отдельно `tsc --strict` на файле — exit 0).
Скрипт запустил Orchestrator: exit 0, три случая, 0,0048 $. Вывод и выбор источника — в «Итог» Ticket-а.

- Требование: [Итог](../issues/01-spike-откуда-брать-шаги-subagent-ов.md#итог)

## Проверить себя

1. Почему background-случай не закрывает Session на первом `result`?
   - Ответ: ход кончается до первого шага Subagent-а; шаги приходят позже, пока Session ждёт ввода, и закрытая Session их бы не получила
   - Строки: `scripts/spikes/subagent-steps/probe.ts:298-302`
2. Что значит `delay_after_stream_ms` и почему это верхняя граница?
   - Ответ: насколько позже шаг появился в файле, чем пришёл в поток; файл читается раз в 200 мс, и это время входит в цифру
   - Строки: `scripts/spikes/subagent-steps/probe.ts:350-354`

## 7. Что нашёл review и что осталось

> VERIFIED
>
> Narrow round 2 of worfy-agent-activity 01 (spike: where Subagent steps come from), head a2dca07a7, lens claims.
>
> - A step starts with `tool_use` and ends with `tool_result`, both carrying parentToolUseId. The numbers match the run output: foreground 8039 → 11326 ms (task_notification 9 ms later), summaries 3870 → 7280 ms, background 3758 → 7096 ms. Calls shorter than ~3 s are stated as unverified.
> - The ADR-0029 argument is narrowed to calls of ≥ 3 s; the conclusion (no divergence) stands.
> - The local_bash note states the facts (events.ts:267-284, fold.ts:212-234, subagents.ts:255) and that ticket 05 must drop `task_type: local_bash`.
> - Both lows fixed (sdk.d.ts:4002; the summary cost stated as unknown). No new defects; the new evidence line's SHA e5598fdbb is on the branch.
>
> Source chosen for tickets 04 and 05: the Session stream for Claude Code foreground and background Subagents; for Codex Subagents the items on the same connection with the Subagent's threadId (spec premise to be corrected); no transcript tail for Sessions worfy holds; no `summary` option.
>
> Ran: evidence-check --changed exit 0; merge-base check of the evidence SHA exit 0 (round 1: pnpm typecheck exit 0, check-personal exit 0). Live run: 0.0048 USD for three cases.
>
> Review depth: medium — ticket «Кто:» line
> Review tokens: 233981
