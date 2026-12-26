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

Code: `src/renderer/acceptance/useAcceptance.ts:346-354` · key lines: 352, 353

```ts
    const lost = !result.ok && LINK_LOST_ANSWER.test(result.error)
    const tries = [...(keptFor(store.state, store.lost, row)?.tries ?? []), ...(lost ? [{ verdict, words }] : [])]
    const settled = result.ok || marked !== null || tries.length === 0
    const rest = { sending: without(store.sending, key), lost: withKept(store.state, store.lost, row, settled ? null : { ...decided, tries }) }
    const unsent = marked === null ? store.typed : withoutSentWords(store, row, tries, marked)
    // A lost answer to a decision main has marked by then: it has gone.
    if (!result.ok && !(lost && marked === verdict)) {
      const reason = lost ? MAY_HAVE_BEEN_SENT : failureReason('actions.ownerCheck', result.error)
      return { ...rest, typed: unsent, refused: withKept(store.state, store.refused, row, { ...decided, reason }) }
```

- Что делает: при обрыве или молчании link-а кладёт в строку слова «May have been sent…». Если отметка main с тем же вердиктом пришла раньше потери ответа, решение считается ушедшим, как при обычном ответе. Все потерянные попытки запоминаются со словами.
- Почему здесь: ticket называет `sendDecision` и просит слова Needs you; они берутся из общего `MAY_HAVE_BEEN_SENT`.
- Без него: строка пишет «Refused» о решении, которое дошло.
- Требование: [Что происходит и что делаем](../issues/492-lost-answers-over-the-link.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: вызов к Machine, про которую уже известно, что её нет, читается так же; это известное ограничение того же правила для сообщений.

## 5. Отметка снимает старые слова

Code: `src/renderer/acceptance/useAcceptance.ts:132-139` · key lines: 136, 138

```ts
  for (const row of (store.state?.groups ?? []).flatMap((group) => group.rows)) {
    const was = rowAt(before, rowKey(row))
    if (row.kind !== 'item' || was?.kind !== 'item' || was.item.text !== row.item.text) continue
    if ((was.sent?.state === 'sent') === (row.sent?.state === 'sent')) continue
    refused = withKept(store.state, refused, row, null)
    if (store.sending[rowKey(row)] !== undefined) continue
    if (row.sent?.state === 'sent') typed = withoutSentWords({ state: store.state, typed }, row, keptFor(store.state, lost, row)?.tries ?? [], row.sent.verdict)
    lost = withKept(store.state, lost, row, null)
```

- Что делает: когда отметка Sent на пункте появилась или снялась, убирает отказ или «May have been sent». Комментарий убирается из поля, только если он ушёл с решением того же вердикта и с тех пор не менялся.
- Почему здесь: отказ хранится в окне до следующего решения, а после шага 2 следующего решения может не быть.
- Без него: пункт уже в Failed, а строка всё ещё говорит, что решение, возможно, ушло; комментарий прошлого решения уехал бы со следующим Pass.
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

## 7. Вопрос от Card кончается вместе со страницей

Code: `src/main/cards/ask.ts:221-231` · key lines: 230, 231

```ts
  private watch(asker: Asker): void {
    if (this.left.has(asker)) return
    this.left.set(asker, 0)
    const leave = (): void => {
      this.left.set(asker, (this.left.get(asker) ?? 0) + 1)
      for (const [askId, waiting] of [...this.waiting]) if (waiting.asker === asker) this.drop(askId)
      for (const [askId, waiting] of [...this.expired]) if (waiting.asker === asker) this.expired.delete(askId)
    }
    asker.once('destroyed', leave)
    onNewDocument(asker, leave)
    onPageGone(asker, leave)
```

- Что делает: считает экран ушедшим и тогда, когда его страница загрузилась заново или упала, и снимает его ждущие вопросы.
- Почему здесь: место назвало review. Диалог после шага 6 закрыт, а вопрос продолжал ждать.
- Без него: та же Card до 10 минут слышит «already has a question waiting», хотя диалога нет.
- Требование: [Что происходит и что делаем](../issues/492-lost-answers-over-the-link.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: у вопроса к Linked machine экран — соединение; перезагрузка окна при живом соединении такой вопрос не снимает.

## 8. Что сознательно не меняли

Pass и Fail после потерянного ответа остаются активными: решение могло не уйти, и иначе пункт застрял бы до перезагрузки окна. Если ушедшие слова нельзя назвать точно, поле не трогается.

- Требование: [Что происходит и что делаем](../issues/492-lost-answers-over-the-link.md#что-происходит-и-что-делаем)

## 9. Как проверено

- Прежний код: exit 1 на test-ах каждого из трёх пунктов.
- 21 mutant красный; ещё один (не убирать закрытый диалог из набора) выжил: поведение то же, набор лишь растёт.
- 42 test-файла Acceptance, Needs you, Cards и их вызывающих: exit 0. `pnpm typecheck`, eslint изменённых файлов, `check-feature-docs`, `check-personal`: exit 0.

- Требование: [Готово, когда](../issues/492-lost-answers-over-the-link.md#готово-когда)

## Проверить себя

### 1. Почему одной проверки отметки в `checkDecision` не хватило?
Ответ: отметка ставится после отправки, а два решения, которые ждали один старт, доходят до проверки раньше неё; поэтому второе ждёт первое.
Строки: `src/main/actions/launch.ts:589-591`

### 2. Что произойдёт, если отметка Sent от Pass пришла в окно, а потом link потерял ответ на этот Pass?
Ответ: решение считается ушедшим: «May have been sent» не показывается, комментарий, который ушёл с ним, убирается из поля.
Строки: `src/renderer/acceptance/useAcceptance.ts:346-354`
