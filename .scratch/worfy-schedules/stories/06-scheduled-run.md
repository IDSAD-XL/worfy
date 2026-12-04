# Code story — worfy-schedules 06: Scheduled run — worktree, Session Claude Code или Codex, исход, Attention item-ы, уведомления

Kind: pr · Epic: worfy-schedules · Ticket: 06 · PR: - · Language: ru

## 1. Что было не так

Session с готовым текстом стартовала только по щелчку, worktree-ы main сам не делал, а push у Session без человека
держать было нечем: в bypassPermissions Claude Code о простом `git push` никого не спрашивает. Schedule-ам Epic-а
нужен run: свой worktree, Session Claude Code или Codex с принятым текстом, исход, пункты внимания и уведомления по
таблице сбоев spec-а.

- Требование: [Что происходит](../issues/06-scheduled-run.md#что-происходит)

## 2. Worktree от свежей основной ветки, без upstream и без hook-ов

Code: `src/main/schedules/run.ts:157-174` · key lines: 159, 163, 171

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
      for (let n = 1; n <= NAME_TRIES; n++) {
        const suffix = n === 1 ? '' : `-${n}`
        const path = `${folder}${suffix}`
        const named = `${name}${suffix}`
        if ((await refExists(root, `refs/heads/${named}`)) || (await exists(path))) continue
        await git(root, ['-c', `core.hooksPath=${noHooks}`, 'worktree', 'add', '--quiet', '--no-track', '-b', named, path, base])
        return { path, branch: named, base, offline }
      }
      throw new Error(`every name of ${name} is taken`)
```

- Что делает: после `git fetch` берёт `origin/<основная>` (без сети — локальную), запоминает sha базы и делает
  worktree на ветке `schedule/<slug>/<YYYY-MM-DD-HHmm>`; занятое имя получает `-2`, `-3`. `core.hooksPath` указывает на
  несуществующую папку — `post-checkout` репозитория не запускается.
- Почему здесь: `src/main/schedules/run.ts` назван в Ticket-е; ветка, папка и `git fetch` — в «Что строить». Отключение
  hook-ов и sha вместо имени ветки — не записано в Ticket-е, решено по ходу (см. «Итог»).
- Без него: run шёл бы от устаревшей базы или в рабочей копии Project-а.
- Требование: [Что строить](../issues/06-scheduled-run.md#что-строить)
- Риски и пробелы test-ов: `schedule-worktree` гоняет настоящий git с локальным `origin`; SSH-remote и долгий fetch не
  проверены.

## 3. Чистый worktree уходит, ветка с коммитами — никогда

Code: `src/main/schedules/run.ts:177-196` · key lines: 186, 188, 190

```ts
    removeIfClean: async (root, made) => {
      try {
        const [status, head, onBranch, tip] = await Promise.all([
          git(made.path, ['status', '--porcelain', '--untracked-files=all']),
          git(made.path, ['rev-parse', 'HEAD']),
          git(made.path, ['symbolic-ref', '--quiet', 'HEAD']),
          git(root, ['rev-parse', '--verify', '--quiet', `refs/heads/${made.branch}`]),
        ])
        // A change, a new file, a commit, another branch: something of the run is there.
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

- Что делает: удаляет worktree, только если в нём нет изменений и новых файлов, HEAD на базе и на нашей ветке.
  `git worktree remove` без `--force`; ветка удаляется `update-ref` с проверкой старого значения.
- Почему здесь: «после run-а: чистый worktree без коммитов сверх базы — удалить с веткой; … ветку с коммитами не удалять
  никогда» — строка «Что строить».
- Без него: worktree-ы копились бы после каждого run-а, или работа агента терялась бы вместе с веткой.
- Требование: [Что строить](../issues/06-scheduled-run.md#что-строить)
- Риски и пробелы test-ов: гонку «коммит между проверкой и удалением» держит только `update-ref` со старым значением;
  test-а на неё нет.

## 4. События Session — исход run-а

Code: `src/main/schedules/run.ts:221-250` · key lines: 225, 231, 236, 241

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

## 5. Таблица сбоев: пункт внимания и уведомление

Code: `src/main/schedules/run.ts:273-300` · key lines: 277, 279, 283, 295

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

## 6. Push ждёт владельца в любом режиме Auto-approval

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

## 7. Session зовёт `judgePush` со своим id и окружением старта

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

## 8. После run-а: Needs you — человеку, остальное — закрыть и убрать

Code: `src/main/schedules/run.ts:579-600` · key lines: 584, 587, 590, 592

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

## 9. Что сознательно не меняли

- Планировщик, отсчёт 2 часов, пауза после трёх сбоев и вызов из приложения — Ticket 05; `ScheduledRuns` пока никто не
  зовёт.
- Отказ push на Codex — Ticket 15; здесь только `WORFY_SCHEDULED_RUN`.
- Feature-страницы: поведение приложения прежнее, документация — Ticket 12.

## 10. Как проверено

- `node scripts/vitest-electron.mjs test/unit/schedule-run-outcome.test.ts test/contract/schedule-worktree.test.ts
  test/contract/schedule-codex-start.test.ts` — до `run.ts` exit 1 (модуль не найден), потом exit 0, 46 test-ов.
- Unit-test-ы затронутых модулей, 45 файлов — exit 0; contract-test-ы, 93 файла — exit 1: один test
  `getting-started-state` упал по таймауту 45 с под нагрузкой, отдельно этот файл — exit 0 за 4 с.
- Мутанты, 7 из 7 красные: «consent lost» без уведомления, инверсия `cancelled`, без `core.hooksPath`, без `active()`,
  `pushCommand` без `gh pr create`, без тишины run-а в `sessionAttention` и в `Notifier`.
- `pnpm lint`, `pnpm typecheck` — exit 0.

## Проверить себя

1. Почему run, где push ждал владельца, а тот не ответил, кончается Needs you, а не Done, хотя turn дошёл до конца?
   - Ответ: `permission_resolved` с `cancelled` запоминает причину, и `end` подменяет исход на Needs you.
   - Строки: `src/main/schedules/run.ts:232-238`
2. Почему ветка удаляется `git update-ref -d <ветка> <база>`, а не `git branch -D`?
   - Ответ: так ветка удаляется, только пока указывает на базу; коммит, сделанный между проверкой и удалением, остаётся
     на ветке.
   - Строки: `src/main/schedules/run.ts:189-190`
3. Почему push в Session, которую уже отдали человеку, не идёт в `judgePush`?
   - Ответ: `active()` у guard-а читает `unattended` Session-а при каждом вызове, а отдача делает его ложным.
   - Строки: `src/main/vendors/claude/push-guard.ts:54`
