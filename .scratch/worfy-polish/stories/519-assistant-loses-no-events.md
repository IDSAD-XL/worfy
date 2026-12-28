# Code story — worfy-polish 519: Assistant не теряет события: пробуждение без ответа, отказ Limits, один нечитаемый файл

Kind: pr · Epic: worfy-polish · Ticket: 519 · PR: - · Language: ru

## 1. Что было не так

Пункт считался рассказанным, как только пробуждение ушло. Если Session упала, не нашла сети, упёрлась в Limits или worfy закрыли посреди неё, событие пропадало: Mac открыли утром без сети, и о ночных событиях Assistant молчал. Отказ Limits, который получил сам Assistant, worfy не запоминал. Один нечитаемый `assistant-items.json` останавливал пробуждения по всем Project-ам. Сбой записи `wake.json` оставлял в Chat вечные три точки.

- Требование: [Что делаем](../issues/519-assistant-loses-no-events.md#что-делаем)

## 2. Чем кончилось пробуждение

Code: `src/main/assistant/wake/planner.ts:346-361` · key lines: 352

```ts
    const held = !end.answered && end.until !== null && !limitsCheck(this.options.limits(), 'on-demand', now).ok
    const notBefore = end.answered || held ? now : (end.until ?? now + BATCH_SPACING_MS)
    let [back, givenUp] = [0, 0]
    for (const [id, { events, since }] of Object.entries(wake.items)) {
      const tries = (again[id]?.tries ?? 0) + (end.answered || end.outside ? 0 : 1)
      delete again[id]
      if (end.answered || tries >= WAKE_TRIES_MAX) {
        delivered[id] = Math.max(delivered[id] ?? 0, events)
        if (!end.answered) givenUp += 1
        continue
      }
      back += 1
      if (tries > 0 || notBefore > now) again[id] = { tries, notBefore }
      if (since !== null) pendingSince[id] = Math.min(since, pendingSince[id] ?? since)
      if (wake.escalated.includes(id)) escalated.add(id)
    }
```

- Что делает: разбирает каждый пункт кончившегося пробуждения. Ответ помечает его рассказанным. Любой другой исход возвращает его в ждущие с прежним временем ожидания; автоматическое пробуждение возьмёт его не раньше сброса Limits или через час. Третья поломка на счету самого пункта тоже помечает его рассказанным, со строкой в log.
- Почему здесь: ticket называет planner и требует вернуть пункты при любом исходе, кроме ответа, и дать предел повторов. Число 3 выбрано без владельца и записано в «Итог».
- Без него: пункт пропадал бы после первой неудачи, а пункт, на котором Session падает всегда, без предела занимал бы весь дневной лимит.
- Требование: [Что делаем](../issues/519-assistant-loses-no-events.md#что-делаем)
- Риски и пробелы test-ов: Limits, сеть, сервис и вход в три попытки не входят, поэтому срочный пункт без сети повторяется раз в час и за сутки может занять все 20 пробуждений. Исход берётся из `troubleOf`; причину, которую он не узнал, worfy считает поломкой на пункте.

## 3. Перезапуск посреди пробуждения

Code: `src/main/assistant/wake/planner.ts:166-169` · key lines: 168

```ts
    for (const wake of this.underWay) {
      this.unwritten = true
      this.state = this.takenBack(wake, { answered: false, why: 'worfy ended during it', outside: false, until: null }, Math.min(wake.at, options.now()))
    }
```

- Что делает: при создании planner-а возвращает в ждущие пункты пробуждений, которые лежат в `wake.json` без ответа. Час ожидания идёт от начала того пробуждения.
- Почему здесь: ticket называет перезапуск тем же случаем и требует метку на диске.
- Без него: пункты пробуждения, оборванного выходом из worfy, не уходили бы ни с одним другим: они остались бы «в пути» навсегда.
- Требование: [Что делаем](../issues/519-assistant-loses-no-events.md#что-делаем)
- Риски и пробелы test-ов: если Session успела ответить, а worfy закрыли до записи, пункт будет рассказан второй раз. Прежняя версия worfy не знает поля и просто разбудит по этим пунктам снова.

## 4. Сообщение человека уходит при любом состоянии диска

Code: `src/main/assistant/wake/planner.ts:231-244` · key lines: 242

```ts
  userMessage(): AssistantWake {
    const now = this.options.now()
    let items: readonly AttentionItem[] | null = null
    let carried: AttentionItem[] = []
    try {
      items = this.options.items()
      carried = this.pending(items).filter((item) => (this.state.again?.[item.id]?.tries ?? 0) === 0)
    } catch (error) {
      this.log('[assistant] a message of the user goes without the items that wait: they could not be read', error)
    }
    const { wake, next } = this.handOver('user', now, items, carried)
    this.keep(next)
    return wake
  }
```

- Что делает: собирает сообщение человека с тем, что ждёт. Если пункты не читаются, сообщение идёт без них, а запись, которая не удалась, даёт строку в log: состояние уже в памяти, файл запишет следующий look.
- Почему здесь: ticket называет `userMessage` и требует, чтобы сбой записи не останавливал сообщение, как у `noteWake`.
- Без него: ошибка записи обрывала бы сообщение после того, как Chat показал три точки, и они остались бы навсегда.
- Требование: [Что делаем](../issues/519-assistant-loses-no-events.md#что-делаем)
- Риски и пробелы test-ов: пункт, на котором Session уже ломалась, с сообщением не идёт: иначе ломался бы и ответ человеку. О таком пункте в Chat не сказано ничего, он виден в списке.

## 5. Отказ Limits доходит до worfy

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

## 6. Один нечитаемый Project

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
- Риски и пробелы test-ов: ответ для Linked machine (`src/main/ipc/assistant-home.ts`) читает по-прежнему без защиты и назван в «Итог». `items_list` не говорит модели, что Project пропущен. На это место в `app-server.ts` отдельного test-а нет.

## 7. Старт Claude Code входит в предел времени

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

## 8. Память, которая не вошла в сообщение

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

## 9. Что сознательно не меняли

Пробуждение без ответа считается в дневном лимите, как и раньше. `summary/digest.ts` остался прежним: подозрение не подтвердилось, другое имя Project-а значит другой id.

- Требование: [Что делаем](../issues/519-assistant-loses-no-events.md#что-делаем)

## 10. Как проверено

82 файла test-ов тронутых модулей, exit 0; `pnpm lint`, exit 0; проверка типов, exit 0. 13 mutant-ов, среди них прежнее поведение каждого пункта: test-ы красные на каждом. Настоящий Claude Code и окно worfy не запускались.

- Требование: [Что делаем](../issues/519-assistant-loses-no-events.md#что-делаем)

## Проверить себя

### 1. Сети нет, и пробуждение кончилось без ответа четыре раза подряд. Потерян ли пункт?
Ответ: Нет. Отсутствие сети не на счету пункта, попытка не прибавляется, и он ждёт дальше.
Строки: `src/main/assistant/wake/planner.ts:350-352`

### 2. Session ответила, и сразу после этого worfy закрыли, не успев записать файл. Что сделает следующий запуск?
Ответ: Найдёт пробуждение без ответа, вернёт пункты в ждущие и расскажет о них ещё раз: повтор лучше потери.
Строки: `src/main/assistant/wake/planner.ts:166-169`

### 3. Почему чтение нечитаемого Project-а отвечает `null`, а не пустым списком?
Ответ: Пустой список значил бы, что пунктов больше нет, и отметки о рассказанном стёрлись бы. После починки файла Assistant рассказал бы всё заново.
Строки: `src/main/assistant/core/scope-reads.ts:16-27`
