# Code story — worfy-mobile 21: Limits видны Linked machine

Kind: pr · Epic: worfy-mobile · Ticket: 21 · PR: - · Language: ru

## 1. Что было не так

`limits.open` и `limits.changed` были `local`: Linked machine получала отказ при любом доступе. Телефону Limits нужны для Overview, но подписи аккаунтов уходить с ними не должны.

- Требование: [Что строить](../issues/21-limits-видны-linked-machine.md#что-строить)

## 2. Кто спрашивает, решает вид ответа

Code: `src/main/ipc/limits.ts:42-50` · key lines: 44, 45, 49

```ts
    defineHandler(limitsOpen, (_input, { event }) => {
      const client = clientOf(event)
      const remote = isRemoteCall(event)
      const view = (): LimitsView => (remote ? linkedLimitsView(tracker().view(), numberOf) : tracker().view())
      if (client !== undefined && !subscribed.has(client) && !client.isDestroyed()) {
        subscribed.add(client)
        const send = (): void => {
          if (!client.isDestroyed()) emit(client, limitsChanged, view())
        }
```

- Что делает: ответ и каждое событие одного клиента берёт из одной функции `view`. Для Linked machine это вид с номерами, для окна и чата Assistant-а — прежний.
- Почему здесь: файл назван в Ticket-е; событие уходит отсюда же, где дан ответ.
- Без него: ответ был бы без подписей, а первое же `limits.changed` принесло бы их.
- Требование: [Готово, когда](../issues/21-limits-видны-linked-machine.md#готово-когда)
- Риски и пробелы test-ов: если кто-то разошлёт `limitsChanged` всем клиентам мимо этого handler-а, подписи уйдут. Сейчас такого места нет, и test этого не ловит.

## 3. Номер держится за аккаунт, а не за место в списке

Code: `src/main/ipc/limits.ts:27-35` · key lines: 32, 33

```ts
function accountNumbers(): (account: AccountLimitsEntry) => number {
  const known = new Map<string, string[]>()
  return ({ vendor, account }) => {
    const ids = known.get(vendor) ?? []
    known.set(vendor, ids)
    if (!ids.includes(account)) ids.push(account)
    return ids.indexOf(account) + 1
  }
}
```

- Что делает: у каждого Vendor-а свой счёт с 1. Новый аккаунт встаёт в конец, удалённый остаётся в счёте.
- Почему здесь: счёт один на все Linked machine и живёт, пока работает worfy; решение об этом записано в поправке ADR-0066.
- Без него: после удаления второго аккаунта третий стал бы вторым, и телефон показал бы чужие Limits под старым номером.
- Требование: [Что строить](../issues/21-limits-видны-linked-machine.md#что-строить)
- Риски и пробелы test-ов: после перезапуска worfy счёт начинается заново.

## 4. Уходит только названное

Code: `src/shared/agent/limits.ts:840-849` · key lines: 841, 846

```ts
export function linkedLimitsView(view: LimitsView, numberOf: (account: AccountLimitsEntry) => number): LimitsView {
  return linkedLimitsViewSchema.parse({
    claude: view.claude,
    vendors: view.vendors,
    accounts: view.accounts?.map((each) => {
      const number = String(numberOf(each))
      return { account: number, vendor: each.vendor, label: number, claude: each.claude, windows: each.windows }
    }),
  })
}
```

- Что делает: собирает вид заново и пропускает его через schema, где перечислены все поля. Номер стоит на месте id и подписи, поэтому `limitSections` читает вид без изменений: «Claude Code · 2».
- Почему здесь: рядом лежит полная schema Limits, а этот файл читают и main, и приложение.
- Без него: поле, которое добавят в Limits потом, само ушло бы на телефон.
- Требование: [Что строить](../issues/21-limits-видны-linked-machine.md#что-строить)
- Риски и пробелы test-ов: имена окон (`seven_day_opus`, `weekly`) уходят как есть, их даёт Vendor.

## 5. Окно по-прежнему показывает Limits своей Machine

Code: `src/renderer/limits/useLimits.ts:20-23` · key lines: 20

```ts
      unsubscribe = subscribeOn(null, 'limits.changed', (next) => {
        changed = true
        setState(next)
      })
```

- Что делает: называет свою Machine прямо; так же сделан и вызов `limits.open`.
- Почему здесь: окно на Linked machine само отправляет каналы `project` на ту Machine (`routeOf`). Файла нет в списке Ticket-а.
- Без него: toolbar такого окна молча показал бы Limits чужого компьютера.
- Требование: [Готово, когда](../issues/21-limits-видны-linked-machine.md#готово-когда)
- Риски и пробелы test-ов: проверено с подменой preload-а, не в настоящем окне.

## 6. Что сознательно не меняли

- `projects.accounts.choices` и раньше отдавал подписи и id аккаунтов при Read only: по ним окно на Linked machine выбирает аккаунт Project-а.
- Экраны и тексты Settings.

## 7. Как проверено

- Новые test-ы были красными до кода: 6 упавших, затем ещё 13 в test-е окна, когда каналы уже стали `project`, а окно ещё не знало своей Machine.
- Четыре изменённых файла test-ов с `--repeats 9` — exit 0. Из 269 файлов, которые называют изменённые файлы или сканируют репозиторий, красным был один, `assistant-calls-catalog.test.ts`: канал стоял ещё и в списке чтения чата Assistant-а. Строка убрана, повтор — exit 0.
- 9 mutant-ов, все красные. Проверка типов и eslint изменённых файлов — exit 0.
- Не запускались: полный `pnpm test`, gate fast, e2e, Windows, телефон.

## Проверить себя

1. Почему номер нельзя брать как место аккаунта в списке?
   - Ответ: место сдвигается, когда удаляют аккаунт перед ним. Телефон увидел бы Limits одного аккаунта под номером другого.
   - Строки: `src/main/ipc/limits.ts:27-35`
2. Каналы стали `project`. Почему окно на Linked machine не начало показывать её Limits?
   - Ответ: `useLimits` называет свою Machine сам, поэтому правило, по которому каналы `project` уходят на другую Machine, к нему не применяется.
   - Строки: `src/renderer/limits/useLimits.ts:20-29`
3. В Limits добавят поле с названием плана. Что получит телефон?
   - Ответ: ничего нового. Schema для Linked machine перечисляет поля, а неназванное отбрасывает.
   - Строки: `src/shared/agent/limits.ts:823-849`
