# Code story — worfy-polish 430: Schedule стартует от ветки из Profile-а, сбой сервера git не ведёт к паузе

Kind: pr · Epic: worfy-polish · Ticket: 430 · PR: - · Language: ru

## 1. Что было не так

Run по Schedule всегда стартовал от ветки сервера по умолчанию, даже когда Profile называет `origin/develop`. Три сбоя сервера git подряд ставили Schedule на паузу. О том, что run на Codex вызывает MCP tools без вопроса, человек при Accept не узнавал.

- Требование: [Что происходит и что делаем](../issues/430-schedules-base-server-errors-codex-text.md#что-происходит-и-что-делаем)

## 2. Какую ветку называет Profile

Code: `src/main/schedules/repositories.ts:126-131` · key lines: 127, 128, 131

```ts
  if (!answer.ok) {
    if (answer.miss === 'none') return null
    throw new Error(`the Profile, which may name the branch to start from, could not be read: ${answer.reason}`)
  }
  const base = answer.profile.mainBranch?.trim() ?? ''
  return localName(base) === '' ? null : base
```

- Что делает: отдаёт `worktree.base` как написано. Profile-а нет или ветка не названа — отвечает `null`, и run идёт от ветки по умолчанию. Profile есть, но не прочитался — Error.
- Почему здесь: рядом читаются репозитории Project-а из того же Profile-а.
- Без него: команда с `origin/develop` получала бы работу поверх `main`.
- Требование: [Что происходит и что делаем](../issues/430-schedules-base-server-errors-codex-text.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: на машине, где Harness есть, а node нет, такой run теперь кончается Error-ом; раньше он шёл от ветки по умолчанию.

## 3. Чья это ветка

Code: `src/main/schedules/repositories.ts:106-112` · key lines: 108, 109, 112

```ts
  const own: BasePlace = { remote: 'origin', branch: localName(base) }
  const name = base.trim().replace(/^refs\/remotes\//u, '')
  const [remote] = remotes.filter((each) => name.startsWith(`${each}/`) && name.length > each.length + 1).sort((a, b) => b.length - a.length)
  if (remote === undefined || remote === 'origin') return [own]
  const other: BasePlace = { remote, branch: name.slice(remote.length + 1) }
  // Written in full it is that remote's, and no branch of origin.
  return name === base.trim() ? [own, other] : [other]
```

- Что делает: `origin/develop` и `develop` — ветка origin. `upstream/dev` при remote `upstream` — ветка origin с таким полным именем, а если её нет, `dev` того remote-а. Ответ origin спрашивает `placeOf` в `src/main/schedules/run.ts`.
- Почему здесь: `localName` — тот же разбор, что в `src/main/changes/base.ts`, а список remote-ов есть только у клона.
- Без него: fork с базой `upstream/dev` получал бы Error на каждом run-е.
- Требование: [Что происходит и что делаем](../issues/430-schedules-base-server-errors-codex-text.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: если origin не отвечает, решает то, есть ли такая ветка в клоне; в неполном клоне её может не быть.

## 4. Fetch пишет в названную ref

Code: `src/main/schedules/run.ts:396-403` · key lines: 398, 399

```ts
    let failure: unknown
    try {
      await fetch(remote, `+${local}:${tracking}`)
      return { base: await commitOf(tracking), offline: false, branch }
    } catch (error) {
      log(`[schedules] git fetch of ${branch} failed; its server is asked what it has`, error)
      failure = error
    }
```

- Что делает: называет ref, в которую пишет, и берёт commit из неё. Если fetch не удался, в том числе потому, что эту ref держит другой run, дальше решает ответ сервера.
- Почему здесь: `startOf` один решает, от какого commit-а стартует run, и для ветки по умолчанию тоже.
- Без него: в клоне с `--depth 1` или `--single-branch` fetch проходит, а `origin/develop` остаётся на старом commit-е, и run стартует с него.
- Требование: [Что происходит и что делаем](../issues/430-schedules-base-server-errors-codex-text.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: в таком клоне появляется ref `origin/develop`, если её не было; так же делает `harness/bin/land`.

## 5. Ветки на сервере нет, или он не отвечает

Code: `src/main/schedules/run.ts:410-420` · key lines: 413, 417, 419

```ts
      return ask().catch((refusal: unknown) => {
        const reason = `${branch} could not be fetched, and ${remote} did not say which branches it has: ${messageOf(refusal)}`
        // By git's words alone: one stopped at its limit may as well be a credential helper that waits for a person.
        throw refusal instanceof GitFailed && refusal.server ? new ServerFailed(reason) : new Error(reason)
      })
    })
    // A local branch of the name is taken for the one of origin alone: a fork's own `dev` is not that of `upstream`.
    if (answer === null) return { base: await firstOf(remote === 'origin' ? [local, tracking] : [tracking]), offline: true, branch }
    const now = branchNow(answer, branch)
    if (named !== null && now?.ref !== local) throw new Error(`${remote} has no branch ${branch}, which worktree.base of the Profile names`, { cause: failure })
    if (now === null) throw new Error(`${remote} has no branch ${branch}, and names no other default branch`, { cause: failure })
```

- Что делает: без сети берёт ту же ветку из клона. Названной ветки нет на сервере — Error с её именем. По словам git сервер дал сбой — `ServerFailed`.
- Почему здесь: это ответ на тот же вопрос серверу, который worfy задаёт после неудачного fetch.
- Без него: run тихо ушёл бы на другую ветку, как бывает с переименованной веткой по умолчанию.
- Требование: [Что происходит и что делаем](../issues/430-schedules-base-server-errors-codex-text.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: сервер, который молчит, считается ошибкой: его не отличить от credential helper-а, который ждёт человека.

## 6. Что считается сбоем сервера

Code: `src/main/schedules/reach.ts:35-38` · key lines: 37, 38

```ts
// shortcut: a failure told in other words, git's own translated ones among them, reads as a refusal and counts toward the
// three; add its words here when a server fails so.
export const serverFails = (words: string): boolean =>
  /returned error: (?:5\d\d|429)\b|Empty reply from server|Recv failure|SSL_ERROR_SYSCALL|transfer closed with|not closed cleanly|Operation timed out|Connection (?:closed|reset) by|Connection timed out|closed by remote host|Internal Server Error/u.test(words)
```

- Что делает: узнаёт сбой по словам curl и ssh и по HTTP status 5xx или 429. В 401, 403, 404 и `Permission denied` таких слов нет.
- Почему здесь: в этом файле уже решается, доступен ли сервер.
- Без него: git кончает любую неудачу одним exit code, и сбой не отличить от отказа.
- Требование: [Что происходит и что делаем](../issues/430-schedules-base-server-errors-codex-text.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: сбой, описанный другими словами, посчитается ошибкой, как раньше.

## 7. Сбой не входит в три ошибки и не сбрасывает счёт

Code: `src/main/schedules/scheduler.ts:195-198` · key lines: 197

```ts
const endOf = ({ outcome, endedAt, closing }: ScheduledRun): { kind: string | null; at: number | null } => {
  const end = outcome ?? closing?.outcome
  return { kind: end?.kind === 'error' && end.server === true ? 'server-failed' : (end?.kind ?? null), at: endedAt ?? closing?.at ?? null }
}
```

- Что делает: называет такой конец `server-failed`; `ran` пропускает его, как Skipped и Missed.
- Почему здесь: `failuresInRow` считает по строкам истории на диске, поэтому счёт переживает перезапуск worfy.
- Без него: Schedule раз в час вставал бы на паузу через три часа сбоя и сам бы не продолжил.
- Требование: [Что происходит и что делаем](../issues/430-schedules-base-server-errors-codex-text.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: прежняя сборка worfy признака не знает и посчитает такой run ошибкой.

## 8. Push в ветку из Profile-а

Code: `src/main/agent/auto-approve/policy.ts:670-670` · key lines: 670

```ts
  const protectedBranch = (branch: string): boolean => [...defaults, 'main', ...(context.baseBranch === undefined ? [] : [context.baseBranch])].some((each) => sameBranch(branch, each))
```

- Что делает: защищает ветку, от которой стартовал run, как ветку по умолчанию: push в неё отклоняется без вопроса.
- Почему здесь: `src/main/schedules/approval.ts` только собирает входные данные, а решает эта policy.
- Без него: push в `develop` уходил бы владельцу вопросом, хотя push в `main` запрещён сразу.
- Требование: [Что происходит и что делаем](../issues/430-schedules-base-server-errors-codex-text.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: на Codex policy не спрашивают, там push держит guard Harness-а.

## 9. Строка про Codex

Code: `src/renderer/schedules/ScheduleEditor.tsx:115-122` · key lines: 116, 117

```tsx
export function CodexTools({ of, className = '' }: { of: Pick<ScheduleFields, 'vendor'>; className?: string }) {
  const line = codexToolsLine(of)
  return line === null ? null : (
    <p className={`w-sch-muted ${className}`.trim()} data-testid="schedule-codex-tools">
      {line}
    </p>
  )
}
```

- Что делает: показывает одну строку, когда Vendor — Codex. На Claude Code не показывает ничего.
- Почему здесь: редактор и карточка нового Schedule в Assistant-е берут одни и те же поля; карточка изменения зовёт компонент отдельно.
- Без него: человек принимал бы Schedule на Codex, не зная, что его run вызывает MCP tools без вопроса.
- Требование: [Что происходит и что делаем](../issues/430-schedules-base-server-errors-codex-text.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: вид в окне Electron не проверялся.

## 10. Как проверено

- `node scripts/vitest-electron.mjs` на 61 файлах test-ов Schedules и Approval policy: exit 0.
- `node scripts/vitest-electron.mjs` на 10 из 11 изменённых файлов с `--repeats 9`: exit 0. В `test/unit/schedules-view.test.tsx` с повторами прошёл только изменённый test: на весь файл не хватило памяти процесса.
- `pnpm typecheck`: exit 0; `pnpm lint`: exit 0. 31 mutant красный в первом раунде и 23 во втором.

- Требование: [Готово, когда](../issues/430-schedules-base-server-errors-codex-text.md#готово-когда)

## Проверить себя

### 1. Владелец принял Schedule месяц назад, а сегодня в Profile появился `worktree.base`. Нужен ли новый Accept?
Ответ: нет. Profile читается на каждом старте, а ветки в принятом Schedule нет.
Строки: `src/main/schedules/repositories.ts:121-125`

### 2. Ряд ошибок: агент, сбой сервера, агент, агент. Встанет ли Schedule на паузу?
Ответ: да. Сбой пропускается и счёт не сбрасывает, поэтому ошибок три.
Строки: `src/main/schedules/scheduler.ts:195-198`

### 3. Два run-а сразу делают fetch одной ветки, и git отказывает второму. Чем он кончится?
Ответ: стартует. Он спрашивает сервер, делает fetch без записи в ref и берёт commit, который назвал сервер.
Строки: `src/main/schedules/run.ts:397-403`
