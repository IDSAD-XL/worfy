# Code story — worfy-schedules 13: Корни Approval policy для scheduled run-а

Kind: pr · Epic: worfy-schedules · Ticket: 13 · PR: - · Language: ru

## 1. Что было не так

Корни Approval policy знал только Run Autopilot-а: worktree-ы Ticket-ов Wave, `.scratch`, `autopilot-tmp/<run>` и
scratchpad. Scheduled run-у нужны свои, без `.scratch`, и ответ для hook-а, который держит push.

- Требование: [Что происходит](../issues/13-корни-approval-policy-scheduled-run-а.md#что-происходит)

## 2. Один суд запроса, корни даёт тот, кто его открыл

Code: `src/main/agent/auto-approve/run-approval.ts:490-505` · key lines: 494, 504, 505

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
- Риски и пробелы test-ов: прежние test-ы не ловили потерю `.scratch` и `autopilot-tmp/<run>` из `start` у Run-а; это
  держат два новых test-а «openRunApproval» в `schedule-approval-roots.test.ts`.

## 3. Корень — worktree, который назвал git, и ничто на его месте

Code: `src/main/schedules/approval.ts:77-89` · key lines: 79, 81, 85

```ts
async function listedWorktree(options: ScheduleApprovalOptions, commonDir: string | null): Promise<string> {
  const platform = options.platform ?? process.platform
  const [checkouts, root, wanted, real] = await Promise.all([readCheckouts(options.root, readsEnv(options)), realOf(options.root), isFolder(options.worktree), realOf(options.worktree)])
  if (checkouts === null || root === null || commonDir === null) throw new Error(`could not read the worktrees of ${options.root}`)
  if (wanted && real !== null && !isWithin(root, real)) {
    // The main checkout is none: its .git names no worktree of the common folder.
    for (const { path } of checkouts) {
      const listed = await realOf(path)
      if (listed !== null && samePath(listed, real, platform) && (await isFolder(path)) && (await sharesGitDir(path, commonDir, platform))) return path
    }
  }
  throw new Error(`${options.worktree} is not a worktree of ${options.root} besides the Project's own`)
}
```

- Что делает: ищет worktree run-а в `git worktree list` по реальному пути и берёт путь так, как его пишет git.
  Отказывает рабочей копии, Project-у внутри worktree-а, чужой папке, ссылке (и junction) на месте worktree-а и папке,
  `.git` которой ведёт не в этот репозиторий.
- Почему здесь: `src/main/schedules/approval.ts` назван в Ticket-е. Run открывают снова после перезапуска worfy, и
  реальные пути пишутся заново — об этом сказал review.
- Без него: ссылка, оставленная на месте worktree-а, стала бы корнем при втором открытии.
- Требование: [Что строить](../issues/13-корни-approval-policy-scheduled-run-а.md#что-строить)
- Риски и пробелы test-ов: ссылка выше worktree-а допускается. Project, названный через ссылку, проверен на macOS, на
  Windows этот test пропускается.

## 4. Папка временных файлов — настоящая, по одной

Code: `src/main/schedules/approval.ts:92-106` · key lines: 97, 102, 104

```ts
async function makeRunTemp(dataDir: string, run: string): Promise<string> {
  const temps = scheduleTempsDir(dataDir)
  // An id is a UUID, so never a path.
  const runTemp = join(temps, scheduledRunSchema.shape.id.parse(run))
  await mkdir(dataDir, { recursive: true })
  for (const folder of [temps, runTemp]) {
    // One by one, so nothing is made through a link. A run opened again after a restart has its folder already.
    await mkdir(folder).catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    })
    if (!(await isFolder(folder))) throw new Error(`${folder} is not a folder`)
  }
  if ((await realpath(runTemp)) !== join(scheduleTempsDir(await realpath(dataDir)), run)) throw new Error(`${runTemp} is not where it is named`)
  return runTemp
}
```

- Что делает: создаёт `schedule-tmp`, потом `<run>`, и каждый проверяет: папка, не ссылка. Потом сверяет реальный путь.
- Почему здесь: файл назван в Ticket-е; проверку реального пути назвал review.
- Без него: ссылка на месте `schedule-tmp` увела бы TMPDIR Session-а и корень в чужую папку.
- Требование: [Что строить](../issues/13-корни-approval-policy-scheduled-run-а.md#что-строить)
- Риски и пробелы test-ов: сверка реального пути — второй слой: без неё test-ы зелёные.

## 5. Корень — пока git его называет; закрытый run — никакого ответа

Code: `src/main/schedules/approval.ts:114-128` · key lines: 115, 126

```ts
  // A worktree git lists no more (removed, moved) is no root: both paths are git's own spelling.
  const judge = policyJudge(options, [worktree, runTemp], (checkouts) => ({ worktrees: checkouts.some(({ path }) => path === worktree) ? [worktree] : [], scratch: null, runTemp }))
  let closed = false
  const mode = (): AutoApprovalMode => (closed ? 'off' : approvalMode(options, 'schedules'))
  return {
    runTemp,
    launch: {
      mode,
      environment: () => (mode() === 'off' ? {} : environment),
      judge: async (request, at) => {
        const decision = await judge(request, at)
        // Closed before the request, or while it was judged.
        return closed ? deny('no-run') : decision
      },
      parks: () => !closed,
```

- Что делает: worktree — корень запроса, только если он есть в списке этого запроса. После `close()`, и если он пришёл
  посреди суда, ответ — отказ.
- Почему здесь: файл назван в Ticket-е; оба правила назвал review.
- Без него: папка на месте удалённого worktree-а осталась бы корнем.
- Требование: [Что строить](../issues/13-корни-approval-policy-scheduled-run-а.md#что-строить)
- Риски и пробелы test-ов: к ветке корень не привязан — как и написано в «Итог».

## 6. Ответ hook-у на push

Code: `src/main/schedules/approval.ts:130-137` · key lines: 135, 136

```ts
    judgePush: async (request, at) => {
      const decision = await judge(request, at).catch((error: unknown) => {
        console.warn('[schedules] the approval policy failed on a push, the owner is asked', error)
        return deny('policy-failed')
      })
      if (closed) return { answer: 'refuse', decision: deny('no-run') }
      return { answer: decision.outcome === 'hard-deny' ? 'refuse' : 'ask', decision }
    },
```

- Что делает: hard deny и закрытый run — `refuse`, всё прочее — `ask`, при любом Auto-approval; режима не читает и не
  бросает.
- Почему здесь: вариант (г) ADR-0118: ответ `allow` hook-а минует политику, поэтому сначала `judge`.
- Без него: hook спросил бы человека и о force push, который политика не пускает никогда.
- Требование: [Что строить](../issues/13-корни-approval-policy-scheduled-run-а.md#что-строить)
- Риски и пробелы test-ов: команду, которую политика не прочитала, человек увидит как вопрос, даже если внутри force
  push; сам hook — Ticket 06.

## 7. Что сознательно не меняли

- `policy.ts`: правила, порядок и hard deny прежние; подсказки всё ещё называют `.scratch` и Ticket.
- Run и hook: это Ticket 06; `openScheduleApproval` пока никто не зовёт.
- Корни Run-а Autopilot-а и прежние test-ы Approval policy.

## 8. Как проверено

- `node scripts/vitest-electron.mjs test/unit/schedule-approval-roots.test.ts` — exit 0, 27 test-ов, git настоящий; до
  кода красный, до правок по review красны 8 из них.
- Команда из пункта 1 «Готово, когда» — 60 файлов, exit 0; ещё 7 файлов Schedules и соседей — exit 0.
- Мутанты после review: 23, красный 21. Зелёные: без сверки реального пути папки; без `slice(1)` — лишним оказался сам
  `slice(1)`, он убран.
- `pnpm lint`, `pnpm typecheck` — exit 0.

## Проверить себя

1. Почему ссылка на месте worktree-а опасна именно при втором открытии run-а?
   - Ответ: реальные пути пишутся при открытии; без проверки записалась бы цель ссылки.
   - Строки: `src/main/schedules/approval.ts:77-89`
2. Что получит агент, если Auto-approval — Off, а он просит `git push`?
   - Ответ: `judgePush` ответит hook-у `ask`: режима он не читает. Запрос, который дошёл до драйвера без hook-а, — отказ.
   - Строки: `src/main/schedules/approval.ts:117-137`
3. Что станет с правом писать в worktree, который агент удалил через git и создал папкой заново?
   - Ответ: его нет: git такой worktree не называет, и корня в запросе нет.
   - Строки: `src/main/schedules/approval.ts:114-115`

## 9. Что нашёл review и что осталось

> VERIFIED
>
> Head 84aa213ed. Round 1 (648ae453e, three lenses): REJECTED. The refactor of run-approval.ts was confirmed line by line (an Autopilot Run is judged as before). Two med in the new code: a removed or moved worktree stayed a root, and a run opened again recorded the target of a symlink put in place of its worktree or its folder. Five med in the tests (surviving mutants). Round 2 (84aa213ed, narrow, the lenses correctness and tests; the symlink finding of the third lens was checked by the first): both VERIFIED; the probes are refused, the ordinary starts (linked parents, a linked worktree, a subfolder, a submodule, separate git dir) are not, 12 of 12 mutants red.
>
> What it does: the roots of a scheduled run are its worktree while git lists it, `schedule-tmp/<run>` and the Session's scratchpad; a push is parked; `judgePush` refuses a hard deny and asks a person about anything else, and refuses after the run is closed.
>
> Noted (low, no ticket): `lstat` of a worktree path with a trailing `/` goes through a link (ticket 06 builds the path without one). Ticket 06: the hook does not ask `judgePush` for a Session a person leads.
> Not verified: Windows by hand (the CI jobs cover it).
>
> Review depth: high — the ticket's line
> Review tokens: 486k subagent tokens as reported (cumulative)
