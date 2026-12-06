# Code story — worfy-polish 218: Schedule: пять мест, где код расходится со spec-ом worfy-schedules

Kind: pr · Epic: worfy-polish · Ticket: 218 · PR: - · Language: ru

## 1. Что было не так

Spec worfy-schedules обещал пять вещей, которых код на main не делал: сверку модели с Vendor-ом перед run-ом («Skipped:
model not available»), Attention item-ы источника `schedule` в Waits, кнопку Remove worktree с подтверждением, ссылку на
PR в строке истории и пометку offline в ней. Страница Feature `schedules.md` (PR #2724) перечисляла их как расхождения.

- Требование: [Что происходит](../issues/218-schedule-пять-расхождений-spec-и-кода.md#что-происходит)

## 2. Реестр Session-ов отдаёт модели, которые перечисляет живая Session Vendor-а

Code: `src/main/agent/session/registry.ts:177-190` · key lines: 179, 180, 187

```ts
  async modelsOf(vendor: VendorId): Promise<string[]> {
    for (const session of this.live()) {
      if (this.vendors.get(session) !== vendor) continue
      const models = await session.capabilities().then(
        (capabilities) => capabilities.models,
        (error: unknown) => {
          console.warn(`[agent] the models of ${vendor} could not be read from ${session.id}`, error)
          return []
        },
      )
      if (models.length > 0) return models.map((model) => model.id)
    }
    return []
  }
```

- Что делает: обходит живые Session-ы этого Vendor-а (Vendor каждой реестр запоминает в `start`) и отдаёт id моделей
  первой, у которой capabilities драйвера для её процесса называют модели; ошибка одной Session — к следующей.
- Почему здесь: бриф велел взять существующий код списка моделей: pickers composer-а получают его через
  `Session.capabilities()`, и до Session ни один Vendor список не отдаёт («Итог» Ticket-а 05 worfy-schedules). Session не
  знает своего Vendor-а снаружи, поэтому учёт — в реестре, который их запускает.
- Без него: run не может спросить Vendor-а ни о чём, и «model not available» в приложении не наступает.
- Требование: [Что строить](../issues/218-schedule-пять-расхождений-spec-и-кода.md#что-строить)
- Риски и пробелы test-ов: test на stand-in capabilities, без настоящего `model/list` Codex; путь с `console.warn`
  покрыт test-ом, где первая Session отказывает.

## 3. Модель run-а: Codex сверяется со списком, Claude Code — как записан

Code: `src/main/schedules/run.ts:941-949` · key lines: 943, 944, 947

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
- Риски и пробелы test-ов: пока ни одна Session Codex не идёт, проверки нет (`shortcut:`); скрытая модель `model/list`
  в список не входит и даст «model not available».

## 4. Remove worktree: git после подтверждения

Code: `src/main/schedules/run.ts:263-276` · key lines: 265, 266, 267, 269

```ts
    removeKept: async (root, kept) => {
      // The folder may be gone already (removed by hand): git then only forgets the worktree.
      if (await exists(kept.path)) await git(root, ['worktree', 'remove', '--force', kept.path])
      else await git(root, ['worktree', 'prune'])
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

- Что делает: удаляет папку вместе с незакоммиченными правками (`--force`), а ветку — только пока она указывает на базу
  run-а; git-команды идут через ту же обёртку без hook-ов репозитория, что и у run-а.
- Почему здесь: Amendment ADR-0005 и spec: «Оставленный worktree убирает только кнопка Remove worktree в истории, после
  подтверждения пользователя; ветка с коммитами остаётся и тогда». `--force` — выбор «Итог»: без него ни один
  оставленный worktree с правками не уходит.
- Без него: кнопке нечего вызвать, оставленные worktree-ы копятся.
- Требование: [Worktree после run-а](../../worfy-schedules/spec.md#scheduled-run-q6-q8-q15-q16)
- Риски и пробелы test-ов: файл в папке, который держит другой процесс, на Windows даст отказ git-а, и worktree
  останется; такого test-а нет. Contract test идёт на настоящем git во временном репозитории.

## 5. Remove worktree: проверки строки и запись

Code: `src/main/schedules/run.ts:964-976` · key lines: 968, 969, 972, 973

```ts
export async function removeKeptWorktree(deps: KeptRunDeps, scheduleId: string, runId: string): Promise<ScheduledRun> {
  const schedule = deps.store.get(scheduleId)
  const line = deps.store.history(schedule.id).find((each) => each.id === runId)
  if (line === undefined) throw new Error(`No run ${runId} in the history of this schedule`)
  if (line.outcome === null) throw new Error('The run is still going: its worktree stays until it ends')
  if (line.worktree === null) throw new Error('The run left no worktree')
  const project = deps.project(schedule.projectId)
  if (project === null) throw new Error('Project not found: worfy does not know the repository of this worktree')
  const { branchRemoved } = await deps.worktrees.removeKept(project.root, { path: line.worktree, branch: line.branch, base: line.base ?? null })
  const after: ScheduledRun = { ...line, worktree: null, branch: branchRemoved ? null : line.branch }
  deps.store.putRun(schedule.id, after)
  return after
}
```

- Что делает: main берёт папку, ветку и базу из своей строки истории, а не из окна; отказ run-у, который идёт, строке
  без worktree и Project-у, которого нет. Канал `schedules.removeWorktree` — `local`: Linked machine его не вызывает.
- Почему здесь: ticket называет `run.ts` для исходов run-а; канал и обработчик — вне «Где в коде», это названо в «Итог».
- Без него: окно могло бы попросить удалить любую папку, а run, который ещё идёт, потерял бы worktree.
- Требование: [Что строить](../issues/218-schedule-пять-расхождений-spec-и-кода.md#что-строить)
- Риски и пробелы test-ов: Session, которую Needs you отдал человеку, не проверяется: диалог называет папку и говорит,
  что правки пропадут.

## 6. PR из PR inbox в строку истории

Code: `src/main/schedules/run.ts:989-999` · key lines: 994, 995, 996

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

## 7. Waits for you берёт источник `schedule`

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

## 8. Пометка offline в строке истории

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

## 9. Что сознательно не меняли

Псевдонимы моделей и проверку модели Claude Code (решения Ticket-ов 05, 06, 08 worfy-schedules; фраза в spec-е). Поле
Model редактора остаётся точным id текстом. `scheduler.ts` пишет `pr: null` в новую строку, как и раньше: PR приходит
позже, от PR inbox. Перевод `docs/features/ru/assistant.md` не менялся (ADR-0088: перевод отстаёт).

## 10. Как проверено

- Новые test-ы (8 файлов) — exit 1 до правки, 16 test-ов красные; exit 0 после.
- Test-ы модулей по имени: unit 33 файла — exit 0 (883 test-а), contract 63 файла — exit 0 (1495 test-ов).
- `pnpm typecheck` — exit 0, `pnpm lint` — exit 0, test-ы страниц Feature — exit 0.
- Mutant-ы: фильтр Vendor-а в `modelsOf`, сверка в `vendorModel`, отказ run-у, который идёт, пропуск строки с PR, без
  `--force`, без источника `schedule`, без пометки offline — все семь красные.

## Проверить себя

1. Почему модель Claude Code не сверяется со списком, хотя живая Session Claude Code его отдаёт?
   Ответ: `supportedModels()` перечисляет псевдонимы (opus, sonnet), а не каждый точный id; сверка дала бы ложный
   «model not available» для точного id.
   Строки: `src/main/schedules/run.ts:941-949`
2. Что останется от run-а после Remove worktree, если агент успел закоммитить в ветку?
   Ответ: ветка с коммитами и её имя в строке: `update-ref -d` с базой отказывает, `branchRemoved` — false.
   Строки: `src/main/schedules/run.ts:263-276`
3. Почему PR пишется в строку при изменении inbox, а не при чтении истории?
   Ответ: inbox знает только открытые PR; после merge ссылка пропала бы, а записанная в строку остаётся.
   Строки: `src/main/schedules/run.ts:989-999`
