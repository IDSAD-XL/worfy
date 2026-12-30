# Code story — worfy-polish 613: Subagent-ы Codex после перезапуска и ожидание их отчёта

Kind: pr · Epic: worfy-polish · Ticket: 613 · PR: - · Language: ru

## 1. Что было не так

Конец Subagent-а, который работал дальше после хода Session, Codex в thread Session не записывает, поэтому дерево показывало его «running» и после перезапуска worfy. Дерево, прочитанное до второй задачи Subagent-а,
убирало её шаги. Autopilot на Codex ждал две минуты хода с отчётом, который Codex не начинает. Список проверок, перешедший в очереди к Codex, старый Harness не понимал, и чат об этом молчал.

- Требование: [Что строить](../issues/613-subagent-ы-codex-после-перезапуска.md#что-строить)

## 2. Конец Subagent-а — из его собственного thread-а

Code: `src/main/vendors/codex/subagents.ts:153-161` · key lines: 156, 157, 160, 161

```ts
  const turns = thread?.turns ?? []
  const last = turns.at(-1)
  const sign = Math.max(lastSign(turns) ?? -Infinity, toldAt ?? -Infinity)
  const dead = worfys && startedAt !== null && Number.isFinite(sign) && sign < startedAt
  if (last === undefined || openTurn(last)) return dead ? { status: 'interrupted', at: sign } : null
  const end = lastSign([last])
  const parentTurn = parent?.turns?.at(-1)
  if (!dead && toldAt !== null && end !== null && toldAt > end && parentTurn !== undefined && openTurn(parentTurn)) return null
  return { status: STATUS_OF_TURN[last.status], at: typeof last.completedAt === 'number' ? last.completedAt * 1000 : end }
```

- Что делает: последний ход закончен — Subagent кончился так же. Конца нет — он может работать; но в thread-е, который начала worfy, признак жизни старше её запуска значит, что его процесса уже нет, и статус
  `interrupted`. Если после конца хода ему сказали что-то ещё, он работает, пока идёт ход того, кто сказал.
- Почему здесь: ticket называет `codex/subagents.ts` и просит понять по записи thread-а, что Subagent кончился. Слово `interrupted` для неизвестного конца взято из ADR-0085.
- Без него: законченный Subagent висел бы «running», и worfy опрашивала бы дерево каждые 5 секунд без конца.
- Требование: [Что строить](../issues/613-subagent-ы-codex-после-перезапуска.md#что-строить)
- Риски и пробелы test-ов: thread терминала без записанного конца остаётся `running`. Настоящий Codex не запускался, thread-ы в test-ах составлены по его протоколу.

## 3. Прежний конец не убирает шаги новой задачи

Code: `src/renderer/claude-home/subagents.ts:278-287` · key lines: 281, 284

```ts
    for (const [sessionId, tree] of trees) {
      const log = useSessionLogs.getState().logs[sessionId]
      if (log?.steps === undefined) continue
      const startedAt = lastStarts(log.events)
      const ended = flattenSubagents(tree).flatMap((info) => {
        const key = info.status === 'running' ? null : subagentLineKey(info)
        return key === null || endedBefore(info, startedAt.get(key)) ? [] : [key]
      })
      if (ended.length > 0) dropSubagentSteps(sessionId, ended)
    }
```

- Что делает: убирает шаги законченных Subagent-ов, но пропускает тех, чей конец в дереве раньше последнего начала из событий Session.
- Почему здесь: ticket называет это место и просит сверять со временем задачи.
- Без него: Codex называет Subagent-а одним thread-ом при любом числе задач, и дерево со старым концом убирало шаги идущей задачи.
- Требование: [Что строить](../issues/613-subagent-ы-codex-после-перезапуска.md#что-строить)
- Риски и пробелы test-ов: Subagent без времени начала или длительности ведёт себя как раньше.

## 4. Run не ждёт хода, который не начнётся

Code: `src/main/autopilot/run.ts:4957-4962` · key lines: 4961, 4962

```ts
    const tasks = run.cycle.phase === 'tasks' && run.cycle.suspended !== true
    if (!tasks || restart) this.clearTasksTimer(run)
    if (!tasks || run.tasksTimer !== null) return
    const live = this.liveTasks(run)
    const grace = run.session?.reportTurn === false ? 0 : (this.deps.tasksGraceMs ?? TASKS_GRACE_MS)
    const ms = live.length > 0 ? (this.deps.backgroundStallMs ?? BACKGROUND_STALL_MS) : grace
```

- Что делает: когда последний background task кончился, а Session говорит, что ход с отчётом не начнётся, срок равен нулю. Иначе — прежние две минуты.
- Почему здесь: ticket называет `run.ts` и просит ждать события конца, а срок оставить запасным.
- Без него: каждая Wave на Codex с Subagent-ом после хода теряла две минуты.
- Требование: [Что строить](../issues/613-subagent-ы-codex-после-перезапуска.md#что-строить)
- Риски и пробелы test-ов: пока живой task есть, срок прежний, и он же ловит task, который замолчал.

## 5. То же, когда run ждёт занятого Orchestrator-а

Code: `src/main/agent/orchestrator.ts:638-641` · key lines: 640

```ts
  turnSinceLastTask(projectId: string): boolean {
    const run = this.entries.get(projectId)?.run
    return run?.turnSinceTasks === true || run?.session?.reportTurn === false
  }
```

- Что делает: отвечает, что ждать хода после последнего task-а не нужно, и тогда, когда такого хода у этого Vendor-а не бывает.
- Почему здесь: место из ticket-а около `:2038` в `run.ts` спрашивает именно это. Правка здесь оставляет `run.ts` почти без diff-а: его же меняет worfy-mobile 02.
- Без него: run, начатый при занятом Orchestrator-е на Codex, стоял бы ещё две минуты после конца его Subagent-а.
- Требование: [Что строить](../issues/613-subagent-ы-codex-после-перезапуска.md#что-строить)
- Риски и пробелы test-ов: у процесса без handle признака нет, и там остаются две минуты.

## 6. Список проверок в очереди Codex назван в чате

Code: `src/main/agent/orchestrator.ts:721-731` · key lines: 725, 727

```ts
  private giveKept(entry: Entry, session: Session): void {
    const kept = this.kept.get(entry.projectId)
    if (kept === undefined) return
    try {
      session.adoptQueue({ items: kept.items, paused: true, ...interruptIn([kept]) })
      this.forgetKept(entry.projectId)
      if (entry.vendor !== 'claude' && kept.items.some(({ text }) => isOwnerCheckList(text))) session.notice(OWNER_CHECK_LIST_WAITS)
    } catch (error) {
      console.warn(`[orchestrator] could not give the queue kept aside back to the Session of ${entry.projectId}`, error)
    }
  }
```

- Что делает: отдаёт отложенную очередь новой Session, придержанной. Если Session не на Claude Code и в очереди есть список проверок, пишет в чат, что старый Harness его не поймёт и что нажать до «Send queued».
- Почему здесь: ticket описывает именно этот переход: New Orchestrator Session, и сообщение берёт Session на Codex.
- Без него: человек отправлял бы очередь, ни одна проверка не записывалась бы, и чат об этом молчал бы.
- Требование: [Что строить](../issues/613-subagent-ы-codex-после-перезапуска.md#что-строить)
- Риски и пробелы test-ов: версию Harness-а в Codex worfy не знает, поэтому строка появится и при новом.

## 7. Что сознательно не меняли

- Статуса `unknown` у Subagent-а нет: для неизвестного конца уже есть `interrupted`.
- На Claude Code две минуты остались: там ход с отчётом бывает.
- Сообщение со списком не удаляется и не переписывается: что с ним делать, решает человек.

- Требование: [Что строить](../issues/613-subagent-ы-codex-после-перезапуска.md#что-строить)

## 8. Как проверено

- На прежнем коде новые test-ы красные: 9 в `codex-subagents.test.ts` и `codex-orchestrator.test.ts`, 1 в `subagent-trees.test.tsx`.
- 10 mutant-ов, все красные; список — в «Итоге» ticket-а.
- Настоящий Codex, приложение и e2e не запускались.

- Требование: [Готово, когда](../issues/613-subagent-ы-codex-после-перезапуска.md#готово-когда)

## Проверить себя

1. Почему возраст последнего признака жизни судит только thread-ы, которые начала worfy?
   - Ответ: Codex такого thread-а завершается вместе с worfy, поэтому признак старше её запуска значит, что процесса нет. Codex в терминале от перезапуска worfy не зависит.
   - Строки: `src/main/vendors/codex/subagents.ts:156-157`
2. Subagent закончил ход, а потом ему послали новую задачу. Когда он снова считается законченным, если второй ход так и не записан?
   - Ответ: когда кончился ход того, кто послал задачу, или когда worfy запустилась заново. Тогда его конец — конец последнего записанного хода.
   - Строки: `src/main/vendors/codex/subagents.ts:160-161`
3. Что стало бы с Claude Code, если бы срок всегда был нулевым?
   - Ответ: run оценил бы Wave до хода, который начинает конец последнего task-а, то есть без его отчёта.
   - Строки: `src/main/autopilot/run.ts:4961-4962`
