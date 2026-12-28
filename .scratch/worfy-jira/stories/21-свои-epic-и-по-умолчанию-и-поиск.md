# Code story — worfy-jira 21: Open epics — по умолчанию только свои, поиск по всем

Kind: pr · Epic: worfy-jira · Ticket: 21 · PR: - · Language: ru

## 1. Что было не так

В группе Open epics стояли все открытые epic-и сайта: сначала те, где человек исполнитель, автор или наблюдатель, потом остальные. В большой Jira это длинный список, а
найти чужой epic можно было только по ключу. Теперь по умолчанию стоит то, что назначено на человека, а чужое находится поиском.

- Требование: [Что получает человек](../issues/21-свои-epic-и-по-умолчанию-и-поиск.md#что-получает-человек)

## 2. Весь JQL составляет одно место

Code: `src/main/jira/open-epics.ts:21-41` · key lines: 23, 26, 38

```ts
export const OPEN_EPICS_JQL = Object.freeze({
  /** The open issues assigned to the person that stand under another one. */
  assigned: `assignee = currentUser() AND statusCategory != Done AND parent IS NOT EMPTY ${NEWEST}`,
  /** The open epics assigned to the person, and those among `keys`. */
  mine: (keys: readonly string[]): string => {
    const among = keys.length === 0 ? '' : ` OR key in (${keys.map((key) => quoted(jiraKeySchema.parse(key))).join(', ')})`
    return `${OPEN} AND (assignee = currentUser()${among}) ${NEWEST}`
  },
  all: `${OPEN} ${NEWEST}`,
  /**
   * The open epics with every one of `words` in the title, each the start of a word there. Tried on a real site on
   * 2026-12-28: Jira does not index small words such as «of». It passes over one beside others, but with a star nothing
   * matches it, nor a word with an apostrophe. So three forms are asked for: every word unfinished, the last one alone,
   * none. In lower case `OR` and `NOT` are words.
   */
  found: (words: readonly string[]): string => {
    const whole = words.join(' ').toLowerCase()
    const forms = new Set([`${whole.replaceAll(' ', '* ')}*`, `${whole}*`, whole])
    return `${OPEN} AND (${[...forms].map((form) => `summary ~ ${quoted(form)}`).join(' OR ')}) ${NEWEST}`
  },
})
```

- Что делает: составляет четыре запроса: задачи человека, его epic-и вместе с epic-ами по ключам, все открытые, найденные по словам. Ключ проверяет `jiraKeySchema`, а слова человека идут в кавычках, в трёх формах, соединённых OR: недописано каждое слово, только последнее, ни одного.
- Почему здесь: Ticket называет этот файл и велит: из ответа Jira в JQL идут только проверенные ключи, а слова человека — в кавычках и с экранированием.
- Без него: ключ неверного вида или слово с кавычкой могли бы дописать в запрос своё условие. А с одной формой, где звёздочка у каждого слова, не нашлось бы полное название с «of»: этого слова в индексе Jira нет, и со звёздочкой оно ничего не находит.
- Требование: [Что строить](../issues/21-свои-epic-и-по-умолчанию-и-поиск.md#что-строить)
- Риски и пробелы test-ов: fake server понимает эти запросы и знает служебные слова, но сам он не Jira. Три формы Orchestrator выполнил на тестовом сайте. Недописанное слово не на последнем месте рядом со служебным не находится: «exp of reports».

## 3. Из набранного остаются только слова

Code: `src/shared/jira/open-epics.ts:29-36` · key lines: 30, 31, 32, 34

```ts
export function searchWords(text: string): { words: string[] } | { problem: string } {
  if (/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u.test(text)) return { problem: 'The text has a tab, a line break or another character that is not seen. Type the words again.' }
  const plain = text.normalize('NFC').replace(/[\d#*]\uFE0F?\u20E3/gu, ' ').replace(/[\uFE0E\uFE0F]/gu, '')
  const words = (plain.match(/[\p{L}\p{Nd}\p{Nl}][\p{L}\p{M}\p{Nd}\p{Nl}._'’]*/gu) ?? []).map((word) => word.replace(/[._'’]+$/u, ''))
  if (words.length === 0) return { problem: 'Type a key, such as PROJ-123, or words of the title of an epic, or paste the address of an issue.' }
  if (text.length > MAX_SEARCH_TEXT || words.length > MAX_SEARCH_WORDS) return { problem: `A search takes ${MAX_SEARCH_WORDS} words and ${MAX_SEARCH_TEXT} characters at most.` }
  return { words }
}
```

- Что делает: делит текст на слова из букв, цифр и знаков внутри слова; emoji словом не считается. Невидимый знак, текст без слов и слишком длинный текст получают отказ словами.
- Почему здесь: этой функцией пользуются и поле, и main: форма списка лежит в этом файле, его называет Ticket.
- Без него: знаки синтаксиса поиска попали бы в запрос, и Jira ответила бы отказом или искала бы не то.
- Требование: [Что строить](../issues/21-свои-epic-и-по-умолчанию-и-поиск.md#что-строить)
- Риски и пробелы test-ов: кавычка и `\` тоже делят слова, а Ticket просил их экранировать; причина записана в «Итог».

## 4. Epic находится по задачам человека

Code: `src/main/jira/open-epics.ts:92-109` · key lines: 97, 100, 107, 108

```ts
async function assignedWork(client: JiraClient, site: JiraSite): Promise<AssignedWork> {
  // By its id: an issue moves to the next page when another one is made meanwhile.
  const parents = new Map<string, string | undefined>()
  let account: string | null = null
  let token: string | null = null
  for (let read = 0; read < ASSIGNED_PAGES; read++) {
    const page = await client.assigned(site, OPEN_EPICS_JQL.assigned, token)
    for (const { id, fields } of page.issues) {
      parents.set(id, fields.parent?.key)
      account ??= fields.assignee
    }
    token = page.isLast ? null : (page.nextPageToken ?? null)
    if (token === null) break
  }
  const under = new Map<string, number>()
  for (const key of parents.values()) if (key !== undefined) under.set(key, (under.get(key) ?? 0) + 1)
  return { account, under: [...under].map(([key, issues]) => ({ key, issues })), looked: token === null || parents.size === 0 ? null : parents.size }
}
```

- Что делает: читает открытые задачи, назначенные на человека, не больше пяти страниц, и считает, сколько их под каждым ключом. Заодно узнаёт аккаунт человека.
- Почему здесь: Ticket велит сделать два запроса: сам epic часто ничей, и найти его можно только по задачам.
- Без него: в Mine остались бы только epic-и, назначенные на самого человека.
- Требование: [Что строить](../issues/21-свои-epic-и-по-умолчанию-и-поиск.md#что-строить)
- Риски и пробелы test-ов: поле `assignee` с человеком на настоящем сайте не снято: форма взята у `reporter`. В другой форме оно считается пустым.

## 5. Одна страница одного списка

Code: `src/main/jira/open-epics.ts:127-143` · key lines: 129, 134, 140

```ts
export async function readOpenEpics(client: JiraClient, site: JiraSite, list: OpenEpicsList, from: OpenEpicsAt | null): Promise<OpenEpicsRead> {
  try {
    const work = list.kind === 'mine' ? (from?.work ?? (await assignedWork(client, site))) : undefined
    const page = await client.epics(site, jqlOf(list, work), from?.page ?? null, list.kind === 'mine')
    const token = page.isLast ? null : page.nextPageToken
    return {
      rows: rowsOf(page, site, work),
      next: typeof token === 'string' ? { page: token, ...(work === undefined ? {} : { work }) } : null,
      ...(typeof work?.looked === 'number' ? { looked: work.looked } : {}),
    }
  } catch (error) {
    const failure = reasonOf(error)
    // Jira does not take the page token, and never will.
    const anew = failure.kind === 'refused' || failure.kind === 'unknown-form'
    return { rows: [], next: anew ? null : from, failure }
  }
}
```

- Что делает: читает страницу выбранного списка и отдаёт место, с которого продолжать. Для Mine в этом месте лежат и ключи: следующая страница относится к тому же запросу.
- Почему здесь: main списка не хранит, так решено в Ticket-е 17.
- Без него: «Show more» в Mine снова искал бы задачи, и token страницы мог бы не подойти к новому запросу.
- Требование: [Что строить](../issues/21-свои-epic-и-по-умолчанию-и-поиск.md#что-строить)
- Риски и пробелы test-ов: отказ первого запроса не оставляет ничего: «Try again» начинает Mine заново.

## 6. Список читается, когда к нему перешли

Code: `src/renderer/jira/OpenEpics.tsx:190-199` · key lines: 193, 195, 198

```tsx
  const opens = useEffectEvent(() => {
    const before = readAt.current[kind]
    readAt.current[kind] = { round, opening: openings.current, search }
    if (before !== undefined && before.round === round) {
      // Hidden and shown again, or the same words searched for again, while the list is read: that read is enough.
      if (reading !== undefined) return
      if (before.opening === openings.current && before.search === search && list !== undefined && list.anew !== true) return
    }
    void read(null)
  })
```

- Что делает: решает, читать ли список на экране: его ещё нет, вид открыли снова, закрыли настройки или сайт стал другим. Чтение, которое уже идёт, второй раз не начинается, и те же слова в поиске тоже.
- Почему здесь: Ticket велит, чтобы три списка вели себя как один прежний, а вызовы Jira стоят в одной очереди с epic-ом, который открывают.
- Без него: каждое нажатие на Mine и All добавляло бы вызовы в очередь.
- Требование: [Что строить](../issues/21-свои-epic-и-по-умолчанию-и-поиск.md#что-строить)
- Риски и пробелы test-ов: первая версия читала список второй раз, если вид скрыли и показали во время чтения; test это поймал.

## 7. Поле само понимает, что в нём

Code: `src/renderer/jira/JiraView.tsx:201-209` · key lines: 203, 204, 206, 208

```tsx
  const submit = (event: FormEvent): void => {
    event.preventDefault()
    const ref = typedOf(text)
    const named = parseJiraRef(ref)
    if (named !== null) return void run('open', named.key, () => invoke('jira.open', { projectId, ref }))
    const problem = searchProblem(ref, screen?.state.kind === 'no-integration')
    setTypo(problem)
    if (problem === null) setSearch({ words: ref })
  }
```

- Что делает: ключ или адрес открывает задачу, как раньше; адресу без `https://` он дописывается. Адрес — это текст без пробелов, в котором перед первым `/` есть точка или порт. Остальное ищется словами, а если искать нельзя, поле говорит почему.
- Почему здесь: Ticket велит держать ключ, адрес и слова в одном поле и искать только по Enter или «Search».
- Без него: слова отправлялись бы в открытие по ключу и всегда получали бы отказ.
- Требование: [Что строить](../issues/21-свои-epic-и-по-умолчанию-и-поиск.md#что-строить)
- Риски и пробелы test-ов: слово, похожее на ключ, открывается как ключ; об этом сказано в документации. Слова вида «Node.js/Deno» без пробелов поле примет за адрес и скажет, что задачи в нём нет.

## 8. Как проверено

- `jira-open-epics.test.ts` и `jira-open-epics-view.test.tsx`, каждый отдельно с `--repeats 9`: exit 0. Listener-ы `focus` прежних окон держали модули каждого test-а; теперь test их снимает, и после 375 повторов занято 426 МБ вместо 2499.
- Все test-ы Jira и `link-access`: exit 0, 872. Все test-ы, которые читают таблицы стилей: exit 0, 2014, до доработок; таблицы с тех пор не менялись.
- Первый раунд: 28 mutant-ов, 27 красных, условие выжившего убрано из кода. Потом 28, все красные, для одного из них сначала пришлось добавить test.
- Orchestrator на тестовом сайте: полное название с «of», «to» и «and» находят формы без звёздочки у этих слов; «reports» и «expor repor csv» находит первая форма. Названия с апострофом, «v2.0», «C++/Go», русское и японское тоже находятся.
- Проверка типов всех четырёх проектов и eslint изменённых файлов: exit 0. Весь `pnpm lint`: exit 0 до двух последних исправлений.
- Не запускались: весь `pnpm test`, gate fast, e2e, Windows.

## Проверить себя

1. Почему Mine не обходится одним запросом про исполнителя epic-а?
   - Ответ: epic часто ничей. worfy сначала берёт задачи человека и по их ключам `parent` находит epic-и.
   - Строки: `src/main/jira/open-epics.ts:106-108`
2. Что будет, если Jira пришлёт `parent` с ключом, в котором есть кавычка?
   - Ответ: ответ не пройдёт проверку формы, а место, где составляется JQL, проверяет ключ ещё раз и не пропустит его. В запрос он не попадёт.
   - Строки: `src/main/jira/open-epics.ts:26`
3. Человек нажал «Show more» в Mine, а перед этим ему назначили ещё одну задачу. Появится ли её epic на следующей странице?
   - Ответ: нет. Следующая страница относится к тому же запросу с прежними ключами. Новый epic придёт по Refresh.
   - Строки: `src/main/jira/open-epics.ts:129-134`
