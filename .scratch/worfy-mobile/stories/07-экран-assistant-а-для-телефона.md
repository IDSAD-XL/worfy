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

Code: `src/main/assistant/home/screen.ts:38-43` · key lines: 39, 41

```ts
const questionOut = (question: ChatQuestion): ChatQuestion => ({
  ...(maskedData(question, hideOfCall) as ChatQuestion),
  type: question.type,
  requestId: question.requestId,
  options: question.options.map(({ id, kind, label }) => ({ id, kind, label: redactSecrets(label) })),
})
```

- Что делает: отдаёт все поля вопроса, и те, что появятся позже. В каждом тексте скрыты токены, а значение поля с именем вроде `password` скрыто целиком. То, по чему приходит ответ, не меняется.
- Почему здесь: рядом собирается остальной экран для другой Machine. Человек должен видеть всё, что разрешает; brief: «whole and masked».
- Без него: либо телефон не показал бы часть вызова, который человек разрешает, либо токен из команды ушёл бы на него.
- Требование: [Что строить](../issues/07-экран-assistant-а-для-телефона.md#что-строить)
- Риски и пробелы test-ов: слова, которые скрывает Masking одного Project-а, в вопросе видны, как и в чате: чат ни к какому Project-у не относится (ADR-0129, пункт 8). Очень большой вопрос, который не влезает в сообщение link, экран не отправит; test-а на это нет.

## 5. Куда идёт изменение

Code: `src/main/ipc/assistant-home-view.ts:99-106` · key lines: 103, 105

```ts
  const goesTo = (client: LinkSender): 'screen' | { elsewhere: string } | null => {
    const record = deps.record()
    const here = record === null || isHomeHere(record)
    // It was a computer when it asked, and may only read.
    if (client.isPhone) return client.readOnly ? null : here ? 'screen' : { elsewhere: deps.nameOf(record.partner) }
    // The pair may have ended, be another one, or have its home there, over the same connection.
    return record?.partner === client.machineId && here ? 'screen' : null
  }
```

- Что делает: перед каждой отправкой заново решает, что получит клиент. Телефону, который смотрит, а Assistant уехал, уходит имя другой Machine вместо экрана.
- Почему здесь: подписка живёт дольше одного вызова, и право за это время могло измениться.
- Без него: телефон показывал бы экран, который больше не обновляется, и не знал бы почему.
- Требование: [Что строить](../issues/07-экран-assistant-а-для-телефона.md#что-строить)
- Риски и пробелы test-ов: сразу после переезда новая `home` ещё может назвать старую, тогда приложение спрашивает снова; это для Ticket-а 08.

## 6. Что сознательно не меняли

Вторая Machine пары видит то же, что раньше: число вопросов, без текста. `assistantHome.join` закрыт только телефону: компьютер вне пары, как и раньше, проходит до него. В окне компьютера поздний ответ по-прежнему убирает карточку без слов «Already answered»: эти слова получает только телефон. ADR-0133 не менялся, хотя его пункт 3 говорит, что на платформе не держится ни одно право; уточнение записано в ADR-0066.

## 7. Как проверено

Сначала test-ы: 11 новых были красными до кода. Потом 13 нарочных ошибок: доступ Read only, отказ телефону в каналах пары и в `join`, список операций, ответ второй Machine, «Already answered», скрытие по имени поля, `elsewhere`, вопросы вместо числа, платформа в `service.ts`. Две из них сначала прошли незамеченными: test ждал, что ничего не придёт, раньше, чем новость могла уйти, а платформа, названная уже после связи, не проверялась. Test-ы исправлены, теперь красны все. Команды с их exit code — в разделе «Готово, когда» Ticket-а. Весь `pnpm test`, `gate fast`, e2e и настоящий телефон не запускались.

- Требование: [Готово, когда](../issues/07-экран-assistant-а-для-телефона.md#готово-когда)

## Проверить себя

1. Канал `assistantHome.open` помечен `read`. Почему телефон с Read only всё равно получает отказ?
   - Ответ: пометка относится к паре, а телефону `screenCaller()` отказывает без Full access: в чате и вопросах бывает то, что читает Assistant.
   - Строки: `src/main/assistant/home/caller.ts:28-33`
2. Assistant уехал на другой компьютер, а телефон смотрел на его экран. Что он получит?
   - Ответ: один раз — имя другой Machine вместо экрана. С той Machine у телефона должна быть своя связь.
   - Строки: `src/main/ipc/assistant-home-view.ts:99-106`
