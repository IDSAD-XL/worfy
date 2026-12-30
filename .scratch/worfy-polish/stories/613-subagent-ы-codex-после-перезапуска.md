# Code story — worfy-polish 613: Subagent-ы Codex после перезапуска и ожидание их отчёта

Kind: pr · Epic: worfy-polish · Ticket: 613 · PR: - · Language: ru

## 1. Что было не так

Конец Subagent-а, который работал дальше после хода Session, Codex в thread Session не записывает, поэтому дерево показывало его «running» и после перезапуска worfy. Дерево, прочитанное до второй задачи Subagent-а,
убирало её шаги. Autopilot на Codex ждал две минуты хода с отчётом, который Codex не начинает. Список проверок, перешедший в очереди к Codex, старый Harness не понимал, и чат об этом молчал.

- Требование: [Что строить](../issues/613-subagent-ы-codex-после-перезапуска.md#что-строить)

## 2. Конец Subagent-а — из его собственного thread-а

Code: `src/main/vendors/codex/subagents.ts:174-179` · key lines: 175, 178, 179

```ts
  const last = thread?.turns?.at(-1)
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
- Риски и пробелы test-ов: без записанного конца и без запуска worfy остаётся только срок молчания (раздел 10). Настоящий Codex не запускался, thread-ы в test-ах составлены по его протоколу.

## 3. Идущий ход Session не считается прерванным

Code: `src/main/vendors/codex/subagents.ts:143-147` · key lines: 146

```ts
function lastTurnCutOff(thread: Thread, startedAt: number | null): boolean {
  const turns = thread.turns ?? []
  const last = turns.at(-1)
  return last?.status === 'interrupted' && (!openTurn(last) || deadBy(lastSign(turns), originOf(thread) === 'worfy', startedAt))
}
```

- Что делает: говорит, что последний ход Session прерван вместе с её Subagent-ами, только если у хода записан конец или он умер вместе с прежней worfy. Прерванный ход без конца ещё идёт.
- Почему здесь: app-server, которым worfy читает thread, хода не ведёт и отдаёт идущий ход как `interrupted` без времени конца. Это записано в `openTurn` в `history.ts`.
- Без него: Subagent, который работает сейчас, показан `interrupted`, и шаги его второй задачи снова уходят из чата. Так было до review этого PR.
- Требование: [Что строить](../issues/613-subagent-ы-codex-после-перезапуска.md#что-строить)
- Риски и пробелы test-ов: вид идущего хода взят из записи `codex-messages/threads.jsonl`, на настоящем Codex во время хода не проверен.

## 4. Законченный thread не читается дважды

Code: `src/main/vendors/codex/subagents.ts:363-373` · key lines: 366, 371

```ts
        const readOwn = async (id: string): Promise<Thread> => {
          const at = updatedAt.get(id)
          const known = before?.get(id)
          if (known !== undefined && known.updatedAt === at) {
            next.set(id, known)
            return known.thread
          }
          const thread = await read(ask, id)
          if (at !== undefined && typeof thread.turns.at(-1)?.completedAt === 'number') next.set(id, { updatedAt: at, thread: slim(thread) })
          return thread
        }
```

- Что делает: берёт из памяти thread, у последнего хода которого есть конец и чей `updatedAt` в списке тот же. Хранит от него только то, что читает дерево. Когда никто не работает, память очищается.
- Почему здесь: дерево спрашивают каждые 5 секунд, пока работает хоть один Subagent, а чтения идут по одному.
- Без него: 30 Subagent-ов — это 32 запроса на каждое чтение дерева, хотя почти все давно кончились.
- Требование: [Что строить](../issues/613-subagent-ы-codex-после-перезапуска.md#что-строить)
- Риски и пробелы test-ов: что Codex двигает `updatedAt` при новой задаче, взято из его протокола. Сколько Session помнить (20), test-ом не проверено.

## 5. Прежний конец не убирает шаги новой задачи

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

## 6. Run не ждёт хода, который не начнётся

Code: `src/main/autopilot/run.ts:4957-4964` · key lines: 4962, 4963

```ts
    const tasks = run.cycle.phase === 'tasks' && run.cycle.suspended !== true
    if (!tasks || restart) this.clearTasksTimer(run)
    if (!tasks || run.tasksTimer !== null) return
    const live = this.liveTasks(run)
    // A request parked for the owner starts the limit over (below), so it needs the time there too.
    const noWait = run.session?.reportTurn === false && (run.session.parkedRequests?.() ?? 0) === 0
    const grace = noWait ? 0 : (this.deps.tasksGraceMs ?? TASKS_GRACE_MS)
    const ms = live.length > 0 ? (this.deps.backgroundStallMs ?? BACKGROUND_STALL_MS) : grace
```

- Что делает: когда последний background task кончился, а Session говорит, что ход с отчётом не начнётся, срок равен нулю. Иначе — прежние две минуты. Они остаются и на Codex,
  пока запрос ждёт человека: такой запрос начинает срок заново, и с нулём run спрашивал бы о нём без паузы.
- Почему здесь: ticket называет `run.ts` и просит ждать события конца, а срок оставить запасным.
- Без него: каждая Wave на Codex с Subagent-ом после хода теряла две минуты.
- Требование: [Что строить](../issues/613-subagent-ы-codex-после-перезапуска.md#что-строить)
- Риски и пробелы test-ов: пока живой task есть, срок прежний, и он же ловит task, который замолчал. После ответа человека run может ждать ещё до двух минут.

## 7. Orchestrator возвращается сразу

Code: `src/main/agent/orchestrator.ts:1266-1272` · key lines: 1271

```ts
  private relaunchAfterGrace(entry: Entry, run: Run): void {
    this.cancelGrace(entry)
    const timer = setTimeout(() => {
      if (entry.grace === timer) entry.grace = null
      this.relaunchIfFree(entry, run)
    }, run.session?.reportTurn === false ? 0 : (this.deps.returnGraceMs ?? RETURN_GRACE_MS))
    entry.grace = timer
```

- Что делает: после остановленного run-а отдаёт Orchestrator человеку, когда кончился последний task. На Codex — сразу, на Claude Code — через прежние 30 секунд, если хода с отчётом нет.
- Почему здесь: review назвал это ожидание рядом с двумя минутами run-а: ждут одного и того же хода. Agent review (`pr-review-agent.ts`) ждал его тоже и теперь на Codex не ждёт.
- Без него: Orchestrator на Codex оставался бы без человека ещё 30 секунд.
- Требование: [Что строить](../issues/613-subagent-ы-codex-после-перезапуска.md#что-строить)
- Риски и пробелы test-ов: test идёт на fake-е Claude Code с признаком `reportTurn: false`, не на Session Codex.

## 8. То же, когда run ждёт занятого Orchestrator-а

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

## 9. Список проверок в очереди Codex назван в чате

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

## 10. Молчание дольше 90 минут

Code: `src/main/vendors/codex/subagents.ts:231-235` · key lines: 233, 234

```ts
      if (own !== null) {
        const sign = signs.get(childId) ?? null
        const silent = sign !== null && own.now - (below.get(childId) ?? sign) >= SUBAGENT_SILENT_MS
        end = ownEnd(own.threads.get(childId), { toldAt: known?.toldAt ?? null, parent: parentId === null || parentId === root.id ? root : own.threads.get(parentId), sign, dead: silent || deadBy(sign, worfys, own.startedAt) })
      }
```

- Что делает: Subagent без записанного конца считается оборванным, если 90 минут ни он, ни те, кого он запустил, не подают признаков жизни. Срок общий с живым чатом: `SUBAGENT_SILENT_MS`.
- Почему здесь: оборванный ход терминала или умершего Codex выглядит так же, как идущий. Запуск worfy о нём ничего не говорит, остаётся только время.
- Без него: закрытый десять дней назад терминал держал бы Subagent-а «running», и worfy запускала бы Codex каждые 5 секунд.
- Требование: [Что строить](../issues/613-subagent-ы-codex-после-перезапуска.md#что-строить)
- Риски и пробелы test-ов: тот, кто дольше 90 минут ждёт разрешения или выполняет одну тихую команду, показан `interrupted` до следующего признака жизни.

## 11. Один непрочитанный thread не прячет остальных

Code: `src/main/vendors/codex/subagents.ts:379-388` · key lines: 384, 385, 386

```ts
        const tryOwn = async (id: string): Promise<void> => {
          if (own.has(id) || refused.has(id)) return
          try {
            own.set(id, await readOwn(id))
          } catch (error) {
            const { CodexAnswerError } = await import('./rpc')
            if (!(error instanceof CodexAnswerError)) throw error
            refused.add(id)
          }
        }
```

- Что делает: отказ Codex и ответ мимо схемы пропускает, и у Subagent-а со своими Subagent-ами тоже. Если Codex умер или не ответил, дерева нет, и остаётся прежнее.
- Почему здесь: все чтения собственных thread-ов идут через эту функцию, поэтому правило одно.
- Без него: один испорченный thread оставлял бы человека со старым деревом всей Session.
- Требование: [Что строить](../issues/613-subagent-ы-codex-после-перезапуска.md#что-строить)
- Риски и пробелы test-ов: если отказано и во вложенном thread-е, о нём судят по его строке в `thread/list`.

## 12. Что сознательно не меняли

- Статуса `unknown` у Subagent-а нет: для неизвестного конца уже есть `interrupted`.
- На Claude Code две минуты и 30 секунд остались: там ход с отчётом бывает.
- Сообщение со списком не удаляется и не переписывается: что с ним делать, решает человек.

- Требование: [Что строить](../issues/613-subagent-ы-codex-после-перезапуска.md#что-строить)

## 13. Как проверено

- На прежнем коде новые test-ы красные: 9 в `codex-subagents.test.ts` и `codex-orchestrator.test.ts`, 1 в `subagent-trees.test.tsx`. После review ещё 11 красных до правки, после второго — 7.
- 24 mutant-а, все красные; список — в «Итоге» ticket-а.
- Настоящий Codex, приложение и e2e не запускались.

- Требование: [Готово, когда](../issues/613-subagent-ы-codex-после-перезапуска.md#готово-когда)

## Проверить себя

1. Почему признак жизни сравнивается с запуском worfy только у thread-ов, которые начала worfy?
   - Ответ: Codex такого thread-а завершается вместе с worfy, поэтому признак старше её запуска значит, что процесса нет. Codex в терминале от перезапуска worfy не зависит.
   - Строки: `src/main/vendors/codex/subagents.ts:136`
2. Subagent закончил ход, а потом ему послали новую задачу. Когда он снова считается законченным, если второй ход так и не записан?
   - Ответ: когда кончился ход того, кто послал задачу, когда worfy запустилась заново или когда он молчит 90 минут. Тогда его конец — конец последнего записанного хода.
   - Строки: `src/main/vendors/codex/subagents.ts:178-179`
3. Что стало бы с Claude Code, если бы срок всегда был нулевым?
   - Ответ: run оценил бы Wave до хода, который начинает конец последнего task-а, то есть без его отчёта.
   - Строки: `src/main/autopilot/run.ts:4962-4964`
