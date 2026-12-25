# Code story — worfy-polish 439: После `/clear` Session сохраняет свои Browser-ы и терминалы фрагментов

Kind: pr · Epic: worfy-polish · Ticket: 439 · PR: - · Language: ru

## 1. Что было не так

`/clear` даёт Session новый id. Browser-ы и терминалы кнопки Run помнили прежний: собственный Browser отказывал Session,
«Claude is driving» не кончался, а `pnpm dev` держал порт без экрана, где его можно остановить.

- Требование: [Что происходит и что делаем](../issues/439-browser-and-snippet-terminal-survive-clear.md#что-происходит-и-что-делаем)

## 2. Перенос вызывает владелец Node

Code: `src/main/agent/node-sessions.ts:993-1005` · key lines: 995, 1001

```ts
  private carryOver(run: Run, from: string, to: string): void {
    try {
      this.deps.bindings?.carryManual(run.projectId, from, to)
    } catch (error) {
      // The Session goes on; only the Node's new conversation is not bound.
      console.warn(`[sessions] could not keep the manual Binding of ${run.nodeId} for its new conversation`, error)
    }
    try {
      this.deps.nextConversation?.(run.projectId, from, to)
    } catch (error) {
      console.warn(`[sessions] could not keep the Browsers and terminals of ${run.nodeId} for its new conversation`, error)
    }
  }
```

- Что делает: рядом с ручным Binding отдаёт новой беседе Browser-ы и терминалы. Отказ одного не мешает другому. В `orchestrator.ts` то же самое.
- Почему здесь: ticket просит переносить там же, где Binding. Событие `renamed` не называет прежнюю беседу, когда `/clear` — первое сообщение возобновлённой Session: до ответа у неё временный id.
- Без него: всё остаётся под старым id.
- Требование: [Что происходит и что делаем](../issues/439-browser-and-snippet-terminal-survive-clear.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: `/clear` играет fake agent, настоящие Claude Code и Codex не запускались.

## 3. Browser-ы, которые Session открыла

Code: `src/main/browser/carry.ts:14-19` · key lines: 16, 18

```ts
export function carryBrowsers({ layout, live }: BrowserCarryDeps, projectId: string, from: string, to: string): void {
  for (const node of layout.get(projectId).layout.nodes) {
    if (node.kind === BROWSER_KIND && node.data.openedBy === from) layout.apply(projectId, { op: 'patchData', id: node.id, data: { openedBy: to } })
  }
  live.nextConversation(projectId, from, to)
}
```

- Что делает: меняет `openedBy` в Layout, потом управление в памяти.
- Почему здесь: Hide, Remove и архив ищут уходящие Browser-ы по `openedBy`, поэтому `layout/store.ts` менять не нужно.
- Без него: ответ «was opened by another Session», и Browser остаётся на Canvas после ухода Session.
- Требование: [Что происходит и что делаем](../issues/439-browser-and-snippet-terminal-survive-clear.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: Browser, который вернули из Trash или по ⌘Z после `/clear`, помнит прежнюю беседу.

## 4. Управление и вызовы, которые идут сейчас

Code: `src/main/browser/live.ts:308-313` · key lines: 310, 311, 312

```ts
  nextConversation(projectId: string, from: string, to: string): void {
    const prefix = keyOf(projectId, '')
    for (const [key, control] of this.controls) if (key.startsWith(prefix) && control.sessionId === from) this.controls.set(key, { ...control, sessionId: to })
    for (const caller of this.callers) if (caller.sessionId === from) caller.sessionId = to
    for (const [key, { sessions }] of this.leftMidCall) if (key.startsWith(prefix) && sessions.delete(from)) sessions.add(to)
  }
```

- Что делает: отдаёт новой беседе управление, начатые вызовы и отметки «Session ушла с Canvas».
- Почему здесь: `controls` и `leftMidCall` названы в ticket-е, `/clear` посреди вызова — в «Готово, когда».
- Без него: «Another Session drives this Browser now», а вызов скрытой Session продолжал бы управлять страницей.
- Требование: [Готово, когда](../issues/439-browser-and-snippet-terminal-survive-clear.md#готово-когда)
- Риски и пробелы test-ов: страницу играет stub, настоящий Chromium не запускался.

## 5. Терминал переходит вместе с процессом

Code: `src/main/terminal/snippets.ts:184-195` · key lines: 189, 190, 194

```ts
  nextConversation(projectId: string, from: string, to: string): void {
    const moved = this.of(projectId, from)
    if (moved.length === 0) return
    for (const entry of moved) {
      this.kept.delete(keyOf(entry.ref))
      entry.ref = { ...entry.ref, sessionId: to }
      entry.earlier = true
      this.kept.set(keyOf(entry.ref), entry)
    }
    this.deps.changed(projectId, from, [])
    this.deps.changed(projectId, to, this.list(projectId, to))
  }
```

- Что делает: меняет Session у терминала и помечает его `earlier`. Ключ процесса в registry не меняется, поэтому shell и вывод те же.
- Почему здесь: ticket называет `snippets.ts`.
- Без него: процесс держит порт, а в чате его нет.
- Требование: [Что происходит и что делаем](../issues/439-browser-and-snippet-terminal-survive-clear.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: в этом test-е shell заменён stub-ом.

## 6. Где человек его видит

Code: `src/renderer/session/SnippetTerminal.tsx:51-64` · key lines: 53, 56, 59

```tsx
function EarlierSnippets({ projectId, sessionId }: { projectId: string; sessionId: string }) {
  const earlier = useEarlierSnippets(projectId, sessionId)
  if (earlier.length === 0) return null
  return (
    <section className="w-snippets-earlier" aria-label="Terminals from before /clear" data-testid="snippets-earlier">
      <p className="w-snippets-earlier__title">Terminals from before /clear</p>
      {earlier.map((shown) => (
        <ShadowBox key={shown.snippetId}>
          <Box projectId={projectId} sessionId={sessionId} snippetId={shown.snippetId} shown={shown} />
        </ShadowBox>
      ))}
    </section>
  )
}
```

- Что делает: ставит прежние терминалы под чатом, свёрнутыми, с той же строкой, Stop и Close.
- Почему здесь: ticket требует место, где человек может закрыть терминал. Блока, под которым терминал стоял, в новой беседе нет.
- Без него: терминал перешёл бы к новому id, но остался бы невидимым.
- Требование: [Что происходит и что делаем](../issues/439-browser-and-snippet-terminal-survive-clear.md#что-происходит-и-что-делаем)
- Где ещё: в виде Session без transcript-а (`ExternalSessionPanel.tsx`), если её закрыли после `/clear` до следующего сообщения.
- Риски и пробелы test-ов: вид в обеих темах снят в отдельной странице с css приложения, в настоящем окне не проверялся.

## 7. Что сознательно не меняли

- Событие `renamed` и `src/main/agent/session.ts`.
- «New Orchestrator Session», следующая Wave Autopilot-а, другой Vendor или аккаунт: это новая Session, она начинает без Browser-ов прежней, как и без Binding.
- `lastEditor` у Card остаётся за беседой, которая её писала.

## 8. Как проверено

- Новый `session-clear-carries.test.ts` без исправления: 6 из 6 красные, exit 1. С ним четыре test-файла с `--repeats 9`: exit 0.
- 88 test-файлов Browser, Layout, терминалов, Session и Orchestrator-а: один красный из-за этой правки (`terminal-wiring.test.ts` сверял прежний ключ) исправлен, два под нагрузкой, отдельно exit 0.
- 18 mutant-ов, все красные. `pnpm typecheck` и eslint изменённых файлов: exit 0.
- e2e, Windows, настоящие Claude Code и Codex не запускались.

## Проверить себя

### 1. Почему перенос не слушает событие `renamed`?
Ответ: после resume у Session временный id, и событие от `/clear` первым сообщением назвало бы его, а не прежнюю беседу. Node прежнюю беседу помнит.
Строки: `src/main/agent/node-sessions.ts:993-1005`

### 2. Вызов Browser идёт, человек пишет `/clear` и скрывает Node. Почему вызов остановится?
Ответ: начатый вызов получил новый id, и отметка об уходе Session с новым id относится и к нему.
Строки: `src/main/browser/live.ts:308-313`

### 3. Старую беседу возобновили в другом Node и нажали Run у того же блока. Что будет с первым терминалом?
Ответ: ничего. Он принадлежит новой беседе и держит свой процесс, а блок получает другой.
Строки: `src/main/terminal/snippets.ts:184-195`
