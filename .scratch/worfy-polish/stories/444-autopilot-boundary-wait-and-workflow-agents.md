# Code story — worfy-polish 444: Autopilot: ожидание на границе не останавливает очередь и не теряет Ticket, агенты workflow-скрипта видны при выходе

Kind: pr · Epic: worfy-polish · Ticket: 444 · PR: - · Language: ru

## 1. Что было не так

Run часами ждал budget или Start window и потом посылал Wave, решённую до ожидания. Если её последний Ticket за это время
закрыли, вся очередь Epic-ов вставала с `send-failed`. Если Run остановился, пока ждало продолжение Ticket-а, этот Ticket
терялся. После crash-а Run считался оборванным с последней строки журнала, хотя в ожидании строк нет часами. Агентов
workflow-скрипта не видели ни выход, ни старт worfy.

- Требование: [Что происходит и что делаем](../issues/444-autopilot-boundary-wait-and-workflow-agents.md#что-происходит-и-что-делаем)

## 2. После ожидания решает cycle, а не прежнее решение

Code: `src/main/autopilot/run.ts:3891-3893` · key lines: 3891, 3893

```ts
    await this.applyEdits(run)
    // The wait a continued Run went on with ends as the start of a run (worfy-continuity ticket 06).
    await this.readAndFeed(run, 'after-wait', (tickets) => ({ type: restored ? 'start' : 'wait-over', tickets, resume: run.resume }))
```

- Что делает: применяет отложенные правки очереди, читает workflow заново и отдаёт Ticket-ы в cycle событием `wait-over`. Режим `after-wait`: Stop или Force stop, нажатый в этот момент, решает раньше прочитанного, даже если workflow не читается.
- Почему здесь: `run.ts` назван в ticket-е. Так уже делал Run, продолженный после рестарта, событием `start`.
- Без него: Run сразу посылал бы Wave, получал «No ready wave» и останавливал всю очередь.
- Требование: [Что происходит и что делаем](../issues/444-autopilot-boundary-wait-and-workflow-agents.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: между этим чтением и отправкой Ticket ещё могут закрыть, тогда остаётся `send-failed`. Окно — секунды, а не часы.

## 3. Нечего отправлять — Epic закончен

Code: `src/shared/autopilot/cycle.ts:512-518` · key lines: 516, 517

```ts
    case 'wait-over': {
      if (state.phase !== 'sending') return stay(state)
      const next = nextWave(state, event.tickets, event.resume)
      // None of the Tickets to continue is left to send: what goes now is a Wave as any other, and no stop names them.
      const asked = state.asked?.kind === 'continue' && !event.resume.some((num) => next.includes(num)) ? unask(state) : state
      return next.length === 0 ? nothingReady(asked, event.tickets) : { state: asked, effects: [{ kind: 'send-wave' }] }
    }
```

- Что делает: если отправлять нечего, даёт ту же остановку, что в конце Wave. По ней очередь переходит к следующему Epic-у. Если закрыли сам Ticket, который продолжали, следующая Wave уже не продолжение.
- Почему здесь: `cycle.ts` назван в ticket-е. Конец Wave решает `nothingReady`, ожидание теперь идёт через неё же.
- Без него: Epic-и B и C не начинались бы.
- Требование: [Что происходит и что делаем](../issues/444-autopilot-boundary-wait-and-workflow-agents.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: Wave, чьё продолжение не понадобилось, не получает `wave-finished`, как и прежние Wave с продолжением.

## 4. Ticket, чьё продолжение ждёт, остаётся за Run-ом

Code: `src/main/autopilot/run.ts:930-933` · key lines: 932

```ts
function waitingContinuation(run: Run): readonly number[] {
  const asked = run.cycle.asked
  return asked?.kind === 'continue' && asked.continuation.cause === 'wave-unfinished' ? (run.continuation?.tickets ?? []) : []
}
```

- Что делает: называет Ticket-ы, которые Wave оставила в `claimed` и чьё продолжение ещё не ушло. Их пишут `run-stopped` и `run-suspended`.
- Почему здесь: `run.ts` назван в ticket-е. Правило общее с Ticket-ами оборванной Wave (ticket 323), `cutOffWave` отвечает за оба случая. Номер оборванной Wave (`firstWave`) сбрасывается с каждым новым Epic-ом: Wave там считаются снова с 1.
- Без него: следующий Run не брал бы такой Ticket, а зависимые от него стояли бы.
- Требование: [Что происходит и что делаем](../issues/444-autopilot-boundary-wait-and-workflow-agents.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: после `main-red` Ticket по-прежнему не называется: там продолжение не ушло из-за красного main, и это не менялось.

## 5. То же правило при чтении журнала

Code: `src/shared/autopilot/checkpoint.ts:224-227` · key lines: 226

```ts
      case 'ticket-continued':
        rung(event.epic, event.ticket).continued += 1
        if (event.cause === 'wave-unfinished') noWaveSince = true
        break
```

- Что делает: помечает, что с этой строки до следующей `wave-started` Ticket-ами Wave никто не занят. Тогда `run-stopped` с любой причиной отдаёт их следующему Run-у.
- Почему здесь: `checkpoint.ts` назван в ticket-е. Список переживает рестарт только через журнал.
- Без него: после мягкого Stop и рестарта worfy Ticket терялся бы, хотя журнал его называет.
- Требование: [Что происходит и что делаем](../issues/444-autopilot-boundary-wait-and-workflow-agents.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: старая сборка worfy прочитает такой журнал по прежнему правилу.

## 6. Отметка «Run жив»

Code: `src/main/autopilot/run.ts:4918-4924` · key lines: 4920

```ts
  private markAlive(run: Run): void {
    if (run.aliveTimer !== null || run.cycle.phase === 'stopped' || run.cycle.suspended === true) return
    run.aliveTimer = setInterval(() => {
      run.journal?.alive?.().catch((error: unknown) => console.warn(`[autopilot] ${run.projectId}: could not mark the run alive`, error))
    }, this.deps.aliveEveryMs ?? ALIVE_EVERY_MS)
    run.aliveTimer.unref()
  }
```

- Что делает: раз в 5 минут пишет текущее время в `<run>.alive` рядом с журналом. Файл исчезает вместе с `run-stopped`.
- Почему здесь: ticket просит редкую отметку в папке данных, не строку журнала. Таймер включает первая строка журнала, а гасит общий `stopTimers`.
- Без него: Run, убитый на третьем часу ожидания, не продолжался бы сам и называл время трёхчасовой давности.
- Требование: [Что происходит и что делаем](../issues/444-autopilot-boundary-wait-and-workflow-agents.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: crash в первые 5 минут после долгого сна датируется временем до сна. Настоящий сон и настоящий crash не проверялись.

## 7. Время обрыва — более позднее из двух

Code: `src/shared/autopilot/checkpoint.ts:295-297` · key lines: 296

```ts
  const aliveAt = options.aliveAt ?? null
  const seenAt = aliveAt !== null && Date.parse(aliveAt) > Date.parse(last.at) ? aliveAt : last.at
  const cutOff: RunCheckpoint['cutOff'] = stopped === null ? (suspended ?? { after: 'crash', at: seenAt }) : null
```

- Что делает: после crash-а берёт более позднее из последней строки и отметки. У `run-suspended` время своё.
- Почему здесь: место названо в ticket-е. Правило часа получает другое время, но само не меняется.
- Без него: отметка писалась бы, но её никто не читал бы.
- Требование: [Что происходит и что делаем](../issues/444-autopilot-boundary-wait-and-workflow-agents.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: пустой или битый файл отметки ничего не значит, тогда решает последняя строка, как раньше.

## 8. Один список Subagent-ов на всех

Code: `src/main/claude-home/subagents.ts:75-87` · key lines: 85

```ts
export async function subagentTranscripts(sessionTranscript: string, names: (dir: string) => Promise<string[]>): Promise<SubagentTranscript[]> {
  const folder = join(dirname(sessionTranscript), transcriptSessionId(sessionTranscript), 'subagents')
  const found: SubagentTranscript[] = []
  const list = async (dir: string, run: string | null): Promise<void> => {
    for (const name of (await names(dir)).sort()) {
      const agentId = /^agent-(.+)\.jsonl$/u.exec(name)?.[1]
      if (agentId !== undefined) found.push({ agentId, file: join(dir, name), run })
    }
  }
  await list(folder, null)
  for (const runId of await workflowRuns(folder, names)) await list(join(folder, WORKFLOWS, runId), join(folder, WORKFLOWS, runId))
  return found
}
```

- Что делает: перечисляет transcript-ы из `subagents/` и из папок запусков workflow-скриптов. Им пользуются выход, продолжение Run-а и проверка Session после рестарта.
- Почему здесь: ticket просит один общий способ с этим файлом.
- Без него: worfy закрывалась бы посреди `git push` такого агента, а Ticket потом продолжался бы без метки unknown side effects.
- Требование: [Что происходит и что делаем](../issues/444-autopilot-boundary-wait-and-workflow-agents.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: проверено на файлах test-а, не на настоящем запуске инструмента `Workflow`.

## 9. Закончивший агент скрипта не считается оборванным

Code: `src/main/claude-home/subagents.ts:95-103` · key lines: 99, 101

```ts
export function endedInWorkflow(lines: (path: string) => Promise<string[] | null>): (subagent: SubagentTranscript) => Promise<boolean> {
  const runs = new Map<string, Map<string, WorkflowAgent>>()
  return async ({ agentId, run }) => {
    if (run === null) return false
    const agents = runs.get(run) ?? readWorkflowJournal((await lines(join(run, 'journal.jsonl')).catch(() => null)) ?? [])
    runs.set(run, agents)
    return (agents.get(agentId)?.end ?? null) !== null
  }
}
```

- Что делает: спрашивает `journal.jsonl` запуска, закончил ли агент работу. Таких пропускают проверка Session после рестарта и выход.
- Почему здесь: по ADR-0035 агент скрипта кончает вызовом `StructuredOutput`, а не `end_turn`, поэтому его transcript выглядит оборванным. Место рядом со списком, правило одно на обоих.
- Без него: после рестарта Session услышала бы, что оборваны и давно закончившие агенты, а выход раз в секунду читал бы сотни их transcript-ов целиком.
- Требование: [Что происходит и что делаем](../issues/444-autopilot-boundary-wait-and-workflow-agents.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: без журнала запуска закончивший агент может попасть в список оборванных. Это лишнее слово, а не повторный вызов.

## 10. Что сознательно не меняли

- Правило часа (ADR-0108) и правило graceful Stop для Wave в работе (ADR-0051).
- `main-red`: Run останавливается, и застрявший Ticket ждёт зелёного main.
- Текст продолжения: если из двух застрявших Ticket-ов один закрыли в ожидании, строка для Orchestrator-а по-прежнему называет оба.

## 11. Как проверено

- Test-ы пунктов 1, 2 и 4 были красными до исправления. Пункт 3 проверен mutant-ами: без отметки его test-ы красные.
- Изменённые test-файлы с `--repeats 9`, test-файлы затронутых модулей, `pnpm typecheck`, `eslint` изменённых файлов: exit 0.
- 23 mutant-а, все красные. Пять сначала выжили: для них добавлены test-ы. Ещё один показал лишнюю строку кода, её убрали.
- После review: ещё 15 mutant-ов на доработку, все красные. Один сначала выжил, test усилен.
- gate fast не запускался: brief его запрещает. Полный run делает CI.
- Настоящий сон, настоящий crash, e2e и окно приложения не проверялись.

## Проверить себя

### 1. Run ждал Start window ради последнего Ticket-а Epic-а A, и его закрыли. Почему теперь начинается B?
Ответ: cycle решает по свежему чтению. Отправлять нечего, поэтому выходит обычная остановка конца Epic-а, а по ней очередь идёт дальше.
Строки: `src/shared/autopilot/cycle.ts:512-518`

### 2. Mac уснул в 22:00 с живым Run-ом и разрядился. Утром worfy стартует. Продолжится ли Run сам?
Ответ: нет. Во сне таймер не срабатывает, отметка осталась до 22:00, и прошло больше часа.
Строки: `src/main/autopilot/run.ts:4918-4924`

### 3. Почему для Ticket-ов с причиной `no-progress` правило не действует?
Ответ: они открыты, а не `claimed`. Любой следующий Run возьмёт их как ready.
Строки: `src/main/autopilot/run.ts:930-933`
