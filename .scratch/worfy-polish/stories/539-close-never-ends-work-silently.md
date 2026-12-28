# Code story — worfy-polish 539: Close и New Orchestrator Session не обрывают работу молча

Kind: pr · Epic: worfy-polish · Ticket: 539 · PR: - · Language: ru

## 1. Что было не так

Close и New Orchestrator Session смотрели только на state `busy`. Агенты Wave живут в фоне, когда Orchestrator уже `idle`: одно нажатие завершало их без вопроса. Рядом стояли ошибки того же места: Resume сразу после Close, `/clear` и закрытый Orchestrator.

- Требование: [Что делаем](../issues/539-close-never-ends-work-silently.md#что-делаем)

## 2. Одно правило для трёх кнопок

Code: `src/main/agent/resume.ts:79-83` · key lines: 80, 82

```ts
export function closeRefusal(session: Pick<Session, 'turnWorks' | 'backgroundTasks'>, what: string, endTasks = 0): string | null {
  if (session.turnWorks) return 'The Session is in a turn: Interrupt it before closing'
  const count = session.backgroundTasks().length
  return count > endTasks ? tasksWouldEnd(count, what) : null
}
```

- Что делает: отвечает, почему действие человека, которое заканчивает процесс Session, сейчас не идёт. Работающий ход — всегда отказ. Живые задачи — отказ с их числом, пока их больше, чем человек согласился завершить.
- Почему здесь: ticket требует одного правила на пункты 1–3 и называет `resume.ts` среди файлов. Предлагать только отказ ticket запрещает: зависшую задачу надо уметь закрыть.
- Без него: New Orchestrator Session завершала агентов идущей Wave по первому нажатию, Close — фоновые задачи без слова.
- Требование: [Что делаем, пункты 1–3](../issues/539-close-never-ends-work-silently.md#что-делаем)
- Риски и пробелы test-ов: `endTasks` — число, а не согласие вообще: одна задача закончилась и одна началась — число то же, и вопрос не повторится. `test/contract/session-close.test.ts` проверяет все три места.

## 3. Ход работает рядом с чужим вопросом

Code: `src/main/agent/session.ts:1884-1886` · key lines: 1885

```ts
  get turnWorks(): boolean {
    return this.watchedState() === 'busy'
  }
```

- Что делает: говорит «ход работает» и тогда, когда state — `needs_permission`, но ждёт ответа фоновый Subagent, а не сам ход.
- Почему здесь: ticket просит спрашивать признак хода, а не state. `watchedState` уже отличал такой вопрос для других проверок этого файла.
- Без него: Close обрывал работающий ход: по state казалось, что он ждёт человека.
- Требование: [Что делаем, пункт 2](../issues/539-close-never-ends-work-silently.md#что-делаем)
- Риски и пробелы test-ов: когда не ясно, чей это вопрос, решает `turnWaits` — здесь оно не менялось. Ход, который сам ждёт ответа, Close заканчивает, как раньше.

## 4. Новый процесс ждёт выхода прежнего

Code: `src/main/agent/session/registry.ts:180-183` · key lines: 181, 182

```ts
  private oldExit(id: string | undefined): Promise<void> | undefined {
    const before = id === undefined ? [] : this.leavingNow().filter((session) => session.id === id || session.sdkId === id)
    return before.length === 0 ? undefined : Promise.all(before.map((session) => session.exited())).then(() => undefined)
  }
```

- Что делает: находит закрытые Session того же разговора, процесс которых ещё жив, и отдаёт ожидание их выхода. `start` берёт его, когда вызывающий не передал своё.
- Почему здесь: через `SessionRegistry.start` проходят все: Session Node, Orchestrator, Schedules, `agent.start`. ADR-0064 требует, чтобы два процесса не писали один transcript.
- Без него: сообщение сразу после Close получало «Still running in terminal» у Claude Code, а у Codex два процесса шли рядом.
- Требование: [Что делаем, пункт 4](../issues/539-close-never-ends-work-silently.md#что-делаем)
- Риски и пробелы test-ов: предел ожидания — тот же, что у закрытия процесса; своего здесь нет. Test-ы идут на поддельных процессах с выходом через 400 мс, не на настоящих агентах.

## 5. Свой уходящий процесс — не терминал

Code: `src/main/agent/node-sessions.ts:759-764` · key lines: 760, 762, 763

```ts
  private async outsideWorfy(read: () => Promise<KnownSessions>): Promise<{ known: KnownSessions; live: KnownSessions['live'] }> {
    const before = this.deps.registry.leavingPids()
    const known = await read()
    const own = new Set([...before, ...this.deps.registry.leavingPids()])
    return { known, live: known.live.filter((each) => !own.has(each.pid)) }
  }
```

- Что делает: убирает из списка живых процессов те, что принадлежат закрытым Session самого worfy.
- Почему здесь: `node-sessions.ts` назван в ticket-е. Pid берётся и до чтения, и после: процесс может закрыться, пока читается папка.
- Без него: Resume отказывал со словами о терминале, которого нет.
- Требование: [Что делаем, пункт 4](../issues/539-close-never-ends-work-silently.md#что-делаем)
- Риски и пробелы test-ов: процесс настоящего терминала отказывает как прежде — это проверяет тот же test-файл.

## 6. Binding пишется там, где идёт Wave

Code: `src/main/actions/sent-waves.ts:124-131` · key lines: 126, 129

```ts
  private begun(sessionId: string, sdkSessionId: string): void {
    for (const wave of this.waves.values()) {
      if (wave.before === null || wave.began === null || this.deps.session(wave.projectId)?.id !== sessionId) continue
      const { began } = wave
      wave.began = null
      began(sdkSessionId)
    }
  }
```

- Что делает: на первом `init` после текста Wave сообщает launcher-у разговор, в котором начался её ход; тот пишет Binding.
- Почему здесь: Wave из очереди может ждать за `/clear`. Модуль уже следит за текстом Wave в очереди и в ходе.
- Без него: Binding получал прежний разговор, а новый оставался без Epic.
- Требование: [Что делаем, пункт 7](../issues/539-close-never-ends-work-silently.md#что-делаем)
- Риски и пробелы test-ов: если worfy перезапустят, пока Wave ждёт в очереди, launch Binding не появится. Autopilot и Wave, ушедшая сразу, пишут Binding как раньше.

## 7. Журнал остаётся у прежнего разговора

Code: `src/main/agent/session-states.ts:270-278` · key lines: 272, 274, 275, 277

```ts
  private begins(to: string, from: string, kept: Kept | undefined, at: number): void {
    const open = kept?.open ?? new Map<string, { toolUseId: string | null; ask: 'permission' | 'question' }>()
    for (const [requestId, { toolUseId, ask }] of open) this.write(from, { at, kind: 'wait', phase: 'end', requestId, toolUseId, ask })
    if (kept?.status != null) this.write(from, { at, kind: 'status', status: null })
    if (kept !== undefined && kept.state !== null) this.write(from, { at, kind: 'state', state: 'closed' })
    this.kept.set(to, { open: new Map(), state: kept?.state ?? null, status: null, after: [from, ...(kept?.after ?? [])], left: new Set(open.keys()), totalUsd: kept?.totalUsd })
    // The turn that began the conversation runs on in it, with no change of state to say so.
    if (kept !== undefined && kept.state !== null) this.write(to, { at, kind: 'state', state: kept.state })
  }
```

- Что делает: заканчивает прежний разговор в его файле и начинает новый с текущего state; итог стоимости идёт дальше.
- Почему здесь: процесс после `/clear` тот же, поэтому его итог общий, а строки — нет. `session-states.ts` назван в ticket-е.
- Без него: файл переезжал к новому id, и у прежнего разговора не оставалось ни state, ни ожиданий.
- Требование: [Что делаем, пункт 5](../issues/539-close-never-ends-work-silently.md#что-делаем)
- Риски и пробелы test-ов: временный id `pending-…` по-прежнему отдаёт свои строки: разговора под ним не было.

## 8. Сообщение закрытой Session сначала открывает её

Code: `src/renderer/session/SessionView.tsx:340-345` · key lines: 342, 343

```tsx
  const startClosed = async (): Promise<{ sessionId: string } | { error: string }> => {
    const channel = orchestrator === undefined ? 'sessions.start' : 'orchestrator.open'
    const result = await (orchestrator === undefined ? invoke('sessions.start', { projectId, nodeId }) : invoke('orchestrator.open', { projectId }))
    if (!result.ok) return { error: readableReason(failureReason(channel, result.error)) }
    return result.value.sessionId === null ? { error: 'The Session is not running' } : { sessionId: result.value.sessionId }
  }
```

- Что делает: открывает Orchestrator или Session Node и отдаёт id, на который уйдёт сообщение.
- Почему здесь: Node на Canvas уже делал так; Session view отправляла на закрытый id. Живой Session сообщение уходит сразу, без этого шага.
- Без него: после «Stop Sessions and change» Orchestrator не принимал сообщений.
- Требование: [Что делаем, пункт 6](../issues/539-close-never-ends-work-silently.md#что-делаем)
- Риски и пробелы test-ов: файл, брошенный в поле закрытого Orchestrator-а, всё ещё не прикладывается.

## 9. Что сознательно не меняли

Autopilot, Schedules, Remove project, смена аккаунта и выход из worfy закрывают Session сами и правила не спрашивают. Picker «Plan only» после одобренного плана не тронут: поведение настоящего агента здесь не записано.

## 10. Как проверено

- Семь test-файлов на коде без исправления: 23 красных test-а; с исправлением все зелёные.
- 12 мутантов правил, все красные.
- Настоящие Claude Code и Codex, Electron и e2e не запускались.

## Проверить себя

1. Почему второй ответ несёт число задач, а не «да»?
   - Ответ: задача могла начаться после вопроса; тогда живых больше, чем человек согласился завершить, и worfy спрашивает снова.
   - Строки: `src/main/agent/resume.ts:79-83`
2. Почему ожидание старого процесса стоит в registry, а не в Session Node?
   - Ответ: разговор может открыть и Orchestrator, и Schedule, и Session Node, а закрыть — кто угодно; через `start` проходят все.
   - Строки: `src/main/agent/session/registry.ts:180-183`
3. Почему Binding Wave не пишется в момент постановки в очередь?
   - Ответ: перед ней может уйти `/clear`, и ход пойдёт в другом разговоре.
   - Строки: `src/main/actions/sent-waves.ts:124-131`
