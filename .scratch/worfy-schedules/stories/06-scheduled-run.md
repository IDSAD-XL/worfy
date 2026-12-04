# Code story — worfy-schedules 06: Scheduled run — worktree, Session Claude Code или Codex, исход, Attention item-ы, уведомления

Kind: pr · Epic: worfy-schedules · Ticket: 06 · PR: - · Language: ru

## 1. Что было не так

Session с готовым текстом стартовала только по щелчку, worktree-ы main сам не делал, а push у Session без человека
держать было нечем: в bypassPermissions Claude Code о простом `git push` никого не спрашивает. Schedule-ам Epic-а
нужен run: свой worktree, Session Claude Code или Codex с принятым текстом, исход, пункты внимания и уведомления по
таблице сбоев spec-а.

- Требование: [Что происходит](../issues/06-scheduled-run.md#что-происходит)

## 2. Ни одна команда git run-а не запускает hook репозитория

Code: `src/main/schedules/run.ts:142-143` · key lines: 143

```ts
export function gitWorktrees({ git: plain, noHooks, log = (message, error) => console.warn(message, error) }: { git: GitRun; noHooks: string; log?: (message: string, error: unknown) => void }): RunWorktrees {
  const git: GitRun = (cwd, args) => plain(cwd, ['-c', `core.hooksPath=${noHooks}`, '-c', 'core.fsmonitor=false', ...args])
```

- Что делает: каждая команда git run-а — fetch, `worktree add`, status, `worktree remove`, `update-ref` — идёт с
  `core.hooksPath` на несуществующую папку и без fsmonitor.
- Почему здесь: Ticket 01 (исключение ADR-0005) разрешил main писать в репозиторий Project-а, но не запускать его
  программы; в первом раунде флаг был только у `worktree add`, и review воспроизвёл `reference-transaction` на fetch и
  `update-ref`, `post-index-change` на status и `worktree remove`.
- Без него: агент run-а пишет hook в общую папку `.git/hooks`, и main запускает его при уборке worktree-а.
- Требование: [Что строить](../issues/06-scheduled-run.md#что-строить)
- Риски и пробелы test-ов: фильтры (`.gitattributes`, `filter.*`, Git LFS) по-прежнему работают — открытый вопрос 1
  ADR-0118 решён только про hook-и. Тот же принятый класс — общий `.git/config`: агент run-а может записать
  `core.sshCommand` или фильтр, и следующий fetch или checkout main-а запустит названное.

## 3. Worktree от свежей основной ветки, без upstream

Code: `src/main/schedules/run.ts:184-211` · key lines: 186, 190, 200, 204, 207

```ts
      const remote = `refs/remotes/origin/${branch}`
      const local = `refs/heads/${branch}`
      const order = offline ? [local, remote] : [remote, local]
      let from: string | undefined
      for (const ref of order) if (from === undefined && (await refExists(root, ref))) from = ref
      if (from === undefined) throw new Error(`no branch ${branch} to start from`)
      const base = (await git(root, ['rev-parse', '--verify', `${from}^{commit}`])).trim()
      const name = runBranch(slug, plannedAt, timeZone)
      const folder = runWorktreePath(root, slug, plannedAt, timeZone)
      let refused: unknown = new Error(`every name of ${name} is taken`)
      for (let n = 1; n <= NAME_TRIES; n++) {
        const suffix = n === 1 ? '' : `-${n}`
        const path = `${folder}${suffix}`
        const named = `${name}${suffix}`
        if ((await refExists(root, `refs/heads/${named}`)) || (await exists(path))) continue
        try {
          await git(root, ['worktree', 'add', '--quiet', '--no-track', '-b', named, path, base])
          return { path, branch: named, base, offline }
        } catch (error) {
          // The branch this call made before git gave up (the name was free above): it goes, while it is at the base.
          await git(root, ['update-ref', '-d', `refs/heads/${named}`, base]).catch(() => undefined)
          // A path git still lists for a worktree whose folder is gone: the next name. Any other failure (a checkout
          // filter that fails) would fail at every name: Error now.
          if (!(await listed(root, path))) throw error
          refused = error
        }
      }
      throw refused
```

- Что делает: после `git fetch` берёт `origin/<основная>` (без сети — локальную), запоминает sha базы и делает
  worktree на ветке `schedule/<slug>/<YYYY-MM-DD-HHmm>`; занятое имя или путь, который git ещё числит, дают `-2`, `-3`.
  Неудачный `worktree add -b` не оставляет ветку, которую успел создать; отказ не из-за пути (упавший фильтр
  checkout-а) — Error сразу, без новых имён.
- Почему здесь: `src/main/schedules/run.ts` назван в Ticket-е; ветка, папка и `git fetch` — в «Что строить». sha вместо
  имени ветки — не записано в Ticket-е, решено по ходу (см. «Итог»).
- Без него: run шёл бы от устаревшей базы или в рабочей копии Project-а.
- Требование: [Что строить](../issues/06-scheduled-run.md#что-строить)
- Риски и пробелы test-ов: `schedule-worktree` гоняет настоящий git с локальным `origin`; настоящий SSH-remote и долгий
  fetch не проверены, `core.sshCommand` Project-а проверен подставной командой.

## 4. Чистый worktree уходит, ветка с коммитами — никогда

Code: `src/main/schedules/run.ts:214-234` · key lines: 218, 224, 226, 228

```ts
    removeIfClean: async (root, made) => {
      try {
        const [status, head, onBranch, tip] = await Promise.all([
          // Ignored files too: a fresh worktree has none, so any is the run's work, and `worktree remove` would delete it.
          git(made.path, ['status', '--porcelain', '--untracked-files=all', '--ignored']),
          git(made.path, ['rev-parse', 'HEAD']),
          git(made.path, ['symbolic-ref', '--quiet', 'HEAD']),
          git(root, ['rev-parse', '--verify', '--quiet', `refs/heads/${made.branch}`]),
        ])
        // A change, a new or ignored file, a commit, another branch: something of the run is there.
        if (status.trim() !== '' || head.trim() !== made.base || onBranch.trim() !== `refs/heads/${made.branch}` || tip.trim() !== made.base) return false
        // Without --force: git itself refuses a worktree that is not clean.
        await git(root, ['worktree', 'remove', made.path])
        // Deleted only while it still points at the base: a branch with commits stays, whatever happened meanwhile.
        await git(root, ['update-ref', '-d', `refs/heads/${made.branch}`, made.base]).catch((error: unknown) => log(`[schedules] the branch ${made.branch} stays`, error))
        return true
      } catch (error) {
        // Not known to be clean: it stays.
        log(`[schedules] the worktree ${made.path} is kept`, error)
        return false
      }
```

- Что делает: удаляет worktree, только если в нём нет изменений, новых и игнорируемых файлов, HEAD на базе и на нашей
  ветке. `git worktree remove` без `--force`; ветка удаляется `update-ref` с проверкой старого значения.
- Почему здесь: «после run-а: чистый worktree без коммитов сверх базы — удалить с веткой; … ветку с коммитами не удалять
  никогда» — строка «Что строить».
- Без него: worktree-ы копились бы после каждого run-а, или работа агента терялась бы вместе с веткой.
- Требование: [Что строить](../issues/06-scheduled-run.md#что-строить)
- Риски и пробелы test-ов: гонку «коммит между проверкой и удалением» держит только `update-ref` со старым значением;
  test-а на неё нет.

## 5. События Session — исход run-а

Code: `src/main/schedules/run.ts:259-288` · key lines: 263, 269, 274, 279

```ts
  take(event: AgentEvent): RunSignal[] {
    if (this.ended) return []
    switch (event.type) {
      case 'account':
        return event.loggedIn ? [] : this.need(`${this.vendor} is signed out`)
      case 'limit_reached':
        return this.need('the Limits ran out')
      case 'permission_request':
        if (event.parked === undefined) return []
        this.parked.set(event.requestId, event.toolName)
        return [{ kind: 'needs-you', reason: `${event.toolName} waits for your answer` }]
      case 'permission_resolved': {
        const tool = this.parked.get(event.requestId)
        if (tool === undefined) return []
        this.parked.delete(event.requestId)
        if (event.decision !== 'cancelled') return [{ kind: 'answered' }]
        this.needs ??= `${tool} got no answer in 60 minutes`
        return []
      }
      case 'result':
        if (event.interrupted) return []
        return this.end(event.isError ? { kind: 'error', reason: event.error ?? 'The turn ended with an error' } : { kind: 'done' })
      case 'state':
        if (event.state === 'error') return this.end({ kind: 'error', reason: event.error ?? 'The Session stopped with an error' })
        if (event.state === 'closed') return this.end({ kind: 'error', reason: 'The Session closed before its turn ended' })
        return []
      default:
        return []
    }
  }
```

- Что делает: конец turn-а — Done, ошибка — Error; park, неудачный вход и кончившиеся Limits сразу дают сигнал «нужен
  человек» и делают конец Needs you. Park без ответа (`cancelled`) — тоже Needs you.
- Почему здесь: исходы Done, Needs you (park, ошибка входа, Limits кончились), Error — в «Что строить».
- Без него: run, где push ждал владельца и не дождался, закончился бы как Done.
- Требование: [Что строить](../issues/06-scheduled-run.md#что-строить)
- Риски и пробелы test-ов: прерванный turn ничего не решает — Timed out ставит планировщик (`timeOut`), отсчёт 2 часов
  — Ticket 05.

## 6. Таблица сбоев: пункт внимания и уведомление

Code: `src/main/schedules/run.ts:311-338` · key lines: 315, 317, 321, 333

```ts
export function noticeOf(notice: RunNotice): { item: ScheduleItemKind | null; notify: boolean } {
  switch (notice.kind) {
    case 'done':
    case 'missed':
      return { item: null, notify: false }
    case 'needs-you':
      return { item: 'needs-you', notify: true }
    case 'error':
    case 'timed-out':
    case 'interrupted':
      return { item: null, notify: true }
    case 'missed-long':
      return { item: 'missed', notify: false }
    case 'paused-after-failures':
      return { item: 'paused-after-failures', notify: true }
    case 'skipped':
      switch (notice.reason) {
        case 'Project not found':
          return { item: 'project-not-found', notify: true }
        case 'model not available':
          return { item: 'model-not-available', notify: true }
        case 'consent lost':
          return { item: 'needs-accept', notify: true }
        case 'Limits':
        case 'previous run still in progress':
          return { item: null, notify: false }
      }
  }
```

- Что делает: переводит таблицу «Сбои и что видит пользователь» spec-а в код: какой исход поднимает пункт источника
  `schedule`, какой шлёт уведомление.
- Почему здесь: «уведомления через `src/main/notify.ts` — по таблице сбоев spec-а (ADR-0118, пункт 9, подтвердил
  владелец 2026-12-03)».
- Без него: Q16 («уведомление только на ошибку или нужен человек») держалось бы разрозненными `if`.
- Требование: [Что строить](../issues/06-scheduled-run.md#что-строить)
- Риски и пробелы test-ов: вид `model-not-available` в списке видов Ticket-а не назван — добавлен, потому что таблица
  требует пункт.

## 7. Push ждёт владельца в любом режиме Auto-approval

Code: `src/main/vendors/claude/push-guard.ts:51-77` · key lines: 54, 56, 60, 61, 74

```ts
export function scheduledPushGuard(push: ScheduledPush): ToolUseGuard {
  return async (tool, input, cwd, call): Promise<ProductToolDecision> => {
    const shell = SHELLS[tool]
    if (shell === undefined || !push.active()) return { allow: true }
    const command = typeof input === 'object' && input !== null ? (input as Record<string, unknown>).command : undefined
    if (typeof command !== 'string' || pushCommand(command, shell) === null) return { allow: true }
    const fields = input as Record<string, unknown>
    const request: ApprovalRequest = { tool, input: fields }
    const where = push.where?.(call.toolUseId, cwd) ?? { cwd, scratchpad: null }
    const { answer, decision } = await push.judge(request, where)
    if (answer === 'refuse') return { allow: false, reason: decision.hint === null ? PUSH_REFUSED_MESSAGE : `${PUSH_REFUSED_MESSAGE}\n${decision.hint}` }
    const end = await push.park({
      toolName: tool,
      toolUseId: call.toolUseId,
      input: fields,
      blockedPath: null,
      rule: decision.rule,
      targets: decision.targets,
      options: PUSH_OPTIONS,
      note: 'A scheduled run wants to push: only the owner decides.',
      signal: call.signal,
      waits: () => push.active(),
    })
    if (end.outcome === 'answered') return end.kind === 'deny' ? { allow: false, reason: PUSH_DENIED_MESSAGE } : { allow: true, asked: true }
    return { allow: false, reason: PUSH_UNANSWERED_MESSAGE }
  }
}
```

- Что делает: у Session scheduled run-а `git push` и `gh pr create` (и внутри составной команды) сначала идут в
  `judgePush`: hard deny — отказ без вопроса. Иначе вопрос на gate Session-а с пределом park-а; нет ответа — отказ.
  Session, которую ведёт человек (`active()` ложно), не спрашивается.
- Почему здесь: вариант (г) ADR-0118, «Как держится Q1 spec-а», выбран владельцем 2026-12-03 — строка «Что строить».
  Отдельный файл в `src/main/vendors/claude/` — не записано.
- Без него: в bypassPermissions push ушёл бы без вопроса.
- Требование: [Что строить](../issues/06-scheduled-run.md#что-строить)
- Риски и пробелы test-ов: команда читается лексически — скрипт, который сам зовёт git, пройдёт (граница из Ticket-а).

## 8. Session зовёт `judgePush` со своим id и окружением старта

Code: `src/main/agent/session.ts:1051-1064` · key lines: 1053, 1058, 1061

```ts
        // A scheduled run's (worfy-schedules ticket 06): judged with this Session's id and the environment it started with.
        // One that fails puts the push to the owner: a question, never an allowance.
        ...(judgePush === undefined
          ? {}
          : {
              judgePush: async (request, where) => {
                try {
                  return await judgePush.call(approval, request, { ...where, sessionId: this.current, started })
                } catch (error) {
                  console.warn(`[agent] scheduled run Session ${this.current}: judgePush failed, the owner is asked`, error)
                  return { answer: 'ask', decision: { outcome: 'deny', rule: 'policy-failed', hint: null, targets: [] } }
                }
              },
            }),
```

- Что делает: передаёт драйверу `judgePush` политики run-а с `sessionId` и `started` Session-а; сбой политики — вопрос
  владельцу, не разрешение.
- Почему здесь: «hook берёт `started` и `sessionId` Session-а из её `approvalStart`, а `judgePush` едет вместе с
  `LaunchApproval`» — «Где в коде» Ticket-а.
- Без него: политика судила бы push без окружения, с которым процесс стартовал.
- Требование: [Где в коде](../issues/06-scheduled-run.md#где-в-коде)
- Риски и пробелы test-ов: путь «политика упала» проверен только чтением кода.

## 9. После run-а: Needs you — человеку, остальное — закрыть и убрать

Code: `src/main/schedules/run.ts:643-664` · key lines: 648, 651, 654, 656

```ts
  private async finish(run: Running, outcome: RunOutcome): Promise<void> {
    if (run.finishing) return
    run.finishing = true
    run.unobserve()
    const { schedule, session } = run
    await run.approval?.close().catch((error: unknown) => this.log(`[schedules] ${schedule.id}: the policy of run ${run.line.id} did not close`, error))
    unmarkRunSession(...run.ids)
    let line: ScheduledRun = { ...run.line, endedAt: this.deps.now(), outcome }
    if (outcome.kind === 'needs-you') {
      // A person goes on in the Session and its worktree: it is no scheduled run any more.
      await session.giveBack().catch((error: unknown) => this.log(`[schedules] ${schedule.id}: the Session of run ${line.id} was not given back`, error))
    } else {
      await session.close().catch((error: unknown) => this.log(`[schedules] ${schedule.id}: the Session of run ${line.id} did not close`, error))
      if (run.project !== null && run.made !== null) line = await this.cleanUp(run.project, line, run.made)
    }
    this.put(schedule, line)
    this.alert(schedule, run.project, outcome, session.sessionId(), line.id)
    this.log(`[schedules] ${schedule.id}: run ${line.id} ended: ${outcome.kind}`)
    this.runs.delete(schedule.id)
    this.busy.delete(schedule.id)
    run.done(line)
  }
```

- Что делает: закрывает политику run-а и снимает пометку run-а с Session; Needs you отдаёт живую Session человеку,
  остальное закрывает процесс (Node остаётся) и убирает чистый worktree. Потом пишет строку и шлёт уведомление.
- Почему здесь: «Session остаётся на Canvas» и правило worktree-а — «Что строить»; отдача человеку при Needs you — не
  записано, решено по ходу (см. «Итог»).
- Без него: Session с вопросом осталась бы unattended, и ответить на него было бы некому.
- Требование: [Что строить](../issues/06-scheduled-run.md#что-строить)
- Риски и пробелы test-ов: после отдачи человеку процесс держит `WORFY_SCHEDULED_RUN` до следующего старта.

## 10. После перезапуска — только с политикой run-а, открытой заново

Code: `src/main/schedules/run.ts:530-554` · key lines: 534, 538, 545, 553

```ts
  async afterRestart(scheduleId: string, line: ScheduledRun, resume: RunResume | null): Promise<ScheduledRun> {
    const schedule = this.deps.store.get(scheduleId)
    const project = this.deps.project(schedule.projectId)
    const made = line.worktree !== null && line.branch !== null && line.base !== undefined ? { path: line.worktree, branch: line.branch, base: line.base } : null
    if (resume === null || project === null || made === null || this.busy.has(scheduleId)) return this.interrupted(schedule, project, line)
    this.busy.add(scheduleId)
    let approval: ScheduleApproval
    try {
      approval = await this.deps.approval({ projectId: schedule.projectId, root: project.root, worktree: made.path, run: line.id })
    } catch (error) {
      this.log(`[schedules] ${schedule.id}: the policy of run ${line.id} could not be opened again`, error)
      this.busy.delete(scheduleId)
      return this.interrupted(schedule, project, line)
    }
    let session: RunSession
    try {
      session = await resume(scheduleLaunch(approval))
    } catch (error) {
      this.log(`[schedules] ${schedule.id}: the Session of run ${line.id} was not continued`, error)
      await approval.close().catch((closing: unknown) => this.log(`[schedules] ${schedule.id}: the policy of run ${line.id} did not close`, closing))
      this.busy.delete(scheduleId)
      return this.interrupted(schedule, project, line)
    }
    return this.watch(schedule, project, { ...line, sessionId: session.sessionId(), nodeId: session.nodeId }, made, approval, session)
  }
```

- Что делает: открывает политику run-а заново для того же worktree и id run-а и продолжает Session только с запуском
  run-а (`scheduleLaunch`: unattended, `judgePush`, `WORFY_SCHEDULED_RUN`). Иначе — Interrupted.
- Почему здесь: «перезапуск worfy посреди run-а — по ADR-0108; иначе Interrupted» — «Что строить». Review первого раунда
  нашёл, что Session, продолженная обычным путём, шла attended, в bypassPermissions и без hook-а на push.
- Без него: после перезапуска `git push` run-а уходил бы без вопроса, а уведомления Session молчали бы.
- Требование: [Что строить](../issues/06-scheduled-run.md#что-строить)
- Риски и пробелы test-ов: continuity.ts такую Session не продолжает: `LiveSessions.records()` пропускает Session,
  которую ведёт run (`isRunSession`, `src/main/agent/live-sessions.ts`); вызов `afterRestart` из приложения — Ticket 05.

## 11. Что сознательно не меняли

- Планировщик, отсчёт 2 часов, пауза после трёх сбоев и вызов из приложения — Ticket 05; `ScheduledRuns` пока никто не
  зовёт.
- Отказ push на Codex — Ticket 15; здесь только `WORFY_SCHEDULED_RUN`.
- Фильтры git (`.gitattributes`, Git LFS) — открытый вопрос 1 ADR-0118 решён только про hook-и.
- Feature-страницы: поведение приложения прежнее, документация — Ticket 12.

## 12. Как проверено

- `node scripts/vitest-electron.mjs test/unit/schedule-run-outcome.test.ts test/contract/schedule-worktree.test.ts
  test/contract/schedule-codex-start.test.ts` — до `run.ts` exit 1 (модуль не найден), потом exit 0.
- Второй раунд: новые test-ы на hook-и, игнорируемые файлы, перезапуск, `gh pr new`, путь без папки и `core.sshCommand`
  на старом коде красные (11), после правок exit 0; `schedule-claude-push` гоняет hook на fake-агенте Claude Code.
- Unit-test-ы затронутых модулей, 45 файлов — exit 0; contract-test-ы, 94 файла двумя частями — exit 0 и exit 0.
- Мутанты: первый раунд 7 из 7 красные; второй — 18 из 18 (hook-и, `--ignored`, запуск после перезапуска, уборка на
  ошибках, `ids.add`, порядок базы без сети, следующее имя, `core.sshCommand`, подключение guard-а в драйвере и
  `sessionOptions`, `active()`, PowerShell, `notifySchedule`, список run-ов в ядре внимания, `gh pr new`).
- Третий раунд: test-ы «путь, который git ещё числит, не оставляет ветку», «упавший фильтр checkout-а — Error сразу,
  без ветки» и «Session run-а не получает записи continuity» на старом коде красные (3), после правок exit 0; test на
  `core.sshCommand=ssh -o BatchMode=yes` в fetch добавлен против мутанта. Мутанты 5 из 5 красные: без `update-ref`,
  без `throw` на другой ошибке, `throw` всегда, без BatchMode, `records()` без `isRunSession`.
- `pnpm lint`, `pnpm typecheck` — exit 0.

## Проверить себя

1. Почему run, где push ждал владельца, а тот не ответил, кончается Needs you, а не Done, хотя turn дошёл до конца?
   - Ответ: `permission_resolved` с `cancelled` запоминает причину, и `end` подменяет исход на Needs you.
   - Строки: `src/main/schedules/run.ts:270-276`
2. Почему ветка удаляется `git update-ref -d <ветка> <база>`, а не `git branch -D`?
   - Ответ: так ветка удаляется, только пока указывает на базу; коммит, сделанный между проверкой и удалением, остаётся
     на ветке.
   - Строки: `src/main/schedules/run.ts:227-228`
3. Почему push в Session, которую уже отдали человеку, не идёт в `judgePush`?
   - Ответ: `active()` у guard-а читает `unattended` Session-а при каждом вызове, а отдача делает его ложным.
   - Строки: `src/main/vendors/claude/push-guard.ts:54`

## 13. Что нашёл review и что осталось

> VERIFIED (round 3, narrow; head 2f90b8791a4d1ef204ad8c07430bc819744e8518)
>
> PR #2585, worfy-schedules/06: a Scheduled run makes its own branch and worktree, starts a Claude Code or Codex Session unattended with the accepted text, and reports the outcome, Attention items and notifications. Depth high, three lenses (correctness, boundaries, tests).
>
> Round 2 findings, now fixed (checked by the correctness reviewer on the delta 5dc376861..2f90b8791):
> - a failed `git worktree add -b` (for example a broken checkout filter) left its new branch behind: run.ts now deletes only the branch it made in this call, with `update-ref -d` while it still points at the base; the next name is tried only when the path is still registered, at most 20 tries; any other failure is an Error at once. The mutant without the delete turns two schedule-worktree tests red.
> - continuity could resume a Session a scheduled run drives: `LiveSessions.records()` skips run Sessions only; a Session handed back to a person gets its record again (unit test); the «Итог» line is now true.
> - the BatchMode fetch option is held by a test; the run.ts comment names the shared .git/config risk.
>
> Act on: none
> Consider: none
> Noted (low, no ticket):
> - run.ts:153 `listed()` compares paths without resolving symlinks while `git worktree list` prints the real path; with a Project root under a symlink and a registered-but-missing run path the run ends in Error instead of trying the next name. No data loss.
> Dismissed: none
>
> Ran: schedule-worktree, live-sessions (unit, contract), continuity, continuity-rules, update-restart-continuity, schedule-run-outcome: exit 0, 148 passed; `pnpm typecheck` exit 0.
> Not checked by the review: Windows, a real restart of worfy, a real Claude Code or Codex Session (CI and the scheduler ticket 05 cover the wiring).
>
> Review depth: high — the ticket
> Review tokens: round 3: 203k subagent tokens as reported (earlier rounds not summed here)
