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

Code: `src/main/github/prs.ts:298-304` · key lines: 299, 301, 303

```ts
  const replaced = all.filter((run) => {
    if (!cancelledOnly(run.checks)) return false
    // NaN when one of them has no end, and then no run is late enough.
    const cancelEnd = Math.max(...run.checks.filter((check) => check.conclusion === 'CANCELLED').map((check) => checkTime(check.completedAt)))
    // GitHub gives whole seconds: of two that began in one, the run made later has the larger id.
    return all.some((other) => other.workflow === run.workflow && other.start >= cancelEnd && (other.start > run.start || (other.start === run.start && other.id > run.id)))
  })
```

- Что делает: находит отменённые run-ы, которые сменил более новый run того же workflow. Отменённый — в нём есть CANCELLED, а своего отказа нет (`cancelledOnly`); новый начался не раньше, чем закончились его CANCELLED check-и.
- Почему здесь: файл назван в ticket-е. Время нужно потому, что job, остановленный по `timeout-minutes`, GitHub тоже отдаёт как CANCELLED: run, который шёл рядом, его не сменил. Упавший run не прячет никто, потому что `gh` не называет событие, а push рядом с pull_request о нём ничего не говорит.
- Без него: отменённый run держал бы PR красным своим `ci-ok` и именем нераскрытой matrix; а правило «новее по имени» прятало бы настоящие отказы.
- Требование: [Что происходит и что делаем](../issues/431-review-lines-of-the-shown-head-and-superseded-checks.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: настоящий test, который один упал и начался после отмены всех остальных, неотличим от `ci-ok`. Run с зависшим test-ом уйдёт, если другой run того же workflow начался после его остановки.

## 5. Main: повтор упавшего run-а

Code: `src/main/github/main-ci.ts:151-158` · key lines: 154, 155, 157

```ts
  return all.filter((check) => {
    const key = keyOf(check)
    const run = runOf(check)
    const start = checkTime(check.startedAt)
    const end = checkTime(check.completedAt)
    // Two jobs of one run may share a name: neither is a run again of the other.
    return !later.some((other) => other.start > start && other.runStart >= end && other.key === key && (run === null || other.run !== run))
  })
```

- Что делает: сначала main теряет заменённые отменённые run-ы, как PR (`allChecksOf`). Потом из check-ов с одним именем в двух run-ах остаётся поздний, если он что-то говорит (пропущенный и отменённый не вытесняют) и его run начался не раньше, чем закончился прежний check.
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
- `pnpm typecheck`: exit 0; `pnpm lint`: exit 0. Mutant-ы нового кода красные: 25 в первом round-е, 24 и 17 после двух review.

- Требование: [Готово, когда](../issues/431-review-lines-of-the-shown-head-and-superseded-checks.md#готово-когда)

## Проверить себя

### 1. PR состоит только из удалённых файлов, и пришёл push. Почему отказа может не быть и чем это грозит?
Ответ: удалённый файл ссылается на base, head по нему не узнать. Комментарий к нему стоит на строке base, а её push не меняет.
Строки: `src/main/changes/github.ts:98-104`

### 2. В PR run на pull_request упал, а run на push того же commit-а прошёл позже. Что покажет worfy?
Ответ: failing. Упавший run не прячет никто. Не спрячется и run, где test завис до `timeout-minutes` и отдан как CANCELLED: run на push начался раньше, чем тот остановился.
Строки: `src/main/github/prs.ts:298-304`

### 3. GitHub час отдаёт файлы старого head. Сколько раз Review mode сам спросит их снова?
Ответ: один: head запоминается, когда повтор ушёл, и дальше спрашивает только Refresh.
Строки: `src/renderer/pr-review/ReviewMode.tsx:475-479`
