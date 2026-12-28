# Code story — worfy-polish 533: Источники Assistant: Jira не встаёт на пределе, сообщения не теряются и не возвращаются

Kind: pr · Epic: worfy-polish · Ticket: 533 · PR: - · Language: ru

## 1. Что было не так

После большой правки в Jira проверка каждый час читала те же 30 изменений и считалась успешной. Сообщение Slack терялось, если часы компьютера спешили или диск один раз отказал в записи. Закрытый пункт возвращался, когда модель иначе написала время или Project, а пункт о красном `main` — с каждым push.

- Требование: [Что получает человек](../issues/533-assistant-sources-no-lost-messages.md#что-получает-человек)

## 2. Предел уходит вперёд

Code: `src/main/assistant/sources/connector-check.ts:116-120` · key lines: 117, 119

```ts
  const nextStart = (newest: number, start: number): number => {
    if (newest > start) return newest
    deps.log(`[assistant] the ${recipe.kind} check: ${SOURCE_ITEMS_MAX} or more messages of one moment, ${new Date(newest).toISOString()}: the next check goes on after it, and more of that moment may be left out`)
    return newest === start ? start + 1 : (Math.floor(start / 1000) + 1) * 1000
  }
```

- Что делает: даёт начало следующего чтения: самый новый пункт ответа. Если ответ не ушёл дальше своего начала, чтение сдвигается за этот момент на миллисекунду, а при времени без дроби — на секунду.
- Почему здесь: ticket называет этот файл и правило «время самого нового пункта плюс запас рецепта»; запас прибавляет строка, которая вызывает эту функцию.
- Без него: рецепт отступает на 5 минут назад от прежней отметки и получает те же 30 записей.
- Требование: [Что делаем](../issues/533-assistant-sources-no-lost-messages.md#что-делаем)
- Риски и пробелы test-ов: больше 30 пунктов одного момента: лишние могут пропасть, об этом строка в log. Источник в test-ах — stub, который отвечает по тексту запроса; настоящая модель может отобрать записи иначе.

## 3. Одно сообщение, где бы оно ни лежало

Code: `src/main/assistant/core/attention-core.ts:243-252` · key lines: 248, 249

```ts
  private placed(event: AttentionEvent, glue: Glue): AttentionEvent | null {
    let home: string | null | undefined
    for (const scope of this.everyScope(event.projectId)) {
      const file = this.readable(scope)
      if (file === undefined) continue
      if (tookMessage(file, event)) return null
      if (home === undefined && file.items.some((item) => sameSubject(item.subject, event.subject) && glue.same(item))) home = scope
    }
    return home === undefined ? event : { ...event, projectId: home }
  }
```

- Что делает: ищет сообщение у машины и во всех Project-ах. Взятое раньше — `null`. Изменённое идёт туда, где лежит первое.
- Почему здесь: ticket требует искать ключ во всех Project-ах и у машины и называет этот файл.
- Без него: закрытый пункт появляется снова, когда модель назвала другой Project или не назвала никакого.
- Требование: [Что делаем](../issues/533-assistant-sources-no-lost-messages.md#что-делаем)
- Риски и пробелы test-ов: Project, чей файл не читается, пропускается: его сообщение может показаться второй раз, зато остальные приходят.

## 4. Повтор узнаётся по времени, а не по строке

Code: `src/main/assistant/core/attention-core.ts:90-95` · key lines: 94

```ts
function tookMessage(file: AttentionFile, event: AttentionEvent): boolean {
  if (file.seen[keyOf(event.source, event.id, event.revision)] !== undefined) return true
  const head = keyOf(event.source, event.id, '')
  const at = Date.parse(event.revision)
  return Object.keys(file.seen).some((key) => key.startsWith(head) && (event.source === 'slack' || Math.abs(Date.parse(key.slice(head.length)) - at) < SAME_TIME_MS))
}
```

- Что делает: сравнивает время взятого ключа с временем события; разница меньше секунды — то же сообщение. Для Slack хватает id: в нём лежит время.
- Почему здесь: ticket требует одну форму времени и чтобы пункты прежней сборки не стали новыми: у них в ключе строка, как её написала модель.
- Без него: после обновления worfy недавние сообщения пришли бы ещё раз.
- Требование: [Что делаем](../issues/533-assistant-sources-no-lost-messages.md#что-делаем)
- Риски и пробелы test-ов: правка сообщения в ту же секунду, что и оно само, не заметна.

## 5. Отказ диска

Code: `src/main/assistant/core/attention-core.ts:219-223` · key lines: 221

```ts
  rewrite(source: AttentionSource): void {
    this.batch(() => {
      for (const scope of this.unwritten) if (this.scopes.get(scope)?.items.some((item) => item.source === source) === true) this.dirty.add(scope)
    })
  }
```

- Что делает: пишет ещё раз файлы с пунктами этого источника, чья последняя запись не удалась; новая неудача идёт к вызывающему.
- Почему здесь: ticket требует повтора записи и чтобы `since` не ушёл вперёд раньше неё. Проверка зовёт метод в конце, до успеха; `tick()` повторяет запись и сам.
- Без него: повтор сообщения даёт `null`, проверка успешна, а после restart пункта нет.
- Требование: [Что делаем](../issues/533-assistant-sources-no-lost-messages.md#что-делаем)
- Риски и пробелы test-ов: папка, в которую нельзя писать никогда, держит проверку в неудаче; она идёт всё реже по прежнему правилу.

## 6. Начало красного не видно

Code: `src/main/assistant/core/attention-core.ts:392-404` · key lines: 396, 397, 400

```ts
  expect(expectation: AttentionExpectation): void {
    const { quietMs, from, ongoing = false, ...condition } = expectation
    const file = this.load(condition.projectId)
    const raised = file.items.filter((item) => item.condition === condition.id)
    const stands = (item: AttentionItem): boolean => isOpen(item) || (item.state === 'dismissed' && item.over !== true)
    if (ongoing && (file.conditions.some((each) => each.id === condition.id) || raised.some(stands))) return
    if (file.seen[keyOf('condition', condition.id, condition.revision)] !== undefined) return
    // It holds anew: what a dismissed item told of is over.
    for (const item of raised) if (item.state === 'dismissed') item.over = true
    const next: AttentionCondition = { ...condition, dueAt: (from ?? this.options.now()) + quietMs }
    file.conditions = [...file.conditions.filter((each) => each.id !== condition.id), next]
    this.save(condition.projectId, file)
  }
```

- Что делает: при `ongoing` оставляет ожидающее условие и пункт, который ещё в силе, в том числе закрытый человеком. Поле `over` говорит, что зелёное чтение или новый красный его кончили.
- Почему здесь: ticket требует держать прежнюю ревизию до зелёного; пункты и их состояния лежат в этом файле.
- Без него: окно из 20 commit-ов сдвигается, самый старый commit становится новой ревизией, и пункт приходит с каждым push.
- Требование: [Что делаем](../issues/533-assistant-sources-no-lost-messages.md#что-делаем)
- Риски и пробелы test-ов: пункт, закрытый до этой сборки, поля не имеет: если зелёное уже было, новый долгий красный промолчит до следующего зелёного.

## 7. Видно ли начало красного

Code: `src/main/github/main-ci.ts:222-223` · key lines: 223

```ts
const startSeen = (before: readonly Commit[], cause: readonly [string, Broken][]): boolean =>
  cause.every(([key, each]) => before.some((commit) => goneFrom(commit, key, each) || checksOf(commit).some((check) => keyOf(check) === key && passedIn(check))))
```

- Что делает: отвечает, доказывают ли commit-ы до первого красного, что красное началось с него: каждый упавший check раньше прошёл или его ещё не было в CI.
- Почему здесь: ticket называет этот файл и требует не называть PR, когда красное началось до окна.
- Без него: push документов на краю окна прошёл бы за зелёный commit, и закрытый пункт вернулся бы с чужим PR.
- Требование: [Что делаем](../issues/533-assistant-sources-no-lost-messages.md#что-делаем)
- Риски и пробелы test-ов: check, который всегда пропускали до первого падения, начала не показывает: PR тогда не назван, хотя виноват именно он.

## 8. Поиск Jira с запасом

Code: `src/main/assistant/sources/jira.ts:59-62` · key lines: 62

```ts
export function jiraTask({ since, now }: { since: number; now: number }): string {
  const from = since - JIRA_SEARCH_OVERLAP_MS
  // Minutes before the search runs, not a date: a JQL date is read in the time zone of the user's Jira profile.
  const minutes = Math.max(1, Math.ceil((now - from + JIRA_SEARCH_MARGIN_MS) / 60_000))
```

- Что делает: просит JQL отступить ещё на 10 минут; точную границу держит время `from` в тексте запроса.
- Почему здесь: ticket называет `jira.ts` и предел проверки; запас задан вторым раундом review: `-Nm` считается от момента поиска.
- Без него: секунды между стартом проверки и поиском выпадают, и часть большой правки теряется навсегда.
- Требование: [Что делаем](../issues/533-assistant-sources-no-lost-messages.md#что-делаем)
- Риски и пробелы test-ов: часы, которые отстают больше чем на 10 минут за вычетом времени до поиска, запас не покрывает.

## 9. Snooze у сообщения кончается

Code: `src/main/assistant/core/attention-core.ts:258-266` · key lines: 263

```ts
  private stir(event: AttentionEvent): (string | null)[] {
    const topic = event.message === undefined ? null : topicOf(event.message)
    if (topic === null) return []
    return [...this.everyScope(event.projectId)].filter((scope) => {
      const waiting = (this.readable(scope)?.items ?? []).filter((item) => item.state === 'snoozed' && item.source === event.source && item.message !== undefined && topicOf(item.message) === topic)
      for (const item of waiting) item.revision = event.revision
      return waiting.length > 0
    })
  }
```

- Что делает: новое сообщение меняет ревизию отложенных пунктов того же thread-а Slack или той же задачи Jira; по этой ревизии окно их будит.
- Почему здесь: подозрение из ticket-а подтвердилось test-ом; окно уже сравнивает ревизию, поэтому его код не менялся.
- Без него: каждое сообщение — отдельный предмет, и Snooze «Until something changes» не кончается никогда.
- Требование: [Что делаем](../issues/533-assistant-sources-no-lost-messages.md#что-делаем)
- Риски и пробелы test-ов: thread Slack берётся из ссылки; если модель обрезала её параметры, ответ не разбудит пункт.

## 10. Что сознательно не меняли

Когда подключены оба connector-а Jira, читается первый, как раньше: второй вызов стоит денег, это вопрос владельцу в «Итоге». Интервалы, предел 30 и расписание прежние.

- Требование: [Итог](../issues/533-assistant-sources-no-lost-messages.md#итог)

## 11. Как проверено

- `node scripts/vitest-electron.mjs test/unit/assistant- test/contract/assistant- test/contract/worfy-app-tools.test.ts` — exit 0.
- Те же новые test-ы на прежнем `src/` — exit 1: 84 красных в первом раунде, 19 во втором (на коде первого).
- `pnpm lint` — exit 0; types — exit 0.
- 50 случайных рядов времён с постоянным seed: часы до 4 минут вперёд или назад, задержка поиска, `-Nm` от момента поиска, разные формы времени и Project-ы.

- Требование: [Готово, когда](../issues/533-assistant-sources-no-lost-messages.md#готово-когда)

## Проверить себя

### 1. Почему к времени самого нового пункта прибавляется запас рецепта?
Ответ: Рецепт сам отступает на запас назад. Без прибавки следующее чтение снова покрыло бы те же записи.
Строки: `src/main/assistant/sources/connector-check.ts:172-172`
### 2. Что произойдёт, если диск отказал, а следующий ответ модели уже не содержит того сообщения?
Ответ: Проверка сначала дописывает то, что есть только в памяти. Не вышло — она неудача, и `since` стоит.
Строки: `src/main/assistant/sources/connector-check.ts:165-165`
### 3. Почему закрытый пункт о красном `main` может прийти снова после зелёного?
Ответ: Зелёное чтение ставит ему `over`, и он больше не держит условие: новый красный — новая история.
Строки: `src/main/assistant/core/attention-core.ts:396-396`
