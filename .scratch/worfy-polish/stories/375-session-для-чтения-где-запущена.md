# Code story — worfy-polish 375: Окно Session только для чтения верно говорит, где она запущена и работает ли

Kind: pr · Epic: worfy-polish · Ticket: 375 · PR: - · Language: ru

## 1. Что было не так

Разговор Orchestrator-а и Session Claude desktop, открытые из «In transcripts», назывались «started in terminal». Session worfy, продолженная в terminal, показывала `busy` и «Not running — Resume to continue».

- Требование: [Что происходит](../issues/375-session-для-чтения-где-запущена.md#что-происходит)

## 2. Одно правило места запуска

Code: `src/renderer/session/session-source.ts:47-52` · key lines: 48, 50, 51

```ts
export function sessionSource(session: Pick<HistorySession, 'sessionId' | 'entrypoint' | 'vendor' | 'origin'>, known: KnownSessions): SessionRow['source'] {
  if (known.worfy.has(session.sessionId)) return 'worfy'
  if (isCodexSession(session)) return session.origin === 'worfy' ? 'worfy' : 'terminal'
  if (session.entrypoint !== undefined && session.entrypoint !== 'sdk-ts') return externalSource(session.entrypoint)
  return known.external.get(session.sessionId) ?? known.live.get(session.sessionId) ?? (session.entrypoint === 'sdk-ts' ? 'worfy' : 'terminal')
}
```

- Что делает: говорит «worfy», «desktop» или «terminal» по Node-ам, работающим Session-ам и `entrypoint` transcript-а.
- Почему здесь: ticket требует правило `historySource` из `HistoryPopover.tsx`, одно на оба места; оно вынесено в общий файл, и его вызывают History и окно только для чтения.
- Без него: окно называло бы разговор Orchestrator-а и Session Claude desktop без Node «started in terminal».
- Требование: [Что делаем](../issues/375-session-для-чтения-где-запущена.md#что-делаем)
- Риски и пробелы test-ов: `sdk-ts` говорит только, кто начал разговор, поэтому место берётся у read-only Node, затем у живого процесса. Законченная `sdk-ts` без Node считается Session worfy, хотя её могла написать и другая программа на Agent SDK: так было и в History.

## 3. Что говорит строка и что предлагает

Code: `src/renderer/session/read-only-line.ts:49-59` · key lines: 53, 54, 55, 56

```ts
export function readOnlyLine({ subagent, source, orchestrator, running, elsewhere, resumable }: ReadOnlyLineInput): ReadOnlyLine {
  if (subagent) return { text: 'Read-only: Subagent transcript', action: null }
  if (source === null) return { text: 'Read-only', action: null }
  if (source === 'worfy') {
    if (running) return { text: 'Running in worfy', action: 'open' }
    if (elsewhere !== null) return { text: RESUME_LABELS[elsewhere === 'desktop' ? 'desktop' : 'running'], action: null }
    if (orchestrator) return { text: "The Orchestrator's conversation", action: 'open' }
    if (resumable) return { text: 'Not running — Resume to continue', action: 'resume' }
  }
  return { text: `Read-only: started in ${STARTED_IN[source]}`, action: null }
}
```

- Что делает: для Session worfy по порядку: работает в worfy — Open; работает вне worfy — где именно, без кнопки; разговор Orchestrator-а — Open; иначе Resume.
- Почему здесь: функция уже решала текст и кнопку этого окна (ticket 75); слова «Still running in …» — те же, которыми main отказывает в Resume.
- Без него: Session, продолженная в terminal, говорила бы «Not running» рядом с chip `busy`.
- Требование: [Что делаем](../issues/375-session-для-чтения-где-запущена.md#что-делаем)
- Риски и пробелы test-ов: сразу после Close процесс worfy ещё жив, и строка коротко говорит «Still running in terminal»; main в это время Resume тоже не даст.

## 4. Кто ведёт Session сейчас

Code: `src/renderer/session/ExternalSessionPanel.tsx:153-162` · key lines: 154, 159, 160, 162

```tsx
  // The Session Node main runs it on may not name it yet: its id comes a little after the start.
  const runView = Object.values(useSessionNodeViews()).find((view) => view.projectId === projectId && isRunning(view) && (view.sessionId === sessionId || view.sdkSessionId === sessionId))
  // The Orchestrator's Node when this Session is its current conversation (ticket 375).
  const orchestratorNode = nodes?.find((node) => node.kind === ORCHESTRATOR_KIND)
  const orchestratorView = useOrchestratorView(orchestratorNode?.id ?? nodeId)
  const orchestratorRuns = orchestratorNode !== undefined && orchestratorView !== undefined && orchestratorView.state !== 'closed'
  const isOrchestrator = orchestratorNode?.data.sessionId === sessionId || (orchestratorRuns && orchestratorView.sessionId === sessionId)
  const inWorfy = runView !== undefined || (own !== undefined && ownRuns) || (isOrchestrator && orchestratorRuns)
  /** Where Open leads. */
  const liveNodeId = runView?.nodeId ?? (isOrchestrator ? orchestratorNode?.id : own?.id)
```

- Что делает: находит Node, на котором worfy ведёт этот разговор: по view от main, по Node Orchestrator-а или по Node самой Session.
- Почему здесь: в Command palette у найденного разговора нет Node, поэтому по `nodeId` окна Orchestrator не найти. Файл назван в «Где в коде».
- Без него: собственный процесс worfy из registry считался бы процессом вне worfy, а Open не знал бы, куда вести.
- Требование: [Что делаем](../issues/375-session-для-чтения-где-запущена.md#что-делаем)
- Риски и пробелы test-ов: всё проверено на поддельном bridge: настоящий registry и настоящий Resume прежнего разговора Orchestrator-а не запускались.

## 5. Что сознательно не меняли

- Session, начатая в terminal и ещё живая, по-прежнему говорит «Read-only: started in terminal»: это верно, Resume у неё в этом окне не было.

## 6. Как проверено

- `node scripts/vitest-electron.mjs test/unit/session-read-only-resume.test.tsx test/unit/history-popover.test.tsx --repeats 9` — exit 0. 25 mutant-ов, все красные. `pnpm lint`, `pnpm typecheck` — exit 0.

## Проверить себя

### 1. Почему «работает в worfy» проверяется раньше, чем «работает вне worfy»?
Ответ: Процесс, который ведёт worfy, тоже стоит в registry живых Session-ов. При обратном порядке worfy назвал бы его чужим.
Строки: `src/renderer/session/read-only-line.ts:49-59`

### 2. Почему законченная `sdk-ts` Session с read-only Node не считается Session worfy?
Ответ: Такой Node worfy ставит Session, которую застал работающей у другого.
Строки: `src/renderer/session/session-source.ts:47-52`
