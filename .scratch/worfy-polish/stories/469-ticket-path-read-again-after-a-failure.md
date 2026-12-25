# Code story — worfy-polish 469: Путь Ticket-а, прочитанный при сбое GitHub, читается снова

Kind: pr · Epic: worfy-polish · Ticket: 469 · PR: - · Language: ru

## 1. Что было не так

GitHub не ответил, и путь Ticket-а в Done собрался без PR, CI и возвратов. Такой путь хранился как готовый: GitHub давно отвечает, а неполные числа стоят в popover-е и в Returns Epic-а до перезапуска worfy.

- Требование: [Что происходит и что делаем](../issues/469-ticket-path-read-again-after-a-failure.md#что-происходит-и-что-делаем)

## 2. Когда сохранённый путь устарел

Code: `src/main/flight-recorder/ticket-path-reader.ts:448-454` · key lines: 451, 452, 453

```ts
  private stale(entry: Entry, ref: TicketRef, byHand = false): boolean {
    if (entry.standing !== standingOf(ref)) return true
    if (entry.state === null) return false
    const retry = entry.state.state === 'failed' ? 'now' : entry.state.retry
    if (retry === undefined) return false
    return (byHand && retry === 'now') || this.now() - entry.state.at >= POLL_INTERVAL_MS
  }
```

- Что делает: путь со сбоем устаревает через 5 минут, как и чтение, которое не удалось. Причина, которая сама не пройдёт, поля `retry` не имеет, и такой путь не устаревает. Retry человека не ждёт, только если прошлое чтение не запускало gh.
- Почему здесь: ticket называет `stale()` и просит разделить причины в данных, а не по тексту.
- Без него: сбой GitHub оставался бы ответом до перезапуска, либо gh запускался бы снова и там, где читать нечего.
- Требование: [Что происходит и что делаем](../issues/469-ticket-path-read-again-after-a-failure.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: репозиторий без remote на GitHub тоже выглядит как «не ответил». Его gh спросит раз в 5 минут, пока путь открывают.

## 3. Старый путь остаётся на экране

Code: `src/main/flight-recorder/ticket-path-reader.ts:227-238` · key lines: 230, 235, 236

```ts
  get(projectId: string, ref: TicketRef, { retry = false }: { retry?: boolean } = {}): TicketPathState {
    const entry = this.entries.get(this.key(projectId, ref))
    // A path stays while its Ticket is read again, by the poll or by this call.
    const kept = !retry && entry?.state?.state === 'read' && entry.standing === standingOf(ref) ? entry.state : READING
    if (entry?.running) {
      if (kept === READING) void this.read(projectId, ref)
      return kept
    }
    if (entry?.state && !this.stale(entry, ref, retry)) return entry.state
    void this.fetch(projectId, ref)
    return kept
  }
```

- Что делает: открытый popover получает прежний путь сразу, а новое чтение идёт за ним. На Retry ответ другой: «reading», если чтение началось, и прежний путь, если ещё рано.
- Почему здесь: ticket просит оставить старый путь на экране, пока идёт чтение.
- Без него: вместо пути человек видел бы «Reading…», а после Retry не знал бы, спросили ли GitHub.
- Требование: [Что происходит и что делаем](../issues/469-ticket-path-read-again-after-a-failure.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: при простом открытии popover не говорит, что путь перечитывается.

## 4. Returns держится в 1 + N

Code: `src/main/flight-recorder/ticket-path-reader.ts:291-298` · key lines: 293, 294, 295

```ts
      // Kept at the start: the interval of a source that did not answer may end while this loop runs, and a read by its
      // own branch then would pass 1 + N calls.
      const kept = unread.includes(listed) ? undefined : this.entries.get(this.key(projectId, ref))
      if (kept?.running === null && kept.state?.state === 'read' && kept.standing === standingOf(ref)) {
        paths.push({ ticket: ticketIdOf(ref), state: kept.state })
        continue
      }
      paths.push({ ticket: ticketIdOf(ref), state: await this.settled(projectId, ref, own) })
```

- Что делает: что перечитывать, решается один раз, в начале. Путь, у которого 5 минут кончились посреди сводки, берётся как был.
- Почему здесь: ticket просит прежний предел, 1 + N вызовов gh на N Ticket-ов.
- Без него: такой Ticket читался бы отдельно, двумя вызовами вместо одного.
- Требование: [Что происходит и что делаем](../issues/469-ticket-path-read-again-after-a-failure.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: чтение, которое совсем не удалось и устарело посреди сводки, по-прежнему идёт своей веткой; это прежнее поведение, у него есть test.

## 5. Poll не удваивает вызовы

Code: `src/main/flight-recorder/ticket-path-reader.ts:413-415` · key lines: 414

```ts
      // GitHub did not answer for it when it was asked for within the interval: this poll does not ask again.
      if (entry?.state?.state === 'read' && entry.state.retry === 'later' && !entry.polled && !this.stale(entry, ref)) continue
      this.left -= GH_CALLS_PER_TICKET
```

- Что делает: пропускает Ticket, о котором GitHub только что спрашивало окно и не получило ответа. Свои чтения poll не пропускает: между ними и так 5 минут по таймеру.
- Почему здесь: квота GitHub общая, поэтому GitHub, который не отвечает, о Ticket-е спрашивают не чаще раза в 5 минут.
- Без него: просьба окна и шаг таймера спросили бы об одном Ticket-е дважды подряд.
- Требование: [Что происходит и что делаем](../issues/469-ticket-path-read-again-after-a-failure.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: Ticket, который сменил состояние, спрашивается сразу; это правило ticket-а 456.

## 6. Retry говорит, что из него вышло

Code: `src/renderer/pipeline/TicketPath.tsx:83-95` · key lines: 86, 87, 89

```tsx
  const retry = (): void => {
    const shownAt = view.kind === 'read' ? view.at : null
    setSaid(`Reading the path of ${nameOf(ref)} again…`)
    void invoke('ticketPath.get', { projectId, epic, num, retry: true }).then((result) => {
      if (!result.ok) setSaid(`Not read again: ${readableReason(result.error)}`)
      // Main gives the path on screen back while the interval of its reader has not passed (POLL_INTERVAL_MS).
      else if (result.value.state === 'read' && result.value.at === shownAt) setSaid('GitHub was asked less than 5 minutes ago: retry a little later.')
      else if (result.value.state !== 'reading') {
        setView(viewOf(result.value))
        setSaid(null)
      }
    })
  }
```

- Что делает: просит main прочитать путь снова и пишет рядом с кнопкой, что происходит: читается, рано, не дошло до Machine. Путь остаётся на экране.
- Почему здесь: ticket просит Retry в `TicketPath.tsx`. Тот же канал чтения работает на Linked machine и на экране read-only.
- Без него: нажатие в первые 5 минут выглядело бы как сломанная кнопка.
- Требование: [Что происходит и что делаем](../issues/469-ticket-path-read-again-after-a-failure.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: вид в окне Electron не проверялся. Если новый путь пришёл без причин, кнопка исчезает, и focus с неё теряется.

## 7. Что сознательно не меняли

- Прежняя сводка Returns на время чтения всё так же сменяется на «Reading the paths…».
- Предел poll-а, 30 вызовов gh за 5 минут, прежний.

## 8. Как проверено

- Test-ы всех пунктов были красными до исправления; mutant-ы и команды с exit code — в «Итоге» ticket-а.
- gate fast, e2e, окно Electron и Windows не запускались.

## Проверить себя

### 1. Почему Retry иногда не запускает gh?
Ответ: квота GitHub общая для всего account-а. Если прошлое чтение спрашивало GitHub, следующее идёт не раньше чем через 5 минут, и кнопка об этом говорит.
Строки: `src/main/flight-recorder/ticket-path-reader.ts:448-454`

### 2. Зачем poll различает свои чтения и просьбы окна?
Ответ: чтение кончается позже шага таймера, и к следующему шагу ему меньше 5 минут. Без различия poll пропускал бы собственные Ticket-ы через раз.
Строки: `src/main/flight-recorder/ticket-path-reader.ts:413-415`
