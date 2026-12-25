# Code story — worfy-polish 435: Linked machine: долгий вызов не показан отказом, набранный текст раздела переживает обрыв

Kind: pr · Epic: worfy-polish · Ticket: 435 · PR: - · Language: ru

## 1. Что было не так

Link ждёт ответа 30 s. Черновик Profile, запись Profile и вход в MCP-сервер длятся дольше: на той Machine работа шла дальше, а окно показывало отказ. Текст, набранный в разделе Epic overview, жил только в памяти окна и пропадал, когда окно загружалось заново после обрыва. Stop в первые секунды черновика терялся и без link.

- Требование: [Что происходит и что делаем](../issues/435-link-long-calls-and-typed-epic-text.md#что-происходит-и-что-делаем)

## 2. Окно спрашивает конец того же вызова

Code: `src/renderer/ipc.ts:225-232` · key lines: 227, 228, 229

```ts
export async function followed<T>(asked: Promise<IpcResult<T>>, again: () => Promise<IpcResult<T>>, wanted: () => boolean): Promise<IpcResult<T>> {
  let result = await asked
  while (!result.ok && LINK_NO_ANSWER.test(result.error) && wanted()) {
    const next = await again()
    if (!next.ok && NOT_KNOWN_THERE.test(next.error)) break
    result = next
  }
  return result
```

- Что делает: пока link отвечает «did not answer in time», спрашивает `again` — конец вызова с тем же id. Останавливается, когда пришёл ответ, когда он никому не нужен или когда worfy на той Machine прежней сборки отверг вход.
- Почему здесь: ticket просит один общий способ, а не копию; им пользуются «Add project», chip MCP и вопрос к Code story (ticket 201), где этот цикл был раньше.
- Без него: через 30 s окно показывает отказ, хотя работа идёт.
- Требование: [Что происходит и что делаем](../issues/435-link-long-calls-and-typed-epic-text.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: сам срок 30 s в test-ах сокращён до 150 ms; настоящие две Machine не проверялись.

## 3. main хранит идущий и последний ответ

Code: `src/main/followed-calls.ts:16-31` · key lines: 18, 23, 31

```ts
  run(id: string, work: () => Promise<T>): Promise<T> {
    const known = this.calls.get(id)
    if (known !== undefined) return known
    const call = work()
    this.calls.set(id, call)
    const end = (): void => {
      this.ended.push(id)
      if (this.ended.length > ENDED_KEPT) this.calls.delete(this.ended.shift()!)
    }
    void call.then(end, end)
    return call
  }

  /** The answer of the call `id`, when it ends or has ended; null when none is known: worfy was started anew since. */
  follow(id: string): Promise<T> | null {
    return this.calls.get(id) ?? null
```

- Что делает: вызов с известным id отдаёт свой же ответ, второй работы не начинается. Хранятся идущие вызовы и 20 последних закончившихся, отказ тоже.
- Почему здесь: код вынесен из `src/main/stories/ask.ts` (ticket 201), потому что ticket просит общий способ.
- Без него: на `follow` нечего ответить, или «Try again» запускает вторую Session.
- Требование: [Что происходит и что делаем](../issues/435-link-long-calls-and-typed-epic-text.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: после перезапуска worfy на той Machine ответов нет: вызов отвечает `unknown`, и окно говорит об этом.

## 4. Черновик записан до первого ожидания

Code: `src/main/projects/connect.ts:515-525` · key lines: 517, 519, 525

```ts
    // Registered before the first wait: a Stop ends the draft at whatever step it is.
    const stop = new AbortController()
    this.running.set(input.draftId, { stop })
    try {
      return await this.drafts.run(input.draftId, async () => {
        const outcome = await this.writeDraft(input, stop.signal, onActivity)
        // Whatever failed after a Stop, a script or the Session: the person ended the draft.
        return outcome.status === 'failed' && stop.signal.aborted ? { status: 'stopped' } : outcome
      })
    } finally {
      this.running.delete(input.draftId)
```

- Что делает: Stop находит черновик на любом шаге: пока отвечают git и Harness, пока идёт Session, пока Harness проверяет результат. Если после Stop script или Session кончились ошибкой, черновик остановлен, а не «Failed».
- Почему здесь: пункт 5 ticket-а называет это место.
- Без него: Stop в первые секунды отвечал `false`, и платная Session работала до конца невидимо.
- Требование: [Что происходит и что делаем](../issues/435-link-long-calls-and-typed-epic-text.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: сам запрос к git и к Harness Stop не обрывает, только не даёт начать следующий шаг.

## 5. Диалог после потерянного соединения

Code: `src/renderer/projects/ConnectProject.tsx:271-282` · key lines: 272, 277, 280

```tsx
    const follow = () => call('projects.connect.draft', { draftId, follow: true })
    const result = await followed(lost === undefined ? call('projects.connect.draft', { draftId, root: folder.root, mode, workflowFolder }) : follow(), follow, () => live.current)
    if (!live.current) return
    if (!result.ok) {
      const machineLost = LINK_UNREACHABLE.exec(result.error)?.[1]
      if (machineLost !== undefined) {
        setStep({ kind: 'failed', reason: `The connection to ${machineLost} was lost, and the draft may still be written there. "Try again" asks for the same draft.`, issues: [], lost: draftId })
      } else if (LINK_NO_ANSWER.test(result.error) || NOT_KNOWN_THERE.test(result.error)) {
        // Nobody can get this draft any more.
        void call('projects.connect.stop', { draftId })
        setStep({ kind: 'failed', reason: `The draft takes longer than the link waits, and ${otherName} runs an older worfy that cannot hand it over later. Update worfy there, then try again.`, issues: [] })
      } else setStep({ kind: 'failed', reason: failureReason('projects.connect.draft', result.error), issues: [] })
```

- Что делает: обрыв запоминает `lost`: «Try again» спрашивает о том же черновике, «Back» его останавливает. Прежней сборке посылает Stop, потому что её черновик забрать нельзя, и просит обновить worfy.
- Почему здесь: файл назван в ticket-е.
- Без него: «Try again» после обрыва запускал вторую Session рядом с первой.
- Требование: [Что происходит и что делаем](../issues/435-link-long-calls-and-typed-epic-text.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: если link не вернулся до «Back», Stop не дойдёт и черновик допишется там.

## 6. Вход в MCP-сервер ждёт человека

Code: `src/renderer/session/McpChip.tsx:457-462` · key lines: 458, 461, 462

```tsx
  const mcpAction = (id: string, name: string, action: McpServerAction): Promise<IpcResult<InvokeOutput<'agent.mcpAction'>>> => {
    const actionId = crypto.randomUUID()
    return followed(
      invoke('agent.mcpAction', { sessionId: id, name, action, actionId }),
      () => invoke('agent.mcpAction', { sessionId: id, actionId, follow: true }),
      () => live.current,
```

- Что делает: строка остаётся в ожидании, пока вход идёт на той Machine; страница открывается одна. Так же ждёт Restart Session.
- Почему здесь: файл назван в ticket-е.
- Без него: через 30 s строка писала «Sign in failed», и это не снималось, когда сервер становился connected.
- Требование: [Что происходит и что делаем](../issues/435-link-long-calls-and-typed-epic-text.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: событие `mcp` через link в test-е заменено новыми строками таблицы.

## 7. Набранный текст хранится у окна

Code: `src/renderer/epic-overview/edits-store.ts:202-222` · key lines: 208, 214, 219

```ts
function store(path: string, typed = false): void {
  const key = keys.get(path)
  if (key === undefined) return
  const state = useEditedSections.getState()
  const section = state.open[path]
  const text = drafts.get(path)
  const open = section !== undefined && text !== undefined && text !== section.base ? { ...section, text } : undefined
  const clashes = (state.clashes[path] ?? []).map(({ heading, mine, late }) => ({ heading, mine, late }))
  const entry = open === undefined && clashes.length === 0 ? null : JSON.stringify({ open, clashes })
  try {
    const now = globalThis.localStorage.getItem(key)
    // Only a text typed here just now goes over the one of another window.
    if (now !== (written.get(key) ?? null) && (!typed || entry === null)) return
    if (entry === null) {
      globalThis.localStorage.removeItem(key)
      written.delete(key)
    } else {
      globalThis.localStorage.setItem(key, entry)
      written.set(key, entry)
    }
    refused.delete(key)
```

- Что делает: пишет в localStorage открытый раздел, набранный текст, версию файла и отвергнутые правки; убирает запись, когда хранить нечего. Чужую более позднюю запись заменяет только то, что человек только что набрал.
- Почему здесь: файл назван в ticket-е; хранение устроено как у текста Note (ticket 394), как ticket и просит.
- Без него: после обрыва дольше 10 s окно загружалось заново, и текст пропадал.
- Требование: [Что происходит и что делаем](../issues/435-link-long-calls-and-typed-epic-text.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: два окна с одним файлом делят одну запись. Запись файла, которого больше нет, остаётся в localStorage.

## 8. Что сознательно не меняли

- Срок link в 30 s. `terminalAi.request` и `terminalAi.fix.run`: main сам обрывает их через 30 s. Обновление, установка Harness и первый запуск через link не ходят. Клонирования через link нет, индексация идёт внутри записи Profile.
- `agent.mcpAllowAll`: перезапуск и до 10 s ожидания, за 30 s не выходит.
- Общий цикл входа Integrations (tickets 364 и 376) и перечень его tools.

- Требование: [Что происходит и что делаем](../issues/435-link-long-calls-and-typed-epic-text.md#что-происходит-и-что-делаем)

## 9. Как проверено

- Файлы test-ов поверх настоящего соединения, диалога, chip, черновика и правки раздела с `--repeats 9`: зелёные, кроме одного test-а в `test/unit/mcp-chip.test.tsx`, который с повторами красный и без этой правки. Без исправления красные 21 из первых 22 test-ов поверх соединения.
- `node scripts/vitest-electron.mjs` на 141 файле test-ов затронутых модулей: 137 зелёных. Четыре файла превысили срок на загруженной машине и прошли отдельно: exit 0. После замечаний review 24 соседних файла: exit 0.
- `pnpm typecheck`: exit 0; `pnpm lint`: exit 0, после замечаний review eslint на изменённых файлах: exit 0. 58 mutant-ов красные, один уцелевший равносилен исходному коду.

- Требование: [Готово, когда](../issues/435-link-long-calls-and-typed-epic-text.md#готово-когда)

## Проверить себя

### 1. Почему прежняя сборка на Linked machine не начнёт вторую Session, получив `follow`?
Ответ: у входа с `follow` нет обязательных полей, она отвергает его до handler-а; окно видит это и прекращает спрашивать.
Строки: `src/renderer/ipc.ts:227-229`

### 2. Связь пропала во время черновика, человек нажал «Try again». Сколько Session работает?
Ответ: одна: main отдаёт ответ вызова с тем же id, а новый черновик начинается, только если id неизвестен.
Строки: `src/main/followed-calls.ts:16-31`

### 3. Почему закрытие раздела в одном окне не стирает текст, набранный позже в другом?
Ответ: запись в localStorage не та, что оставило это окно, а здесь никто не набирал, поэтому она остаётся.
Строки: `src/renderer/epic-overview/edits-store.ts:207-209`
