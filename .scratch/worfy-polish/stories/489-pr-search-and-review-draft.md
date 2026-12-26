# Code story — worfy-polish 489: PR search и черновик review: имя в другом регистре, старый CI после Refresh, обещанный повтор

Kind: pr · Epic: worfy-polish · Ticket: 489 · PR: - · Language: ru

## 1. Что было не так

PR, открытый по имени `demo-org/api#41`, получал имя, как его набрали, и черновик review не находился, когда тот же PR приходил
из обычного поиска как `Demo-Org/Api`. Refresh показывал CI часовой давности: конец CI не двигает `updatedAt`. Notice «Search
paused until …» обещал повтор, которого не было, если отказ пришёл на чтении строк. Chip говорил «✓ Reviewed by me» про чужой login.

- Требование: [Что происходит и что делаем](../issues/489-pr-search-and-review-draft.md#что-происходит-и-что-делаем)

## 2. Имя берётся у GitHub

Code: `src/main/github/pr-search.ts:499-503` · key lines: 502

```ts
      const answered = data[`p${n}`] as { nameWithOwner?: unknown; pullRequest?: unknown } | null | undefined
      // GitHub's spelling of the name asked. Another name is a repository renamed since: the row keeps the name asked,
      // under which a review draft of the PR may lie.
      const spelled = typeof answered?.nameWithOwner === 'string' && answered.nameWithOwner.toLowerCase() === each.repo.toLowerCase() ? answered.nameWithOwner : each.repo
      const pull = readPull(spelled, answered?.pullRequest, !light)
```

- Что делает: берёт написание имени из ответа (`nameWithOwner`), если оно отличается от набранного только регистром.
- Почему здесь: ticket называет `pr-search.ts`; здесь ответ становится строкой.
- Без него: строка носит набранное имя, и черновик заводится под ним.
- Требование: [Что происходит и что делаем](../issues/489-pr-search-and-review-draft.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: репозиторий, переименованный на GitHub, остаётся под набранным именем, и черновик под ним находится. Тот же PR из обычного поиска приходит под новым именем, и черновик там другой.

## 3. Черновик находится в любом регистре

Code: `src/main/github/pr-review-draft.ts:953-962` · key lines: 961, 962

```ts
  private keptFile(file: string): string {
    let names: string[] = []
    try {
      names = readdirSync(dirname(file))
    } catch {
      // No draft of the Project yet.
    }
    const name = basename(file)
    const kept = names.includes(name) ? name : names.find((each) => sameCase(each, name))
    return kept === undefined ? ([...this.pending.keys()].find((each) => sameCase(each, file)) ?? file) : join(dirname(file), kept)
```

- Что делает: сначала файл с точным именем, потом с именем в другом регистре, потом изменение, которое ещё ждёт первой записи.
- Почему здесь: файл назван в ticket-е. Чтение папки синхронное, чтобы изменения, заказанные подряд, не менялись местами.
- Без него: старый черновик под набранным именем не виден, а на диске, различающем регистр, рядом появляется второй.
- Требование: [Что происходит и что делаем](../issues/489-pr-search-and-review-draft.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: случай двух файлов идёт только на диске, который различает регистр: на Mac test пропускается, на Linux идёт.

## 4. Второй писатель того же файла

Code: `harness/bin/pr-review-draft:173-180` · key lines: 180

```js
function draftFile(folder, name) {
    let names = []
    try {
        names = fs.readdirSync(folder)
    } catch {
        // No folder: there is no draft, as `read` says.
    }
    return path.join(folder, names.includes(name) ? name : (names.find((each) => sameCase(each, name)) ?? name))
```

- Что делает: то же правило для скрипта, которым Agent review пишет черновик.
- Почему здесь: ticket этого файла сначала не называл; он добавлен, потому что Agent review теперь называют имя от GitHub.
- Без него: добавить комментарии агента в черновик под набранным именем нельзя: скрипт отказывает с кодом 2.
- Требование: [Что происходит и что делаем](../issues/489-pr-search-and-review-draft.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: сравнение `repo` внутри файла тоже без регистра; другой репозиторий по-прежнему получает отказ.

## 5. Одно правило, когда читать PR снова

Code: `src/main/github/inbox.ts:464-467` · key lines: 464, 467

```ts
const unsettled = ({ pull, again }: CachedRead): boolean => again || pull.ci === 'running' || (pull.state === 'OPEN' && (pull.mergeStateStatus === null || pull.mergeStateStatus === 'UNKNOWN'))

/** Whether a cached PR is read again though its `updatedAt` stays: it is unsettled, or was read INBOX_REREAD_MS ago. The PR search has the same rule. */
export const rereadDue = (cached: CachedRead, now: number): boolean => unsettled(cached) || now - cached.readAt >= INBOX_REREAD_MS
```

- Что делает: говорит, что PR мог измениться без нового `updatedAt`; поиск и inbox спрашивают одну функцию.
- Почему здесь: ticket просит общую функцию в `inbox.ts`.
- Без него: Refresh показывает «running» после того, как CI закончился.
- Требование: [Что происходит и что делаем](../issues/489-pr-search-and-review-draft.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: `UNKNOWN` не считается незавершённым у закрытого PR: GitHub там ничего не считает, и поиск читал бы каждый влитый PR заново.

## 6. Время повтора

Code: `src/main/github/pr-search.ts:400-402` · key lines: 401

```ts
  private pausedUntil(account: string | null, notices: readonly PrSearchNotice[]): string | null {
    const paused = notices.some(({ kind }) => kind === 'rate-limit') ? this.options.rates.accountPause(account) : null
    return paused === null ? null : new Date(paused.until).toISOString()
```

- Что делает: даёт окну время, в которое поиск повторится, если среди notices есть отказ по rate limit.
- Почему здесь: ticket называет пустой `pausedUntil`; поиск одного PR уже делал так, теперь функция одна.
- Без него: notice называет время, а поиск не повторяется.
- Требование: [Что происходит и что делаем](../issues/489-pr-search-and-review-draft.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: окно теперь повторяет поиск и тогда, когда строки уже на экране; об этом следующий шаг.

## 7. Повтор не убирает строки

Code: `src/renderer/pr-inbox/usePrInbox.ts:688-693` · key lines: 689, 690, 692

```ts
function repeated(shown: PrSearchResult, answer: PrSearchResult): PrSearchResult {
  if (refused(answer)) return { ...shown, pausedUntil: answer.pausedUntil, notices: joined(shown.notices, answer.notices) }
  if (answer.pausedUntil === null) return answer
  const read = new Set(answer.rows.map(rowKey))
  return { ...answer, rows: [...answer.rows, ...shown.rows.filter((each) => !read.has(rowKey(each)))] }
}
```

- Что делает: решает, что на экране после повтора первой страницы: при новом отказе всё прежнее, при неполном ответе ответ и строки, которых в нём нет, при полном сам ответ.
- Почему здесь: повтор запускает таймер в `usePrSearch`; до ответа строки держит флаг `repeat` в `send`.
- Без него: строки пропадали в момент повтора, и открытый Review mode закрывался или открывался заново. При новом отказе оставалось «0 results».
- Требование: [Что происходит и что делаем](../issues/489-pr-search-and-review-draft.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: Load more неактивна, пока страница ждёт повтора; иначе она занимала место повтора, и строки терялись. На настоящем GitHub это не проверено.

## 8. Pane не старее списка

Code: `src/renderer/pr-inbox/PrInboxView.tsx:1089-1091` · key lines: 1089

```ts
  const beforeSearch = pulled?.readAt != null && search.result !== null && Date.parse(pulled.readAt) < Date.parse(search.result.searchedAt)
  const pulledRow =
    pulled?.row != null && currentResult !== undefined && !beforeSearch && !(Date.parse(pulled.row.updatedAt) < Date.parse(currentResult.updatedAt)) ? pulled.row : null
```

- Что делает: чтение PR, сделанное до ответа поиска, уступает строке из списка.
- Почему здесь: окно хранит чтение по `updatedAt`, а конец CI его не двигает.
- Без него: после второго поиска список говорит «CI failing», а pane того же PR «CI running».
- Требование: [Что происходит и что делаем](../issues/489-pr-search-and-review-draft.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: оба времени ставит main одной машины, поэтому разница часов не мешает.

## 9. Chip про меня

Code: `src/shared/pr-search/query.ts:172-172` · key lines: 172

```ts
  { id: 'involves', label: 'Involves me', options: [{ label: 'Involves me', qualifier: 'involves:@me' }], owns: exactly('involves:@me') },
```

- Что делает: chip забирает из поля только `involves:@me`; так же сделаны «Reviewed by me» и «Asked or reviewed».
- Почему здесь: ticket называет `query.ts`.
- Без него: при `involves:dev-ana` chip говорит «✓ Involves me», а нажатие стирает набранное.
- Требование: [Что происходит и что делаем](../issues/489-pr-search-and-review-draft.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: собственный login, набранный словами вместо `@me`, chip не отмечает.

## 10. Как проверено

- `node scripts/vitest-electron.mjs --repeats 9` на изменённых файлах test-ов, exit 0; 56 файлов test-ов модулей и вызывающих, exit 0.
- `pnpm typecheck`, eslint изменённых файлов, `check-feature-docs`, `check-personal`: exit 0.
- Test-ы черновика ещё раз на томе APFS, который различает регистр: exit 0. 32 mutant-а красные.

## Проверить себя

### 1. Почему влитый PR с `UNKNOWN` не читается заново при каждом поиске?
Ответ: mergeability спрашивают только у открытого PR; у влитого GitHub её не считает, и `UNKNOWN` не изменится.
Строки: `src/main/github/inbox.ts:464-464`

### 2. Что будет с черновиком под набранным именем, когда PR приходит с именем от GitHub?
Ответ: worfy находит файл под именем в другом регистре и работает с ним; второй файл не появляется.
Строки: `src/main/github/pr-review-draft.ts:961-962`

### 3. Лимит на исходе, но все строки пришли. Повторится ли поиск сам?
Ответ: нет: время даётся, только если notices говорят об отказе по rate limit.
Строки: `src/main/github/pr-search.ts:401-402`

### 4. Идёт повтор после паузы, а человек читает diff в Review mode. Что с ним будет?
Ответ: ничего: строки остаются до ответа и после нового отказа. Review mode закроется, только если полный ответ этого PR не содержит.
Строки: `src/renderer/pr-inbox/usePrInbox.ts:688-693`
