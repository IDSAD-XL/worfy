# Code story — worfy-perf 05: Push вместо опросов на каждую Session: общий scheduler, слияние ≤ 1/s, без изменений — ничего; окна списка агентов Product Session

Kind: pr · Epic: worfy-perf · Ticket: 05 · PR: - · Language: ru

## 1. Что было не так

Каждая Session в renderer спрашивала main по своему таймеру: деревья Subagent-ов раз в 2–5 s, сигналы Binding-ов раз в
3 s, живые Session раз в 2 s, бейджи проверок раз в 10 s, и ещё раз на каждое событие. Ответ без изменений создавал новые
объекты. Список агентов Product Session читал 2 MB transcript-а каждого идущего агента раз в 5 s, внахлёст и без отмены.

- Требование: [Что происходит](../issues/05-push-вместо-опросов-общий-scheduler.md#что-происходит)

## 2. Scheduler: события ключа сливаются в одно чтение

Code: `src/main/push/scheduler.ts:246-260` · key lines: 247, 248, 253, 259

```ts
  private want(entry: Entry, { lagMs = 0, gapMs = GAP_MS }: TouchOptions): void {
    const changed = this.clock.now() - Math.max(0, lagMs)
    const at = Math.max(changed + COLLECT_MS - Math.min(entry.readMs, READ_AHEAD_MS), entry.readAt + gapMs)
    entry.dueAt = Math.min(entry.dueAt, at)
  }

  private freshDueOf({ freshAt, pace: { safetyMs = SAFETY_MS } }: Entry): number {
    return freshAt + Math.max(safetyMs, SAFETY_MS)
  }

  /** When the key is read next; Infinity — while it is read or none of its clients can be sent to, or never. */
  private nextOf(entry: Entry): number {
    if (entry.reading !== null || [...entry.subscribers.values()].every(({ client }) => this.outboxes.get(client)?.waiting.has(entry.key) === true)) return Infinity
    return Math.max(Math.min(entry.dueAt, this.freshDueOf(entry)), entry.sentAt + GAP_MS, entry.notBefore)
  }
```

- Что делает: событие назначает ключу срок чтения — 950 ms от самого изменения минус длительность прошлого чтения; следующие
  события срок не сдвигают. Чтения не бывает раньше чем через 1 s после отправки. Независимо от событий ключ читается раз в
  30 s или реже, если так сказал источник. Ключ, чьи клиенты все ждут медленного соединения, не читается.
- Почему здесь: Ticket называет `src/main/push/scheduler.ts` и предел «≤ 1 раза в секунду на ключ» (Q1). Почему вычитается
  задержка события и чтения — требование «видно не позже чем через 1 s».
- Без него: десять событий за секунду дали бы десять чтений и отправок; пропущенное событие файла не нашлось бы.
- Требование: [Что строить, пункты 1, 2 и 4](../issues/05-push-вместо-опросов-общий-scheduler.md#что-строить)
- Риски и пробелы test-ов: изменение, которое пришло во время чтения, видно через 1 s после отправки плюс чтение. Test-ы
  идут на test-часах; нагрузка машины в них не входит.

## 3. Равный ответ не отправляется

Code: `src/main/push/scheduler.ts:338-355` · key lines: 338, 339, 340, 351, 352

```ts
    if (entry.update !== null && isDeepStrictEqual(entry.update.result, result)) return
    entry.update = { version: ++this.versions, result }
    for (const subscriber of [...entry.subscribers.values()]) if (subscriber.answered) this.send(entry, entry.update, subscriber)
  }

  /** Sends the key's answer to a client, or has it wait for the one before it to be out. */
  private send(entry: Entry, update: PushUpdate<unknown>, subscriber: Subscriber): void {
    const { client } = subscriber
    if (client.isDestroyed()) {
      this.close(client.id, entry.key)
      return
    }
    const outbox = this.outboxOf(client)
    if (outbox?.busy === true) {
      outbox.waiting.add(entry.key)
      return
    }
    entry.sentAt = this.clock.now()
```

- Что делает: ответ сравнивается с прошлым; новый получает версию и уходит каждому подписчику. Тот, чей первый ответ ещё в
  пути, получит его ответом на свой вызов. Клиент другой Machine, чьё прошлое обновление ещё не ушло, ждёт, и потом уходит
  последний ответ.
- Почему здесь: Ticket: «Scheduler сравнивает ответ с прошлым по версии или hash и не отправляет его, если он тот же».
  Почему сравнение по содержимому, а не по hash, — not recorded.
- Без него: каждый тик будил бы подписчиков, и деревья Subagent-ов были бы новыми объектами; медленное соединение копило бы
  обновления в памяти (ревью измерило 43 MB за 25 s).
- Требование: [Что строить, пункт 2](../issues/05-push-вместо-опросов-общий-scheduler.md#что-строить)
- Риски и пробелы test-ов: сравнение идёт в main thread; на ответе 2,4 MB fixture оно занимало 2–3 ms.

## 4. Transcript index говорит main, чьи файлы изменились

Code: `src/main/push/transcripts.ts:32-37` · key lines: 34, 35, 36

```ts
function touchTranscripts(push: PushScheduler, { sessions, at }: TranscriptChange): void {
  const lagMs = Date.now() - at
  if (sessions === null) push.touch(ANY_SESSION, { lagMs, gapMs: ANY_SESSION_MS })
  else for (const sessionId of sessions) touchSession(push, sessionId, lagMs)
  push.touch(CHECKS_TOPIC, { gapMs: CHECKS_OF_TRANSCRIPTS_MS })
}
```

- Что делает: названные worker-ом Session перечитываются; `null` (watch упал, worker остановился) — все. Бейджи проверок
  перечитываются из-за transcript-а не чаще раза в 10 s.
- Почему здесь: Ticket: «Источник — событие файла или worker-а (Ticket 04)». 10 s — прежний темп опроса `checks.get`.
- Без него: остановка worker-а оставила бы подписчиков без обновлений до страховочного тика.
- Требование: [Что строить, пункты 1 и 5](../issues/05-push-вместо-опросов-общий-scheduler.md#что-строить)
- Риски и пробелы test-ов: recursive watch на Windows и Linux может терять события; это закрывает только тик.

## 5. Renderer: версии, та же ссылка и старая Machine

Code: `src/renderer/push.ts:130-153` · key lines: 137, 142, 148, 150, 151

```ts
  const take = (key: Key<I, T>, result: PushedResult<T>, asked: number | null): void => {
    if (result.ok) works(key)
    else {
      failing.add(key)
      if (!told.has(result.error)) console.error(`${names.ask} failed:`, result.error)
      told.add(result.error)
    }
    const changed = result.ok && !(key.value !== undefined && sameData(key.value, result.value))
    if (changed) key.value = result.value
    onResult(key.input, result, changed, asked)
  }
  const takeUpdate = (key: Key<I, T>, { version, result }: { version: number; result: PushedResult<T> }): void => {
    if (version <= key.version) return
    key.version = version
    take(key, result, null)
  }
  const tick = (): void => {
    for (const key of keys.values()) {
      if (key.pushed) continue
      key.ticks += 1
      const every = Math.max(pollEvery, key.failures === 0 ? 1 : Math.min(2 ** (key.failures - 1), FAILED_TICKS))
      if (key.ticks >= every && (key.known || polled(key.input))) void read(key)
    }
  }
```

- Что делает: обновление старее показанного отбрасывается, тот же ответ помечается «не изменился», и store остаётся прежним.
  Таймер один на окно и спрашивает только ключи, которые main не шлёт, а неудавшиеся — всё реже, до раза в минуту.
- Почему здесь: Ticket: «Renderer подписывается, а не опрашивает». Старая worfy на другой Machine не знает новых каналов;
  без запасного опроса её окно перестало бы обновляться.
- Без него: ответ на подписку, пришедший позже события, вернул бы старое дерево.
- Требование: [Что строить, пункты 3 и 7](../issues/05-push-вместо-опросов-общий-scheduler.md#что-строить)
- Риски и пробелы test-ов: старая Machine опрашивается раз в 5 s (раньше 2–3 s); с настоящей старой worfy не проверялось.

## 6. Бейджи: подписка только с фокусом

Code: `src/renderer/canvas/badges/use-checks.ts:161-182` · key lines: 165, 170, 171, 175

```ts
function sync(key: string): boolean {
  const poller = pollers.get(key)
  if (!poller) return false
  const before = poller.open
  const input = focused() ? inputOf(key, poller) : null
  const changed = JSON.stringify(before) !== JSON.stringify(input)
  if (changed) {
    poller.open = input
    // The new subscription first: nothing is lost between the two.
    if (input !== null) pushed.open(input)
    if (before !== null) pushed.close(before)
  }
  const wanted = signatureOf(inputOf(key, poller))
  // The focus may go before the subscription answers: then this asks, also for what failed before.
  const asks = input === null && poller.shown !== wanted && poller.tried !== wanted
  if (input !== null) poller.tried = null
  if (asks) {
    poller.tried = wanted
    void fetchChecks(key)
  }
  return input === null ? asks : changed
}
```

- Что делает: с фокусом окно подписано с нынешними ветками, без фокуса — нет; без фокуса ответ берётся один раз, если для этих
  веток ещё ничего не показано (фокус мог уйти раньше ответа на подписку).
- Почему здесь: Ticket: «только пока у окна фокус, `gh` не чаще, чем сейчас». Предел `gh` в `PrTracker` не тронут.
- Без него: окно без фокуса заставляло бы main запускать git и gh.
- Требование: [Что строить, пункт 5](../issues/05-push-вместо-опросов-общий-scheduler.md#что-строить)
- Риски и пробелы test-ов: ветка, изменённая руками без строки в transcript-е, видна до 30 s (было до 10 s).

## 7. Окно 2 MB не читается, если файл не вырос

Code: `src/main/claude-home/tail.ts:208-211` · key lines: 209, 211

```ts
    const { fileId, size } = await fileFacts(handle)
    signal?.throwIfAborted()
    const fileEnd: FileEnd = { size, fileId }
    if (known !== undefined && known.size === size && known.fileId === fileId) return { lines: [], offsets: [], start: 0, cursor: { offset: 0, fileId }, reset: false, bytesRead: 0, end: fileEnd, unchanged: true }
```

- Что делает: вызывающий называет, где файл кончался; если он кончается там же, main отвечает `unchanged`, не читая. Отменённое
  чтение падает до следующего куска.
- Почему здесь: Ticket: «окно 2 MB читается только если файл вырос; чтение отменяется, когда список закрыт».
- Без него: каждые 5 s main читал бы и разбирал 2 MB на каждого идущего агента.
- Требование: [Что строить, пункт 6](../issues/05-push-вместо-опросов-общий-scheduler.md#что-строить)
- Риски и пробелы test-ов: файл, переписанный на месте с тем же размером, считается прежним; transcript только дописывается.

## 8. Что сознательно не меняли

`SubagentReader`, `BindingSignalReader`, registry, предел `gh` и каналы, которые спрашивают один раз, не тронуты: старая worfy
на другой Machine зовёт их по-прежнему. `test/perf/known/05-all-at-once.ts` удалён после Ticket-а 10: оставшийся блок был у Flight
Recorder-а, измерено копией сценария без него.

- Требование: [Что строить, пункт 8](../issues/05-push-вместо-опросов-общий-scheduler.md#что-строить)

## 9. Как проверено

Test-ы затронутых модулей, gate fast, `pnpm typecheck`, `pnpm lint`; команды, exit code и числа budget-а — в «Итог» Ticket-а. e2e
и кадры локально не запускались.

- Требование: [Test-ы](../issues/05-push-вместо-опросов-общий-scheduler.md#test-ы)

## Проверить себя

1. Почему срок чтения ключа не сдвигается каждым новым событием, а равный ответ всё же тратит чтение?
   - Ответ: срок — минимум из назначенных, иначе при непрерывной записи чтение не наступило бы никогда. Узнать, что ответ тот
     же, можно только прочитав его; не отправляется он уже после сравнения.
   - Строки: `src/main/push/scheduler.ts:249`, `src/main/push/scheduler.ts:338`
2. Что увидит окно, если worker transcript index-а упал, а файл изменился после этого?
   - Ответ: остановка worker-а сообщается как «могло измениться всё», ключи перечитываются, и вопрос запускает новый worker.
     Если и это событие пропало, изменение найдёт страховочный тик.
   - Строки: `src/main/push/transcripts.ts:34`, `src/main/push/scheduler.ts:253`
3. Почему ответ на подписку не заменяет событие, пришедшее раньше него?
   - Ответ: у ответа версия меньше показанной, и он отбрасывается.
   - Строки: `src/renderer/push.ts:142`

## 10. Что нашёл review и что осталось

> VERIFIED
>
> Head f4d6738e9 (code 33c5db111). Three lenses, depth high.
> - Tests and module boundaries: VERIFIED in rounds 2 and 3 (c9be090fc). The rebase on 7607fb479 changed only the context of a comment (range-diff); then the known file of the budget scenario was deleted.
> - Correctness: the whole diff, first run on 7585dcf31 — REJECTED: one med (a window that lost the focus before the first answer of checks.watch showed no badges until the focus came back). Fixed on f4d6738e9, VERIFIED in a narrow round by the same reviewer; the tests of the fix are red on the old code.
>
> Consider (low, not fixed): a second checks.get per unseen set of branches when the focus changes several times while the first is in flight (use-checks.ts:155); a live Session may show only by the 30 s tick when transcripts change more often than every 150 ms (claude-home.ts:78).
> Accepted delays, confirmed by the owner 2026-12-02: HEAD or branch changed by hand 30 s, GitHub answer 90 s, lost file event 30 s, idle Session 5 min.
> Not verified: real focus in Electron, a second live machine, an older worfy; the manual item of the ticket.
> Gate fast of the implementer on 33c5db111 was red by two time limits under load 41 (heavy-user-fixture.test.ts, getting-started-state.test.ts); the merge waits for ci-ok of this head. The CI run 46871430050 of the old head 7585dcf31 was red once on harness-evals-outcome.test.ts (exit code 2304, worfy-polish 196), one rerun by the owner's word, green.
>
> Review depth: high — the ticket's line
> Review tokens: not measured
