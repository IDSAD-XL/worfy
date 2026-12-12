# Code story — worfy-polish 218: Schedule: пять мест, где код расходится со spec-ом worfy-schedules

Kind: pr · Epic: worfy-polish · Ticket: 218 · PR: - · Language: ru

## 1. Что было не так

Spec worfy-schedules обещал пять вещей, которых код на main не делал: сверку модели с Vendor-ом перед run-ом («Skipped:
model not available»), Attention item-ы источника `schedule` в Waits, кнопку Remove worktree с подтверждением, ссылку на
PR в строке истории и пометку offline в ней. Страница Feature `schedules.md` (PR #2724) перечисляла их как расхождения.
Review раунда 1 нашёл ещё два места: Remove worktree мог унести коммит на detached HEAD, а сверка модели Codex не видела
скрытых моделей.

- Требование: [Что происходит](../issues/218-schedule-пять-расхождений-spec-и-кода.md#что-происходит)

## 2. Реестр Session-ов отдаёт модели, которые живая Session Vendor-а запускает

Code: `src/main/agent/session/registry.ts:177-187` · key lines: 179, 180, 184

```ts
  async modelsOf(vendor: VendorId): Promise<string[]> {
    for (const session of this.live()) {
      if (this.vendors.get(session) !== vendor) continue
      const models = await session.runnableModels().catch((error: unknown) => {
        console.warn(`[agent] the models of ${vendor} could not be read from ${session.id}`, error)
        return []
      })
      if (models.length > 0) return models
    }
    return []
  }
```

- Что делает: обходит живые Session-ы этого Vendor-а (Vendor каждой реестр запоминает в `start`) и отдаёт id моделей
  первой, чей драйвер называет модели, которые её процесс запускает (`Session.runnableModels`); ошибка одной Session — к
  следующей. Драйвер без такого списка (Claude Code) даёт пустой.
- Почему здесь: до Session ни один Vendor список не отдаёт («Итог» Ticket-а 05 worfy-schedules). Session не знает своего
  Vendor-а снаружи, поэтому учёт — в реестре, который их запускает. В раунде 1 здесь были capabilities picker-а — они
  прячут скрытые модели, и review это отклонил.
- Без него: run не может спросить Vendor-а ни о чём, и «model not available» в приложении не наступает.
- Требование: [Что строить](../issues/218-schedule-пять-расхождений-spec-и-кода.md#что-строить)
- Риски и пробелы test-ов: test на stand-in драйвере, без настоящего процесса Codex; путь с `console.warn` покрыт
  test-ом, где первая Session отказывает.

## 3. Список моделей Codex — со скрытыми

Code: `src/main/vendors/codex/capabilities.ts:193-196` · key lines: 194, 195

```ts
export async function codexRunnableModels(session: SessionHandle): Promise<string[]> {
  const source = codexModelSource(session)
  return source === null ? [] : [...new Set((await source.codexModels()).map((model) => model.model))]
}
```

- Что делает: отдаёт каждый id из `model/list` живой Session Codex один раз, без фильтра picker-а `shownModels`.
  `model/list` теперь спрашивается с `includeHidden: true` (`src/main/vendors/codex/session.ts:514`), а драйвер Codex
  отдаёт эту функцию как `runnableModels` (`src/main/vendors/codex/index.ts:20`, новое необязательное поле
  `VendorDriver.runnableModels`).
- Почему здесь: picker composer-а и сверка run-а хотят разного: picker — модели, которые Codex показывает, run — любую,
  которую он запускает. Скрытая модель, записанная в Schedule, иначе давала ложный «model not available».
- Без него: Schedule на скрытой, но рабочей модели Codex пропускается каждый раз.
- Требование: [Модель в spec-е](../../worfy-schedules/spec.md#согласие-q3)
- Риски и пробелы test-ов: picker получает тот же `model/list`, теперь со скрытыми; его фильтр `shownModels` покрыт
  прежними test-ами capabilities, и новый test проверяет, что скрытая модель в picker не попадает.

## 4. Модель run-а: Codex сверяется со списком, Claude Code — как записан

Code: `src/main/schedules/run.ts:973-981` · key lines: 975, 976, 979

```ts
export function vendorModel(listed: (vendor: VendorId) => Promise<readonly string[]>): ScheduledRunDeps['model'] {
  return async (schedule) => {
    if (schedule.vendor !== 'codex') return schedule.model
    const ids = await listed('codex')
    // shortcut: without a live Codex Session there is no list and the id runs as recorded, failing in its Session if
    // Codex dropped it; redo when worfy can read `model/list` without starting a Session.
    return ids.length === 0 || ids.includes(schedule.model) ? schedule.model : null
  }
}
```

- Что делает: `null` — это прежний путь `run.ts` к «Skipped: model not available» с Attention item-ом и уведомлением.
  `app.ts:66` подключает его над `sharedRegistry().modelsOf`.
- Почему здесь: «Итог» Ticket-а 06 worfy-schedules решил: у Vendor-а со списком моделей (Codex) id сверяется, у Claude
  Code берётся точный id записи — `supportedModels()` перечисляет псевдонимы, а не каждый id. Псевдоним заново не
  разрешается: в приложении его нет (Model редактора — точный id текстом, «Итог» Ticket-а 08). Spec получил фразу об
  этом в «Согласие», пункт «Модель».
- Без него: модель, которой у Codex уже нет, запускает Session, и сбой виден только в ней.
- Требование: [Модель в spec-е](../../worfy-schedules/spec.md#согласие-q3)
- Риски и пробелы test-ов: пока ни одна Session Codex не идёт, проверки нет (`shortcut:`).

## 5. Remove worktree: git после подтверждения

Code: `src/main/schedules/run.ts:288-307` · key lines: 289, 293, 296, 300

```ts
    removeKept: async (root, kept) => {
      const head = await headOf(root, kept.path)
      // A worktree git does not list (forgotten already) has nothing to remove: a folder there is no worktree of the run.
      if (head !== null) {
        // A commit no branch holds — a detached HEAD, a rebase stopped midway — would go with the worktree (ADR-0005).
        if (head !== '' && !(await held(root, head))) throw new Error(DETACHED_COMMITS)
        // One worktree only, its folder there or gone already (removed by hand): never `worktree prune`, which forgets
        // every gone worktree of the Project.
        await git(root, ['worktree', 'remove', '--force', kept.path])
      }
      if (kept.branch === null || kept.base === null) return { branchRemoved: false }
      // Deleted only while it still points at the base: a branch with commits stays.
      return git(root, ['update-ref', '-d', `refs/heads/${kept.branch}`, kept.base]).then(
        () => ({ branchRemoved: true }),
        (error: unknown) => {
          log(`[schedules] the branch ${kept.branch} stays`, error)
          return { branchRemoved: false }
        },
      )
    },
```

- Что делает: берёт HEAD worktree-а из `git worktree list --porcelain` (`headOf`) и спрашивает, держит ли его ветка этого
  клона или remote-а (`held`: `for-each-ref --contains`). Не держит — отказ словами `DETACHED_COMMITS`, worktree
  остаётся. Иначе удаляет папку вместе с незакоммиченными правками (`--force`) — и только этот worktree, даже когда папки
  уже нет, — а ветку только пока она указывает на базу run-а.
- Почему здесь: Amendment ADR-0005 и spec: «Оставленный worktree убирает только кнопка Remove worktree в истории, после
  подтверждения пользователя; ветка с коммитами остаётся и тогда». Коммит на detached HEAD — та же «ветка с коммитами»,
  только без имени (находка medium review раунда 1). `git worktree prune` из раунда 1 забывал бы все пропавшие worktree-ы
  Project-а; Git 2.50 `worktree remove --force` на пропавшей папке забывает только её (проверено на временном
  репозитории).
- Без него: `--force` молча уносит коммиты agent-а, сделанные на detached HEAD или посреди rebase.
- Требование: [Worktree после run-а](../../worfy-schedules/spec.md#scheduled-run-q6-q8-q15-q16)
- Риски и пробелы test-ов: файл в папке, который держит другой процесс, на Windows даст отказ git-а, и worktree
  останется; такого test-а нет. Contract test идёт на настоящем git во временном репозитории: commit на detached HEAD
  даёт отказ и остаётся достижимым.

## 6. Remove worktree: проверки строки и запись

Code: `src/main/schedules/run.ts:1007-1023` · key lines: 1011, 1016, 1017, 1018

```ts
export async function removeKeptWorktree(deps: KeptRunDeps, scheduleId: string, runId: string): Promise<ScheduledRun> {
  const schedule = deps.store.get(scheduleId)
  const line = deps.store.history(schedule.id).find((each) => each.id === runId)
  if (line === undefined) throw new Error(`No run ${runId} in the history of this schedule`)
  if (line.outcome === null) throw new Error('The run is still going: its worktree stays until it ends')
  if (line.worktree === null) throw new Error('The run left no worktree')
  const project = deps.project(schedule.projectId)
  if (project === null) throw new Error('Project not found: worfy does not know the repository of this worktree')
  // Only what a run makes (runWorktreePath, runBranch): ADR-0005 lets worfy touch no other worktree or branch.
  if (!isRunWorktree(project.root, line.worktree)) throw new Error(`${line.worktree} is not a worktree of a scheduled run: it stays`)
  if (line.branch !== null && !line.branch.startsWith('schedule/')) throw new Error(`${line.branch} is not a branch of a scheduled run: it stays`)
  if (deps.sessionLiveIn(line.worktree)) throw new Error('A Session still works in this worktree: close it first')
  const { branchRemoved } = await deps.worktrees.removeKept(project.root, { path: line.worktree, branch: line.branch, base: line.base ?? null })
  const after: ScheduledRun = { ...line, worktree: null, branch: branchRemoved ? null : line.branch }
  deps.store.putRun(schedule.id, after)
  return after
}
```

- Что делает: main берёт папку, ветку и базу из своей строки истории, а не из окна; отказ run-у, который идёт, строке
  без worktree, Project-у, которого нет, папке вне `<root>/.claude/worktrees/schedule-…`, ветке вне `schedule/` и
  worktree-у, где ещё работает живая Session (Needs you отдал её человеку; `sessionLiveIn` в `app.ts` смотрит cwd
  Session-ов реестра). Канал `schedules.removeWorktree` — `local`: Linked machine его не вызывает.
- Почему здесь: ticket называет `run.ts` для исходов run-а; канал и обработчик — вне «Где в коде», это названо в «Итог».
- Без него: испорченный файл истории мог бы назвать любую папку, а Session, которой человек ещё пользуется, потеряла бы
  свой worktree.
- Требование: [Что строить](../issues/218-schedule-пять-расхождений-spec-и-кода.md#что-строить)
- Риски и пробелы test-ов: `sessionLiveIn` в `app.ts` не покрыт test-ом — модуль приложения test-ы не грузят; правило
  в `removeKeptWorktree` покрыто unit test-ом.

## 7. PR из PR inbox в строку истории

Code: `src/main/schedules/run.ts:1036-1046` · key lines: 1041, 1042, 1043

```ts
export function notePullRequests(store: Pick<ScheduleStore, 'list' | 'history' | 'putRun'>, projectId: string, pulls: readonly SeenPull[]): void {
  if (pulls.length === 0) return
  for (const schedule of store.list()) {
    if (schedule.projectId !== projectId) continue
    for (const line of store.history(schedule.id)) {
      if (line.branch === null || line.pr !== null) continue
      const pull = pulls.find((each) => each.headRefName === line.branch && scheduledRunSchema.shape.pr.safeParse(each.url).success)
      if (pull !== undefined) store.putRun(schedule.id, { ...line, pr: pull.url })
    }
  }
}
```

- Что делает: на каждое изменение PR inbox Project-а (`followPullRequests` в `app.ts`) пишет URL открытого PR, чей
  `headRefName` — ветка строки, в строку без PR; URL не https строка не берёт.
- Почему здесь: поле `pr` описано в схеме как «The PR of the branch, when the PR inbox sees one». Запись, а не чтение при
  показе истории — выбор «Итог»: inbox знает только открытые PR, и ссылка на смерженный иначе пропала бы.
- Без него: ссылка на PR в истории не появляется никогда.
- Требование: [Что строить](../issues/218-schedule-пять-расхождений-spec-и-кода.md#что-строить)
- Риски и пробелы test-ов: подписка `followPullRequests` в `app.ts` не покрыта test-ом — модуль приложения test-ы не
  грузят; PR, который inbox не видит (не involves владельца), в строку не попадёт.

## 8. Записанный PR не затирается копией run-а

Code: `src/main/schedules/store.ts:258-269` · key lines: 263, 264

```ts
  putRun(id: string, run: ScheduledRun): void {
    const { id: schedule, projectId } = this.get(id)
    const file = this.runs(schedule)
    const parsed = scheduledRunSchema.parse(run)
    const at = file.runs.findIndex((raw) => hasId(raw, parsed.id))
    const pr = at === -1 || parsed.pr !== null ? null : (scheduledRunSchema.safeParse(file.runs[at]).data?.pr ?? null)
    const line = pr === null ? parsed : { ...parsed, pr }
    if (at === -1) file.runs.push(line)
    else file.runs[at] = line
    writeJsonFile(this.runsFile(schedule), runsFileSchema, { ...file, runs: file.runs.slice(-SCHEDULE_HISTORY_MAX) })
    this.emit('changed', projectId)
  }
```

- Что делает: строка с `pr: null` поверх строки, где PR уже записан, оставляет записанный PR.
- Почему здесь: `ScheduledRuns` держит свою копию строки в памяти, сделанную до того, как inbox увидел PR, и пишет её в
  конце run-а (находка low review раунда 1). Хранилище — единственное место, которое видит обе копии.
- Без него: PR, пришедший, пока run шёл, пропадает из строки, когда run кончается.
- Требование: [Что строить](../issues/218-schedule-пять-расхождений-spec-и-кода.md#что-строить)
- Риски и пробелы test-ов: снять PR со строки (записать `null`) теперь нельзя; такого пути в коде нет.

## 9. Waits for you берёт источник `schedule`

Code: `src/shared/assistant/duties.ts:156-158` · key lines: 158

```ts
    title: 'Waits for you',
    // A Schedule's items wait for the user too: a run that needs you, missed dates, Needs Accept, a pause (worfy-polish 218).
    trigger: { kind: 'items', match: [{ source: 'session', kinds: ['question', 'permission'] }, { source: 'ticket-waits' }, { source: 'pr-inbox' }, { source: 'health' }, { source: 'schedule' }] },
```

- Что делает: все шесть видов пунктов Schedule-а показываются в Waits с Open, который ведёт в Project Schedule-а.
- Почему здесь: ticket называет `duties.ts`; spec: «Attention item-ы — новый источник `schedule`». Порог 15 минут этой
  Duty действует только на пункты Session, поэтому пункты Schedule-а видны сразу.
- Без него: пункты лежат в ядре внимания, но пользователь их в Waits не видит.
- Требование: [Что происходит](../issues/218-schedule-пять-расхождений-spec-и-кода.md#что-происходит)
- Риски и пробелы test-ов: not recorded.

## 10. Пометка offline в строке истории

Code: `src/renderer/schedules/ScheduleHistory.tsx:133-137` · key lines: 133, 134

```tsx
        {run.offline === true ? (
          <span className="w-sch-muted" data-testid="run-offline" title="git fetch failed: the run started from the local default branch, not from origin">
            offline
          </span>
        ) : null}
```

- Что делает: строка run-а без сети говорит «offline», title объясняет почему.
- Почему здесь: ticket называет `ScheduleHistory.tsx` для offline.
- Без него: поле `offline` лежит в файле истории, и пользователь его не видит.
- Требование: [Что происходит](../issues/218-schedule-пять-расхождений-spec-и-кода.md#что-происходит)
- Риски и пробелы test-ов: not recorded.

## 11. Что сознательно не меняли

Псевдонимы моделей и проверку модели Claude Code (решения Ticket-ов 05, 06, 08 worfy-schedules; фраза в spec-е). Поле
Model редактора остаётся точным id текстом. `scheduler.ts` пишет `pr: null` в новую строку, как и раньше: PR приходит
позже, от PR inbox. Перевод `docs/features/ru/assistant.md` не менялся (ADR-0088: перевод отстаёт).

## 12. Как проверено

- Раунд 1: новые test-ы (8 файлов) — exit 1 до правки, 16 test-ов красные; exit 0 после. Unit 33 файла, contract 63
  файла — exit 0. Семь mutant-ов — все красные.
- Раунд 2: новые test-ы (6 файлов) — exit 1 до правки, 10 test-ов красные; exit 0 после (168 test-ов). Test-ы модулей по
  имени: unit 51 файл (с test-ами страниц Feature) — exit 0, contract 102 файла — exit 0.
- `pnpm typecheck` — exit 0, `pnpm lint` — exit 0.
- Mutant-ы раунда 2: без `held`, без `sessionLiveIn`, без сохранения `pr` в хранилище, без `includeHidden`, без правила
  папки — все пять красные.

## Проверить себя

1. Почему модель Claude Code не сверяется со списком, хотя живая Session Claude Code его отдаёт?
   Ответ: `supportedModels()` перечисляет псевдонимы (opus, sonnet), а не каждый точный id; сверка дала бы ложный
   «model not available» для точного id.
   Строки: `src/main/schedules/run.ts:973-981`
2. Что будет с коммитом, который agent сделал на detached HEAD, если человек нажмёт Remove worktree?
   Ответ: ни одна ветка его не держит, `held` отвечает false, и Remove отказывает словами `DETACHED_COMMITS`; worktree
   и коммит остаются.
   Строки: `src/main/schedules/run.ts:288-307`
3. Почему PR пишется в строку при изменении inbox, а не при чтении истории?
   Ответ: inbox знает только открытые PR; после merge ссылка пропала бы, а записанная в строку остаётся.
   Строки: `src/main/schedules/run.ts:1036-1046`

## 13. Что нашёл review и что осталось

> VERIFIED (narrow, round 3): origin/main merged after #2731, 8b49fa54f
>
> The r2 head 369105f43 was VERIFIED; its land stopped on Windows full-suite spawn ENAMETOOLONG (the affected test list over the Windows argv limit), fixed on main by #2731. The delta 369105f43..8b49fa54f is a merge of origin/main with no conflicts; it brings no change to this PR's own files (only scripts/vitest-electron.mjs, scripts/affected-tests.mjs, its test, documents and tickets from main).
>
> Implementer's checks on 8b49fa54f: unit tests of the touched modules 51 files 1269 tests EXIT=0; contract tests 102 files EXIT=0; pnpm typecheck EXIT=0; pnpm lint EXIT=0; story-check EXIT=0 (9 fragments match).
>
> Review depth: medium — ticket header (round 3 narrow, by the orchestrator)
> Review tokens: not measured
