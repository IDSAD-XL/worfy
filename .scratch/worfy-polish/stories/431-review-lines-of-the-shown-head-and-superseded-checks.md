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

## 3. Экран спрашивает GitHub сразу и один раз ещё

Code: `src/renderer/pr-review/ReviewMode.tsx:466-481` · key lines: 471, 475, 478

```tsx
  const askedAgainFor = useRef<string | null>(null)
  useEffect(() => {
    if (otherHead === null) return
    if (!local) refreshLatest.current()
    else {
      void invoke('prReview.readPull', { projectId, repo, number }).then((answer) => {
        if (!answer.ok || !answer.value.read) refreshLatest.current()
      })
    }
    if (askedAgainFor.current === headOid) return
    const timer = setTimeout(() => {
      askedAgainFor.current = headOid
      setGeneration((value) => value + 1)
    }, OTHER_HEAD_RETRY_MS)
    return () => clearTimeout(timer)
  }, [otherHead, listFor, headOid, local, projectId, repo, number])
```

- Что делает: когда файлы оказались от другого head, просит main прочитать PR сейчас. Если строка PR осталась прежней, через 5 секунд ещё раз спрашивает файлы, один раз на head.
- Почему здесь: файл назван в ticket-е. Отдельный запрос `prReview.readPull` нужен потому, что обычное чтение Inbox молчит 30 секунд после прошлого.
- Без него: экран обещал бы перечитать PR и не перечитывал, а отставший GitHub ждал бы нажатия Refresh.
- Требование: [Что происходит и что делаем](../issues/431-review-lines-of-the-shown-head-and-superseded-checks.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: если GitHub отстаёт дольше 5 секунд, дальше спрашивает Refresh. Окно Electron не запускалось.

## 4. Какой run PR-а не считается

Code: `src/main/github/prs.ts:270-274` · key lines: 271, 272, 273

```ts
function cancelledOnly(checks: readonly RunCheck[]): boolean {
  if (!checks.some((check) => check.conclusion === 'CANCELLED')) return false
  const [failed, ...more] = checks.filter((check) => check.conclusion != null && check.conclusion !== 'CANCELLED' && FAILED.has(check.conclusion))
  return more.length === 0 && (failed === undefined || checks.every((check) => check === failed || checkTime(check.completedAt) < checkTime(failed.startedAt)))
}
```

- Что делает: решает, что run закончился из-за отмены: в нём есть CANCELLED, а своего отказа нет. Один отказ прощается job-у, который начался после конца всех остальных: так выглядит `ci-ok`.
- Почему здесь: файл назван в ticket-е. Такой run уходит целиком, если на том же commit-е есть более новый run того же workflow; упавший run не прячет никто, потому что `gh` не называет событие, а push рядом с pull_request о нём ничего не говорит.
- Без него: отменённый run держал бы PR красным своим `ci-ok` и именем нераскрытой matrix; а правило «новее по имени» прятало бы настоящие отказы.
- Требование: [Что происходит и что делаем](../issues/431-review-lines-of-the-shown-head-and-superseded-checks.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: настоящий test, который один упал и начался после отмены всех остальных, неотличим от `ci-ok`.

## 5. Main: повтор упавшего run-а

Code: `src/main/github/main-ci.ts:141-151` · key lines: 143, 149

```ts
function checksOf(commit: Commit): Check[] {
  const all = allChecksOf(commit)
  const later = all.filter((check) => workflowOf(check) !== null && check.conclusion !== 'SKIPPED' && check.conclusion !== 'CANCELLED').map((check) => ({ key: keyOf(check), run: runOf(check), start: checkTime(check.startedAt) }))
  return all.filter((check) => {
    const key = keyOf(check)
    const run = runOf(check)
    const start = checkTime(check.startedAt)
    // Two jobs of one run may share a name: neither is a run again of the other.
    return !later.some((other) => other.start > start && other.key === key && (run === null || other.run !== run))
  })
}
```

- Что делает: сначала main теряет заменённые отменённые run-ы, как PR (`allChecksOf`). Потом из check-ов с одним именем в двух run-ах остаётся поздний, если он что-то говорит: пропущенный и отменённый не вытесняют.
- Почему здесь: файл назван в ticket-е. Оговорка следует из правила в начале этого файла (worfy-polish 338): пропущенный и отменённый check о ветке ничего не говорит.
- Без него: main оставался бы красным после повтора, который прошёл, или зеленел бы от отменённого повтора.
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

- `node scripts/vitest-electron.mjs` на 6 изменённых файлах test-ов: 323 из 324 зелёные, один test `review-comments.test.tsx` не успел за 15 с при load около 50; повтор этого файла: exit 0. На base этот test не быстрее. Test-ы пунктов 1–4 и правила про run-ы красные на коде до исправления.
- 65 файлов test-ов PR-ов, review, Changes и main CI: exit 0; после round 1 — 27 файлов затронутого: exit 0.
- `pnpm typecheck`: exit 0; `pnpm lint`: exit 0. Mutant-ы нового кода красные: 25 в первом round-е, 24 после review.

- Требование: [Готово, когда](../issues/431-review-lines-of-the-shown-head-and-superseded-checks.md#готово-когда)

## Проверить себя

### 1. PR состоит только из удалённых файлов, и пришёл push. Почему отказа может не быть и чем это грозит?
Ответ: удалённый файл ссылается на base, head по нему не узнать. Комментарий к нему стоит на строке base, а её push не меняет.
Строки: `src/main/changes/github.ts:98-104`

### 2. В PR run на pull_request упал, а run на push того же commit-а прошёл позже. Что покажет worfy?
Ответ: failing. В упавшем run-е нет ни одного CANCELLED, поэтому другой run его не прячет.
Строки: `src/main/github/prs.ts:270-274`

### 3. GitHub час отдаёт файлы старого head. Сколько раз Review mode сам спросит их снова?
Ответ: один: head запоминается, когда повтор ушёл, и дальше спрашивает только Refresh.
Строки: `src/renderer/pr-review/ReviewMode.tsx:475-479`
