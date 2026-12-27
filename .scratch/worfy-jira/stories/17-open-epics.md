# Code story — worfy-jira 17: Open epics — список открытых Jira epic-ов слева, чтобы не искать ключ

Kind: pr · Epic: worfy-jira · Ticket: 17 · PR: - · Language: ru

## 1. Что было не так

Чтобы открыть Jira epic, человек должен был знать его ключ: слева стояли только поле «Key or link» и epic-и, которые уже In work. Ключ приходилось искать
в самой Jira. Теперь вид показывает открытые epic-и сам, свои сверху.

- Требование: [Что получает человек](../issues/17-open-epics.md#что-получает-человек)

## 2. Два поиска, и ни одного имени в них

Code: `src/main/jira/open-epics.ts:14-19` · key lines: 14, 17, 18

```ts
const OPEN = `hierarchyLevel = ${JIRA_EPIC_LEVEL} AND statusCategory != Done`
const NEWEST = 'ORDER BY created DESC'
export const OPEN_EPICS_JQL = Object.freeze({
  own: `${OPEN} AND (assignee = currentUser() OR reporter = currentUser() OR watcher = currentUser()) ${NEWEST}`,
  all: `${OPEN} ${NEWEST}`,
})
```

- Что делает: задаёт два постоянных запроса. Первый находит открытые epic-и, где человек исполнитель, автор или наблюдатель, второй — все открытые, новые сверху.
- Почему здесь: Ticket называет этот файл; epic он велит узнавать по уровню типа, а «открыт» — по категории статуса. Запрос собран из констант: набранное человеком в него не попадает.
- Без него: второй поиск с «не мои» молча терял бы epic-и без исполнителя: в JQL сравнение `!=` их пропускает.
- Требование: [Что строить](../issues/17-open-epics.md#что-строить)
- Риски и пробелы test-ов: fake server знает оба запроса слово в слово, поэтому test не заметит ошибку в самом JQL. Оба запроса orchestrator выполнил на тестовом сайте 2026-12-27.

## 3. Страница за страницей, и сбой не съедает прочитанное

Code: `src/main/jira/open-epics.ts:62-80` · key lines: 68, 72, 73, 78

```ts
export async function readOpenEpics(client: JiraClient, site: JiraSite, from: OpenEpicsAt): Promise<OpenEpicsRead> {
  const rows: OpenEpic[] = []
  let at = from
  for (;;) {
    let page: JiraEpicPage
    try {
      page = await client.epics(site, OPEN_EPICS_JQL[at.search], at.page)
    } catch (error) {
      const failure = reasonOf(error)
      // Nothing was read yet, or Jira does not take the page token and never will.
      const anew = (at.search === 'own' && at.page === null) || failure.kind === 'refused' || failure.kind === 'unknown-form'
      return { rows, next: anew ? null : at, failure }
    }
    rows.push(...rowsOf(page, site))
    if (!page.isLast) return { rows, next: { ...at, page: page.nextPageToken ?? null } }
    if (at.search === 'all') return { rows, next: null }
    at = { search: 'all', page: null }
  }
}
```

- Что делает: читает одну страницу. Свои epic-и кончились — сразу читает первую страницу всех. При сбое отдаёт прочитанное, причину и место, с которого продолжать.
- Почему здесь: Ticket велит читать страницами, вторую — только по «Show more». Сам список собирает окно, main ничего не хранит.
- Без него: сбой на втором поиске убирал бы с экрана свои epic-и, а негодный token страницы запрашивался бы снова и снова.
- Требование: [Что строить](../issues/17-open-epics.md#что-строить)
- Риски и пробелы test-ов: отказ сайта, где у типов нет уровней, составлен по снятой форме ошибки; живого такого сайта не видели.

## 4. Epic, который человек назвал, идёт вперёд списка

Code: `src/main/jira/pace.ts:101-120` · key lines: 105, 109, 118

```ts
  async ahead<T>(id: string, work: () => Promise<T>): Promise<T> {
    const asked = this.asked.get(id) ?? new Set()
    this.asked.set(id, asked)
    const mine = work()
    asked.add(mine)
    try {
      return await mine
    } finally {
      asked.delete(mine)
    }
  }

  /** Ends when no such read of Integration `id` runs: the list of open epics asks before each of its calls (worfy-jira ticket 17). */
  async aside(id: string): Promise<void> {
    for (;;) {
      const [asked] = this.asked.get(id) ?? []
      if (asked === undefined) return
      await asked.catch(() => undefined)
    }
  }
```

- Что делает: `ahead` отмечает чтение epic-а по ключу, `aside` ждёт, пока таких чтений нет. Список зовёт `aside` перед каждым своим вызовом.
- Почему здесь: очередь и паузы Ticket-а 04 (сбои Jira и очередь вызовов) живут в этом файле, а поиск обязан идти через них.
- Без него: вызовы списка вставали бы между вызовами epic-а, и он открывался бы дольше.
- Требование: [Что строить](../issues/17-open-epics.md#что-строить)
- Риски и пробелы test-ов: вызов списка, который уже ушёл, не обрывается: epic ждёт его, самое большее 15 секунд. «Start work» и чтение комментариев вперёд не пропускаются.

## 5. Поздний ответ о месте, которое человек оставил, отбрасывается

Code: `src/main/jira/link.ts:216-227` · key lines: 219, 222, 223

```ts
  async openEpics(projectId: string, after: OpenEpicsNext | null): Promise<OpenEpics> {
    let from = after
    for (let reads = 0; reads < OPEN_EPICS_READS; reads++) {
      const before = this.whereNow(projectId)
      const read = await this.readOpenEpics(projectId, from)
      const now = this.whereNow(projectId)
      const left = now !== null && (now.source !== before?.source || (now.siteId !== before.siteId && now.siteId !== read.siteId))
      if (!left) return read.answer
      from = null
    }
    return { state: { kind: 'failed', message: 'The Integration, its sign-in or its site kept changing while the list was read. Try again.' }, first: false, rows: [], next: null }
  }
```

- Что делает: запоминает Integration, вход и сайт до чтения и сверяет их после. Они сменились — ответ отброшен, даже если это отказ, и список читается заново, не больше трёх раз.
- Почему здесь: `link.ts` выбирает Integration и сайт для всех чтений вида. В списке файлов Ticket-а его нет, об этом сказано в «Итог».
- Без него: человек сменил бы Integration, а увидел epic-и или ошибку прежней.
- Требование: [Что строить](../issues/17-open-epics.md#что-строить)
- Риски и пробелы test-ов: первая версия сверяла записанный сайт с прочитанным и читала без конца, когда вход до записанного сайта уже не достаёт. Теперь важна только смена во время чтения, и на это есть test.

## 6. Окно складывает страницы и не слушает опоздавших

Code: `src/renderer/jira/OpenEpics.tsx:64-85` · key lines: 73, 76, 77

```tsx
  const read = async (from: OpenEpicsNext | null): Promise<void> => {
    last.current += 1
    const mine = last.current
    const more = from !== null
    setReading(more ? 'more' : 'list')
    const known = new Set([...inWork, ...(more && list !== undefined ? list.rows : [])].map(({ id }) => id))
    const at = more && list !== undefined ? openRows(list.rows, inWork).length : 0
    for (let parts = 1, after = from; ; parts++) {
      const answer = await invoke('jira.openEpics', { projectId, after })
      if (last.current !== mine) return
      const part: Part = answer.ok ? answer.value : { state: { kind: 'failed', message: readableReason(answer.error) }, first: false, rows: [], next: after }
      focusAt.current = root.current?.contains(document.activeElement) === true ? at : null
      setList((before = EMPTY) => ({ state: part.state, next: part.next, rows: withPart(before.rows, part), more }))
      if (part.state.kind === 'ready' && part.next !== null && parts < MOST_PARTS && part.rows.every(({ id }) => known.has(id))) {
        after = part.next
        continue
      }
      setReading(null)
      if (part.state.kind === 'ready') onAnswered()
      return
    }
  }
```

- Что делает: просит часть списка, проверяет, что это ответ на последнее чтение, и дописывает строки. Страница без новых epic-ов ведёт к следующей, но не больше пяти за нажатие.
- Почему здесь: файл назван в Ticket-е. Список живёт в памяти окна: на диск он не пишется.
- Без него: «Show more» мог бы ничего не показать, потому что свои epic-и приходят ещё раз среди всех, а ответ прошлого Project-а попал бы в новый.
- Требование: [Что строить](../issues/17-open-epics.md#что-строить)
- Риски и пробелы test-ов: возврат в вид читает список с начала, поэтому страницы, открытые раньше, нужно открыть снова.

## 7. Что сознательно не меняли

- Поиска по тексту и фильтров нет: так сказано в Ticket-е. Комментарии, страницы и поля — Ticket 03 (что получат агенты).
- По таймеру список не обновляется.
- Названия показаны как в In work: на Machine Project-а без замены. Masking стоит перед моделью, а список к ней не идёт. Каналы вида для Linked machine закрыты до Ticket-а 14.

## 8. Как проверено

- `pnpm typecheck` — exit 0; eslint изменённых файлов — exit 0.
- Два новых test-файла с `--repeats 9` — exit 0, 50 test-ов.
- После review: все файлы test-ов Jira и link-access, 14 файлов, — exit 0, 405 passed, 1 skipped. До review 42 файла затронутых модулей — exit 0.
- 28 mutants первого раунда и 12 после review, все красные.
- Оба поиска orchestrator выполнил на тестовом сайте 2026-12-27: форма ответа та, которую ждёт `client.ts`.
- Снимки в обеих темах, ширина 620 и 1280, шесть состояний; отступы измерены и равны отступам In work.
- Не запускались: полный `pnpm test`, gate fast, e2e и Windows.

## Проверить себя

1. Почему второй поиск ищет все открытые epic-и, а не «все, кроме моих»?
   - Ответ: сравнение «не я» в JQL пропускает epic-и без исполнителя. Они пропали бы из списка молча, поэтому worfy берёт все, а повторы убирает окно.
   - Строки: `src/main/jira/open-epics.ts:14-19`, `src/shared/jira/open-epics.ts:34-38`
2. Список читается, и человек открывает epic по ключу. Что пойдёт в Jira первым?
   - Ответ: вызов списка, который уже ушёл, закончится, затем пройдут все вызовы epic-а, и только потом следующий вызов списка.
   - Строки: `src/main/jira/pace.ts:101-120`
3. Поиск своих epic-ов прошёл, а поиск всех упал из-за сети. Что увидит человек, и что сделает «Try again»?
   - Ответ: свои epic-и останутся на экране вместе с причиной сбоя, а повтор начнёт со второго поиска, а не с начала.
   - Строки: `src/main/jira/open-epics.ts:62-80`
