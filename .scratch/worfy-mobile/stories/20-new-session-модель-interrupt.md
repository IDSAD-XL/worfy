# Code story — worfy-mobile 20: New Session, модель, Interrupt

Kind: pr · Epic: worfy-mobile · Ticket: 20 · PR: - · Language: ru

## 1. Что было не так

С телефона можно было писать в чат, который уже есть, но не начать новый, не сменить модель и не прервать turn. Новый чат — это три вызова подряд (создать, модель, сообщение), и связь может пропасть на каждом: без правил человек терял бы текст или получал два чата вместо одного.

- Требование: [Готово, когда](../issues/20-new-session-модель-interrupt.md#готово-когда)

## 2. Модели для чата, которого ещё нет

Code: `src/main/agent/session/registry.ts:243-252` · key lines: 244, 251

```ts
    for (const session of this.live()) {
      if (this.vendors.get(session) !== vendor || session.state === 'starting' || session.state === 'closed' || !same(session.account)) continue
      try {
        const [listed, { effortLevels }] = await Promise.all([session.listedModels(), session.capabilities()])
        if (listed.length === 0) continue
        // The level one Session runs at says nothing of a new one.
        const models = listed.map(({ value, displayName, efforts }) => ({ value, displayName, efforts }))
        const offer = { models, efforts: [...effortLevels] }
        this.offers = [...this.offers.filter((one) => one.vendor !== vendor || !same(one.account)), { vendor, account: session.account, offer }]
        return { ...offer, live: true }
```

- Что делает: берёт список моделей у идущей Session того же Vendor и account и запоминает его до конца работы worfy.
- Почему здесь: registry знает все идущие Session; список моделей Vendor отдаёт только из своего процесса, и запускать процесс ради списка бриф запретил, если ответ есть без него.
- Без него: канал `sessions.models` либо запускал бы агента при каждом открытии страницы, либо не знал бы ни одной модели.
- Требование: [Что строить](../issues/20-new-session-модель-interrupt.md#что-строить)
- Риски и пробелы test-ов: пока после запуска worfy не работала ни одна Session, предлагается только модель по умолчанию. Список в памяти может отстать от Vendor-а до следующей живой Session.

## 3. Первый вызов: «делается» записано до него

Code: `mobile/src/data/new-session.ts:106-117` · key lines: 106, 109, 113, 114

```ts
    await drafts.change(at, { making: true })
    try {
      const chat = await transport.call(computer, makes, { projectId: project, ...(vendor === null ? {} : { vendor }) })
      await keep({ making: false, made: chat.nodeId, vendor: chat.vendor ?? vendor })
      return chat
    } catch (error) {
      // An answer nobody understands says that there is a chat, and not which one.
      const unknown = error instanceof MaybeDone || error instanceof ContractError
      if (!unknown) await keep({ making: false })
      say(computer, project, 'idle', unknown ? '' : why(error))
      return null
    }
```

- Что делает: пишет в файл черновиков, что чат создаётся, и только потом просит компьютер. Ответ меняет запись на Node чата, отказ её снимает, а потерянный ответ оставляет.
- Почему здесь: Ticket требует, чтобы повтор не создал второй Session; приложение iOS может закрыть в любой момент, и тогда помнит только файл.
- Без него: после обрыва следующее нажатие создало бы второй чат.
- Требование: [Готово, когда](../issues/20-new-session-модель-interrupt.md#готово-когда)
- Риски и пробелы test-ов: если чат всё же создан, а человек сказал «его нет», чатов будет два: это его решение. Сам пустой чат в списке приложение не находит, только ведёт к нему.

## 4. Interrupt завершает не больше, чем сказано

Code: `mobile/src/data/chat-menu.ts:142-157` · key lines: 147, 151, 156

```ts
    async interrupt(): Promise<void> {
      if (view.interrupt !== 'no' && view.interrupt !== 'failed') return
      set({ interrupt: 'reading', said: '' })
      try {
        if (vendor === null) await readVendor().catch(() => undefined)
        await readControls()
      } catch (error) {
        return set({ interrupt: 'failed', said: why(error) })
      }
      if (view.work !== null && !view.blind && view.work.items.length === 0) return send(0)
      set({ interrupt: 'asks' })
    },
    /** The person agreed to end what works: that much, and no more. */
    async agree(): Promise<void> {
      if (view.interrupt === 'asks') await send(view.work?.tasks)
    },
```

- Что делает: при каждом нажатии спрашивает компьютер, что работает в фоне. Если ничего, прерывает сразу; иначе называет задачи и шлёт их число как `endTasks`.
- Почему здесь: Ticket требует назвать число и послать `endTasks`; правило то же, что у окна, слова общие: `src/shared/agent/background-work.ts`.
- Без него: вместе с turn-ом молча закончились бы фоновые агенты и команды.
- Требование: [Готово, когда](../issues/20-new-session-модель-interrupt.md#готово-когда)
- Риски и пробелы test-ов: worfy более старой версии не называет фоновые задачи: тогда вопрос задаётся без числа и `endTasks` не шлётся. Агенты turn-а Codex — не фоновые задачи: они читаются отдельно, а если это не удалось (`blind`), вопрос задаётся всегда.

## 5. Что сознательно не меняли

Permission mode телефон не выбирает и не показывает. У Product Session строки Model нет: main отказывает ей в другой модели. Строки «Results of this chat» из прототипа нет, это Ticket 14. Выбора Project-а на странице нет: она открывается со страницы своего Project-а.

- Требование: [Что строить](../issues/20-new-session-модель-interrupt.md#что-строить)

## Проверить себя

1. Почему «создаётся» пишется в файл до вызова, а не после ответа?
   - Ответ: ответ может не прийти, а iOS может закрыть приложение. Запись до вызова говорит следующему запуску, что чат, возможно, уже есть, и второй сам не создаётся.
   - Строки: `mobile/src/data/new-session.ts:106-117`
2. Что будет, если между вопросом и «Interrupt» начала работать ещё одна задача?
   - Ответ: телефон посылает число, на которое согласился человек; main видит больше и отказывает, и вопрос задаётся снова уже с новым числом.
   - Строки: `mobile/src/data/chat-menu.ts:142-157`
