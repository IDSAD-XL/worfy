# Code story — worfy-polish 325: Готовая Wave не берёт влитый Ticket, чья отметка `done` ещё в пути

Kind: pr · Epic: worfy-polish · Ticket: 325 · PR: - · Language: ru

## 1. Что было не так

`land` вливает PR, а отметку done кладёт в docs queue. Если claim не дошёл до main, в файле Ticket-а всё ещё `open`. Готовая
Wave брала такой Ticket снова, и влитую работу мог получить второй агент.

- Требование: [Что происходит](../issues/325-готовая-wave-не-берёт-влитый-ticket.md#что-происходит)

## 2. Влитый Ticket не свободен

Code: `src/shared/workflow/waves.ts:291-291` · key lines: 291

```ts
    if ((ticket.state !== 'open' && ticket.state !== 'blocked' && ticket.state !== 'none') || isDone(ticket) || inFlight(ticket)) continue
```

- Что делает: пропускает сделанный Ticket, что бы ни говорила строка статуса: его нет ни в готовых, ни в ожидающих, ни в пропущенных.
- Почему здесь: Ticket называет `readyWave` и `isDone` в «Где в коде» и просит не писать второго правила.
- Без него: Autopilot отдавал бы влитый Ticket ещё раз, а очередь не шла бы к следующему Epic-у.
- Требование: [Готово, когда](../issues/325-готовая-wave-не-берёт-влитый-ticket.md#готово-когда)
- Риски и пробелы test-ов: отметку, которой в docs queue ещё нет, готовая Wave узнать не может. В собранном приложении не проверено.

## 3. Непрочитанная ветка не возвращает его в работу

Code: `src/shared/workflow/waves.ts:87-88` · key lines: 88

```ts
export const inWork = (ticket: Pick<Ticket, 'state'> & Partial<Pick<Ticket, 'unreadBranch' | 'donePending'>>): boolean =>
  !donePending(ticket) && (ticket.state === 'work' || (ticket.state === 'open' && ticket.unreadBranch !== undefined))
```

- Что делает: открытый Ticket с непрочитанной веткой считается взятым, но не тогда, когда его PR уже влит.
- Почему здесь: по `inWork` решают готовая Wave, `resumedTickets` и конец Wave; Ticket просит проверить `resumedTickets`.
- Без него: такой Ticket держал бы свои файлы, а продолженный run взял бы его в первую Wave.
- Требование: [Что делаем](../issues/325-готовая-wave-не-берёт-влитый-ticket.md#что-делаем)
- Риски и пробелы test-ов: сочетание собрано в unit test-е; настоящий reader с нечитаемой веткой и docs queue вместе не прогонялся.

## 4. «Ship ticket» отвечает так же

Code: `src/shared/actions/render-template.ts:172-182` · key lines: 172, 178

```ts
  if (donePending(ticket)) return { enabled: false, reason: `Ticket is merged (done pending #${ticket.donePending})` }
  if (ticket.state !== 'open') return { enabled: false, reason: STATE_REASONS[ticket.state] }
  if (launched) return { enabled: false, reason: launchedHint(ticket.num) }
  if (!ticket.blockedParsed) return { enabled: false, reason: unparsedText(ticket.blockedRaw) }
  const open = ticket.blockedNums.flatMap((num) => {
    const blocker = tickets.find((each) => each.epic === ticket.epic && each.num === num)
    if (blocker && isDone(blocker)) return []
    if (blocker && doneOnlyInBranch(blocker)) return [`${ticketNumber(num)} (done in branch ${blocker.fromBranch}, not merged)`]
    return [ticketNumber(num)]
  })
  if (open.length > 0) return { enabled: false, reason: `blocked by ${open.join(', ')}` }
```

- Что делает: влитый Ticket нельзя отдать агенту, причина стоит на кнопке. Как блокер он закрыт.
- Почему здесь: Ticket просит проверить всех, кто решает «Ticket свободен» по `open`; эта кнопка решала именно так.
- Без него: человек одним нажатием запускал бы агента на влитую работу.
- Требование: [Что делаем](../issues/325-готовая-wave-не-берёт-влитый-ticket.md#что-делаем)
- Риски и пробелы test-ов: сам вид кнопки в приложении не проверен.

## 5. Что сознательно не меняли

- Счёт «N of M», Stage Epic-а и колонка Ticket-а на рамке идут по статусу в файле, как у `epic-status`.
- Статус Ticket-а worfy не пишет: его поменяет flush docs queue.

## 6. Как проверено

- Новые test-ы были красными до правки; с `--repeats 9` зелёные, exit 0. 8 mutant-ов красные.
- Полный gate локально не запускался: полный run — в CI.

## Проверить себя

### 1. Почему нельзя было просто смотреть на `state === 'open'`?
Ответ: строка статуса отстаёт от main: код уже влит, а отметка done ждёт в docs queue. Свободен только Ticket, который `isDone` не считает сделанным.
Строки: `src/shared/workflow/waves.ts:291-291`

### 2. Чем опасна непрочитанная ветка у влитого Ticket-а?
Ответ: она значит «может быть, взят», и Ticket держал бы файлы и шёл бы в первую Wave продолженного run-а. Влитый PR сильнее этого сомнения.
Строки: `src/shared/workflow/waves.ts:87-88`
