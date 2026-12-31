# Code story — worfy-polish 621: пока история чата и Results грузятся, это видно

Kind: pr · Epic: worfy-polish · Ticket: 621 · PR: - · Language: ru

## 1. Что было не так

Пока история чата читалась, строк не было, и чат писал «No messages yet». Results в это время не рисовали ничего, и так же, навсегда, выглядел отказ `results.get`. Пустой экран значил и «грузится», и «не прочиталось», и «там правда пусто».

- Требование: [Что сейчас](../issues/621-пока-чат-и-results-грузятся-это-видно.md#что-сейчас)

## 2. Когда показывать ожидание, решает одно место

Code: `src/renderer/theme/kit/loading.ts:18-27` · key lines: 19, 20, 23

```ts
export function useWait(since?: number): WaitPhase {
  const [start] = useState(() => since ?? performance.now())
  const [phase, setPhase] = useState(() => phaseAt(performance.now() - start))
  useEffect(() => {
    const waited = performance.now() - start
    const timers = [LOADING_SHOWN_MS, LOADING_LONG_MS].filter((ms) => ms > waited).map((ms) => setTimeout(() => setPhase(phaseAt(ms)), ms - waited))
    return () => timers.forEach(clearTimeout)
  }, [start])
  return phase
}
```

- Что делает: ведёт ожидание через три шага: ничего не видно до 150 ms, потом контуры, после 5 секунд ещё и слова. С `since` продолжает ожидание, которое начал другой компонент.
- Почему здесь: ticket просит общие правила для всех мест и называет `src/renderer/theme/kit/`.
- Без него: быстрый ответ мигал бы контурами, а долгий выглядел бы как поломка.
- Требование: [Что делаем](../issues/621-пока-чат-и-results-грузятся-это-видно.md#что-делаем)
- Риски и пробелы test-ов: время проверено на подменённых часах, не в настоящем окне.

## 3. Контуры держат место, а где может не быть ничего — только когда видны

Code: `src/renderer/theme/kit/Skeleton.tsx:32-44` · key lines: 33, 36, 37

```tsx
  return (
    <div className={className === undefined ? 'w-skeleton' : `w-skeleton ${className}`} style={held && late ? { position: 'absolute' } : undefined} data-still={useStill()} data-testid={testId}>
      {/* Busy is the place of the outlines alone: a message inside a busy place is not announced. */}
      <div aria-busy="true">
        <div className="w-skeleton__shapes" aria-hidden="true" style={held ? { visibility: 'hidden' } : undefined}>
          {held && late ? null : children}
        </div>
      </div>
      {silent ? null : (
        <p className="w-skeleton__said" role="status">
          {held ? '' : `Loading ${what}\u2026`}
        </p>
      )}
```

- Что делает: до 150 ms контуры невидимы, но уже занимают место; с `late` (Results в Project panel) не занимают и его. Screen reader слышит одно сообщение из status region, который стоит вне `aria-busy`.
- Почему здесь: ticket просит, чтобы высота не прыгала и сообщение было одно.
- Без него: в Project-е, которому показать нечего, In work прыгал бы вверх на две строки плиток при каждом быстром ответе.
- Требование: [Что делаем](../issues/621-пока-чат-и-results-грузятся-это-видно.md#что-делаем)
- Риски и пробелы test-ов: пока список не прочитан, никто не знает, две строки плиток придут или ни одной. Контуры Results занимают одну, поэтому после долгого чтения In work всё же сдвигается на одну строку вниз или вверх.

## 4. Пустая история отличается от непрочитанной

Code: `src/renderer/claude-home/useClaudeHome.ts:798-802` · key lines: 800, 801

```ts
export function historyRead(state: TranscriptState, root: string, sessionId: string, agentId?: string): HistoryRead | undefined {
  if (state.events.length > 0) return undefined
  if (state.error !== undefined) return { state: 'failed', reason: readableReason(state.error), retry: () => readTranscriptAgain(root, sessionId, agentId) }
  return state.loaded && state.kept !== true ? undefined : { state: 'reading' }
}
```

- Что делает: сообщает чату, что история читается или не прочиталась; `undefined` — читать нечего или уже прочитано.
- Почему здесь: ticket называет этот файл; `loaded`, `error` и `kept` были в нём и раньше, но до чата не доходили.
- Без него: чат снова писал бы «No messages yet» про историю, которую ещё не видел.
- Требование: [Что делаем](../issues/621-пока-чат-и-results-грузятся-это-видно.md#что-делаем)
- Риски и пробелы test-ов: отказ повторного чтения при уже видных строках в чате Orchestrator-а не показывается, как и раньше.

## 5. Чат не говорит «пусто», пока не знает, какую Session читать

Code: `src/renderer/session/SessionView.tsx:283-290` · key lines: 283, 286, 287, 289

```tsx
  const told = projects !== undefined && savedLayout !== undefined && (view !== undefined || savedNode === undefined || savedNode.kind === ORCHESTRATOR_KIND || viewsAnswered)
  let read: HistoryRead | undefined
  if (root !== undefined && transcriptId !== undefined) read = historyRead(past, root, transcriptId)
  else if (savedLayout === undefined && layoutError !== undefined) read = { state: 'failed', reason: layoutError, retry: readLayoutAgain }
  else if (!told) read = { state: 'reading' }
  // Held here: the Transcript is a new one as the Session's id comes, and the wait for its messages goes on.
  const waitSince = useWaitSince(read?.state === 'reading' ? nodeId : null, since)
  if (read?.state === 'reading') read = { ...read, since: waitSince }
```

- Что делает: id прошлой Session лежит в Layout Canvas-а. Пока он не пришёл, чат читается; не прочитался — причина и Retry. Начало ожидания хранится здесь, выше Transcript-а: когда id приходит, Transcript создаётся заново, а ожидание идёт дальше.
- Почему здесь: ticket называет `SessionView.tsx` и просит показывать «No messages yet», только когда там и правда ничего нет.
- Без него: при открытии worfy чат на миг говорил бы «No messages yet», а контуры гасли бы и появлялись снова.
- Требование: [Что делаем](../issues/621-пока-чат-и-results-грузятся-это-видно.md#что-делаем)
- Риски и пробелы test-ов: путь сохранённой Session Node, о которой main ещё не ответил, отдельного test-а не имеет.

## 6. Отказ `results.get` виден

Code: `src/renderer/project-panel/results-store.ts:50-63` · key lines: 58, 60

```ts
function read(projectId: string, visiting: () => boolean): void {
  useResultLists.setState((held) => ({ failed: without(held.failed, projectId) }))
  void invoke('results.get', { projectId }).then((result) => {
    if (!visiting()) return
    if (result.ok) acceptResults(result.value)
    else {
      console.error(`results.get ${projectId} failed:`, result.error)
      // What an earlier visit left does not hide the failure; a list main has sent since is current.
      if (heard.get(projectId) === copies.visit(projectId)) return
      forget(projectId)
      useResultLists.setState((held) => ({ failed: { ...held.failed, [projectId]: readableReason(result.error) } }))
    }
  })
}
```

- Что делает: запоминает причину отказа. Список, который main успел прислать сам, важнее опоздавшего отказа.
- Почему здесь: ticket называет `results-store.ts`; Results и библиотека берут список из этого store.
- Без него: Results оставались бы пустыми навсегда, без причины и без Retry.
- Требование: [Что делаем](../issues/621-пока-чат-и-results-грузятся-это-видно.md#что-делаем)
- Риски и пробелы test-ов: отказ без ответа вовсе (main молчит) остаётся чтением: через 5 секунд об этом говорят слова, но причины и Retry нет.

## 7. Что сознательно не меняли

- Почему чтение долгое, решает ticket 619.
- Остальные экраны, в их числе Materials в Epic overview, — ticket 622.
- Кольцо работающего tool-а в чате здесь не трогали: на `Spinner` его переводит ticket 622.

- Требование: [Что делаем](../issues/621-пока-чат-и-results-грузятся-это-видно.md#что-делаем)

## 8. Как проверено

- Новые test-ы сначала были красными, после правки — `exit 0`. Mutant-ы пойманы.
- Размеры контуров и настоящих плиток сравнены в headless Chrome: ряд контуров в Results так же высок, как ряд плиток, в библиотеке контуры стоят на месте плиток.
- Окно Electron, e2e и весь `pnpm test` на этом Mac не запускались.

- Требование: [Готово, когда](../issues/621-пока-чат-и-results-грузятся-это-видно.md#готово-когда)

## Проверить себя

1. Почему в чате контуры до 150 ms невидимы, а в Results их нет вовсе?
   - Ответ: в чате место под ними и так пустое, и занять его заранее ничего не стоит. В Results под ними стоит In work, а плиток может не быть: занятое место пришлось бы отдать обратно.
   - Строки: `src/renderer/theme/kit/Skeleton.tsx:37`
2. Почему прочитанная, но пустая копия прошлого показа всё ещё считается чтением?
   - Ответ: `kept` значит «так было в прошлый раз». С тех пор могли появиться сообщения, и «No messages yet» могло бы оказаться неправдой.
   - Строки: `src/renderer/claude-home/useClaudeHome.ts:801`
3. Почему отказ `results.get` иногда не показывается?
   - Ответ: если main уже прислал список в этом показе, он свежий, и отказ раннего запроса его не отменяет.
   - Строки: `src/renderer/project-panel/results-store.ts:58`
