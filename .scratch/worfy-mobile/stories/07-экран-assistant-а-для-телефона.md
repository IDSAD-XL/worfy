# Code story — worfy-mobile 07: Assistant открыт телефону как экрану

Kind: pr · Epic: worfy-mobile · Ticket: 07 · PR: - · Language: ru

## 1. Что было не так

Экран Assistant-а компьютер отдавал только второй Machine пары. Телефон с Full access получал отказ, и ответить с него на вопрос «можно ли выполнить команду» было нельзя: сам вопрос второй Machine не отдаётся, только число вопросов.

- Требование: [Что строить](../issues/07-экран-assistant-а-для-телефона.md#что-строить)

## 2. Кого пускают к экрану

Code: `src/main/assistant/home/caller.ts:28-33` · key lines: 30, 31

```ts
export function screenCaller(event: { readonly sender?: unknown }, record: HomeRecord | null, self: string): LinkSender {
  const { sender } = event
  if (!(sender instanceof LinkSender) || !sender.isPhone) return pairCaller(event, record)
  if (sender.readOnly) throw new Error(needsFullAccess(self))
  return sender
}
```

- Что делает: компьютер проверяется, как раньше, на принадлежность к паре. Телефон проходит с парой и без неё, но только с Full access.
- Почему здесь: ticket называет этот файл. Новый канал по-прежнему спрашивает `pairCaller()`, а тот телефону отказывает всегда: brief требует, чтобы новое было закрыто, пока его не откроют.
- Без него: телефон с Read only читал бы чат, потому что каналы экрана помечены `read` ради пары.
- Требование: [Что строить](../issues/07-экран-assistant-а-для-телефона.md#что-строить)
- Риски и пробелы test-ов: что это телефон, Machine говорит о себе сама. Компьютер с Full access, назвавший себя телефоном, увидит экран; через Terminal ему и так доступно то же. Причина записана в ADR-0066. Настоящий телефон в test-ах не участвует, только вторая служба link с платформой `ios`.

## 3. Что телефон может делать

Code: `src/shared/ipc/assistant-home-view.ts:73-89` · key lines: 73, 88, 89

```ts
export const SCREEN_OPS = [
  'item',
  'snooze',
  'rate',
  'forgetRule',
  'dismissProposal',
  'start',
  'send',
  'newChat',
  'stop',
  'unsend',
  'shown',
  'apply',
  'undo',
  'summary',
  'answer',
] as const satisfies readonly (HomeOp | 'answer')[]
```

- Что делает: перечисляет операции `assistantHome.do`, которые принимаются от телефона. Остальные получают отказ. `answer` есть только у телефона.
- Почему здесь: ticket называет этот файл, а brief требует список, выписанный поимённо, а не «всё, кроме».
- Без него: операция, которую добавят для пары, сама открылась бы телефону.
- Требование: [Что строить](../issues/07-экран-assistant-а-для-телефона.md#что-строить)
- Риски и пробелы test-ов: карточек того, что чат изменил в worfy, у телефона нет, как и у второй Machine пары: они идут по каналам, закрытым для любой Linked machine.

## 4. Вопрос уходит целиком, но без токенов

Code: `src/main/agent/client-events.ts:469-473` · key lines: 471, 472

```ts
export function requestOfNoSession<E extends OpenRequestEvent>(request: E): E {
  const store: HistoryMasking['store'] = { table: () => new PlaceholderTable(), saveTable: () => undefined }
  const masker = historyMaskers({ settings: () => DEFAULT_MASKING, store }, '')({ vendor: UNNAMED_VENDOR, id: '' })
  return withLabels(request, masker.masked(request, shapeOf(request)))
}
```

- Что делает: отдаёт все поля вопроса, и те, что появятся позже, и скрывает в них секреты так же, как в запросе Session-ы нового Project-а. На месте токена стоит placeholder, а команда внутри значения, `API_TOKEN="$(rm -rf …)"`, видна.
- Почему здесь: здесь же скрываются запросы Session-ов для другой Machine. Review нашёл, что прежний `redactSecrets` прятал такую команду вместе со значением, и человек разрешал бы то, чего не видел.
- Без него: либо телефон не показал бы часть вызова, который человек разрешает, либо токен из команды ушёл бы на него.
- Требование: [Что строить](../issues/07-экран-assistant-а-для-телефона.md#что-строить)
- Риски и пробелы test-ов: значение, похожее на слово или имя из кода (`Bearer sunshine`), видно, как и в запросе Session-ы; раньше его скрывал `redactSecrets`. Слова, которые скрывает Masking одного Project-а, в вопросе видны, как и в чате: чат ни к какому Project-у не относится (ADR-0129, пункт 8). Очень большой вопрос, который не влезает в сообщение link, экран не отправит; test-а на это нет.

## 5. Куда идёт изменение

Code: `src/main/ipc/assistant-home-view.ts:119-126` · key lines: 123, 125

```ts
  const goesTo = (client: LinkSender): 'screen' | Away | null => {
    const record = deps.record()
    const here = record === null || isHomeHere(record)
    // It was a computer when it asked, and may only read.
    if (client.isPhone) return client.readOnly ? null : here ? 'screen' : awayBy(record)
    // The pair may have ended, be another one, or have its home there, over the same connection.
    return record?.partner === client.machineId && here ? 'screen' : null
  }
```

- Что делает: перед каждой отправкой заново решает, что получит клиент. Телефону, который смотрит, а Assistant уехал, уходит имя другой Machine вместо экрана.
- Почему здесь: подписка живёт дольше одного вызова, и право за это время могло измениться.
- Без него: телефон показывал бы экран, который больше не обновляется, и не знал бы почему.
- Требование: [Что строить](../issues/07-экран-assistant-а-для-телефона.md#что-строить)
- Риски и пробелы test-ов: сразу после переезда новая `home` ещё может назвать старую, тогда приложение спрашивает снова; это для Ticket-а 08.

## 6. Пока Assistant в пути

Code: `src/main/ipc/assistant-home-view.ts:108-115` · key lines: 110, 112, 113

```ts
  const awayBy = (record: HomeRecord): Away => {
    const moving = deps.moving()
    if (moving === null) return { elsewhere: deps.nameOf(record.partner) }
    return {
      elsewhere: moving.to === 'here' ? deps.self().name : deps.nameOf(record.partner),
      moving: moving.problem === null ? {} : { reason: withoutPaths(redactSecrets(moving.problem)) },
    }
  }
```

- Что делает: говорит телефону, где Assistant. Если переезд ещё не кончился, называет Machine, куда он едет, и причину последней неудачи, без путей этого компьютера.
- Почему здесь: одни и те же слова нужны отказу и событию, а о переезде знает эта Machine.
- Без него: старая Machine отправляла бы телефон к новой, а новая — обратно к старой, пока переезд висит.
- Требование: [Что строить](../issues/07-экран-assistant-а-для-телефона.md#что-строить)
- Риски и пробелы test-ов: новая Machine узнаёт о переезде из разговора со старой. До него и после перезапуска worfy она назовёт старую, пока обе не соединятся.

## 7. Что сознательно не меняли

Вторая Machine пары видит то же, что раньше: число вопросов, без текста. `assistantHome.join` закрыт только телефону: компьютер вне пары, как и раньше, проходит до него. В окне компьютера поздний ответ по-прежнему убирает карточку без слов «Already answered»: эти слова получает только телефон. Через Assistant-а телефон видит и вторую Machine пары, какой бы уровень ни был у него там: поведение то же, теперь оно записано в ADR-0066 и ADR-0129. Пункт 3 ADR-0133 уточнён его Amendment-ом.

## 8. Как проверено

Сначала test-ы: 11 новых были красными до кода. Потом 13 нарочных ошибок: доступ Read only, отказ телефону в каналах пары и в `join`, список операций, ответ второй Machine, «Already answered», скрытие по имени поля, `elsewhere`, вопросы вместо числа, платформа в `service.ts`. Две из них сначала прошли незамеченными: test ждал, что ничего не придёт, раньше, чем новость могла уйти, а платформа, названная уже после связи, не проверялась. Test-ы исправлены, теперь красны все. После review — ещё 13 test-ов, красных до кода, и 9 ошибок, все красные: `redactSecrets` поверх вопроса, открытый `label` варианта, переезд, забытый Summary, пути в ошибках, «сказать один раз». Команды с их exit code — в разделе «Готово, когда» Ticket-а. Весь `pnpm test`, `gate fast`, e2e и настоящий телефон не запускались.

- Требование: [Готово, когда](../issues/07-экран-assistant-а-для-телефона.md#готово-когда)

## Проверить себя

1. Канал `assistantHome.open` помечен `read`. Почему телефон с Read only всё равно получает отказ?
   - Ответ: пометка относится к паре, а телефону `screenCaller()` отказывает без Full access: в чате и вопросах бывает то, что читает Assistant.
   - Строки: `src/main/assistant/home/caller.ts:28-33`
2. Assistant уехал на другой компьютер, а телефон смотрел на его экран. Что он получит?
   - Ответ: один раз — имя другой Machine вместо экрана. С той Machine у телефона должна быть своя связь.
   - Строки: `src/main/ipc/assistant-home-view.ts:119-126`
