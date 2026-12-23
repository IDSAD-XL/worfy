# Code story — worfy-polish 339: PR, где ждут ответа, стоит в «Ready», если в нём больше 50 review threads

Kind: pr · Epic: worfy-polish · Ticket: 339 · PR: - · Language: ru

## 1. Что было не так

Inbox читал 50 review threads и 5 последних комментариев PR и считал, что это всё. Одобренный PR, где reviewer ждёт ответа в 51-м
thread, стоял в «Ready», и утренний digest звал его вливать. Рядом нашлись ещё два случая: строка Health check об удалённом Browser
profile и память поиска, которая повторяла неудачный ответ.

- Требование: [Что происходит](../issues/339-pr-с-открытым-вопросом-стоит-в-ready.md#что-происходит)

## 2. Остаток длинного PR дочитывается отдельно

Code: `src/main/github/inbox.ts:1013-1022` · key lines: 1016, 1018

```ts
    const follow = async <T>(of: keyof typeof REST, first: Page<T>, parse: (answer: unknown) => Page<T>, wanted: (pages: readonly Page<T>[]) => boolean): Promise<Page<T>[]> => {
      const pages = [first]
      try {
        for (let cursor = first.cursor; cursor !== null && pages.length <= INBOX_REST_PAGES && wanted(pages); cursor = pages.at(-1)!.cursor) pages.push(parse(await page(of, cursor)))
      } catch (error) {
        again = true
        console.warn(`[pr-inbox] the rest of ${pull.repo}#${pull.number} (${of}) was not read: ${messageOf(error)}`)
      }
      return pages
    }
```

- Что делает: Читает страницы после первой, пока они есть, нужны и не достигнут предел в 5. Сбой не роняет чтение inbox-а, а помечает PR для следующего поиска.
- Почему здесь: `src/main/github/inbox.ts` назван в «Где в коде»; вызов стоит после запроса деталей, поэтому обычный PR его не делает.
- Без него: 51-й thread не был бы прочитан, и PR стоял бы в «Ready».
- Требование: [Что делаем](../issues/339-pr-с-открытым-вопросом-стоит-в-ready.md#что-делаем)
- Риски и пробелы test-ов: PR с сотнями threads стоит до 5 лишних вызовов за чтение, каждый — 1 point. На настоящем длинном PR не проверялось.

## 3. Непрочитанное считается, прежние threads остаются

Code: `src/main/github/inbox.ts:1024-1027` · key lines: 1026, 1027

```ts
    const threads = threadPages.flatMap((each): InboxThread[] => each.nodes)
    // A failed call: the threads the last read had stay, else the next good one would bring them back as new replies (PrInboxNotices).
    const before = again ? (cache.pulls.get(keyOf(pull.repo, pull.number))?.pull.threads ?? []) : []
    const whole: ReadPull = { ...pull, threads: [...threads, ...before.filter((old) => !threads.some((thread) => thread.id === old.id))], ...unread('unreadThreads', threadPages) }
```

- Что делает: Склеивает страницы и считает, сколько threads осталось. После сбоя добавляет threads прошлого чтения.
- Почему здесь: только здесь известны и страницы, и прошлое чтение; `PrInboxNotices` сравнивает соседние снимки.
- Без него: после сбоя старый ответ пропал бы из снимка, а при следующем чтении пришёл бы уведомлением как новый.
- Требование: [Что делаем](../issues/339-pr-с-открытым-вопросом-стоит-в-ready.md#что-делаем)
- Риски и пробелы test-ов: до следующего удачного чтения состояние этих threads может быть устаревшим; PR в это время не в «Ready».

## 4. Старые комментарии нужны не всегда

Code: `src/main/github/inbox-groups.ts:112-115` · key lines: 113, 114

```ts
export function mayHideMention(pull: InboxPull, viewer: string, oldestRead: string): boolean {
  if (owesAnswer(pull, viewer, same(pull.author, viewer))) return false
  return !commentsOf(pull).some((comment) => same(comment.author, viewer) && timeOf(comment.createdAt) >= timeOf(oldestRead))
}
```

- Что делает: Отвечает, может ли непрочитанный старый комментарий быть упоминанием, которое ждёт ответа. Нет, если человек писал позже или уже должен ответ.
- Почему здесь: правила группы лежат в этом файле, и `owesAnswer` тоже.
- Без него: или упоминание терялось бы, или каждый PR с длинным разговором стоил бы лишних вызовов.
- Требование: [Что делаем](../issues/339-pr-с-открытым-вопросом-стоит-в-ready.md#что-делаем)
- Риски и пробелы test-ов: условие смотрит на комментарии, а не на тексты reviews: их inbox не читает, как и раньше.

## 5. Прочитанный не целиком PR — не «Ready»

Code: `src/main/github/inbox-groups.ts:138-142` · key lines: 141

```ts
  if (pull.ci === 'failing' || decision === 'CHANGES_REQUESTED' || pull.mergeStateStatus === 'DIRTY') return { group: 'needs-fix', viaTeam: false }
  // A repository without CI counts as green.
  // Someone may wait for the user in what was not read: the PR asks for a look on GitHub, never for its merge.
  if (decision === 'APPROVED' && pull.ci !== 'running' && !pull.isDraft) return { group: partlyRead(pull) ? 'needs-answer' : 'ready', viaTeam: false }
  return { group: 'waiting', viaTeam: false }
