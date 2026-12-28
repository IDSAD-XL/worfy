# Code story — worfy-polish 519: Assistant не теряет события: пробуждение без ответа, отказ Limits, один нечитаемый файл

Kind: pr · Epic: worfy-polish · Ticket: 519 · PR: - · Language: ru

## 1. Что было не так

Пункт считался рассказанным, как только пробуждение ушло. Если Session упала, не нашла сети, упёрлась в Limits или worfy закрыли посреди неё, событие пропадало: Mac открыли утром без сети, и о ночных событиях Assistant молчал. Отказ Limits, который получил сам Assistant, worfy не запоминал. Один нечитаемый `assistant-items.json` останавливал пробуждения по всем Project-ам. Сбой записи `wake.json` оставлял в Chat вечные три точки.

- Требование: [Что делаем](../issues/519-assistant-loses-no-events.md#что-делаем)

## 2. Session сломалась: на каком пункте

Code: `src/main/assistant/wake/planner.ts:487-500` · key lines: 497

```ts
      const alone = ids.length === 1 && wake.reason !== 'user'
      // One known to break them says nothing of the others: they wait no longer for it.
      if (alone && (again[ids[0]!]?.tries ?? 0) >= WAKE_TRIES_MAX) {
        again[ids[0]!] = { ...again[ids[0]!]!, at: now }
        say(', that one for a day')
        return { next: { ...back, again, ...(state.trouble === undefined ? {} : { trouble: { ...state.trouble, outside: false } }) }, stuck: null }
      }
      broke += 1
      for (const id of ids) {
        const { tries, at } = again[id] ?? { tries: 0, at: null }
        again[id] = { tries: tries + (alone ? 1 : 0), at: alone ? now : at, most: Math.ceil(ids.length / 2) }
      }
      if (alone && again[ids[0]!]!.tries === WAKE_TRIES_MAX) stuck = { itemId: ids[0]! }
      else if (broke > WAKE_TRIES_MAX) stuck = { itemId: null }
```

- Что делает: разбирает пробуждение, чья Session сломалась не по внешней причине. Все его пункты дальше идут группами вдвое меньше (`most`), а попытка записывается только пункту, который шёл один. После трёх таких пункт идёт раз в сутки, и человеку об этом говорят один раз.
- Почему здесь: ticket называет planner и требует вернуть пункты при любом исходе, кроме ответа, и дать предел повторов. Половины и один раз в сутки вместо отказа от пункта — решения review, записаны в «Итог».
- Без него: один плохой пункт либо утянул бы за собой здоровые, либо заставил бы рассказывать 20 пунктов двадцатью Session-ами.
- Требование: [Что делаем](../issues/519-assistant-loses-no-events.md#что-делаем)
- Риски и пробелы test-ов: пункт, который ломает всё, стоит одну Session в сутки, пока он в списке. Сообщение человека пункту попытку не записывает: сломать могли и его слова.

## 3. Попытка после внешней причины

Code: `src/main/assistant/wake/planner.ts:239-240` · key lines: 239

```ts
    const uncounted = this.state.trouble?.outside === true && !this.paused(now) && !this.underWay.some((wake) => wake.uncounted)
    const verdict = assistantWakeGate({ limits: this.options.limits(), urgent, wakesToday: uncounted ? 0 : this.options.ledger.automaticWakesToday(), limit: this.dailyLimit(), now })
```

- Что делает: первое пробуждение после паузы, которую начала внешняя причина, — попытка. Дневной предел её не держит, а считает её то, чем кончилась её Session: не считается только та, которую снова кончила внешняя причина.
- Почему здесь: ticket требует повторять не раньше сброса Limits, иначе через `BATCH_SPACING_MS`; одна попытка в час на всё, что ждёт, и мимо предела — решение review, записано в «Итог».
- Без него: ночь без сети с тремя срочными пунктами съедала бы 20 пробуждений дня, и утреннее не пришло бы.
- Требование: [Что делаем](../issues/519-assistant-loses-no-events.md#что-делаем)
- Риски и пробелы test-ов: Claude Code, который не стартовал, отнесён к внешним причинам: он пробуется раз в час и не считается, потому что Session не было.

## 4. Перезапуск посреди пробуждения

Code: `src/main/assistant/wake/planner.ts:208-213` · key lines: 210

```ts
    for (const wake of this.underWay) {
      this.unwritten = true
      this.state = this.takenBack(wake, { why: 'worfy ended during it', cause: 'worfy', until: null }, options.now()).next
      // Its Session may have run.
      if (wake.uncounted) this.note(wake.id, wake.reason === 'urgent')
    }
```

- Что делает: при создании planner-а возвращает в ждущие пункты пробуждений, которые лежат в `wake.json` без ответа. Это не неудача: ни паузы, ни половин. Попытка мимо дневного предела при этом считается: её Session могла поработать.
- Почему здесь: ticket называет перезапуск тем же случаем и требует метку на диске.
- Без него: пункты пробуждения, оборванного выходом из worfy, не уходили бы ни с одним другим: они остались бы «в пути» навсегда.
- Требование: [Что делаем](../issues/519-assistant-loses-no-events.md#что-делаем)
- Риски и пробелы test-ов: если Session успела ответить, а worfy закрыли до записи, пункт будет рассказан второй раз. Прежняя версия worfy не знает поля и просто разбудит по этим пунктам снова.

## 5. Сообщение человека уходит при любом состоянии диска

Code: `src/main/assistant/wake/planner.ts:343-356` · key lines: 354

```ts
  userMessage(): AssistantWake {
    const now = this.options.now()
    let items: readonly AttentionItem[] | null = null
    let carried: AttentionItem[] = []
    try {
      items = this.options.items()
      carried = this.pending(items).filter((item) => this.mostWith(item.id) === Number.POSITIVE_INFINITY)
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
- Риски и пробелы test-ов: пункт, на котором Session уже ломалась, с сообщением не идёт: иначе ломался бы и ответ человеку. О таком пункте Chat говорит один раз, после трёх Session-ов, сломанных в одиночку.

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

87 файлов test-ов тронутых модулей и guard-ов, exit 0; `pnpm lint`, exit 0; проверка типов, exit 0. 48 mutant-ов за три круга, среди них прежнее поведение каждого пункта: test-ы красные на каждом. Настоящий Claude Code и окно worfy не запускались.

- Требование: [Что делаем](../issues/519-assistant-loses-no-events.md#что-делаем)

## Проверить себя

### 1. Пробуждение несло четыре пункта, и Session сломалась. Сколько попыток записано каждому?
Ответ: Ни одной: неизвестно, на каком она сломалась. Дальше они идут по два, и попытка записывается только тому, кто шёл один.
Строки: `src/main/assistant/wake/planner.ts:487-497`

### 2. Session ответила, и сразу после этого worfy закрыли, не успев записать файл. Что сделает следующий запуск?
Ответ: Найдёт пробуждение без ответа, вернёт пункты в ждущие и расскажет о них ещё раз: повтор лучше потери.
Строки: `src/main/assistant/wake/planner.ts:208-213`

### 3. Почему чтение нечитаемого Project-а отвечает `null`, а не пустым списком?
Ответ: Пустой список значил бы, что пунктов больше нет, и отметки о рассказанном стёрлись бы. После починки файла Assistant рассказал бы всё заново.
Строки: `src/main/assistant/core/scope-reads.ts:16-27`
