# Code story — worfy-polish 492: Потерянный ответ Linked machine: второй Pass в Acceptance и вопрос от Card

Kind: pr · Epic: worfy-polish · Ticket: 492 · PR: - · Language: ru

## 1. Что было не так

Link терял ответ на Pass, пока на той Machine стартовал Orchestrator. Окно писало «Refused», человек нажимал ещё раз, и в очередь вставали два одинаковых решения. Отдельно: диалог вопроса от Card переживал перезагрузку окна, и его Send никому не отвечал.

- Требование: [Что происходит и что делаем](../issues/492-lost-answers-over-the-link.md#что-происходит-и-что-делаем)

## 2. main не берёт второе решение, пока первое в силе

Code: `src/main/acceptance/service.ts:207-211` · key lines: 209

```ts
    const waiting = this.waitingItem(projectId, decision)
    const sent = this.sentOn(projectId, waiting.ticket, waiting.item, this.timing.now())
    if (sent?.state === 'sent') {
      throw new Error(`The decision on item ${decision.item} of ${decision.epic} ${nn(decision.num)} is already sent (${sent.verdict}): it waits for its line in the Ticket`)
    }
```

- Что делает: если отметка пункта читается Sent, отвечает, что решение уже отправлено, и ничего не шлёт.
- Почему здесь: ticket называет `checkDecision`. Состояние отметки считает `sentOn`, та же функция, что рисует строку, поэтому «Send again» после 24 часов и сдвинувшийся пункт проходят.
- Без него: второе нажатие уходит вторым `/worfy:owner-check`.
- Требование: [Что происходит и что делаем](../issues/492-lost-answers-over-the-link.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: worfy на той Machine без этого исправления второе решение примет. Если отметку не удалось записать на диск, второе решение тоже пройдёт.

## 3. Проверка, отправка и отметка — по одному решению за раз

Code: `src/main/actions/launch.ts:589-591` · key lines: 589, 590

```ts
    const sent = this.deciding.then(send)
    this.deciding = sent.catch(() => undefined)
    return sent
```

- Что делает: следующее решение ждёт, пока предыдущее поставит отметку Sent или упадёт.
- Почему здесь: отметка появляется только после отправки. Два нажатия, которые ждут один старт Orchestrator-а, проходят проверку подряд, пока отметки ещё нет. Файла в ticket-е не было, это сказано в разделе «Итог».
- Без него: проверка из шага 2 есть, а два сообщения всё равно уходят; test с двумя Machine краснеет.
- Требование: [Что происходит и что делаем](../issues/492-lost-answers-over-the-link.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: очередь одна на все Project-ы; в ней только проверка и запись отметки, старт Orchestrator-а ждут до неё.

## 4. Потерянный ответ — не отказ

Code: `src/renderer/acceptance/useAcceptance.ts:319-322` · key lines: 320, 321

```ts
    // A lost answer to a decision main has marked by then: it has gone.
    if (!result.ok && !(marked && LINK_LOST_ANSWER.test(result.error))) {
      const reason = LINK_LOST_ANSWER.test(result.error) ? MAY_HAVE_BEEN_SENT : failureReason('actions.ownerCheck', result.error)
      return { ...rest, refused: withKept(store.state, store.refused, row, { ...decided, reason }) }
```

- Что делает: при обрыве или молчании link-а кладёт в строку слова «May have been sent…». Если отметка main пришла раньше потери ответа, решение считается ушедшим, как при обычном ответе.
- Почему здесь: ticket называет `sendDecision` и просит слова Needs you; они берутся из общего `MAY_HAVE_BEEN_SENT`.
- Без него: строка пишет «Refused» о решении, которое дошло.
- Требование: [Что происходит и что делаем](../issues/492-lost-answers-over-the-link.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: вызов к Machine, про которую уже известно, что её нет, читается так же; это известное ограничение того же правила для сообщений.

## 5. Старые слова уходят вместе с отметкой

Code: `src/renderer/acceptance/useAcceptance.ts:118-125` · key lines: 123, 124

```ts
function withoutOutdated(before: AcceptanceState | null, after: AcceptanceState, refused: AcceptanceStore['refused']): AcceptanceStore['refused'] {
  if (Object.keys(refused).length === 0) return refused
  const rows = after.groups.flatMap((group) => group.rows)
  return rows.reduce((kept, row) => {
    const was = rowAt(before, rowKey(row))
    const same = row.kind === 'item' && was?.kind === 'item' && was.item.text === row.item.text
    return same && (was.sent?.state === 'sent') !== (row.sent?.state === 'sent') ? withKept(after, kept, row, null) : kept
  }, refused)
```

- Что делает: убирает отказ или «May have been sent» у пункта, когда отметка Sent на нём появилась или снялась.
- Почему здесь: отказ хранится в окне до следующего решения, а после шага 2 следующего решения может не быть.
- Без него: пункт уже в Failed, а строка всё ещё говорит, что решение, возможно, ушло.
- Требование: [Что происходит и что делаем](../issues/492-lost-answers-over-the-link.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: пункт сравнивается по номеру и тексту; отметка, которая пришла одновременно со сдвигом номера, слов не снимет.

## 6. Диалог закрывается вместе со страницей

Code: `src/main/ipc/card-api.ts:79-96` · key lines: 86, 87, 94

```ts
async function whilePageLives<T>(window: NavigatingClient, show: (signal: AbortSignal) => Promise<T>): Promise<T> {
  let dialogs = pageDialogs.get(window)
  if (dialogs === undefined) {
    const own = new Set<AbortController>()
    const close = (): void => {
      for (const each of own) each.abort()
    }
    onNewDocument(window, close)
    onPageGone(window, close)
    pageDialogs.set(window, own)
    dialogs = own
  }
  const dialog = new AbortController()
  dialogs.add(dialog)
  try {
    return await show(dialog.signal)
  } finally {
    dialogs.delete(dialog)
```

- Что делает: закрывает системный диалог, когда в окне открылся новый документ или страница упала.
- Почему здесь: ticket называет `CardBridge.tsx`, но его код исчезает вместе со страницей; диалог держит main. Те же `onNewDocument` и `onPageGone` закрывают вопрос Autopilot.
- Без него: после обрыва link-а и перезагрузки окна Send ничего не отправляет и молчит.
- Требование: [Что происходит и что делаем](../issues/492-lost-answers-over-the-link.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: message box в test-е поддельный; настоящий Electron не запускался.

## 7. Что сознательно не меняли

Pass и Fail после потерянного ответа остаются активными: решение могло не уйти, и иначе пункт застрял бы до перезагрузки окна. Слова в поле тоже остаются.

- Требование: [Что происходит и что делаем](../issues/492-lost-answers-over-the-link.md#что-происходит-и-что-делаем)

## 8. Как проверено

- Прежний код: exit 1 на test-ах каждого из трёх пунктов.
- 11 mutant-ов красные; двенадцатый (не убирать закрытый диалог из набора) выжил: поведение то же, набор лишь растёт.
- 42 test-файла Acceptance, Needs you, Cards и их вызывающих: exit 0. `pnpm typecheck`, eslint изменённых файлов, `check-feature-docs`, `check-personal`: exit 0.

- Требование: [Готово, когда](../issues/492-lost-answers-over-the-link.md#готово-когда)

## Проверить себя

### 1. Почему одной проверки отметки в `checkDecision` не хватило?
Ответ: отметка ставится после отправки, а два решения, которые ждали один старт, доходят до проверки раньше неё; поэтому второе ждёт первое.
Строки: `src/main/actions/launch.ts:589-591`

### 2. Что произойдёт, если отметка Sent пришла в окно, а потом link потерял ответ?
Ответ: решение считается ушедшим: слова из поля убираются, «May have been sent» не показывается.
Строки: `src/renderer/acceptance/useAcceptance.ts:319-322`
