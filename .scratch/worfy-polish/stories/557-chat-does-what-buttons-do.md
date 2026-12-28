# Code story — worfy-polish 557: Чат Assistant-а делает в worfy всё, что делают кнопки

Kind: pr · Epic: worfy-polish · Ticket: 557 · PR: - · Language: ru

## 1. Что было не так

У чата было около двадцати tools, почти все — предложения. Всё остальное, что умеют кнопки worfy, он мог только описать словами.

- Требование: [Что делаем](../issues/557-chat-does-what-buttons-do.md#что-делаем)

## 2. Один вход во все функции

Code: `src/main/mcp/calls-server.ts:86-102` · key lines: 87, 91, 92

```ts
    const closed = closedReason(name)
    if (closed !== null) return answer(`${name} is closed to this chat: ${closed}.`, true)
    const definition = await deps.functions.definition(name)
    if (definition === undefined) return answer(`worfy has no function ${name}. Search with worfy_find.`, true)
    const machine = deps.functions.machine(args.machine)
    deps.functions.allowed(definition, machine)
    if (effectOf(definition) === 'changes') {
      const { title, number } = await deps.cards.propose({ turn: deps.turn, definition, input: args.input, machine, ...(args.replace === undefined ? {} : { replace: args.replace }) })
      return answer({
        channel: name,
        state: 'waits for Accept',
        card: redactSecrets(title),
        changes: number,
        note: 'Nothing has changed. The card in the chat shows the user what will happen; it runs when they press Accept. Do not say it is done, and do not call it again.',
      })
    }
    const { input } = await readInput(definition, args.input)
```

- Что делает: по порядку проверяет, закрыта ли функция, есть ли она, пускает ли туда Linked machine, и только потом решает: изменение уходит на карточку, остальное выполняется.
- Почему здесь: ticket требует два tool-а вместо одного на каждую просьбу и свой файл рядом с `app-server.ts`.
- Без него: модель могла бы менять состояние worfy без человека.
- Требование: [Что делаем](../issues/557-chat-does-what-buttons-do.md#что-делаем)
- Риски и пробелы test-ов: каждая из трёх проверок сломана нарочно: test краснеет. Сам Claude Code с этим сервером локально не запускался.

## 3. Закрыто коротким списком

Code: `src/main/assistant/calls/closed.ts:124-126` · key lines: 125

```ts
export function closedReason(channel: string): string | null {
  return CLOSED.find(({ channels }) => channels.some((each) => (each.endsWith('.') ? channel.startsWith(each) : each === channel)))?.reason ?? null
}
```

- Что делает: ищет причину, по которой канал закрыт; имя с точкой на конце закрывает всё под ним. Новый канал открыт сам.
- Почему здесь: ticket просит короткий перечень в одном месте с причиной у каждого.
- Без него: чат мог бы прочитать код связи Machine, раскрыть Masking или ответить сам себе.
- Требование: [Что делаем](../issues/557-chat-does-what-buttons-do.md#что-делаем)
- Риски и пробелы test-ов: test читает схемы всех каналов и падает на нерешённом поле с ключом, token-ом, паролем или кодом. Секрет в поле с нейтральным именем он не узнает.

## 4. Изменением считается всё, что не названо чтением

Code: `src/main/assistant/calls/effects.ts:99-102` · key lines: 101

```ts
export function effectOf(channel: Pick<InvokeChannel, 'name' | 'access' | 'use'>): Effect {
  if (SHOWING.has(channel.name)) return 'shows'
  if (channel.access === 'project') return channel.use === 'read' || MARKED_WRITE_READS.has(channel.name) ? 'reads' : 'changes'
  return READING.has(channel.name) ? 'reads' : 'changes'
```

- Что делает: канал Project-а говорит о себе меткой `read` или `write`, кроме пяти чтений с меткой `write`; остальные считаются изменениями, пока их нет в списке читающих.
- Почему здесь: ticket задаёт это правило: метка, а для остальных «меняет» по умолчанию.
- Без него: новый канал без метки выполнился бы сразу.
- Требование: [Что делаем](../issues/557-chat-does-what-buttons-do.md#что-делаем)
- Риски и пробелы test-ов: ошибочная метка `read` у пишущего канала обойдёт карточку: метку ставит автор канала.

## 5. Accept выполняет то, что человек видел

Code: `src/main/assistant/calls/cards.ts:282-292` · key lines: 283, 287

```ts
    // Taken at once: a second click, from this window or another, finds the card at work.
    card.state = 'running'
    this.save()
    const answers: string[] = []
    try {
      if (seen !== seenOf(card.changes) || !(await this.stillShown(card))) {
        card.state = 'waiting'
        card.notice = STATE_CHANGED
        this.save()
        return false
      }
```

- Что делает: занимает карточку до первого ожидания, сверяет показанное (`seen`) и читает состояние заново. Разошлось — ничего не выполняется, карточка показывает новое.
- Почему здесь: ticket требует, чтобы показанное и выполненное совпадали, а изменившееся состояние карточка перечитывала.
- Без него: второй клик выполнил бы изменение дважды, а Accept — не то, что на экране.
- Требование: [Что делаем](../issues/557-chat-does-what-buttons-do.md#что-делаем)
- Риски и пробелы test-ов: между перечитыванием и вызовом остаётся короткое окно, как у кнопок окна.

## 6. «Done» говорит только ответ обработчика

Code: `src/main/assistant/calls/outcomes.ts:445-451` · key lines: 446, 450

```ts
export function outcomeOf(channel: string, value: unknown, input: unknown): Outcome {
  const rule = Object.hasOwn(OUTCOMES, channel) ? OUTCOMES[channel] : undefined
  const answer = fields(value)
  // A refusal in an answer whose line expects none: another build answered.
  const odd = rule === DONE && (answer.ok === false || text(answer.refused) !== null)
  return (odd ? null : rule?.(answer, fields(input))) ?? { kind: 'unknown', text: `worfy answered: ${answered(value)}` }
}
```

- Что делает: читает ответ функции по её строке в таблице: сделано, отказ или «спрашивает ещё раз». Нет строки или слово незнакомо — карточка показывает сам ответ.
- Почему здесь: многие обработчики отказывают не ошибкой, а ответом вроде `status: 'rejected'`, каждый своими словами.
- Без него: карточка писала «Done», когда обработчик отказал.
- Требование: [Что делаем](../issues/557-chat-does-what-buttons-do.md#что-делаем)
- Риски и пробелы test-ов: test обходит все меняющие каналы и все слова их схем. Отказ в поле с нейтральным именем у функции, помеченной `DONE`, он не узнает.

## 7. «Да» — только человек и только на показанный вопрос

Code: `src/main/assistant/calls/cards.ts:351-358` · key lines: 352, 355

```ts
      const { asked } = change
      let result = await this.runOnce(change, {})
      outcome = result.outcome
      // The yes is to the question the person read: asked again, it must be the same one, about the same things.
      if (outcome.kind === 'asks' && asked !== null && asked.text === outcome.text && same(asked.yes, outcome.yes)) {
        result = await this.runOnce(change, asked.yes)
        outcome = result.outcome
      }
```

- Что делает: каждый Accept сначала вызывает обработчик без согласия. Он спросил то же и о том же, что было на карточке, — только тогда уходит вызов с «да»; другой вопрос встаёт на карточку заново.
- Почему здесь: «удалить и у других Project-ов», «запустить всё равно» решает человек; модель такое поле прислать не может, его снимает `yes.ts`.
- Без него: карточка пережила перезапуск, Integration тем временем включили ещё в двух Project-ах, и один Accept отнял её у всех трёх.
- Требование: [Что делаем](../issues/557-chat-does-what-buttons-do.md#что-делаем)
- Риски и пробелы test-ов: о фоновых задачах обработчик говорит только числом, как и окно: другие задачи в том же количестве — тот же вопрос. Между двумя вызовами остаётся короткий промежуток.

## 8. Чат — не Linked machine

Code: `src/main/link/caller.ts:26-32` · key lines: 31

```ts
export function isRemoteCall(event: { readonly sender?: unknown }): boolean {
  const sender = event.sender
  if (typeof sender !== 'object' || sender === null) return false
  // A client of a link connection, like any client without a window, has a string id.
  const { id } = sender as { id?: unknown }
  return typeof id === 'string' && !id.startsWith(`${ASSISTANT_CLIENT_KIND}:`)
}
```

- Что делает: клиент чата `assistant:<n>` не считается вызовом с другой Machine, хотя окна у него нет.
- Почему здесь: ticket требует своего клиента, который не притворяется ни окном, ни Linked machine.
- Без него: проверки путей и Masking отвечали бы человеку у этого экрана отказами для чужой Machine.
- Требование: [Что делаем](../issues/557-chat-does-what-buttons-do.md#что-делаем)
- Риски и пробелы test-ов: правило держится на префиксе id: id клиентов Link начинаются с `link:`, test это проверяет.

## 9. Только чат и только в положении «Everything»

Code: `src/main/vendors/claude/assistant-session.ts:162-167` · key lines: 162, 166

```ts
  if (full === null) return observedByLimits(query({ prompt, options: assistantSessionOptions(input) }))
  const [{ assistantChatOptions }, { functionsForChat }] = await Promise.all([import('./assistant-chat-options'), import('../../assistant/calls/app')])
  // Claude Code compares a deny rule with the path it was given and with the real one.
  const known = (folder: string): string[] => [...new Set([folder, existsSync(folder) ? realpathSync.native(folder) : folder])]
  const functions = await functionsForChat(spec.wakeId)
  return observedByLimits(query({ prompt, options: assistantChatOptions({ ...input, ...full, functions, dataFolders: known(dataRoot()), harnessHomes: known(harnessHome()) }) }))
```

- Что делает: пробуждение и чат с «Only worfy's own data» уходят раньше, без сервера; полный чат получает его на этот ход.
- Почему здесь: ticket даёт tools только чату и только в этом положении; место выбора options пришло из Ticket-а 556.
- Без него: у пробуждения, которое никто не просил, были бы функции worfy.
- Требование: [Что делаем](../issues/557-chat-does-what-buttons-do.md#что-делаем)
- Риски и пробелы test-ов: test проверяет имена серверов у всех трёх видов запуска; список tools у настоящего Claude Code проверяет contract test в CI.

## 10. Что сознательно не меняли

- Карточки Schedule-ов и «было → станет» от `worfy-app` остались как были: они нужны пробуждениям.
- `worfy-app` не получил новых tools.

## 11. Как проверено

- `test/contract/assistant-calls.test.ts` (67), `test/unit/assistant-calls-outcomes.test.ts` (10), `test/unit/assistant-calls-catalog.test.ts` (15), `test/unit/assistant-change-cards.test.tsx` (12), `test/unit/assistant-change-labels.test.ts` (23): exit 0.
- После первого review нарочно сломаны 22 правила, после второго — ещё 21: каждый раз test краснел.
- Снимки девяти карточек в обеих темах, 440 и 300 пикселей, со словами из main и на настоящих стилях в Chromium.
- Не запускались e2e, собранное приложение, настоящий Claude Code и весь набор test-ов.

## Проверить себя

### 1. Почему канал без метки считается изменением?
Ответ: ошибка в эту сторону стоит лишнего клика, а в другую — изменения без человека.
Строки: `src/main/assistant/calls/effects.ts:99-102`

### 2. Зачем окно присылает `seen`, если main и так перечитывает состояние?
Ответ: перечитывание сравнивает карточку с миром, а `seen` — с экраном: модель могла добавить изменение, которого человек ещё не видел.
Строки: `src/main/assistant/calls/cards.ts:282-292`

### 3. Что получит пробуждение, если попросит функцию worfy?
Ответ: ничего: сервера `worfy-functions` у него нет, options собраны раньше.
Строки: `src/main/vendors/claude/assistant-session.ts:162-167`
