# Code story — worfy-schedules 13: Корни Approval policy для scheduled run-а

Kind: pr · Epic: worfy-schedules · Ticket: 13 · PR: - · Language: ru

## 1. Что было не так

Корни Approval policy знал только Run Autopilot-а: worktree-ы Ticket-ов Wave, `.scratch`, `autopilot-tmp/<run>` и
scratchpad. Scheduled run-у нужны свои, без `.scratch`, и ответ для hook-а, который держит push.

- Требование: [Что происходит](../issues/13-корни-approval-policy-scheduled-run-а.md#что-происходит)

## 2. Один суд запроса, корни даёт тот, кто его открыл

Code: `src/main/agent/auto-approve/run-approval.ts:489-504` · key lines: 493, 503, 504

```ts
export function policyJudge(source: JudgeSource, start: readonly string[], rootsAt: (checkouts: readonly Checkout[], at: ApprovalAt) => RequestRoots): (request: ApprovalRequest, at: ApprovalAt) => Promise<Decision> {
  const platform = source.platform ?? process.platform
  const win = platform === 'win32'
  const gitEnv = readsEnv(source)
  const recorded: Record<string, string> = recordRoots(start, platform)
  /** Records a root the first time it is seen: its real path now is the one later requests are held to. */
  const record = (path: string | null | undefined): void => {
    const normal = path === null || path === undefined ? null : normalizePath(path, win)
    if (normal !== null && !(normal in recorded)) Object.assign(recorded, recordRoots([normal], platform))
  }
  return async (request, at) => {
    if (at.cwd === null && COMMAND_TOOLS.has(request.tool)) return refusal('no-cwd')
    const checkouts = await readCheckouts(source.root, gitEnv)
    if (checkouts === null) return refusal('no-checkouts')
    const { worktrees, scratch, runTemp } = rootsAt(checkouts, at)
    for (const path of [...worktrees, at.scratchpad, runTemp]) record(path)
```

- Что делает: тело `judge` из `openRunApproval` без изменений; корни запроса берёт из `rootsAt`, реальные пути из
  `start` записывает сразу. Run Autopilot-а передаёт прежние корни.
- Почему здесь: файл назван в Ticket-е. Почему общая функция, а не копия, — не записано.
- Без него: чтение git, сверка `commondir` и окружения жили бы в двух местах.
- Требование: [Что строить](../issues/13-корни-approval-policy-scheduled-run-а.md#что-строить)
- Риски и пробелы test-ов: перенос проверяют прежние test-ы Approval policy и Autopilot-а, они не правились.

## 3. Корень — worktree, который назвал git, и не рабочая копия

Code: `src/main/schedules/approval.ts:60-71` · key lines: 66, 68

```ts
async function listedWorktree(options: ScheduleApprovalOptions): Promise<string> {
  const platform = options.platform ?? process.platform
  const realOf = (path: string): Promise<string | null> => realpath(path).catch(() => null)
  const [checkouts, root, wanted] = await Promise.all([readCheckouts(options.root, readsEnv(options)), realOf(options.root), realOf(options.worktree)])
  if (checkouts === null || root === null) throw new Error(`could not read the worktrees of ${options.root}`)
  // The first is the main checkout; a Project may be a linked worktree itself.
  for (const { path } of checkouts.slice(1)) {
    const real = await realOf(path)
    if (real !== null && wanted !== null && samePath(real, wanted, platform) && !samePath(real, root, platform)) return path
  }
  throw new Error(`${options.worktree} is not a worktree of ${options.root} besides the Project's own`)
}
```

- Что делает: ищет worktree run-а в `git worktree list` по реальному пути и берёт путь так, как его пишет git. Рабочей
  копии Project-а и чужой папке отказывает.
- Почему здесь: `src/main/schedules/approval.ts` назван в Ticket-е. Политика сравнивает пути worktree-а и списка git как
  они написаны (`prepare`, `src/main/agent/auto-approve/policy.ts`).
- Без него: путь, записанный иначе, чем у git, стал бы сразу корнем и «чужим worktree-ом», а ничья — hard deny.
- Требование: [Что строить](../issues/13-корни-approval-policy-scheduled-run-а.md#что-строить)
- Риски и пробелы test-ов: worktree, названный через symlink, проверен на macOS; на Windows этот test пропускается.

## 4. Ответ hook-у на push

Code: `src/main/schedules/approval.ts:92-98` · key lines: 93, 97

```ts
    judgePush: async (request, at) => {
      const decision = await judge(request, at).catch((error: unknown) => {
        console.warn('[schedules] the approval policy failed on a push, the owner is asked', error)
        return deny('policy-failed')
      })
      return { answer: decision.outcome === 'hard-deny' ? 'refuse' : 'ask', decision }
    },
```

- Что делает: hard deny — `refuse`, всё прочее — `ask`, при любом Auto-approval; режима не читает и не бросает.
- Почему здесь: вариант (г) ADR-0118: ответ `allow` hook-а минует политику, поэтому сначала `judge`.
- Без него: hook спросил бы человека и о force push, который политика не пускает никогда.
- Требование: [Что строить](../issues/13-корни-approval-policy-scheduled-run-а.md#что-строить)
- Риски и пробелы test-ов: команду, которую политика не прочитала, человек увидит как вопрос, даже если внутри force
  push; сам hook — Ticket 06.

## 5. Что сознательно не меняли

- `policy.ts`: правила, порядок и hard deny прежние; подсказки всё ещё называют `.scratch` и Ticket.
- Run и hook: это Ticket 06; `openScheduleApproval` пока никто не зовёт.
- Корни Run-а Autopilot-а и test-ы Approval policy.

## 6. Как проверено

- `node scripts/vitest-electron.mjs test/unit/schedule-approval-roots.test.ts` — сначала красный (модуля нет), потом
  exit 0, 15 test-ов, git настоящий.
- 67 файлов test-ов Auto-approval, Autopilot-а и Schedules — exit 0, прежние не правились.
- 19 мутантов — 18 красных; вернуть `.scratch` в корни одной правкой нельзя, двумя — красный.
- `pnpm lint`, `pnpm typecheck` — exit 0.

## Проверить себя

1. Почему папка другого run-а в `schedule-tmp` — hard deny, а папка своего — корень?
   - Ответ: корень — только `schedule-tmp/<run>`; остальное — папка данных worfy.
   - Строки: `src/main/schedules/approval.ts:76-81`
2. Что получит агент, если Auto-approval — Off, а он просит `git push`?
   - Ответ: hook спросит человека: `judgePush` режима не читает; без hook-а запрос, который дошёл до драйвера, — отказ.
   - Строки: `src/main/schedules/approval.ts:83-98`
3. Что будет с корнем, который подменили ссылкой посреди run-а?
   - Ответ: он перестанет быть корнем: реальный путь записан на старте.
   - Строки: `src/main/agent/auto-approve/run-approval.ts:493-498`
