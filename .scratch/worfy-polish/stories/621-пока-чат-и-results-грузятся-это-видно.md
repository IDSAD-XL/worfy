# Code story — worfy-polish 621: пока история чата и Results грузятся, это видно

Kind: pr · Epic: worfy-polish · Ticket: 621 · PR: - · Language: ru

## 1. Что было не так

Пока история чата читалась, строк не было, и чат писал «No messages yet». Results в это время не рисовали ничего, и так же, навсегда, выглядел отказ `results.get`. Пустой экран значил и «грузится», и «не прочиталось», и «там правда пусто».

- Требование: [Что сейчас](../issues/621-пока-чат-и-results-грузятся-это-видно.md#что-сейчас)

## 2. Когда показывать ожидание, решает одно место

Code: `src/renderer/theme/kit/loading.ts:15-26` · key lines: 16, 18, 19

```ts
export function useWait(): WaitPhase {
  const [phase, setPhase] = useState<WaitPhase>('held')
  useEffect(() => {
    const shown = setTimeout(() => setPhase('shown'), LOADING_SHOWN_MS)
    const long = setTimeout(() => setPhase('long'), LOADING_LONG_MS)
    return () => {
      clearTimeout(shown)
      clearTimeout(long)
    }
  }, [])
  return phase
}
```

- Что делает: ведёт ожидание через три шага: ничего не видно до 150 ms, потом контуры, после 5 секунд ещё и слова.
- Почему здесь: ticket просит общие правила для всех мест и называет `src/renderer/theme/kit/`.
- Без него: быстрый ответ мигал бы контурами, а долгий выглядел бы как поломка.
- Требование: [Что делаем](../issues/621-пока-чат-и-results-грузятся-это-видно.md#что-делаем)
- Риски и пробелы test-ов: время проверено на подменённых часах, не в настоящем окне.

## 3. Контуры держат место с первого кадра

Code: `src/renderer/theme/kit/Skeleton.tsx:24-34` · key lines: 27, 28, 32

```tsx
  return (
    <div className={className === undefined ? 'w-skeleton' : `w-skeleton ${className}`} data-still={useStill()} data-testid={testId}>
      {/* Busy is the place of the outlines alone: a message inside a busy place is not announced. */}
      <div aria-busy="true">
        <div className="w-skeleton__shapes" aria-hidden="true" style={phase === 'held' ? { visibility: 'hidden' } : undefined}>
          {children}
        </div>
      </div>
      <p className="w-skeleton__said" role="status">
        {phase === 'held' ? '' : `Loading ${what}\u2026`}
      </p>
```

- Что делает: до 150 ms контуры невидимы, но уже занимают место; screen reader слышит одно сообщение из status region, который стоит вне `aria-busy`.
- Почему здесь: ticket просит, чтобы высота не прыгала и сообщение было одно.
- Без него: блоки под Results сдвигались бы дважды: когда появились контуры и когда пришли плитки.
- Требование: [Что делаем](../issues/621-пока-чат-и-results-грузятся-это-видно.md#что-делаем)
- Риски и пробелы test-ов: заголовок плитки в две строки выше контура, и в узкой панели Results при ответе всё же растут.

## 4. Пустая история отличается от непрочитанной

Code: `src/renderer/claude-home/useClaudeHome.ts:792-796` · key lines: 794, 795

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

Code: `src/renderer/session/SessionView.tsx:285-289` · key lines: 285, 288, 289

```tsx
  const told = projects !== undefined && savedLayout !== undefined && (view !== undefined || savedNode === undefined || savedNode.kind === ORCHESTRATOR_KIND || viewsAnswered)
  let read: HistoryRead | undefined
  if (root !== undefined && transcriptId !== undefined) read = historyRead(past, root, transcriptId)
  else if (savedLayout === undefined && layoutError !== undefined) read = { state: 'failed', reason: layoutError, retry: () => readLayoutAgain(projectId) }
  else if (!told) read = { state: 'reading' }
```

- Что делает: id прошлой Session лежит в Layout Canvas-а. Пока он не пришёл, чат читается; не прочитался — причина и Retry.
- Почему здесь: ticket называет `SessionView.tsx` и просит показывать «No messages yet», только когда там и правда ничего нет.
- Без него: при открытии worfy чат на миг говорил бы «No messages yet», а потом показывал историю.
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
- Кольцо работающего tool-а в чате осталось своим: это состояние работы агента, а не загрузка.

- Требование: [Что делаем](../issues/621-пока-чат-и-results-грузятся-это-видно.md#что-делаем)

## 8. Как проверено

- Новые test-ы сначала были красными, после правки — `exit 0`. Шесть mutant-ов пойманы.
- Размеры контуров и настоящих плиток сравнены в headless Chrome: при обычной ширине панели и в библиотеке они совпали.
- Окно Electron, e2e и весь `pnpm test` на этом Mac не запускались.

- Требование: [Готово, когда](../issues/621-пока-чат-и-results-грузятся-это-видно.md#готово-когда)

## Проверить себя

1. Почему контуры до 150 ms невидимы, а не отсутствуют?
   - Ответ: место занято с первого кадра, поэтому блоки под ними не сдвигаются, когда контуры становятся видны.
   - Строки: `src/renderer/theme/kit/Skeleton.tsx:28`
2. Почему прочитанная, но пустая копия прошлого показа всё ещё считается чтением?
   - Ответ: `kept` значит «так было в прошлый раз». С тех пор могли появиться сообщения, и «No messages yet» могло бы оказаться неправдой.
   - Строки: `src/renderer/claude-home/useClaudeHome.ts:795`
3. Почему отказ `results.get` иногда не показывается?
   - Ответ: если main уже прислал список в этом показе, он свежий, и отказ раннего запроса его не отменяет.
   - Строки: `src/renderer/project-panel/results-store.ts:58`
