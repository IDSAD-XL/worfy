# Code story — audit-2026-12-21 06: Индекс transcript-ов уходит в main thread, только когда worker не загрузился

Kind: pr · Epic: audit-2026-12-21 · Ticket: 06 · PR: - · Language: ru

## 1. Что было не так

Индекс transcript-ов отвечает из worker-а, а в main thread переходит, если worker не работает. Условием перехода была
любая остановка worker-а до первого ответа. Поэтому один холодный вопрос дольше 30 s или нехватка памяти на нём
переводили разбор transcript-ов в main thread до restart-а, и окно тормозило.

- Требование: [Что происходит](../issues/06-индекс-transcript-ов-уходит-в-main-thread-только-когда-worker-не-загрузился.md#что-происходит)

## 2. Worker сам говорит, что загрузился

Code: `src/main/usage/transcript-index/worker.ts:11-17` · key lines: 17

```ts
const port = parentPort
if (port === null) throw new Error('The transcript index runs in a worker thread')
serve(
  port,
  startIndex(workerData as IndexStart, (changed) => port.postMessage({ changed } satisfies ChangeNote)),
)
port.postMessage({ ready: true })
```

- Что делает: сразу после загрузки worker шлёт первое сообщение, ещё до ответа на вопрос.
- Почему здесь: п. 1 «Что делаем» различает выход до первого сообщения и падение после загрузки; сообщение из `worker.ts` предложено в review PR #3220, раунд 1.
- Без него: worker, который загрузился и упал на первом вопросе, выглядел бы незагрузившимся, и индекс ушёл бы в main thread.
- Требование: [Что делаем, п. 1 и 2](../issues/06-индекс-transcript-ов-уходит-в-main-thread-только-когда-worker-не-загрузился.md#что-делаем)
- Риски и пробелы test-ов: ошибка при самой загрузке модуля, даже случайная, по-прежнему переводит индекс в main thread — так велит Ticket.

## 3. Client решает по выходу worker-а, было ли сообщение

Code: `src/main/usage/transcript-index/client.ts:148-164` · key lines: 151, 159, 161, 163

```ts
    // Its first message says that it loaded (worker.ts); any message does.
    let loaded = false
    worker.on('message', (reply: IndexReply) => {
      loaded = true
      this.settle(reply)
    })
    let cause: Error | null = null
    worker.on('error', (error: Error) => {
      cause = error
    })
    // Judged at the exit, which follows an error too: every message of the worker has come by then.
    worker.on('exit', (code) => {
      // One this side stopped (close) is no longer `this.worker`: that says nothing of its load.
      const notLoaded = !loaded && this.worker === worker
      if (this.worker === worker) this.worker = null
      this.fail(worker, Object.assign(cause ?? new Error(`The transcript index stopped (exit code ${code})`), { [STOPPED]: true }, notLoaded ? { [NOT_LOADED]: true } : {}))
    })
```

- Что делает: запоминает ошибку и ждёт выхода; ставит отметку «не загрузился», только если сообщений не было и worker не остановила сама worfy.
- Почему здесь: Ticket называет `client.ts` в «Где в коде»; к выходу все сообщения worker-а уже получены — так записано в комментарии.
- Без него: падение после загрузки не отличалось бы от сборки, где файла worker-а нет.
- Требование: [Что делаем, п. 1](../issues/06-индекс-transcript-ов-уходит-в-main-thread-только-когда-worker-не-загрузился.md#что-делаем)
- Риски и пробелы test-ов: порядок «сообщение раньше выхода» проверен отдельно, 200 запусков под Node из Electron; test-а на сам порядок нет.

## 4. Переход в main thread — только по этой отметке

Code: `src/main/usage/transcript-index/client.ts:187-196` · key lines: 192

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
- Риски и пробелы test-ов: `workerStopped` не менялся, поэтому Flight Recorder по-прежнему повторяет вопрос один раз.

## 5. Остановленный worker оставляет следующему то, что прочёл

Code: `src/main/usage/transcript-index/store.ts:30-34` · key lines: 34

```ts
/**
 * How long changes that go on may wait to be saved: well under the deadline of a question (QUESTION_DEADLINE_MS of
 * client.ts), so a worker stopped in a build longer than that leaves the next one what it read.
 */
export const SAVE_AT_LEAST_MS = 10_000
```

- Что делает: пока изменения идут без паузы, индекс пишется на диск не реже раза в 10 s, а не в 2 минуты.
- Почему здесь: review PR #3220, раунд 1, показало probe-ом: deadline 30 s останавливал каждый worker до первой записи, и долгая первая сборка не кончалась никогда; раньше её доделывал main thread.
- Без него: на больших transcript-ах учёт лимитов отвечал бы только ошибкой.
- Требование: [Что делаем, п. 2](../issues/06-индекс-transcript-ов-уходит-в-main-thread-только-когда-worker-не-загрузился.md#что-делаем)
- Риски и пробелы test-ов: пока Session пишет без пауз, её файл индекса переписывается чаще; цена на настоящих данных не измерена.

## 6. Файл, на котором оборвалась загрузка, откладывается

Code: `src/main/usage/transcript-index/store.ts:238-246` · key lines: 238, 242, 243, 246

```ts
    const cutOff = this.cutOff()
    const loading = this.markLoading()
    for (const file of names) {
      const path = join(this.files, file)
      if (file === cutOff) {
        this.setAside(path, 'its last load did not end')
        continue
      }
      loading.at(file)
```

- Что делает: имя загружаемого файла лежит в `usage-index/loading`; если оно осталось от прошлого запуска, этот файл уходит в `set-aside/`, и его часть индекса строится заново.
- Почему здесь: нехватку памяти `try` не ловит; риск назван в review Ticket-а 08.
- Без него: каждый новый worker умирал бы на том же файле: проверено настоящей нехваткой памяти, три worker-а подряд.
- Требование: [Что делаем, п. 2](../issues/06-индекс-transcript-ов-уходит-в-main-thread-только-когда-worker-не-загрузился.md#что-делаем)
- Риски и пробелы test-ов: worker, остановленный во время загрузки по другой причине, тоже отложит один исправный файл; его часть просто прочитается заново.

## 7. Test долгой сборки

Code: `test/contract/transcript-index-worker.test.ts:423-432` · key lines: 424, 429, 432

```ts
      const first = await worker()
      expect(first.answer).toBeNull()
      const kept = await readdir(join(saves, 'files'))
      expect(kept.length).toBeGreaterThan(0)
      let last = await worker()
      // The second one reads none of what the first saved, and goes on.
      expect(last.read.filter((name) => kept.includes(name))).toEqual([])
      expect(last.read.length).toBeGreaterThan(0)
      for (let n = 0; n < 6 && last.answer === null; n++) last = await worker()
      expect(last.answer).toEqual(expected)
```

- Что делает: сборка идёт дольше двух deadline-ов; первый worker остановлен, второй не читает того, что сохранил первый, и сборка кончается.
- Почему здесь: Ticket называет этот файл в «Где в коде»; test берёт настоящий `QUESTION_DEADLINE_MS`, поэтому интервал записи и deadline не разойдутся незаметно.
- Без него: интервал записи снова мог бы стать длиннее deadline.
- Требование: [Готово, когда, п. 1](../issues/06-индекс-transcript-ов-уходит-в-main-thread-только-когда-worker-не-загрузился.md#готово-когда)
- Риски и пробелы test-ов: время в test-е ведёт сам test; настоящая сборка дольше 30 s не запускалась.

## 8. Что сознательно не меняли

- Предел 30 s на вопрос остался прежним.
- Ожидание test-а «that never answered and hangs leaves the index to this thread…» изменено, как велит п. 3 «Что делаем»; test «that cannot start…» не тронут.
- `docs/features/flight-recorder.md` не менялся: он и так обещал main process, только когда worker не запустился.

## 9. Как проверено

- `node scripts/vitest-electron.mjs test/contract/transcript-index-worker.test.ts` — exit 1 до правок, exit 0 после, вместе с собранным worker-ом (`pnpm build` exit 0); с `--repeats 9` — exit 0.
- 13 mutant-ов условий в `client.ts`, `worker.ts` и `store.ts` — каждый краснит этот файл test-ов.
- `gate fast` на момент записи ждал очереди; его ответ — в описании PR.

## Проверить себя

### 1. Почему client решает по выходу worker-а, а не по самой ошибке?
Ответ: к выходу все сообщения уже получены, так что видно, успел ли worker сказать, что загрузился; выход бывает и после ошибки, и без неё.
Строки: `src/main/usage/transcript-index/client.ts:148-164`

### 2. Почему индекс пишется каждые 10 s, если worker всё равно сохраняет его при выходе приложения?
Ответ: worker, остановленный по deadline, при выходе ничего не пишет; без частой записи следующий начинал бы с нуля.
Строки: `src/main/usage/transcript-index/store.ts:30-34`

### 3. Что будет, если памяти не хватило при загрузке сохранённого файла?
Ответ: вопрос получит ошибку, следующий worker увидит имя этого файла, отложит его и пойдёт дальше.
Строки: `src/main/usage/transcript-index/store.ts:238-246`
