# Code story — audit-code-2026-12-13 03: Ответ Assistant, который ждал до выхода worfy, после перезапуска закрывается как «не ответил»

Kind: pr · Epic: audit-code-2026-12-13 · Ticket: 03 · PR: - · Language: ru

## 1. Что было не так

`send()` сохранял в `window.json` пустой ответ Assistant в состоянии `pending`, а закрывал его только promise run-а в
памяти. Если worfy выходил, пока Assistant отвечал, promise пропадал вместе с процессом, и после перезапуска Chat вечно
показывал три точки набора.

- Требование: [Что делаем](../issues/03-ответ-assistant-без-живого-run-а-закрывается-при-загрузке.md#что-делаем)

## 2. Первое чтение состояния закрывает ответы прошлого процесса

Code: `src/main/assistant/window/view.ts:237-249` · key lines: 243, 245

```ts
  /**
   * The first read of the state closes every answer still pending: it was left by an earlier process, whose run went
   * with it. No run of this process can be behind it — send() reads the state through here before it adds its own
   * pending answer. The closed answers reach the file with the next save.
   */
  private load(): WindowState {
    if (this.state === null) {
      const state = this.deps.store.read()
      for (const message of state.conversation) if (message.state === 'pending') Object.assign(message, { text: NO_ANSWER.stopped, state: 'failed' })
      this.state = state
    }
    return this.state
  }
```

- Что делает: при первом чтении `window.json` каждый ответ `pending` становится `failed` с текстом «I was turned off
  before I answered.»; дальше `load()` отдаёт состояние из памяти без правки.
- Почему здесь: Ticket называет `load()` и первое чтение `this.deps.store.read()` местом правки. Ответ текущего
  процесса сюда не попадает: `send()` пишет его через `save()`, а `save()` сначала вызывает `load()`, так что первое
  чтение к тому времени уже прошло.
- Без него: ответ, оставленный выходом worfy, навсегда остаётся `pending`, и renderer показывает точки набора.
- Требование: [Готово, когда, п. 1](../issues/03-ответ-assistant-без-живого-run-а-закрывается-при-загрузке.md#готово-когда)
- Риски и пробелы test-ов: правка доходит до файла только со следующей записью состояния; до неё каждый запуск
  закрывает тот же ответ заново, в памяти. Опирается на то, что `AssistantWindow` в процессе один и `this.state` не
  сбрасывается в `null`; test-а, который бы сторожил это, нет.

## 3. Test: ответ прошлого процесса закрыт, ответ этого процесса ждёт

Code: `test/unit/assistant-window.test.ts:637-657` · key lines: 650, 655, 656

```ts
  it('closes an answer left waiting by an earlier run of worfy: no run of this process can still answer it (audit-code-2026-12-13 ticket 03)', () => {
    // worfy quit while the Assistant was answering: window.json kept the answer as pending. A new process starts over it.
    const left = memoryWindowState({
      snoozes: [],
      ratings: [],
      conversation: [
        { id: 'old-1', at: T0 - HOUR, who: 'you', text: 'Why did the Orchestrator stop?', state: 'done', reason: 'user', rating: null },
        { id: 'old-2', at: T0 - HOUR, who: 'assistant', text: '', state: 'pending', reason: 'user', rating: null },
      ],
    })
    const w = world({}, { store: left })
    expect(w.window.view().conversation.map((message) => [message.id, message.state, message.text])).toEqual([
      ['old-1', 'done', 'Why did the Orchestrator stop?'],
      ['old-2', 'failed', 'I was turned off before I answered.'],
    ])
    // An answer of this process stays pending while its run goes on; the closed one is saved with the next change.
    w.assistant = { said: [], answer: () => new Promise(() => undefined) }
    w.window.send('hello')
    expect(w.window.view().conversation.map((message) => message.state)).toEqual(['done', 'failed', 'done', 'pending'])
    expect(left.read().conversation.map((message) => message.state)).toEqual(['done', 'failed', 'done', 'pending'])
  })
```

- Что делает: новый `AssistantWindow` над store с ответом `pending` показывает его `failed` с текстом остановки; новый
  ответ, чей run ещё идёт, остаётся `pending`; store после записи держит закрытый ответ.
- Почему здесь: Ticket называет раздел «the conversation» файла `test/unit/assistant-window.test.ts` и `memoryWindowState`
  с начальным состоянием.
- Без него: ни один test не читал состояние, оставленное прошлым процессом.
- Требование: [Готово, когда, п. 1 и 2](../issues/03-ответ-assistant-без-живого-run-а-закрывается-при-загрузке.md#готово-когда)
- Риски и пробелы test-ов: store в памяти, не файл; запись через `windowStateFile` отдельно не проверена.

## 4. Что сознательно не меняли

`send()`, `answer()`, схема `window.json` и renderer не тронуты, как велит Ticket. Время ответа `at` при закрытии не
меняется: ответ остаётся на своём месте в Chat.

## 5. Как проверено

- `node scripts/vitest-electron.mjs test/unit/assistant-window.test.ts` до исправления — exit 1 (ответ `pending`, текст
  пустой), после — exit 0.
- `node scripts/vitest-electron.mjs test/unit/assistant-window.test.ts test/unit/assistant-window-app.test.ts
  test/unit/assistant-switch.test.ts test/contract/assistant-two-machines.test.ts` — exit 0, 95 test-ов.
- Mutant «закрывать `pending` при каждом `load()`» — красные новый test и `keeps the user message, waits for the answer,
  and shows it`; mutant «закрывать без текста» — красный новый test.
- `pnpm typecheck`, `pnpm lint` — exit 0.

## Проверить себя

1. Почему правка в `load()` не закрывает ответ, который `send()` только что сохранил в этом же процессе?
   Ответ: `send()` пишет через `save()`, а тот сначала вызывает `load()`; к моменту записи первое чтение уже прошло, и
   ветка закрытия больше не выполняется.
   Строки: `src/main/assistant/window/view.ts:242-247`
2. Когда закрытый ответ попадает в `window.json`?
   Ответ: со следующей записью состояния; само чтение файл не пишет.
   Строки: `test/unit/assistant-window.test.ts:654-656`

## 6. Что нашёл review и что осталось

> VERIFIED
>
> PR #2901 (audit-code-2026-12-13/03), head d9dbf1ee6234a0ed56128c415ae95e23d6feb036, lens correctness, depth medium.
>
> - A live pending answer of this process cannot become failed: one AssistantWindow per process (app.ts:90 `shared ??=`), a single instance per data folder (index.ts:106), this.state is never reset to null, send() adds its answer through save() which calls load() first (view.ts:252), the Assistant switch (session/switch.ts:77) only calls changed(); the window state is not synced over Link.
> - On disk the old pending stays in window.json until the next write, and every start closes it again in memory; the renderer (AssistantPanel.tsx:385) reads view() from main, so the typing dots never show. «I was turned off before I answered.» fits.
> - Commands: pnpm install exit 0; vitest on the 4 brief files (95) and on assistant-settings, assistant-intro, assistant-card-closed exit 0; pnpm typecheck exit 0; check-feature-docs exit 0. Mutant «no closing in load()» — red (the new test); mutant «at: now when closing» — survived.
>
> Low (no block): no test checks that the closed answer keeps its time `at` (view.ts:245).
>
> Review depth: medium — ticket audit-code-2026-12-13 03
> Review tokens: 71343
