# Code story — audit-2026-12-21 06: Индекс transcript-ов уходит в main thread, только когда worker не загрузился

Kind: pr · Epic: audit-2026-12-21 · Ticket: 06 · PR: - · Language: ru

## 1. Что было не так

Индекс transcript-ов отвечает из worker-а, а в main thread переходит, если worker не работает. Условием перехода была
любая остановка worker-а до первого ответа. Поэтому один холодный вопрос дольше 30 s или нехватка памяти на нём
переводили разбор transcript-ов в main thread до restart-а, и окно тормозило.

- Требование: [Что происходит](../issues/06-индекс-transcript-ов-уходит-в-main-thread-только-когда-worker-не-загрузился.md#что-происходит)

## 2. У ошибки «worker не загрузился» своя отметка

Code: `src/main/usage/transcript-index/client.ts:23-30` · key lines: 24, 27, 30

```ts
/** Marks, beside STOPPED, the error of a question whose worker could not be loaded (audit-2026-12-21 ticket 06). */
const NOT_LOADED = Symbol('worker not loaded')

/** Whether the question failed because its worker could not be loaded: not made, or gone before its first message. */
const workerNotLoaded = (error: unknown): boolean => workerStopped(error) && NOT_LOADED in (error as object)

/** Whether a worker gone before its first message had loaded all the same: it ran out of memory on its first question. */
const outOfMemory = (error: Error): boolean => (error as { code?: unknown }).code === 'ERR_WORKER_OUT_OF_MEMORY'
```

- Что делает: рядом с отметкой «worker остановился» появляется вторая — «worker не загрузился»; нехватка памяти называется отдельно, по коду ошибки Node.
- Почему здесь: Ticket называет `client.ts` с `withFallback` и `workerStopped` в «Где в коде»; `workerStopped` не меняется, потому что по нему `src/main/flight-recorder/service.ts` повторяет вопрос.
- Без него: `withFallback` не отличил бы повисший worker от сборки, где файла worker-а нет.
- Требование: [Что делаем, п. 1](../issues/06-индекс-transcript-ов-уходит-в-main-thread-только-когда-worker-не-загрузился.md#что-делаем)
- Риски и пробелы test-ов: test бросает ошибку с кодом `ERR_WORKER_OUT_OF_MEMORY`, а не занимает память по-настоящему; настоящая нехватка памяти под Node из Electron проверена отдельно, один раз, код тот же.

## 3. Загрузился — значит, прислал хотя бы одно сообщение

Code: `src/main/usage/transcript-index/client.ts:151-161` · key lines: 153, 158, 160

```ts
    let loaded = false
    worker.on('message', (reply: IndexReply) => {
      loaded = true
      this.settle(reply)
    })
    const stopped = (cause: Error): void => {
      // One this side stopped (close) is no longer `this.worker`: that says nothing of its load.
      const notLoaded = !loaded && this.worker === worker && !outOfMemory(cause)
      if (this.worker === worker) this.worker = null
      this.fail(worker, Object.assign(cause, { [STOPPED]: true }, notLoaded ? { [NOT_LOADED]: true } : {}))
    }
```

- Что делает: при ошибке или выходе worker-а ставит отметку «не загрузился», только если сообщений от него не было, его не остановила сама worfy и дело не в памяти.
- Почему здесь: п. 1 «Что делаем»: «выход до первого сообщения»; нехватка памяти на первом вопросе приходит тоже до первого сообщения, а раздел «Что происходит» называет её частью дефекта, поэтому она исключена по коду.
- Без него: либо падение на первом вопросе снова уводило бы индекс в main thread, либо сборка без файла worker-а осталась бы без индекса.
- Требование: [Что делаем, п. 1 и 2](../issues/06-индекс-transcript-ов-уходит-в-main-thread-только-когда-worker-не-загрузился.md#что-делаем)
- Риски и пробелы test-ов: worker, который загрузился, ничего не прислал и упал на первом вопросе по другой причине, по-прежнему уводит индекс в main thread: worker не сообщает о загрузке, а `worker.ts` не входит в файлы Ticket-а.

## 4. Переход в main thread — только по этой отметке

Code: `src/main/usage/transcript-index/client.ts:186-195` · key lines: 191

```ts
    try {
      const answer = await ask(worker)
      answered = true
      return answer
    } catch (error) {
      if (answered || !workerNotLoaded(error)) throw error
      warn(`worfy: the transcript index runs in the main process: its worker did not start (${error instanceof Error ? error.message : String(error)})`)
      fallback ??= local()
      return ask(fallback)
    }
```

- Что делает: ошибка deadline и падение после загрузки уходят тому, кто спросил; следующий вопрос запускает новый worker.
- Почему здесь: Ticket называет `withFallback` местом дефекта; разбор вне main thread требует ADR-0116.
- Без него: поведение осталось бы прежним — переход при любой остановке до первого ответа.
- Требование: [Что делаем, п. 2](../issues/06-индекс-transcript-ов-уходит-в-main-thread-только-когда-worker-не-загрузился.md#что-делаем)
- Риски и пробелы test-ов: если первое чтение всегда дольше 30 s, вопрос будет получать ошибку, а не медленный ответ из main thread; на настоящих больших transcript-ах это не измерялось.

## 5. Test меняет ожидание, как велит Ticket

Code: `test/contract/transcript-index-worker.test.ts:308-312` · key lines: 309, 310, 311

```ts
  it.each<[how: string, first: () => Worker, deadlineMs: number, error: RegExp]>([
    ['hangs', () => fake('mute'), 300, /did not answer otherProjects within 300 ms/u],
    ['runs out of memory', () => running("port.on('message', () => { throw Object.assign(new Error('heap limit'), { code: 'ERR_WORKER_OUT_OF_MEMORY' }) })"), 10_000, /heap limit/u],
    ['quits after a note of changed files', () => running("port.postMessage({ changed: { sessions: null, at: 0 } }); port.on('message', () => process.exit(3))"), 10_000, /exit code 3/u],
  ])('that loaded and %s at its first question fails it; the next one starts another worker, never this thread', async (_how, first, deadlineMs, error) => {
```

- Что делает: три вида остановки на первом вопросе — повис, кончилась память, вышел после первого сообщения; каждый раз вопрос получает ошибку, второй worker отвечает, main thread не занят.
- Почему здесь: п. 3 «Что делаем»: прежний test закреплял переход повисшего worker-а в main thread, его ожидание меняется.
- Без него: дефект вернулся бы незаметно.
- Требование: [Готово, когда, п. 1](../issues/06-индекс-transcript-ов-уходит-в-main-thread-только-когда-worker-не-загрузился.md#готово-когда)
- Риски и пробелы test-ов: worker-ы здесь поддельные, с коротким deadline; настоящий собранный worker проверяют другие test-ы этого файла.

## 6. Что сознательно не меняли

- Предел 30 s на вопрос остался прежним.
- Test «that cannot start leaves the index to this thread, said once» не тронут; рядом добавлены случаи «не создаётся», «падает при загрузке», «выходит при загрузке».
- `docs/features/flight-recorder.md` и `docs/features/limits-ledger.md` не менялись: они уже обещали переход, только когда worker не запустился.

## 7. Как проверено

- `node scripts/vitest-electron.mjs test/contract/transcript-index-worker.test.ts` — exit 1 до правки (3 красных), exit 0 после.
- Семь mutant-ов условий в `client.ts` — каждый краснит этот файл test-ов, exit 1.
- `gate fast` на момент открытия PR ждал очереди; его ответ — в описании PR.

## Проверить себя

### 1. Почему нехватка памяти проверяется отдельно, если есть правило «до первого сообщения»?
Ответ: worker может исчерпать память на первом же вопросе, ещё ничего не прислав; по одному правилу он выглядел бы незагрузившимся, и тяжёлый разбор ушёл бы в main thread.
Строки: `src/main/usage/transcript-index/client.ts:151-161`

### 2. Что получит пользователь, если первый вопрос не уложился в deadline?
Ответ: этот вопрос закончится ошибкой, а следующий запустит новый worker; разбор в main thread не переходит.
Строки: `src/main/usage/transcript-index/client.ts:186-195`
