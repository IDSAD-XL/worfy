# Code story — worfy-polish 519: Assistant не теряет события: пробуждение без ответа, отказ Limits, один нечитаемый файл

Kind: pr · Epic: worfy-polish · Ticket: 519 · PR: - · Language: ru

## 1. Что было не так

Пункт считался рассказанным, как только пробуждение ушло. Если Session упала, не нашла сети, упёрлась в Limits или worfy закрыли посреди неё, событие пропадало: Mac открыли утром без сети, и о ночных событиях Assistant молчал. Отказ Limits, который получил сам Assistant, worfy не запоминал. Один нечитаемый `assistant-items.json` останавливал пробуждения по всем Project-ам. Сбой записи `wake.json` оставлял в Chat вечные три точки.

- Требование: [Что делаем](../issues/519-assistant-loses-no-events.md#что-делаем)

## 2. Session сломалась: на каком пункте

Code: `src/main/assistant/wake/planner.ts:445-458` · key lines: 449

```ts
      const culprit = ids.length === 1 && wake.reason !== 'user' ? ids[0]! : null
      if (culprit !== null) for (const [id, { tries }] of Object.entries(again)) if (tries === 0) again[id] = { tries, alone: false }
      for (const id of ids) {
        broke.add(id)
        again[id] = { tries: (again[id]?.tries ?? 0) + (id === culprit ? 1 : 0), alone: true }
      }
      if (culprit !== null && again[culprit]!.tries >= WAKE_TRIES_MAX) {
        if (![...broke].some((id) => id !== culprit && again[id] !== undefined)) {
          say(`its item is given up after ${WAKE_TRIES_MAX} tries`)
          // For the file it is told. The morning wake it may have been did not come: another item may still ask for it.
          return { ...this.told(wake), morningDay: state.morningDay }
        }
        cause = 'outside'
      }
```

- Что делает: разбирает пробуждение, чья Session сломалась не по внешней причине. Все его пункты дальше идут по одному; попытка записывается только пункту, который шёл один. Нашёлся такой — остальные снова идут вместе. После третьей попытки пункт брошен, если с последнего ответа Session-ы ломал он один; если и другие, причина считается внешней.
- Почему здесь: ticket называет planner и требует вернуть пункты при любом исходе, кроме ответа, и дать предел повторов. Разделение пунктов и правило о причине, которая ломает всех подряд, записаны в «Итог» после review.
- Без него: один плохой пункт утянул бы за собой здоровые: через три пробуждения все они считались бы рассказанными.
- Требование: [Что делаем](../issues/519-assistant-loses-no-events.md#что-делаем)
- Риски и пробелы test-ов: когда остались только два пункта и ломают оба, никто не брошен: worfy пробует их раз в час, пока Session не ответит по другому поводу. Сообщение человека пункту попытку не записывает: сломать могли и его слова.

## 3. Попытка после внешней причины

Code: `src/main/assistant/wake/planner.ts:217-218` · key lines: 217

```ts
    const uncounted = this.state.trouble?.outside === true && !this.paused(now) && !this.underWay.some((wake) => wake.uncounted)
    const verdict = assistantWakeGate({ limits: this.options.limits(), urgent, wakesToday: uncounted ? 0 : this.options.ledger.automaticWakesToday(), limit: this.options.dailyWakeLimit?.(), now })
```

- Что делает: первое пробуждение после паузы, которую начала внешняя причина, — попытка. Дневной предел её не держит, и в журнал расхода она попадает, только если Session ответила или сломалась.
- Почему здесь: ticket требует повторять не раньше сброса Limits, иначе через `BATCH_SPACING_MS`; одна попытка в час на всё, что ждёт, и мимо предела — решение review, записано в «Итог».
- Без него: ночь без сети с тремя срочными пунктами съедала бы 20 пробуждений дня, и утреннее не пришло бы.
- Требование: [Что делаем](../issues/519-assistant-loses-no-events.md#что-делаем)
- Риски и пробелы test-ов: новый срочный пункт уходит сразу и считается: в минуту, когда он пришёл, сеть могла вернуться.

## 4. Перезапуск посреди пробуждения

Code: `src/main/assistant/wake/planner.ts:188-191` · key lines: 190

```ts
    for (const wake of this.underWay) {
      this.unwritten = true
      this.state = this.takenBack(wake, { why: 'worfy ended during it', cause: 'worfy', until: null }, options.now())
    }
```

- Что делает: при создании planner-а возвращает в ждущие пункты пробуждений, которые лежат в `wake.json` без ответа. Это не неудача: ни попытки, ни паузы.
- Почему здесь: ticket называет перезапуск тем же случаем и требует метку на диске.
- Без него: пункты пробуждения, оборванного выходом из worfy, не уходили бы ни с одним другим: они остались бы «в пути» навсегда.
- Требование: [Что делаем](../issues/519-assistant-loses-no-events.md#что-делаем)
- Риски и пробелы test-ов: если Session успела ответить, а worfy закрыли до записи, пункт будет рассказан второй раз. Прежняя версия worfy не знает поля и просто разбудит по этим пунктам снова.

## 5. Сообщение человека уходит при любом состоянии диска

Code: `src/main/assistant/wake/planner.ts:297-313` · key lines: 311

```ts
  userMessage(): AssistantWake {
    const now = this.options.now()
    let items: readonly AttentionItem[] | null = null
    let carried: AttentionItem[] = []
    try {
      items = this.options.items()
      carried = this.pending(items).filter((item) => {
        const { tries = 0, alone = false } = this.state.again?.[item.id] ?? {}
        return tries === 0 && !alone
      })
    } catch (error) {
      this.log('[assistant] a message of the user goes without the items that wait: they could not be read', error)
    }
    const { wake, next } = this.handOver('user', now, items, carried, false)
    this.keep(next)
    return wake
  }
```

- Что делает: собирает сообщение человека с тем, что ждёт. Если пункты не читаются, сообщение идёт без них, а запись, которая не удалась, даёт строку в log: состояние уже в памяти, файл запишет следующий look.
- Почему здесь: ticket называет `userMessage` и требует, чтобы сбой записи не останавливал сообщение, как у `noteWake`.
- Без него: ошибка записи обрывала бы сообщение после того, как Chat показал три точки, и они остались бы навсегда.
- Требование: [Что делаем](../issues/519-assistant-loses-no-events.md#что-делаем)
- Риски и пробелы test-ов: пункт, на котором Session уже ломалась, с сообщением не идёт: иначе ломался бы и ответ человеку. О таком пункте в Chat не сказано ничего, он виден в списке.

## 6. Отказ Limits доходит до worfy

Code: `src/main/agent/limits.ts:536-538` · key lines: 537

```ts
export function observedByLimits<T extends object>(query: T): T {
  return observeMessages(query, (message) => appLimits().recordSdkMessage(message))
}
```

- Что делает: читает сообщения запроса, который worfy начал сам, и передаёт их в Limits приложения. Сам запрос идёт дальше без изменений.
- Почему здесь: ticket требует `appLimits().recordSdkMessage`, как у Terminal AI. Функция общая, потому что тот же недочёт был у проверки Slack и Jira и у запросов Summary.
- Без него: следующее пробуждение снова спрашивало бы Claude Code впустую и тратило бы дневной лимит, пока Limits не сбросятся.
- Требование: [Что делаем](../issues/519-assistant-loses-no-events.md#что-делаем)
- Риски и пробелы test-ов: `src/main/vendors/claude/one-shot.ts` (черновик ответа, Code stories, запросы Jira) остался без этого и назван в «Итог». На настоящем отказе Claude Code не проверялось.

## 7. Один нечитаемый Project

Code: `src/main/assistant/core/scope-reads.ts:16-27` · key lines: 24

```ts
  items(core: { items(scope: Scope): readonly AttentionItem[] }, scope: Scope): readonly AttentionItem[] | null {
    try {
      const items = core.items(scope)
      this.unreadable.delete(scope)
      return items
    } catch (error) {
      if (!this.unreadable.has(scope)) this.log(`[assistant] the items of ${scope ?? 'the Machine'} could not be read: they are left out until they can be, and what is kept of them stays`, error)
      this.unreadable.add(scope)
      return null
    }
  }

```

- Что делает: читает пункты одного Project-а. Ошибку пишет в log один раз и отвечает `null`: Project пропущен, а не пуст.
- Почему здесь: ticket называет `home/joined-app.ts` и `window/view.ts`; то же чтение было в закрытом списке и в `items_list`, поэтому класс общий.
- Без него: одна ошибка EACCES останавливала бы пробуждения, раздел Assistant-а и закрытый список для всех Project-ов.
- Требование: [Что делаем](../issues/519-assistant-loses-no-events.md#что-делаем)
- Риски и пробелы test-ов: ответ для Linked machine (`src/main/ipc/assistant-home.ts`) читает по-прежнему без защиты и назван в «Итог». Пока Project не читается, planner смотрит раз в минуту.

## 8. Старт Claude Code входит в предел времени

Code: `src/main/assistant/session/lane.ts:99-105` · key lines: 100

```ts
      const starting = start()
      started = await Promise.race([starting, late])
      // The start counts too: one that never ends would hold everything behind it. A Claude Code that starts after all is closed.
      if (started === null) {
        starting.then((query) => query.close()).catch(() => undefined)
        return ended('timed-out')
      }
```

- Что делает: ждёт старт не дольше предела Session. Если старт не успел, пробуждение кончается как «вышло время», а Claude Code, который всё же поднялся, закрывается.
- Почему здесь: подозрение ticket-а подтвердилось test-ом.
- Без него: старт, который не кончается, держал бы за собой все следующие пробуждения и сообщения: они идут по одному.
- Требование: [Что делаем](../issues/519-assistant-loses-no-events.md#что-делаем)
- Риски и пробелы test-ов: процесс закрывается, только когда старт наконец ответит.

## 9. Память, которая не вошла в сообщение

Code: `src/main/assistant/session/memory.ts:138-146` · key lines: 140

```ts
export function memoryKnown(view: MemoryView, told: Readonly<Record<string, string>> | null, shown: MemoryView | null): Record<string, string> {
  const known = memoryDigests(view)
  for (const key of shown === null ? [] : memoryForPrompt(shown).keysLeftOut) {
    const before = told?.[key]
    if (before === undefined) delete known[key]
    else known[key] = before
  }
  return known
}
```

- Что делает: считает, что разговор знает после сообщения. Запись, которая не вошла в 32 000 знаков, остаётся такой, какой разговор её знал, и идёт со следующим сообщением.
- Почему здесь: подозрение ticket-а подтвердилось test-ом.
- Без него: разговор не узнал бы об этих записях, пока они не изменятся или пока его не сожмут.
- Требование: [Что делаем](../issues/519-assistant-loses-no-events.md#что-делаем)
- Риски и пробелы test-ов: не записано

## 10. Что сознательно не меняли

Обычное пробуждение без ответа считается в дневном лимите, как и раньше; исключение — попытки после внешней причины. `summary/digest.ts` остался прежним: подозрение не подтвердилось, другое имя Project-а значит другой id.

- Требование: [Что делаем](../issues/519-assistant-loses-no-events.md#что-делаем)

## 11. Как проверено

87 файлов test-ов тронутых модулей и guard-ов, exit 0; `pnpm lint`, exit 0; проверка типов, exit 0. 32 mutant-а за два круга, среди них прежнее поведение каждого пункта: test-ы красные на каждом. Настоящий Claude Code и окно worfy не запускались.

- Требование: [Что делаем](../issues/519-assistant-loses-no-events.md#что-делаем)

## Проверить себя

### 1. Пробуждение несло четыре пункта, и Session сломалась. Сколько попыток записано каждому?
Ответ: Ни одной: неизвестно, на каком она сломалась. Дальше пункты идут по одному, и попытка записывается только тому, кто шёл один.
Строки: `src/main/assistant/wake/planner.ts:445-449`

### 2. Session ответила, и сразу после этого worfy закрыли, не успев записать файл. Что сделает следующий запуск?
Ответ: Найдёт пробуждение без ответа, вернёт пункты в ждущие и расскажет о них ещё раз: повтор лучше потери.
Строки: `src/main/assistant/wake/planner.ts:188-191`

### 3. Почему чтение нечитаемого Project-а отвечает `null`, а не пустым списком?
Ответ: Пустой список значил бы, что пунктов больше нет, и отметки о рассказанном стёрлись бы. После починки файла Assistant рассказал бы всё заново.
Строки: `src/main/assistant/core/scope-reads.ts:16-27`