```

- Что делает: Одобренный зелёный PR, у которого что-то не прочитано, попадает в «Needs my answer».
- Почему здесь: группу решает только `groupOf`.
- Без него: предел страниц или сбой снова давал бы «Ready» без слова об этом.
- Требование: [Что делаем](../issues/339-pr-с-открытым-вопросом-стоит-в-ready.md#что-делаем)
- Риски и пробелы test-ов: группа «Needs my answer» выбрана при реализации: ticket требует только «не в Ready». Строка и карточка говорят, что именно не прочитано.

## 6. Неполный ответ поиска не хранится

Code: `src/main/github/pr-search.ts:365-365` · key lines: 365

```ts
    if (rows.length === unique.length && notices.every((each) => WHOLE_NOTICES.has(each.kind))) this.memory.set(memoryKey, { result, at: now })
```

- Что делает: Запоминает ответ на 60 секунд, только если все строки на месте и нет notice об ошибке или скрытой части.
- Почему здесь: `src/main/github/pr-search.ts` назван в «Где в коде»; это единственная запись в память поиска.
- Без него: повтор поиска в течение минуты отдавал бы тот же неудачный ответ.
- Требование: [Что делаем](../issues/339-pr-с-открытым-вопросом-стоит-в-ready.md#что-делаем)
- Риски и пробелы test-ов: поиск, у которого строка не читается никогда, каждый раз идёт в GitHub.

## 7. Удалённый Browser profile уходит из Health check

Code: `src/main/ipc/browser.ts:99-108` · key lines: 104

```ts
  defineHandler(browserProfilesDelete, async ({ projectId, id }) => {
    try {
      await browserProfileStore().remove(projectId, id)
    } finally {
      // Also when the storage could not be erased: the profile is gone from the list by then.
      browserProfileDeleted(projectId, id)
      changed(projectId)
    }
    return { id }
  }),
```

- Что делает: После удаления убирает profile из строки Project-а, и когда его данные не удалось стереть.
- Почему здесь: `src/main/ipc/browser.ts` назван в «Где в коде»; через этот handler идёт любое удаление.
- Без него: красная строка с именем удалённого profile висела бы до перезапуска worfy.
- Требование: [Что делаем](../issues/339-pr-с-открытым-вопросом-стоит-в-ready.md#что-делаем)
- Риски и пробелы test-ов: переименованный profile остаётся в строке под старым именем до следующего вызова tool-а.

## 8. Что сознательно не меняли

- Первая страница threads осталась в 50: от неё зависит цена запроса. Страница из 10 PR стоит 6 points, как и раньше.
- Поиск PR не дочитывает threads: у его строк нет группы. Строка показывает, сколько не прочитано.
- Reviews и review requests не листаются, их предел поднят до 100: на цену он не влияет.

## 9. Как проверено

- `test/contract/pr-inbox.test.ts`, `pr-search.test.ts`, `pr-inbox-approvals.test.ts`, `test/unit/pr-inbox-view.test.tsx` с `--repeats 9` — exit 0; новый test в `browser-profiles.test.ts` тоже.
- 24 mutant-а, все красные. Два сначала выжили: один закрыт test-ом, второй показал лишнюю строку кода, она убрана.
- Цена и поля запросов проверены на GitHub с `dryRun`. Настоящий PR с 51 thread не читался.
- `pnpm lint`, `pnpm typecheck` — exit 0. gate fast не запускался: полный run — CI.

## Проверить себя

### 1. Вторая страница threads не прочиталась из-за HTTP 502. Что увидит человек?
Ответ: PR не в «Ready», остальные PR на месте, ошибки у inbox-а нет. Следующий поиск прочитает этот PR снова.
Строки: `src/main/github/inbox.ts:1013-1022`

### 2. Зачем после сбоя держать threads прошлого чтения?
Ответ: уведомления сравнивают соседние снимки. Thread, который пропал и вернулся, выглядел бы новым ответом.
Строки: `src/main/github/inbox.ts:1024-1027`

### 3. В разговоре 400 комментариев, последний свой — 250-й. Почему чтение на нём останавливается?
Ответ: более старое упоминание уже отвечено, так что на группу старые комментарии не влияют.
Строки: `src/main/github/inbox-groups.ts:112-115`
