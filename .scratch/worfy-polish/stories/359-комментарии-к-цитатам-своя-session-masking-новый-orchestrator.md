# Code story — worfy-polish 359: Комментарии к цитатам и коду остаются у своей Session, уходят один раз и не пропадают у нового Orchestrator-а

Kind: pr · Epic: worfy-polish · Ticket: 359 · PR: - · Language: ru

## 1. Что было не так

Комментарий, начатый в Session A, сохранялся в Session B, открытую после неё. Раунд, в котором Masking скрыл значение, оставался в «Waiting to
send» и мог уйти второй раз. После «New Orchestrator Session» неотправленные комментарии к коду пропадали из Changes.

- Требование: [Что происходит](../issues/359-комментарии-к-цитатам-своя-session-masking-новый-orchestrator.md#что-происходит)

## 2. Popover читается по ключу своей Session

Code: `src/renderer/session/QuoteComments.tsx:149-149` · key lines: 149

```ts
  const popover = useQuotePopover(storeKey)
```

- Что делает: берёт popover из `quote-store.ts` по ключу Session, которая сейчас на экране; раньше он был состоянием панели, общей для всех Session.
- Почему здесь: `QuoteComments.tsx` назван в «Где в коде»; ключ `SessionPanel` не подошёл бы: временный id сменяется настоящим, и состояние пропало бы.
- Без него: Save пишет комментарий в чужую Session, а правка исчезает.
- Требование: [Что делаем](../issues/359-комментарии-к-цитатам-своя-session-masking-новый-orchestrator.md#что-делаем)
- Риски и пробелы test-ов: popover живёт в памяти окна: restart его закрывает.

## 3. Временный id стал настоящим

Code: `src/renderer/session/quote-store.ts:364-378` · key lines: 367, 370, 372, 375, 376

```ts
export function quotesRenamed(from: string, to: string, sameConversation: boolean): void {
  const viewed = liveKeys.get(from)
  liveKeys.delete(from)
  for (const message of onTheirWay) {
    if (message.sessionId !== from) continue
    message.sessionId = to
    message.key = `${nodeOf(message.key)}${to}`
  }
  if (!sameConversation) return
  const own = [...new Set([...known().keys(), ...popovers.keys()])].filter((key) => key.endsWith(`/${from}`))
  for (const key of new Set(viewed === undefined ? own : [...own, viewed])) {
    const next = `${nodeOf(key)}${to}`
    if (next !== key) moveQuotes(key, next)
  }
}
```

- Что делает: переносит комментарии, раунды и popover с временного id на настоящий, а сообщение в пути ведёт за Session при любой смене id; ключ, под которым их держит Session view, он узнаёт из `liveKeys`.
- Почему здесь: ключи знает только `quote-store.ts`; о смене id говорит событие `renamed` в `session/store.ts`.
- Без него: popover и комментарии новой Session Codex остались бы под uuid, которого больше нет.
- Требование: [Что делаем](../issues/359-комментарии-к-цитатам-своя-session-masking-новый-orchestrator.md#что-делаем)
- Риски и пробелы test-ов: раунд, чьё сообщение ждёт в очереди за `/clear`, остаётся у прежней беседы и сам не закрывается.

## 4. main говорит, другая ли это беседа

Code: `src/main/agent/session.ts:1467-1477` · key lines: 1468, 1476

```ts
        /** The conversation the Session had, also one it was to resume and had only a temporary id for. */
        const conversation = this.sdkSessionId
        this.sdkSessionId = event.sdkSessionId
        this.masker?.rekey(event.sdkSessionId)
        this.initModel = event.model
        if (event.sdkSessionId !== this.current) {
          const from = this.current
          this.current = event.sdkSessionId
          this.onRenamed(from, this.current)
          this.emit({ type: 'renamed', from, newConversation: conversation !== null && conversation !== event.sdkSessionId })
        }
```

- Что делает: сравнивает беседу, которая была у Session до `init`, с той, что назвал Vendor: другая — значит, был `/clear`.
- Почему здесь: прежнюю беседу знает только main: окно после загрузки и Session после restart-а не видели ни одного `init`.
- Без него: `/clear` первым сообщением после restart-а уносил бы комментарии и popover в новую беседу.
- Требование: [Что делаем](../issues/359-комментарии-к-цитатам-своя-session-masking-новый-orchestrator.md#что-делаем)
- Риски и пробелы test-ов: main старой версии поля не посылает, и окно решает по своему log-у; такой `/clear` там по-прежнему ошибка.

## 5. main называет текст, который получил агент

Code: `src/main/ipc/agent.ts:329-342` · key lines: 330, 335, 337, 340

```ts
      const give = (list: readonly Attachment[]): { text: string } | undefined => {
        if (answerText !== true) {
          session.send(text, list, masking)
          return undefined
        }
        let sent = text
        session.send(text, list, { ...masking, onText: (masked) => (sent = masked) })
        try {
          return { text: forCaller(event, session, sent, TEXT_SHAPE) }
        } catch {
          // Sent already: a text that could not be masked for a Linked machine is left out, and is no failure of the message.
          return undefined
        }
      }
```

- Что делает: отправляет сообщение и, если окно просило, отвечает текстом после Masking; Linked machine получает его замаскированным.
- Почему здесь: `src/main/ipc/agent.ts` назван в «Где в коде»; сам текст приходит из `Session.send`, второй раз ничего не маскируется.
- Без него: окно ждёт в transcript-е текст, которого там не будет, и предлагает отправить комментарии ещё раз.
- Требование: [Что делаем](../issues/359-комментарии-к-цитатам-своя-session-masking-новый-orchestrator.md#что-делаем)
- Риски и пробелы test-ов: main старой версии текста не называет: там раунд со скрытым значением ждёт, как раньше.

## 6. Раунд ушёл — его комментариев больше нет нигде

Code: `src/renderer/session/quote-store.ts:284-290` · key lines: 288, 290

```ts
export function markPending(key: string, round: PendingRound): void {
  const ids = new Set(round.comments.map((each) => each.id))
  const rest = (drafts: readonly QuoteComment[]) => drafts.filter((each) => !ids.has(each.id))
  changeQuotes(key, (state) => ({ ...state, drafts: rest(state.drafts), pending: [...state.pending.filter((each) => each.id !== round.id), round] }))
  for (const [name, state] of othersOfNode(key)) if (rest(state.drafts).length < state.drafts.length) changeQuotes(name, (now) => ({ ...now, drafts: rest(now.drafts) }), state.at)
  flushQuotes()
}
```

- Что делает: убирает отправленные комментарии из всех Session этого Node и сразу пишет в localStorage.
- Почему здесь: `quote-store.ts` один знает все Session Node-а; почему раньше запись откладывалась, не записано.
- Без него: после сбоя окна отправленный комментарий вернулся бы в tray и ушёл второй раз.
- Требование: [Что делаем](../issues/359-комментарии-к-цитатам-своя-session-masking-новый-orchestrator.md#что-делаем)
- Риски и пробелы test-ов: другое окно с тем же Project-ом держит свою копию в памяти и об отправке не узнаёт, как и раньше.

## 7. Комментарии к коду идут за новой Session

Code: `src/renderer/session/quote-store.ts:302-315` · key lines: 303, 308, 312, 313

```ts
export function bringCode(key: string): void {
  const code = codeElsewhere(key)
  if (code.length === 0) return
  const others = othersOfNode(key).filter(([, state]) => onCode(state.drafts).length > 0)
  const ids = new Set(code.map((each) => each.id))
  codeMoves += 1
  changeQuotes(key, (state) => ({ ...state, drafts: [...state.drafts.filter((each) => !ids.has(each.id)), ...code] }))
  // At the time they were changed last: giving comments away makes no Session a newer one (SESSIONS_KEPT).
  for (const [name, { at }] of others) {
    changeQuotes(name, (state) => ({ ...state, drafts: onMessages(state.drafts) }), at)
    wentTo(name, key)
  }
}

```

- Что делает: переносит неотправленные комментарии к коду от других Session этого Node к той, что на нём сейчас; комментарии к сообщениям не трогает.
- Почему здесь: вызывают его Session view и Changes: первым успевает любой из них.
- Без него: комментарии лежат в localStorage под старым id, и увидеть их негде.
- Требование: [Что делаем](../issues/359-комментарии-к-цитатам-своя-session-masking-новый-orchestrator.md#что-делаем)
- Риски и пробелы test-ов: переносятся комментарии всех Ticket-ов этого Node, не только открытого.

## 8. Send смотрит, какая Session работает на самом деле

Code: `src/renderer/changes/line-comments.tsx:512-515` · key lines: 512, 513, 515

```ts
      const key = isTemporaryId(live.id) ? storeKey : quoteKey(projectId, to.nodeId, live.id)
      bringCode(key)
      // The comments as the store holds them now: one removed while the Session started does not go.
      const drafts = readQuotes(key).drafts
```

- Что делает: берёт ключ по id Session, которую Send только что поднял, и переносит к ней комментарии к коду до того, как собрать сообщение.
- Почему здесь: `line-comments.tsx` назван в «Где в коде»; список «To» обновляется только при чтении.
- Без него: после «New Orchestrator Session» без Refresh новой Session ушли бы и комментарии к сообщениям прежней.
- Требование: [Что делаем](../issues/359-комментарии-к-цитатам-своя-session-masking-новый-orchestrator.md#что-делаем)
- Риски и пробелы test-ов: настоящий Claude Code и Codex в test-ах не запускались.

## 9. Что сознательно не меняли

- Раунды в «Waiting to send» остаются у Session, которая их отправила: перенос мог бы отправить их дважды.
- Формат записи в localStorage прежний: старая и новая версия читают одно и то же.

## 10. Как проверено

- Новые test-ы на старом коде красные (20), на новом зелёные; изменённые файлы с `--repeats 9` — exit 0.
- 24 mutant-а, все красные. `pnpm lint`, `pnpm typecheck` — exit 0. gate fast не запускался: полный run — CI. Windows не проверялась.

## Проверить себя

### 1. Почему `text` приходит только по просьбе окна?
Ответ: окно старой версии проверяет ответ своей схемой и отклонило бы его. Человек увидел бы ошибку и отправил сообщение ещё раз.
Строки: `src/main/ipc/agent.ts:329-342`

### 2. Человек набрал `/clear` с открытым popover-ом. Куда он денется?
Ответ: останется у прежней беседы: main называет другую беседу, и `quotesRenamed` ничего не переносит.
Строки: `src/main/agent/session.ts:1467-1477`

### 3. Почему отправленный раунд пишется в localStorage сразу?
Ответ: иначе сбой окна вернул бы комментарии в tray, хотя агент их уже получил.
Строки: `src/renderer/session/quote-store.ts:284-290`
