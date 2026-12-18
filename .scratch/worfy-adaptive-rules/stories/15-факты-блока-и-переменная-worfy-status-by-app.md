# Code story — worfy-adaptive-rules 15: Приложение даёт факты блока статуса и ставит `WORFY_STATUS_BY_APP=1` только запуску Orchestrator-а

Kind: pr · Epic: worfy-adaptive-rules · Ticket: 15 · PR: - · Language: ru

## 1. Что было не так

После Ticket-а 14 hub Orchestrator-ов умел строить блок статуса сам, если ему дали `statusByApp` и `statusFacts`, но в
приложении их никто не давал: блок по-прежнему писала модель. И Harness не знал, что в приложении блок строит worfy:
нужна переменная окружения, по которой Ticket 16 снимет требование блока. Критик (возражение 2) показал, что
переменная в `guardVariables` досталась бы каждой Session, а блок приложение строит только Orchestrator-у.

- Требование: [Что происходит](../issues/15-факты-блока-и-переменная-worfy-status-by-app.md#что-происходит)

## 2. Переменная — только у процессов Orchestrator-а

Code: `src/main/agent/session.ts:1163-1172` · key lines: 1170, 1171

```ts
  /**
   * The approval policy and the environment a process of this Session starts with: approvalStart's, and for the
   * Orchestrator's Session STATUS_BY_APP_VARIABLE beside the run's variables. The policy judges in the run's own
   * environment (approvalStart); the variable only tells the Harness who builds the status block.
   */
  private startEnvironment(): Pick<SessionStart, 'approval' | 'environment'> {
    const start = this.approvalStart()
    if (this.launch.orchestrator !== true) return start
    return { ...start, environment: { ...start.environment, [STATUS_BY_APP_VARIABLE]: '1' } }
  }
```

- Что делает: каждый старт процесса Session-а с `launch.orchestrator === true` получает `WORFY_STATUS_BY_APP=1` в
  `SessionStart.environment` — attended и unattended, на Claude Code и Codex; у прогона Autopilot — рядом с его
  `TMPDIR` и git-окружением. Любая другая Session — как раньше.
- Почему здесь: Ticket называет `src/main/agent/session.ts` и `approvalStart` в «Где в коде»; решение Orchestrator-а
  2026-12-18 по возражению 2 критика — переменная только на запуске Orchestrator-а, не в `guardVariables`.
- Без него: Harness не отличит Orchestrator worfy, для которого блок строит приложение, от прочих Session-ов.
- Требование: [Что делаем](../issues/15-факты-блока-и-переменная-worfy-status-by-app.md#что-делаем)
- Риски и пробелы test-ов: на Codex непустое `environment` включает закрепление переменных в shell-е команд
  (`codexPinned`), теперь и у attended Orchestrator-а; test-а на конфиг закрепления у attended Orchestrator-а нет.

## 3. Факты блока в main

Code: `src/main/agent/app-orchestrators.ts:155-171` · key lines: 156, 157, 162, 165, 167

```ts
export function projectStatusFacts(input: StatusFactsInput): ProjectStatusFacts {
  const epic = epicInPlay(input)
  const request = input.requests[0]
  const owner =
    epic === null
      ? undefined
      : (input.snapshot?.tickets ?? [])
          .filter((ticket) => ticket.epic === epic && whoWaits({ kind: ticket.kind, blocked: ticket.blocked !== null, waits: ticket.waits }) === 'owner')
          .sort((a, b) => a.num - b.num)[0]
  return {
    epicLine: epic === null ? null : epicLine(epic, input.snapshot),
    ticketStage: null,
    ask: request === undefined ? null : requestText(request),
    ownerTicket: owner === undefined ? null : ticketNumber(owner.num),
    next: null,
  }
}
```

- Что делает: из снимка Stage-й, Epic-а Wave и открытых запросов Session-а собирает факты: строку Epic-а, самый старый
  открытый вопрос или запрос permission, первый Ticket Epic-а, который ждёт владельца (то же правило `whoWaits`, что у
  Needs you). `next` всегда `null`.
- Почему здесь: Ticket называет `app-orchestrators.ts` («даёт hub-у `statusByApp: true` и `statusFacts(projectId)`»).
  Почему Next нет: в снимке Stage-й нет `Blocked by:` и плана Wave, а Ticket 14 требует строку `Next` только при
  известном шаге.
- Без него: hub строил бы блок без Epic-а и вопросов — `no epic in play` и `nothing` всегда.
- Требование: [Что делаем](../issues/15-факты-блока-и-переменная-worfy-status-by-app.md#что-делаем)
- Риски и пробелы test-ов: `ownerTicket` — только номер, заголовков в снимке нет. Epic без прогона — единственный Epic с
  Ticket-ами в работе; Epic текущей ветки не читается.

## 4. Откуда факты в приложении

Code: `src/main/agent/app-orchestrators.ts:227-235` · key lines: 229, 232, 234

```ts
      // worfy builds the status block (worfy-adaptive-rules ticket 15); an Orchestrator's launch carries
      // WORFY_STATUS_BY_APP (session.ts), so the Harness does not ask the model for it.
      statusByApp: true,
      statusFacts: (projectId) =>
        projectStatusFacts({
          snapshot: stages?.current(projectStore().get(projectId).path) ?? null,
          waveEpic: runningEpic(projectId),
          requests: shared?.liveSession(projectId)?.openRequests() ?? [],
        }),
```

- Что делает: включает построение блока в hub-е приложения; снимок Stage-й берёт из `stageHub.current` для корня
  Project-а, Epic — у Autopilot, запросы — у живой Session-и Orchestrator-а.
- Почему здесь: Ticket называет создание hub-а (`new AppOrchestrators`) в «Где в коде». `current()` читает снимок без
  запуска вычисления, как живое состояние Project-ов (`src/main/claude-home/pulse.ts`).
- Без него: в приложении блок оставался бы блоком модели.
- Требование: [Что делаем](../issues/15-факты-блока-и-переменная-worfy-status-by-app.md#что-делаем)
- Риски и пробелы test-ов: снимок есть, только пока Project считает окно; без окна строка Stage — `no epic in play` или
  только имя Epic-а Wave. В test-е `stageHub` подменён.

## 5. Смена Stage без события Session-а

Code: `src/main/agent/app-orchestrators.ts:552-563` · key lines: 554, 558

```ts
/** The status block reads `hub`'s Stages, and every open Orchestrator's block is built again when they change. */
function followStages(hub: Pick<StageHub, 'current' | 'onChange'>): void {
  stages = hub
  hub.onChange(() => {
    if (shared === null) return
    try {
      for (const project of projectStore().list()) shared.statusChanged(project.id)
    } catch (error) {
      console.warn('[orchestrator] the status blocks could not be built after a change of the Stages', error)
    }
  })
}
```

- Что делает: при любой смене снимков Stage-й просит каждый Project-а hub построить блок заново.
  `startOrchestrators()` подключает `stageHub` динамическим `import()`.
- Почему здесь: критерий 2 Ticket-а; `ipc/pipeline.ts` — модуль IPC-обработчиков, его грузят так же, как `ipc/autopilot`.
- Без него: строка Stage обновлялась бы только с очередным событием Session-а, после ответа модели.
- Требование: [Готово, когда](../issues/15-факты-блока-и-переменная-worfy-status-by-app.md#готово-когда)
- Риски и пробелы test-ов: блок строится для каждого Project-а при каждой смене любого снимка.

## 6. Публичный метод hub-а

Code: `src/main/agent/orchestrator.ts:729-736` · key lines: 732, 734, 735

```ts
  statusChanged(projectId: string): void {
    if (this.deps.statusByApp !== true) return
    const entry = this.entries.get(projectId)
    const run = entry?.run
    if (entry === undefined || run === null || run === undefined || !run.current || !this.views.has(entry.nodeId)) return
    const block = this.builtStatus(entry, run)
    if (block !== null) this.setView(entry, { ...this.current(entry), statusBlock: block })
  }
```

- Что делает: открытый Orchestrator строит блок заново из фактов Project-а и состояния своей Session-и, без события
  Session-а. Без `statusByApp`, без открытого Orchestrator-а или для старого хода — ничего.
- Почему здесь: reviewer Ticket-а 14 отметил, что для критерия 2 hub-у нужен публичный метод, а `orchestrator.ts` нет
  в «Где в коде» Ticket-а 15 — причина записана в «Итог».
- Без него: приложению нечем обновить блок между событиями Session-а.
- Требование: [Готово, когда](../issues/15-факты-блока-и-переменная-worfy-status-by-app.md#готово-когда)
- Риски и пробелы test-ов: `setView` не публикует неизменный вид, поэтому лишние вызовы не шлют окнам ничего.

## 7. Вопрос открылся или закрылся — блок заново

Code: `src/main/agent/orchestrator.ts:236-251` · key lines: 247, 248, 249, 250

```ts
/**
 * The events after which a built status block is built again: the Session's tasks, turns and answers, and its questions
 * and permission requests as they open and close (Waiting names the open one, worfy-adaptive-rules ticket 15).
 */
const STATUS_EVENTS: ReadonlySet<AgentEvent['type']> = new Set([
  'init',
  'state',
  'subagent',
  'background_tasks',
  'result',
  'text',
  'permission_request',
  'question_request',
  'permission_resolved',
  'question_resolved',
])
```

- Что делает: открытие и закрытие каждого запроса перестраивает блок, а не только смена state Session-а.
- Почему здесь: в Ticket-е не записано; правка этого PR — при двух открытых запросах закрытие первого не меняет state
  (`needs_permission` остаётся), и Waiting показывал бы закрытый вопрос.
- Без него: Waiting мог бы назвать вопрос, на который уже ответили.
- Требование: [Что делаем](../issues/15-факты-блока-и-переменная-worfy-status-by-app.md#что-делаем)
- Риски и пробелы test-ов: случай двух открытых запросов test-ом не закреплён; один вопрос проверен.

## 8. Что сознательно не меняли

`guardVariables` (`src/main/vendors/session.ts`) и правила Harness-а не менялись: модель ещё пишет блок, приложение
его не читает; требование снимет Ticket 16. Разбор блока модели (`status-block.ts`) остался для Session-ов вне
приложения и старых transcript-ов.

## 9. Как проверено

`test/contract/status-by-app-env.test.ts` (5 test-ов) и новый `describe` в `test/contract/app-orchestrators.test.ts`
(2 test-а) — exit 0. Test-ы, сравнивавшие окружение Orchestrator-а целиком, ждут в нём и переменную
(`auto-approve-claude`, `autopilot-background`, `autopilot-wait`, `orchestrator-wave-epic`). Все test-ы, импортирующие
`session.ts`, `orchestrator.ts`, `app-orchestrators.ts`, и названные в брифе — 111 файлов, 2563 test-а, exit 0.
Мутанты, все красные (exit 1): переменная в `guardVariables` вместо старта Orchestrator-а; переменная убрана; `onChange`
не вызывает `statusChanged`; открытые запросы не передаются в факты. `pnpm typecheck`, `pnpm lint` — exit 0.

## Проверить себя

1. Почему переменная не в `guardVariables`, хотя туда уже кладутся переменные Harness-а?
   Ответ: `guardVariables` получает каждая Session, а блок приложение строит только Orchestrator-у; обычная Session и
   запуск по расписанию остались бы без блока совсем.
   Строки: `src/main/agent/session.ts:1170`
2. Что увидит Node, если Stage Ticket-а сменилась, а модель молчит?
   Ответ: новую строку Stage: `onChange` вызывает `statusChanged`, который строит блок заново без события Session-а.
   Строки: `src/main/agent/app-orchestrators.ts:558`, `src/main/agent/orchestrator.ts:734`
3. Почему у Orchestrator-а нет строки `Next`?
   Ответ: факты не знают следующего шага — `next` всегда `null`, а построитель без него строку не пишет.
   Строки: `src/main/agent/app-orchestrators.ts:169`
