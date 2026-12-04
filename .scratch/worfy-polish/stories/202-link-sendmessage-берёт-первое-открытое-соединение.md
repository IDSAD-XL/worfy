# Code story — worfy-polish 202: Link: сообщение уходит в первое открытое соединение, в том числе полумёртвое

Kind: pr · Epic: worfy-polish · Ticket: 202 · PR: - · Language: ru

## 1. Что было не так

С одной Machine может быть открыто два соединения: обе стороны набирают друг друга. `sendMessage` брал первое открытое,
то есть самое старое. Если сеть под ним уже пропала, а ping ещё не успел его оборвать, сообщение (например смена доступа)
уходило в него и терялось. Test воспроизвёл это: при молчащем старом соединении B не получил ничего.

- Требование: [Что происходит](../issues/202-link-sendmessage-берёт-первое-открытое-соединение.md#что-происходит)

## 2. Сообщение уходит в самое новое открытое соединение

Code: `src/main/link/service.ts:738-749` · key lines: 747

```ts
  /**
   * Sends a service message to Linked machine `machineId` over the newest open connection to it;
   * throws when it is not connected. Not the oldest (worfy-polish 202): an older one may be open
   * here and dead on the network until its heartbeat cuts it, and the message would be lost there.
   * Not over every one: the other side would hand a note (notes.ts) on once per connection.
   */
  sendMessage<S extends z.ZodType>(machineId: string, message: LinkMessage<S>, payload: z.input<S>): void {
    const parsed = this.messages.outgoing(message, payload)
    const connection = this.newestConnection(machineId)
    if (connection === undefined) throw new Error(`link message ${message.name}: Machine ${machineId} is not connected`)
    connection.send({ t: 'msg', name: message.name, payload: parsed })
  }
```

- Что делает: сообщение идёт в соединение, открытое последним из ещё открытых; нет ни одного — ошибка, как раньше.
- Почему здесь: Ticket называет `sendMessage` в `src/main/link/service.ts`. Новое, а не все сразу — выбор автора, причина в «Итоге» тикета.
- Без него: смена доступа, заметка или ответ про Autopilot уходят в мёртвое соединение и не доходят до переподключения.
- Требование: [Что строить](../issues/202-link-sendmessage-берёт-первое-открытое-соединение.md#что-строить)
- Риски и пробелы test-ов: если мёртвым окажется как раз новое соединение, сообщение потеряется так же, как раньше со старым; test-а на этот случай нет.

## 3. Как выбирается новое соединение

Code: `src/main/link/service.ts:818-823` · key lines: 821

```ts
  /** The open connection to `machineId` that opened last, the one sendMessage uses; a set keeps the order connections were added in. */
  private newestConnection(machineId: string): LinkConnection | undefined {
    let newest: LinkConnection | undefined
    for (const connection of this.connections.get(machineId) ?? []) if (connection.isOpen) newest = connection
    return newest
  }
```

- Что делает: проходит соединения Machine в порядке добавления и оставляет последнее открытое; закрывающееся пропускает.
- Почему здесь: рядом с `openConnection`, которым по-прежнему пользуются вызовы (`call`, `connectionTo`); `accepts()` и `announced()` по умолчанию берут то же соединение, что `sendMessage`, — так обещают их комментарии.
- Без него: `accepts()` смотрел бы на `hello` старого соединения, а сообщение шло бы в новое.
- Требование: [Что строить](../issues/202-link-sendmessage-берёт-первое-открытое-соединение.md#что-строить)
- Риски и пробелы test-ов: только что открытое соединение ещё не прислало `hello` — `accepts()` на долю секунды скажет «нет».

## 4. Test: старое соединение открыто и молчит, новое живое

Code: `test/contract/link-server.test.ts:527-551` · key lines: 528,530,541,549

```ts
    // The older connection: open on A's side, but nothing on B's side reads it, not even a ping.
    const silent = await bareConnection(b, a)
    await expect.poll(() => a.service.isConnected(bId)).toBe(true)
    silent.pause()
    // The newer one, live on both sides.
    await a.service.connect(bId)
    await expect.poll(() => b.service.isConnected(aId)).toBe(true)
    const received: unknown[] = []
    b.service.registerMessage(projectsAccessMessage, (payload) => {
      received.push(payload)
    })
    const calls = new RemoteCalls(a.service, { warn: (message) => errors.push(message) })
    a.service.settings.set({ projectsAccess: true })
    a.service.settings.setLevel(bId, 'read')
    await expect.poll(() => received.at(-1)).toEqual({ on: true, level: 'read' })
    expect(calls.machines().find((machine) => machine.id === bId)?.online).toBe(true)
    // B's `hello` naming the message came over the live connection only: A asks the one it sends over.
    expect(a.service.accepts(bId, projectsAccessMessage)).toBe(true)
    expect(a.service.announced(bId)?.build).toEqual(expect.any(String))

    silent.resume()
    const code = closeCode(silent)
    a.service.revoke(bId)
    expect(await code).toBe(4003)
    await expect.poll(() => b.service.isConnected(aId)).toBe(false)
```

- Что делает: старое соединение B — голый WebSocket, который ничего не читает (`pause`), новое — живое. Смена уровня доступа на A через настоящий `RemoteCalls` доходит до B без переподключения; revoke закрывает оба соединения.
- Почему здесь: Ticket называет `test/contract/link-server.test.ts`; там уже есть `bareConnection` и `closeCode`.
- Без него: до правки B не получил ни одного сообщения (exit 1, `expected undefined`).
- Требование: [Готово, когда](../issues/202-link-sendmessage-берёт-первое-открытое-соединение.md#готово-когда)
- Риски и пробелы test-ов: настоящий обрыв сети не моделируется — молчит только сторона B; две настоящие Machine не проверялись.

## 5. Что сознательно не меняли

`call()` и `connectionTo()` берут первое открытое соединение, как раньше: `RemoteCalls` держится за одно соединение, пока
оно не закроется, и повторяет чтение по следующему. `revoke` и `stop` закрывают все соединения Machine, их код не тронут.

## 6. Как проверено

- `node scripts/vitest-electron.mjs test/contract/link-server.test.ts -t "worfy-polish 202"` — до правки exit 1, после — exit 0.
- 35 файлов unit и contract test-ов Link — exit 0 (673 passed); `pnpm typecheck` и `pnpm lint` — exit 0.
- 5 мутантов — каждый красный: `sendMessage` по старому; `accepts` по старому; `announced` по старому; без проверки `isOpen`; первое открытое вместо последнего.
- Review, раунд 1: мутант «`send` в каждое соединение» проходил все test-ы. Новый test с двумя живыми соединениями (`first`, затем `control`, затем `link.ping` по старому соединению) против него — exit 1 (`first` пришёл дважды), после правки — exit 0.

## Проверить себя

1. Почему сообщение не рассылается сразу во все открытые соединения?
   - Ответ: приёмник обработал бы его по разу на каждое соединение: заметка (notes.ts) была бы передана дальше дважды.
   - Строки: `src/main/link/service.ts:742`
2. Почему вместе с `sendMessage` поменялся и `accepts()`?
   - Ответ: `accepts()` отвечает, назвало ли сообщение то соединение, в которое оно уйдёт; иначе проверка смотрела бы на `hello` старого соединения, а сообщение шло бы в новое.
   - Строки: `src/main/link/service.ts:725`

## 7. Что нашёл review и что осталось

> VERIFIED (round 2, narrow; head c329a1bfd02ef61cfbcd2486bfd4509147707c83)
>
> PR #2587, worfy-polish/202: a Link message to a Machine goes to the newest open connection instead of the first one (which may be half-dead). Depth medium, two lenses.
>
> Round 1 (9b231209f): correctness VERIFIED; tests REJECTED — the rule "newest connection only, not every one" was held by no test (the mutant "send over every open connection" passed).
> Round 2 (test, «Итог», Code story; service.ts unchanged): the new test with two live connections to one Machine goes red against that mutant (`expected [ 'first', 'first' ] to deeply equal [ 'first' ]`) and green without it. Its wait is sound: the ping goes over the older connection and B handles a message frame synchronously, so a duplicate would already be recorded; the assertion is an exact count.
>
> Act on: none
> Consider: none
> Noted (low, no ticket):
> - service.ts:725 until the newest connection's hello arrives (one round trip) accepts() answers false and notes.ts:121 skips a Ticket note while the older connection may be live; now named in «Итог» (preferring a connection with hello would send to the possibly dead old one again — the original bug)
> - the test counts connections through the private `connections` field (one helper, no public list exists)
> Dismissed: none
>
> Ran: Link unit and contract tests (10 files on the new head, 294 passed, 1 skipped, exit 0; 22 files in round 1, exit 0), `pnpm typecheck` exit 0, `node scripts/check-feature-docs.mjs` exit 0.
> Not checked by the review: two real Machines and a real network drop.
>
> Review depth: medium — the ticket
> Review tokens: 239k subagent tokens as reported (both rounds)
