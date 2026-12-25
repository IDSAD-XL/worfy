# Code story — worfy-polish 430: Schedule стартует от ветки из Profile-а, сбой сервера git не ведёт к паузе

Kind: pr · Epic: worfy-polish · Ticket: 430 · PR: - · Language: ru

## 1. Что было не так

Run по Schedule всегда стартовал от ветки сервера по умолчанию, даже когда Profile называет `origin/develop`. Три сбоя сервера git подряд ставили Schedule на паузу. О том, что run на Codex вызывает MCP tools без вопроса, человек при Accept не узнавал.

- Требование: [Что происходит и что делаем](../issues/430-schedules-base-server-errors-codex-text.md#что-происходит-и-что-делаем)

## 2. Какую ветку называет Profile

Code: `src/main/schedules/repositories.ts:104-108` · key lines: 105, 106, 108

```ts
  if (!answer.ok) {
    if (answer.miss === 'none') return null
    throw new Error(`the Profile, which may name the branch to start from, could not be read: ${answer.reason}`)
  }
  return localName(answer.profile.mainBranch ?? '') || null
```

- Что делает: берёт `worktree.base` без `origin/`. Profile-а нет или ветка не названа — отвечает `null`, и run идёт от ветки по умолчанию. Profile есть, но не прочитался — Error.
- Почему здесь: рядом читаются репозитории Project-а из того же Profile-а, а `localName` — тот же разбор, что в `src/main/changes/base.ts`.
- Без него: команда с `origin/develop` получала бы работу поверх `main`.
- Требование: [Что происходит и что делаем](../issues/430-schedules-base-server-errors-codex-text.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: на машине, где Harness есть, а node нет, такой run теперь кончается Error-ом; раньше он шёл от ветки по умолчанию.

## 3. Ветки на сервере нет, или он не отвечает

Code: `src/main/schedules/run.ts:385-394` · key lines: 388, 391, 393

```ts
      return ask().catch((refusal: unknown) => {
        const reason = `${branch} could not be fetched, and origin did not say which branches it has: ${messageOf(refusal)}`
        // No answer at all is the server's: the question is a short one.
        throw refusal instanceof GitFailed && (refusal.server || refusal.timedOut) ? new ServerFailed(reason) : new Error(reason)
      })
    })
    if (answer === null) return { base: await firstOf([local, remote]), offline: true }
    const now = branchNow(answer, branch)
    if (named !== null && now?.ref !== local) throw new Error(`origin has no branch ${named}, which worktree.base of the Profile names`, { cause: failure })
    if (now === null) throw new Error(`origin has no branch ${branch}, and names no other default branch`, { cause: failure })
```

- Что делает: без сети берёт ту же ветку из клона. Названной ветки нет на сервере — Error с её именем. Сервер на месте, но дал сбой или промолчал — `ServerFailed`.
- Почему здесь: `startOf` один решает, от какого commit-а стартует run, и для ветки по умолчанию тоже.
- Без него: run тихо ушёл бы на другую ветку, как бывает с переименованной веткой по умолчанию.
- Требование: [Что происходит и что делаем](../issues/430-schedules-base-server-errors-codex-text.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: сбой в test-ах даёт локальный HTTP server; настоящие GitHub и GitLab не проверялись.

## 4. Что считается сбоем сервера

Code: `src/main/schedules/reach.ts:34-37` · key lines: 36, 37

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

## 5. Сбой не входит в три ошибки и не сбрасывает счёт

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

## 6. Push в ветку из Profile-а

Code: `src/main/agent/auto-approve/policy.ts:670-670` · key lines: 670

```ts
  const protectedBranch = (branch: string): boolean => [...defaults, 'main', ...(context.baseBranch === undefined ? [] : [context.baseBranch])].some((each) => sameBranch(branch, each))
```

- Что делает: защищает ветку, от которой стартовал run, как ветку по умолчанию: push в неё отклоняется без вопроса.
- Почему здесь: `src/main/schedules/approval.ts` только собирает входные данные, а решает эта policy.
- Без него: push в `develop` уходил бы владельцу вопросом, хотя push в `main` запрещён сразу.
- Требование: [Что происходит и что делаем](../issues/430-schedules-base-server-errors-codex-text.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: на Codex policy не спрашивают, там push держит guard Harness-а.

## 7. Строка про Codex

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

## 8. Как проверено

- `node scripts/vitest-electron.mjs` на 61 файлах test-ов Schedules и Approval policy: exit 0.
- `node scripts/vitest-electron.mjs` на 10 из 11 изменённых файлов с `--repeats 9`: exit 0. В `test/unit/schedules-view.test.tsx` с повторами прошёл только изменённый test: на весь файл не хватило памяти процесса.
- `pnpm typecheck`: exit 0; `pnpm lint`: exit 0. 31 mutant красный.

- Требование: [Готово, когда](../issues/430-schedules-base-server-errors-codex-text.md#готово-когда)

## Проверить себя

### 1. Владелец принял Schedule месяц назад, а сегодня в Profile появился `worktree.base`. Нужен ли новый Accept?
Ответ: нет. Profile читается на каждом старте, а ветки в принятом Schedule нет.
Строки: `src/main/schedules/repositories.ts:99-103`

### 2. Ряд ошибок: агент, сбой сервера, агент, агент. Встанет ли Schedule на паузу?
Ответ: да. Сбой пропускается и счёт не сбрасывает, поэтому ошибок три.
Строки: `src/main/schedules/scheduler.ts:195-198`

### 3. Почему повторный fetch, остановленный по времени, считается ошибкой, а молчание на вопрос о ветках — нет?
Ответ: вопрос короткий, и молчит сам сервер. Долгий fetch бывает и у большого репозитория на медленной линии, и сам он не пройдёт.
Строки: `src/main/schedules/run.ts:385-389`
