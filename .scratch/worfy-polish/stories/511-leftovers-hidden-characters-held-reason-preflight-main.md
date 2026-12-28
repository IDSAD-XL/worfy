# Code story — worfy-polish 511: Остатки review 509: скрытые знаки в уведомлениях, причина удержания на экране, порядок main в preflight

Kind: pr · Epic: worfy-polish · Ticket: 511 · PR: - · Language: ru

## 1. Что было не так

Остатки review. Чей Ticket, решали три места по-разному: список после Stop знал про новый claim, а следующая Wave и checkpoint нет, и Autopilot мог взять Ticket, который занял кто-то другой. Скрытые знаки в трёх уведомлениях разворачивались до Masking, и слово рядом с таким знаком уходило на Linked machine открытым. Почему Wave пошла без Ticket-а, было видно только в журнале. Preflight выбирал локальную main-ветку не так, как worfy, `profile-set` делал commit вне lock-а подключения, а fetch второй ветки задерживал notice об ошибке.

- Требование: [Что происходит и что делаем](../issues/511-leftovers-hidden-characters-held-reason-preflight-main.md#что-происходит-и-что-делаем)

## 2. Чей Ticket: одно правило

Code: `src/shared/autopilot/claims.ts:64-81` · key lines: 72

```ts
  read(num: number, status: TicketStatusRead, unread: boolean): void {
    const entry = this.entry(num)
    entry.blind = unread || status.state === null
    if (entry.blind) return
    if (status.state === 'claimed') {
      const claim = statusKey(status)
      entry.last = claim
      if (entry.working || entry.claim === undefined) entry.claim = claim
      if (entry.claim !== claim) entry.out = 'gone'
      else if (entry.out === 'blocked') entry.out = null
      return
    }
    if (status.state === 'open') entry.claim = null
    if (status.state === 'open' || entry.working) return
    if (status.state === 'done') entry.out = 'gone'
    else entry.out ??= 'blocked'
  }

```

- Что делает: записывает, что показал read статуса. Claim, который Run знает, ничего не меняет; первый прочитанный claim, если свой не известен, становится claim-ом Run-а; другой claim отдаёт Ticket чужому навсегда; непрочитанная ветка не говорит ничего; `blocked` выводит Ticket, пока не вернётся его же claim; `done` убирает его.
- Почему здесь: ticket требует одного правила для списка после Stop, checkpoint-а и следующей Wave. Класс без побочных эффектов вызывают и живой Run, и checkpoint по строкам журнала.
- Без него: следующая Wave брала бы Ticket, который закрыли и заняли заново, а новый claim, сделанный при непрочитанной ветке, считался бы старым.
- Требование: [Что происходит и что делаем](../issues/511-leftovers-hidden-characters-held-reason-preflight-main.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: сомнение решается в пользу Run-а: если работа над Ticket-ом оборвалась без read-а после неё (падение, shutdown, Force stop), его claim считается неизвестным. Поэтому claim, который человек поставил между Force stop посреди Wave и следующим Run-ом, Run примет за свой. Claim, сделанный в секунды, пока стартует новый Session, заново не читается.

## 3. Почему Ticket ждёт: текст chip-а

Code: `src/shared/ipc/autopilot.ts:580-588` · key lines: 587

```ts
export function heldLine(state: Pick<AutopilotState, 'held'>): { label: string; title: string } | null {
  if (state.held === undefined) return null
  const { tickets, tasks } = state.held
  const one = tickets.length === 1
  const which = tickets.length > HELD_NAMED ? `${tickets.length} Tickets` : `${one ? 'Ticket' : 'Tickets'} ${tickets.map(ticketNumber).join(', ')}`
  const name = tasks.length === 1 ? taskName(tasks[0]!, 80) : null
  const what = name !== null ? `"${name}"` : tasks.length === 1 ? 'a background task' : `${tasks.length} background tasks`
  return { label: visible(`${which} ${one ? 'waits' : 'wait'} for ${what}`), title: visible(heldText(tickets, tasks)) }
}
```

- Что делает: из поля `held` состояния Run-а делает короткую строку chip-а под кнопкой Autopilot и полное предложение в tooltip: какой Ticket удержан и какой задачи он ждёт.
- Почему здесь: ticket требует строку в состоянии Run-а, пока Ticket удержан. Описание задачи пишет агент, поэтому скрытые знаки разворачиваются здесь, после Masking.
- Без него: человек видел бы, что Wave пошла без Ticket-а, а причину искал бы в журнале.
- Требование: [Что происходит и что делаем](../issues/511-leftovers-hidden-characters-held-reason-preflight-main.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: вид chip-а в обеих темах снимает e2e `autopilot.spec.ts` на CI, на этой машине он не запускался. Названы все живые фоновые задачи Session-а: Run ждёт конца каждой, а не только той, что работает над Ticket-ом.

## 4. Уведомление показывает скрытые знаки после Masking

Code: `src/shared/agent/quoting-notices.ts:21-22` · key lines: 22

```ts
/** The text of a notice as a window shows it: one that quotes on one line with nothing hidden, any other as it is. */
export const shownNotice = ({ text, quotes }: Pick<Notice, 'text' | 'quotes'>): string => (quotes === true ? visible(text) : text)
```

- Что делает: разворачивает скрытые знаки в тех уведомлениях worfy, которые цитируют чужой текст, в момент показа. В event текст идёт как пришёл.
- Почему здесь: ticket требует того же, что сделано в 509: в event исходный текст, знаки разворачивает тот, кто показывает. Уведомление говорит о цитате полем `quotes`: Masking меняет любое слово текста, и по тексту его было бы не узнать.
- Без него: слово из Own words рядом со знаком нулевой ширины не узнавалось бы и уходило на Linked machine открытым.
- Требование: [Что происходит и что делаем](../issues/511-leftovers-hidden-characters-held-reason-preflight-main.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: новое уведомление с чужим текстом надо создавать через `quotingNotice`, иначе его знаки не развернутся. Перевод строки в пути изменённого файла в event записан как `\u{A}`: путь остаётся одной строкой.

## 5. Локальная main-ветка в preflight

Code: `harness/bin/preflight:486-498` · key lines: 494

```js
    const order = []
    if (named) {
        order.push(named)
        const remote = remotes.split("\n").filter((r) => r && named.startsWith(`${r}/`)).sort((a, b) => b.length - a.length)[0]
        if (remote) order.push(named.slice(remote.length + 1))
    } else {
        const heads = (git(["for-each-ref", "--format=%(refname) %(symref)", "refs/remotes/*/HEAD"]) ?? "").split("\n").filter(Boolean)
        const head = heads.length === 1 ? heads[0].split(" ")[1].replace(/^refs\/remotes\/[^/]+\//, "") : ""
        order.push("main", ...(head ? [head] : []), "master")
    }
    // None of them here: the last one the profile names, else the one of the HEAD, else main.
    BASE = MAIN = order.find(has) ?? (named ? order.at(-1) : order.length === 3 ? order[1] : "main")
}
```

- Что делает: без remote `origin` ищет локальную ветку в том же порядке, что `mainBranch`: названная в Profile, иначе `main`, ветка из HEAD единственного remote, `master`.
- Почему здесь: ticket называет `checkOrigin` и порядок `mainBranch` из `src/main/workflow/main-ref.ts`.
- Без него: preflight проверял бы `master`, а worfy читал бы другую ветку.
- Требование: [Что происходит и что делаем](../issues/511-leftovers-hidden-characters-held-reason-preflight-main.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: порядок записан дважды, в Harness и в worfy: общего кода у них нет, и сходство держат только test-ы каждого.

## 6. Commit в Harness home под lock-ом подключения

Code: `harness/bin/profile-set:608-618` · key lines: 613

```js
    const HOME_LOCK = path.join(place.home, ".project-connect.lock")
    // A move has passed that deadline long ago, and its caller waits for minutes: it gets a wait of its own.
    const waitMs = moved === null ? Math.max(0, lockDeadline - Date.now()) : LOCK_WAIT_MS
    let homeLock
    try {
        homeLock = takeWriteLock(HOME_LOCK, { waitMs, deadOwner: true })
    } catch (e) {
        notWritten(1, e.message)
    }
    if (homeLock === null) notWritten(6, `another project-connect is writing the Harness home (lock ${HOME_LOCK})`, "; try again")
}
```

- Что делает: берёт lock `project-connect` прямо перед записью Profile-а и держит до конца commit-а, если Harness home — git-репозиторий. Занятый lock — отказ с exit code 6, ничего не записано; после переноса файлов файлы возвращаются на место.
- Почему здесь: ticket требует того же lock-а на время commit-а и того же отказа. На два lock-а один срок, 10 с: worfy ждёт скрипт 15 с.
- Без него: commit `profile-set` мог бы попасть между чтением HEAD и `--amend` подключения.
- Требование: [Что происходит и что делаем](../issues/511-leftovers-hidden-characters-held-reason-preflight-main.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: перенос файлов между Full и Silent mode узнаёт о занятом lock-е только после переноса и откатывает его. `qmd-collections` пишет Profile без lock-а: его правку ловит повторное чтение перед записью.

## 7. Второй fetch только после ответа сервера

Code: `src/main/workflow/watch.ts:552-558` · key lines: 557

```ts
        const failed = await run(root, target.branch, signal).then(() => null, (error: unknown) => ({ error }))
        // One after the other, for both write the refs of origin. The server may have no such branch, which is no failure of
        // the fetch: the status is that of the branch read. After a failure of that one no second is asked, which would hold the
        // notice back up to its own timeout, but where the server did answer that the branch read is gone: its default
        // branch may have been renamed to the one the Profile names.
        if (target.too !== undefined && !signal.aborted && (failed === null || failed.error instanceof NoRemoteBranch)) await run(root, target.too, signal).catch(() => undefined)
        if (failed !== null) throw failed.error
```

- Что делает: просит ветку, которую назвал Profile, если первый fetch прошёл или сервер ответил, что читаемой ветки у него больше нет. После любой другой ошибки второго fetch нет.
- Почему здесь: ticket требует не начинать второй fetch после неудачного первого. Исключение добавлено здесь: когда ветку по умолчанию переименовали на сервере, первый fetch падает всегда, и без второго список остался бы на старом commit-е.
- Без него: при недоступном сервере notice об ошибке ждал бы ещё до 60 с.
- Требование: [Что происходит и что делаем](../issues/511-leftovers-hidden-characters-held-reason-preflight-main.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: ответ узнаётся по тексту git, поэтому fetch просит у git сообщения без перевода (`LC_ALL=C`). Если git сменит этот текст, второго fetch после переименования не будет.

## 8. Что сознательно не меняли

Profile читается один раз, при старте watch-а Project-а. Новый `worktree.base` действует после перезапуска worfy, как и остальные поля; это записано в `docs/features/workflow.md`. Граница слова в Masking рядом с `_` осталась прежней: ticket выносит её в отдельное решение.

- Требование: [Что происходит и что делаем](../issues/511-leftovers-hidden-characters-held-reason-preflight-main.md#что-происходит-и-что-делаем)

## Проверить себя

### 1. Ticket закрыли и заняли заново, пока ветка его worktree не читалась. Возьмёт ли его следующая Wave?
Ответ: Нет, если claim Run-а был известен к концу его работы: другой claim отдаёт Ticket чужому навсегда. Если не был (worfy упал посреди Wave), первый прочитанный claim считается своим.
Строки: `src/shared/autopilot/claims.ts:72-72`

### 2. Почему скрытые знаки в названии задачи разворачиваются в `heldLine`, а не там, где main собирает состояние?
Ответ: До Linked machine состояние проходит Masking. Развёрнутый раньше знак приклеился бы к слову буквами, и Masking его не узнал бы.
Строки: `src/shared/ipc/autopilot.ts:587-587`

### 3. Когда второй fetch идёт, хотя первый упал?
Ответ: Когда сервер ответил, что читаемой ветки у него нет: её могли переименовать в ту, что назвал Profile.
Строки: `src/main/workflow/watch.ts:557-557`

