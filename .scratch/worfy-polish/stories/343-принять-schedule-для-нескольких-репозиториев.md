# Code story — worfy-polish 343: Schedule для Project-а из нескольких репозиториев: Accept, карточка Assistant-а, история

Kind: pr · Epic: worfy-polish · Ticket: 343 · PR: - · Language: ru

## 1. Что было не так

После ticket-а 342 run умеет работать в нескольких репозиториях, но принять такой Schedule было нельзя: Accept смотрел только, есть ли
git в самой папке Project-а. История показывала один PR и слова «worktree kept» на весь run.

- Требование: [Что происходит](../issues/343-принять-schedule-для-нескольких-репозиториев.md#что-происходит)

## 2. Accept смотрит тем же кодом, что run

Code: `src/main/schedules/repositories.ts:339-347` · key lines: 340, 342, 346

```ts
export async function schedulePlace(git: Pick<RepositoryGit, 'isRepository' | 'placeInRepository'>, several: Pick<SeveralWorktrees, 'repositories'>, root: string): Promise<SchedulePlace> {
  if (await git.isRepository(root)) return { ok: true, repositories: [] }
  const found = await several.repositories(root)
  if (found.ok) return { ok: true, repositories: found.repositories.map(({ repository }) => repository) }
  if (!found.gone) return { ok: false, error: `A run cannot work in this project: ${found.reason.replace(/\.$/u, '')}.` }
  const at = await git.placeInRepository(root)
  if (at === null) return { ok: false, error: NEEDS_GIT }
  return { ok: false, error: at === '' ? NEEDS_COMMIT : INSIDE_ANOTHER }
}
```

- Что делает: спрашивает git о папке Project-а, а если она не репозиторий — берёт репозитории из Profile-а. Отвечает их местами или причиной отказа, а папку без commit-а и папку внутри чужого репозитория отличает от папки без git.
- Почему здесь: Amendment 2026-12-23 к ADR-0118: main смотрит тем же кодом, что run на старте, и форма с run-ом не расходятся.
- Без него: форма обещала бы то, чего run не сможет, или отказывала бы там, где он может.
- Требование: [Что делаем](../issues/343-принять-schedule-для-нескольких-репозиториев.md#что-делаем)
- Риски и пробелы test-ов: между Accept и run-ом папка может измениться; run проверяет место заново. Связь с `src/main/schedules/app.ts` проверяет `test/contract/schedule-accept-place.test.ts`, для нескольких репозиториев — только чтение исходника.

## 3. Ответ main привязан к Project-у

Code: `src/renderer/schedules/schedule-form.ts:131-155` · key lines: 140, 146, 149

```ts
export function useSchedulePlace(project: Pick<ProjectView, 'id' | 'branch'> | undefined): SchedulePlace | null {
  const projectId = project?.id
  const branch = project?.branch
  const [answer, setAnswer] = useState<{ projectId: string; place: SchedulePlace } | null>(null)
  const [look, setLook] = useState(0)
  useEffect(() => {
    if (projectId === undefined) return
    let current = true
    void invoke('schedules.place', { projectId }).then((result) => {
      if (current) setAnswer({ projectId, place: result.ok ? result.value : { ok: false, error: reasonOf('schedules.place', result.error) } })
    })
    return () => {
      current = false
    }
  }, [projectId, branch, look])
  const place = answer !== null && answer.projectId === projectId ? answer.place : null
  const refused = place?.ok === false
  useEffect(() => {
    if (!refused) return
    const again = (): void => setLook((n) => n + 1)
    window.addEventListener('focus', again)
    return () => window.removeEventListener('focus', again)
  }, [refused])
  return place
}
```

- Что делает: спрашивает main о выбранном Project-е, отдаёт `null`, пока ответа о нём нет, и после отказа спрашивает снова, когда окно получает фокус.
- Почему здесь: `schedule-form.ts` назван в «Где в коде»; hook общий для редактора и карточки Assistant-а.
- Без него: после смены Project-а Accept мог бы сработать по ответу о прежнем.
- Требование: [Что делаем](../issues/343-принять-schedule-для-нескольких-репозиториев.md#что-делаем)
- Риски и пробелы test-ов: согласие main не перепроверяется, пока форма открыта; run смотрит сам.

## 4. История говорит о каждом репозитории

Code: `src/renderer/schedules/ScheduleHistory.tsx:107-116` · key lines: 111, 113

```tsx
function RepositoryLine({ at, ended }: { at: RunRepositoryLine; ended: boolean }) {
  return (
    <li className="w-sch-run__links" data-testid="run-repository">
      <code className="w-sch-run__branch">{at.repository}</code>
      {at.pr !== null ? <PrLink url={at.pr} /> : null}
      {at.offline === true ? <Offline /> : null}
      {ended ? <span className="w-sch-muted">{repositoryWords(at)}</span> : null}
    </li>
  )
}
```

- Что делает: одна строка на репозиторий: его место, PR, offline и, когда run кончился, что осталось — worktree, ветка или ничего.
- Почему здесь: `ScheduleHistory.tsx` назван в «Где в коде»; PR, offline и ветку каждого репозитория хранит запись run-а из ticket-а 342.
- Без него: из двух PR был бы виден первый, а где остался worktree — неизвестно.
- Требование: [Что делаем](../issues/343-принять-schedule-для-нескольких-репозиториев.md#что-делаем)
- Риски и пробелы test-ов: вид строки в окне Electron не проверялся, только разметка.

## 5. Диалог называет всё, что уйдёт

Code: `src/renderer/schedules/ScheduleHistory.tsx:192-215` · key lines: 193, 201, 206, 210

```tsx
function SeveralToRemove({ titleId, run, repositories }: { titleId: string; run: ScheduledRun; repositories: readonly RunRepositoryLine[] }): ReactNode {
  const left = repositories.filter(({ worktree }) => worktree !== null)
  return (
    <>
      <p id={titleId} className="w-sch-dialog__text">
        Remove the folder {run.worktree} of this run? All of it goes:
      </p>
      <ul className="w-sch-dialog__text w-sch-dialog__list">
        {left.map(({ repository, worktree }) => (
          <li key={repository}>
            the worktree of {repository}: {worktree}
          </li>
        ))}
        <li>{left.length === 0 ? 'the files the run left in it' : 'any other file the run left in the folder'}</li>
      </ul>
      {left.length === 0 ? null : (
        <p className="w-sch-dialog__text">
          Uncommitted changes in the worktrees are lost, and so are commits that no branch or tag holds
          {run.branch === null ? '.' : `; the branch ${run.branch} stays in a repository where it has commits.`}
        </p>
      )}
    </>
  )
}
```

- Что делает: называет папку run-а, каждый оставшийся worktree, прочие файлы и то, что потеряется.
- Почему здесь: ticket требует, чтобы диалог перечислял всё; один репозиторий сохраняет прежний текст слово в слово.
- Без него: человек подтверждал бы удаление одной папки, а ушли бы worktree-ы всех репозиториев.
- Требование: [Что делаем](../issues/343-принять-schedule-для-нескольких-репозиториев.md#что-делаем)
- Риски и пробелы test-ов: имён прочих файлов диалог не называет, только говорит, что они уйдут.

## 6. Что сознательно не меняли

- Выбора репозиториев нет: run получает все.
- `schedules.create` и `schedules.accept` в main место run-а не проверяют: это делают окно и tool, а run проверяет ещё раз.
- Тексты Schedule-а с одним репозиторием прежние.

## 7. Как проверено

- Test-ы редактора, карточки, tool-а и истории и `test/contract/schedule-several-repositories.test.ts` на настоящем git: с `--repeats 9` — exit 0.
- 8 mutant-ов, все красные.
- `pnpm lint`, `pnpm typecheck` — exit 0. gate fast не запускался: полный run — CI. Windows не проверялась.

## Проверить себя

### 1. Почему окно не решает само по ветке Project-а, есть ли где работать run-у?
Ответ: ветка есть и у папки внутри чужого репозитория, а репозитории из Profile-а окно не видит. Main смотрит тем же кодом, что run.
Строки: `src/main/schedules/repositories.ts:339-347`

### 2. Человек сменил Project, а ответ о прежнем уже лежит в hook-е. Что будет с Accept?
Ответ: ответ другого Project-а не берётся, место равно `null`, и Accept ждёт нового ответа.
Строки: `src/renderer/schedules/schedule-form.ts:131-155`

### 3. У run-а остался один worktree из двух. Что назовёт диалог?
Ответ: только его, папку run-а и прочие файлы: репозитории без worktree отфильтрованы.
Строки: `src/renderer/schedules/ScheduleHistory.tsx:192-215`
