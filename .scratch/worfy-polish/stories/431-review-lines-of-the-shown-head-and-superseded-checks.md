# Code story — worfy-polish 431: PR review: комментарий ложится на показанную строку, а вытесненный run не делает PR красным

Kind: pr · Epic: worfy-polish · Ticket: 431 · PR: - · Language: ru

## 1. Что было не так

GitHub отдаёт файлы PR только для нынешнего head. После push, о котором worfy ещё не знал, Review mode показывал строки нового commit-а под старым head, и Submit ставил комментарий под чужую строку. Ещё три ошибки: отменённый run делал PR красным, хотя следующий прошёл; отказ Start review не повторялся по Refresh; верный комментарий в большом PR получал отказ.

- Требование: [Что происходит и что делаем](../issues/431-review-lines-of-the-shown-head-and-superseded-checks.md#что-происходит-и-что-делаем)

## 2. Чьи это файлы

Code: `src/main/changes/github.ts:98-104` · key lines: 100, 101

```ts
function otherHead(files: readonly PrFile[], headOid: string): string | null {
  for (const { file } of files) {
    const head = file.status === 'D' ? undefined : LINKED_COMMIT.exec(file.url ?? '')?.[1]
    if (head !== undefined && head !== headOid.toLowerCase()) return head
  }
  return null
}
```

- Что делает: берёт commit из ссылки каждого файла и отвечает, если он не тот, который просили. Удалённый файл ссылается на base, поэтому о head не говорит ничего.
- Почему здесь: файл назван в ticket-е. Почему выбрана ссылка файла, а не отдельный запрос PR: она приходит в том же ответе и видна на каждой странице, поэтому push между двумя страницами тоже заметен.
- Без него: строки нового head показывались бы под старым, и номер строки комментария был бы из другого commit-а.
- Требование: [Что происходит и что делаем](../issues/431-review-lines-of-the-shown-head-and-superseded-checks.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: формат ссылки проверен на живых ответах GitHub (added, modified, removed, renamed, PR из fork-а), но в документации GitHub он не обещан. Файл без такой ссылки не проверяется.

## 3. Экран перечитывает PR

Code: `src/renderer/pr-review/ReviewMode.tsx:462-472` · key lines: 464, 468

```tsx
  // Once per list: the answer of a head the row does not know asks for the PR again, and the new head reads its own list.
  useEffect(() => {
    if (otherHead !== null) refreshLatest.current()
  }, [otherHead, listFor])
  const refresh = (): void => {
    // Null while a Start review runs: its answer is still to come, and nothing starts twice.
    if (refusal.current !== null) started.current = false
    refreshNow()
    setGeneration((value) => value + 1)
    if (local) readDraft()
  }
```

- Что делает: когда файлы оказались от другого head, один раз просит PR заново. Refresh после отказа Start review разрешает новый запрос.
- Почему здесь: файл назван в ticket-е. Причина отказа обнуляется, как только запрос ушёл, поэтому второй Refresh во время ответа не запускает второй Start review.
- Без него: экран стоял бы на старом head до следующего чтения, а отказ Start review держался бы, пока человек не закроет Review mode.
- Требование: [Что происходит и что делаем](../issues/431-review-lines-of-the-shown-head-and-superseded-checks.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: если GitHub сначала назвал новый head, а файлы ещё отдаёт старые, строка стоит до нажатия Refresh. Окно Electron не запускалось.

## 4. Какой run считается

Code: `src/main/github/prs.ts:263-270` · key lines: 267, 269

```ts
export function withoutSuperseded<T extends { startedAt?: string | null | undefined }>(checks: readonly T[], keyOf: (check: T) => string | null, supersedes: (check: T) => boolean = () => true): T[] {
  const newest = new Map<string, number>()
  for (const check of checks) {
    const key = keyOf(check)
    if (key !== null && supersedes(check) && startOf(check) > (newest.get(key) ?? -Infinity)) newest.set(key, startOf(check))
  }
  return checks.filter((check) => !(startOf(check) < (newest.get(keyOf(check) ?? '') ?? -Infinity)))
}
```

- Что делает: из check-ов с одним ключом оставляет те, позже которых никто не начался. Check без времени никого не вытесняет, и его никто не вытесняет.
- Почему здесь: файл назван в ticket-е; ключ PR — workflow и имя, их зовут `ciOf` и `checksOf`.
- Без него: отменённый первый run держал бы PR красным и после зелёного второго.
- Требование: [Что происходит и что делаем](../issues/431-review-lines-of-the-shown-head-and-superseded-checks.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: два job-а одного workflow с одинаковым именем неотличимы от повтора: считается тот, что начался позже.

## 5. То же для main, с одной оговоркой

Code: `src/main/github/main-ci.ts:131-136` · key lines: 134, 135

```ts
const checksOf = (commit: Commit): Check[] =>
  withoutSuperseded(
    allChecksOf(commit),
    (check) => (workflowOf(check) === null ? null : keyOf(check)),
    (check) => check.conclusion !== 'SKIPPED' && check.conclusion !== 'CANCELLED',
  )
```

- Что делает: то же правило, но пропущенный или отменённый поздний run не вытесняет прежний.
- Почему здесь: файл назван в ticket-е. Оговорка следует из правила, записанного в начале этого файла (worfy-polish 338): пропущенный и отменённый check о ветке ничего не говорит.
- Без него: красный main становился бы зелёным, если повтор упавшего run-а отменили.
- Требование: [Что происходит и что делаем](../issues/431-review-lines-of-the-shown-head-and-superseded-checks.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: пока повтор идёт, commit ничего не говорит, и решает предыдущий.

## 6. Обрезанный список файлов

Code: `src/main/github/pr-review-submit.ts:349-351` · key lines: 350

```ts
      if (file === undefined) {
        if (listing.truncatedAt === null) off.push(`${whereOf(comment)} is not a file of the diff`)
      } else if (file === null) off.push(`${whereOf(comment)} is in a file GitHub shows no lines of`)
```

- Что делает: файла нет в списке — отказ, только если GitHub перечислил все файлы.
- Почему здесь: файл назван в ticket-е: `compare` отдаёт не больше 300 файлов.
- Без него: верный комментарий к 301-му файлу нельзя было бы отправить.
- Требование: [Что происходит и что делаем](../issues/431-review-lines-of-the-shown-head-and-superseded-checks.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: если комментарий и правда не на изменённой строке, откажет GitHub, и review останется draft-ом.

## 7. Что сознательно не меняли

Список commit-ов PR (`pulls/{n}/commits`) по-прежнему нынешний: sha в нём верные, неточным на минуту может быть только число новых commit-ов.

- Требование: [Что происходит и что делаем](../issues/431-review-lines-of-the-shown-head-and-superseded-checks.md#что-происходит-и-что-делаем)

## 8. Как проверено

- `node scripts/vitest-electron.mjs` на 6 изменённых файлах test-ов: exit 0; на коде base красные 17 новых test-ов.
- 65 файлов test-ов PR-ов, review, Changes и main CI: exit 0.
- `pnpm typecheck`: exit 0; `pnpm lint`: exit 0. 25 mutant-ов красные.

- Требование: [Готово, когда](../issues/431-review-lines-of-the-shown-head-and-superseded-checks.md#готово-когда)

## Проверить себя

### 1. PR состоит только из удалённых файлов, и пришёл push. Почему отказа может не быть и чем это грозит?
Ответ: удалённый файл ссылается на base, head по нему не узнать. Комментарий к нему стоит на строке base, а её push не меняет.
Строки: `src/main/changes/github.ts:98-104`

### 2. На main упал run, его запустили снова и повтор отменили. Что покажет worfy?
Ответ: main остаётся красным: отменённый run не вытесняет упавший.
Строки: `src/main/github/main-ci.ts:131-136`

### 3. Человек дважды нажал Refresh после отказа. Почему Start review уйдёт один раз?
Ответ: при запуске причина отказа обнуляется, и второе нажатие уже ничего не разрешает.
Строки: `src/renderer/pr-review/ReviewMode.tsx:466-468`
