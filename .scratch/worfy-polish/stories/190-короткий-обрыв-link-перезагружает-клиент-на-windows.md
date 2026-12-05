# Code story — worfy-polish 190: Короткий обрыв Link перезагружает клиент на Windows

Kind: pr · Epic: worfy-polish · Ticket: 190 · PR: - · Language: ru

## 1. Что было не так

Окно, которое показывает Linked machine, перезагружается, когда меняется её epoch (`src/renderer/projects/useProjects.ts`). Epoch
менялась при каждом новом соединении Link, даже через миллисекунды после обрыва. Подписки окна живут на той Machine в клиенте
соединения и пропадали вместе с ним, поэтому просто не менять epoch нельзя: окно осталось бы без событий.

- Требование: [Что происходит](../issues/190-короткий-обрыв-link-перезагружает-клиент-на-windows.md#что-происходит)

## 2. Клиент переживает соединение

Code: `src/main/link/service.ts:910-919` · key lines: 912, 916

```ts
  private leave(connection: LinkConnection, side: LinkSide): void {
    this.sides.delete(connection)
    if (this.stopped || side.peer.projectClient === null || !this.theirStream.has(connection)) {
      side.peer.close()
      return
    }
    const timer = setTimeout(() => this.dropAway(side), this.continueWithinMs)
    timer.unref()
    this.away.set(side, timer)
  }
```

- Что делает: соединение закрылось — его клиенты (на них держатся подписки) ждут `continueWithinMs`, по умолчанию 10 s, и только
  потом уничтожаются. Остановка сервиса, выключенный доступ и старая сборка на той стороне — сразу, как раньше.
- Почему здесь: Ticket называет `service.ts` (события `connected`/`disconnected`) и порог вроде 10 s; выбор порога — в «Итог».
- Без него: продолжать нечего, каждый обрыв — новая epoch и reload.
- Требование: [Что строить](../issues/190-короткий-обрыв-link-перезагружает-клиент-на-windows.md#что-строить)
- Риски и пробелы test-ов: 10 s после настоящего ухода Machine её клиенты ещё держат Terminal и watcher-ы.

## 3. Хранимые события

Code: `src/main/link/event-stream.ts:79-91` · key lines: 85, 88

```ts
  private mark(): EventMark {
    const n = this.last + 1
    return {
      s: this.current,
      n,
      keep: (text, bytes) => {
        this.last = n
        this.kept.push({ n, text, bytes })
        this.keptBytes += bytes
        while (this.keptBytes > KEPT_EVENTS_BYTES) this.keptBytes -= this.kept.shift()?.bytes ?? this.keptBytes
      },
    }
  }
```

- Что делает: нумерует событие и хранит его кадр; всё старше последних 4 MiB отбрасывается.
- Почему здесь: Ticket этот файл не называет; событие, которое было в пути, пропадает с соединением, и прислать его снова может
  только отправитель.
- Без него: окно без reload потеряло бы события обрыва — сообщения Session, вывод Terminal, состояние Layout.
- Требование: [Что строить](../issues/190-короткий-обрыв-link-перезагружает-клиент-на-windows.md#что-строить)
- Риски и пробелы test-ов: до 4 MiB памяти на соединение; при большем потоке (Browser) — reload, как раньше.

## 4. Ответ на просьбу продолжить

Code: `src/main/link/service.ts:926-947` · key lines: 930, 932, 944, 946

```ts
  private answerContinue(connection: LinkConnection, id: number, input: unknown): void {
    const asked = continueInputSchema.safeParse(input)
    const own = this.sides.get(connection)
    const found = asked.success ? this.sideOf(connection.machineId, asked.data.stream) : undefined
    const goes = asked.success && own !== undefined && found !== undefined && found.side !== own && found.side.stream.canContinue(asked.data.received)
    // Before the events: the other side knows then which stream they belong to.
    connection.answer(id, CONTINUE_CALL, { ok: true, value: goes })
    if (found === undefined) return
    if (!goes) {
      // Its windows start afresh: what they had is of no use any more.
      this.dropAway(found.side)
      return
    }
    clearTimeout(this.away.get(found.side))
    this.away.delete(found.side)
    if (found.connection !== undefined) this.sides.delete(found.connection)
    // Closed, not cut: the close frame of the other side, with its code for the journal, may still be on its way.
    found.connection?.close(1000, 'replaced by a newer connection')
    own.peer.close()
    this.sides.set(connection, found.side)
    found.side.stream.moveTo(connection, asked.data.received)
  }
```

- Что делает: находит клиентов той же Machine по имени потока, проверяет, что пропущенное хранится целиком, отвечает, уничтожает
  клиентов, сделанных для нового соединения, и переводит на него старых. Соединение, которое здесь ещё считается открытым, закрывается.
- Почему здесь: Ticket называет `service.ts`; ответ даёт сам сервис, потому что нужны соединение и порядок «ответ, затем
  события».
- Без него: сторона с окнами не узнает, остались ли подписки.
- Требование: [Что строить](../issues/190-короткий-обрыв-link-перезагружает-клиент-на-windows.md#что-строить)
- Риски и пробелы test-ов: поток и номер приходят по сети; чужая Machine поток не получит — id берётся из соединения.

## 5. Сторона с окнами

Code: `src/main/link/remote-calls.ts:274-292` · key lines: 280, 286, 288

```ts
  private current(id: string): LinkConnection | undefined {
    const tracked = this.track(id)
    if (tracked.connection?.isOpen === true) return tracked.connection
    const before = tracked.connection
    const next = this.service.connectionTo(id)
    if (next === before) return next
    if (before !== undefined) this.lose(tracked, before)
    tracked.connection = next
    if (next !== undefined) {
      next.once('close', () => this.follow(id))
      const { lost } = tracked
      if (lost !== null && !lost.expired) {
        tracked.asking = { held: [] }
        void this.ask(id, tracked, next, lost)
      } else this.startAfresh(tracked, next)
    }
    this.emit('changed')
    return next
  }
```

- Что делает: новое соединение в пределах порога сначала спрашивает, продолжает ли та сторона; иначе — новая epoch, как раньше.
- Почему здесь: это код клиента, который реагирует на переподключение; Ticket просил найти его на шаге 1.
- Без него: epoch меняется при каждом соединении.
- Требование: [Что строить](../issues/190-короткий-обрыв-link-перезагружает-клиент-на-windows.md#что-строить)
- Риски и пробелы test-ов: вызовы в обрыве ждут до 10 s. На двух настоящих Machine не проверено.

## 6. Обрыв с записью без ответа

Code: `src/main/link/remote-calls.ts:295-315` · key lines: 303, 309, 314

```ts
  private lose(tracked: Tracked, before: LinkConnection): void {
    tracked.asking = null
    if (tracked.lost !== null) {
      // Closed while it was asked: the next one is asked the same, in what is left of the time.
      if (tracked.lost.expired) this.settle(tracked)
      return
    }
    const stream = this.service.streamOf(before)
    if (stream === undefined || (this.unanswered.get(before) ?? 0) > 0) return
    const lost: Lost = {
      stream,
      received: tracked.received,
      expired: false,
      timer: setTimeout(() => {
        lost.expired = true
        this.wake(tracked)
      }, this.continueWithinMs),
    }
    lost.timer.unref()
    tracked.lost = lost
  }
```

- Что делает: запоминает обрыв и ждёт продолжения, только если все записи получили ответ; иначе `lost` пуст, вызовы сразу отвечают
  `is unreachable`, а следующее соединение начинает новую epoch. Срок кончает только timer.
- Почему здесь: решение review — половина команды в Terminal без второй половины хуже, чем reload; часы Machine могут уйти назад.
- Что не считается: `RENEWED_WRITES` — две записи, которые окно само повторяет раз в 20 s; иначе reload давал бы почти каждый обрыв.
- Без него: Enter, нажатый в обрыве, запустил бы обрезанную команду.
- Требование: [Что строить](../issues/190-короткий-обрыв-link-перезагружает-клиент-на-windows.md#что-строить)
- Риски и пробелы test-ов: обрыв под набор текста в Terminal по-прежнему перезагружает окно.

## 7. Причина разрыва

Code: `src/main/link/connection.ts:254-265` · key lines: 264

```ts
  private finish(code: number): void {
    if (this.closed) return
    this.closed = true
    clearInterval(this.heartbeat)
    for (const [id, waiting] of this.pending) {
      clearTimeout(waiting.timer)
      waiting.resolve({ ok: false, error: `call ${id}: the connection to the Linked machine closed` })
    }
    this.pending.clear()
    const { why } = this
    this.emit('close', code, why === undefined ? closedThere(code) : why.startsWith('socket error') ? `${why}, code ${code}` : why)
  }
```

- Что делает: отдаёт вместе с кодом причину словами; она идёт в строку `disconnected` журнала.
- Почему здесь: Ticket называет `connection.ts` и просит причину: пропущенный pong, закрытие с той стороны, ошибка сокета.
- Без него: в логе остаётся только факт разрыва.
- Требование: [Что строить](../issues/190-короткий-обрыв-link-перезагружает-клиент-на-windows.md#что-строить)
- Риски и пробелы test-ов: от ошибки сокета берётся код без текста — в тексте бывает адрес.

## 8. Что сознательно не меняли

Heartbeat и версия протокола 3 прежние. Старая сборка на любой стороне отбрасывает новые поля и ведёт себя как раньше. Renderer
не тронут: при прежней epoch он не перезагружает окно. Строка «is unreachable» на время обрыва осталась.

## 9. Как проверено

`node scripts/vitest-electron.mjs test/contract/link-short-drop.test.ts` — exit 0, 58 test-ов (до первой правки 19 из 28 красные);
все unit- и contract-test-ы модуля link — exit 0; `pnpm typecheck`, `pnpm lint` — exit 0. Мутанты: 17 в раунде 0, 28 в раунде 1,
12 в раунде 2, все красные, кроме одного равносильного. Gate fast не запускался (по брифу); e2e и Windows — в CI.

## Проверить себя

1. Почему мало не менять epoch, если соединение вернулось быстро?
   - Ответ: подписки окна держит клиент соединения на той Machine; без ожидания он уничтожен, и окно больше не получает событий.
   - Строки: `src/main/link/service.ts:910-919`
2. Почему ответ на `link.continue` уходит раньше, чем поток переводится на новое соединение?
   - Ответ: по ответу другая сторона узнаёт, какому потоку принадлежат события; до него она их только копит.
   - Строки: `src/main/link/service.ts:926-947`
3. Чего ждёт вызов, сделанный во время обрыва?
   - Ответ: следующего соединения или конца срока, а на новом соединении — ответа, продолжает ли та сторона. Если обрыв оставил
     запись без ответа — ничего: ответ `is unreachable` приходит сразу.
   - Строки: `src/main/link/remote-calls.ts:363-369`

## 10. Что нашёл review и что осталось

> VERIFIED
>
> Head 3843531ed. Round 1 (78289d95f): REJECTED by both lenses (a clock moved back during a drop stopped main; a lost write no longer led to a reload, so a cut command could run in a Terminal; six surviving mutants). Round 2 (e9d98f38a): tests VERIFIED; correctness REJECTED for one med (the write `browser.screen` every 20 s made nearly every drop a drop with a lost write). Round 3 (3843531ed, both lenses narrow): VERIFIED; 4 of 4 mutants red, 204 tests green.
>
> The rule now: the client of a dropped connection, its subscriptions and up to 4 MiB of missed events are kept 10 s for the same authenticated Machine; a drop that lost a write starts a new epoch as before and runs nothing that waited, except for two writes an idle Canvas renews by itself. ADR-0053 got a dated Amendment (the accepted text is untouched).
>
> Noted (low, no ticket): a Run closed in a drop whose window then closes stays open on the other Machine while the client lives, as before.
> Not verified: Windows, sleep and wake, two real machines (the manual item is the owner's); a drop the two sides notice more than 10 s apart still reloads.
>
> Review depth: medium — the ticket's line
> Review tokens: 503800 of three rounds as reported (cumulative)
