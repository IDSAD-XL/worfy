# Code story — worfy-polish 296: Project по папке: worktree вне корня находит свой Project везде

Kind: pr · Epic: worfy-polish · Ticket: 296 · PR: - · Language: ru

## 1. Что было не так

После 292 Project у Session в git worktree вне корня находили только Masking и Habit-ы. Остальной код искал его по пути:
Limits такой Session шли первому account-у, смена account-а Project-а её не останавливала, Integrations она не получала,
а её вопрос не попадал в «Needs you». Ещё: папка удалённого worktree отдавала прежний Project, даже когда в ней сделали
другой репозиторий.

- Требование: [Что происходит](../issues/296-project-по-папке-worktree-вне-корня.md#что-происходит)

## 2. Одна функция и одна память

Code: `src/main/projects/project-of-folder.ts:82-100` · key lines: 86, 89, 95

```ts
export function projectOfFolder<P extends Rooted>(projects: readonly P[], cwd: string): P | undefined {
  const holds = projectForCwd(projects, cwd)
  if (holds !== undefined) return holds
  const folder = realpathOrSelf(cwd)
  const linked = projectForCwd(projects, claudeConfigKey(folder))
  if (linked !== undefined) {
    const git = gitRootOf(folder)
    if (git !== null && git.link !== null) foundWorktrees.set(cwd, { project: linked.path, folder, worktree: git.root, link: git.link })
    return linked
  }
  const found = foundWorktrees.get(cwd)
  if (found === undefined) return undefined
  const movedLink = folder !== found.folder && existsSync(folder)
  if (movedLink || isAnotherRepository(found)) {
    foundWorktrees.delete(cwd)
    return undefined
  }
  return projects.find((project) => project.path === found.project)
}
```

- Что делает: ищет Project по пути; не нашла — по git-файлам worktree; нет и их — по памяти, пока Project в списке, папку не занял другой репозиторий и ссылка ведёт туда же.
- Почему здесь: Ticket просит одну функцию из 292; она переехала из `app-registry.ts` в свой файл: `app-registry.ts` импортирует драйверы Vendor-ов, и драйверу нельзя импортировать его обратно (ADR-0094).
- Без него: у каждого места был бы свой поиск и своя память.
- Требование: [Что делаем](../issues/296-project-по-папке-worktree-вне-корня.md#что-делаем)
- Риски и пробелы test-ов: память живёт до рестарта worfy: Session, чья папка осталась без git-файлов, после него продолжится без Project-а и без Masking; Session в submodule-е внутри worktree вне корня Project-а не получает, как и раньше.

## 3. Когда память больше не верна

Code: `src/main/projects/project-of-folder.ts:58-62` · key lines: 59, 61

```ts
function isAnotherRepository(found: FoundWorktree): boolean {
  if (gitRootOf(found.worktree)?.link === found.link) return false
  const now = gitRootOf(found.folder)
  return now !== null && isInsidePath(now.root, found.worktree)
}
```

- Что делает: сравнивает `.git` в корне worktree с тем, что был; если он другой или его нет, ищет репозиторий внутри этой папки.
- Почему здесь: Ticket: на месте удалённого worktree сделали другой репозиторий — прежний Project не отдавать.
- Без него: новая Session в чужом репозитории получила бы Limits, Integrations и Habit-ы прежнего Project-а.
- Требование: [Что делаем](../issues/296-project-по-папке-worktree-вне-корня.md#что-делаем)
- Риски и пробелы test-ов: репозиторий выше папки не считается: worktree мог лежать внутри чужого репозитория. Папка, созданная заново без git, Project сохраняет: в неё пишет живая Session, и Masking не должен выключиться.

## 4. Limits берутся у account-а Project-а

Code: `src/main/agent/project-limits.ts:98-101` · key lines: 99

```ts
export function appClaudeAccountOfCwd(cwd: string): string | null {
  const project = projectOfFolder(projectStore().list(), cwd)
  return project === undefined ? null : appProjectAccountOf(project.id, 'claude')
}
```

- Что делает: даёт Claude account Project-а по папке Session; для папки без Project-а — null, то есть Limits первого account-а.
- Почему здесь: место названо в Ticket-е; через эту функцию папку Session-а переводят в account Limits, plan и продолжение Session-а Assistant-ом.
- Без него: отказ по Limits в таком worktree записывался бы первому account-у.
- Требование: [Что делаем](../issues/296-project-по-папке-worktree-вне-корня.md#что-делаем)
- Риски и пробелы test-ов: login Session-а выбирается не здесь, а по Project-у её Node; это не менялось. Чужой репозиторий и папка без git проверены: account-а Project-а они не получают.

## 5. Смена account-а видит эту Session

Code: `src/main/projects/accounts.ts:175-178` · key lines: 177

```ts
  private running(sessions: ProjectSessions, project: StoredProject, vendor: VendorId): LiveProjectSession[] {
    const all = this.deps.projects.list()
    return sessions.list().filter((session) => (session.vendor === null || session.vendor === vendor) && projectOfFolder(all, session.cwd)?.id === project.id)
  }
```

- Что делает: собирает живые Session-ы Project-а, которые смена account-а назовёт и остановит.
- Почему здесь: место названо в Ticket-е.
- Без него: Session осталась бы работать под старым account-ом, а Limits считались бы уже новому.
- Требование: [Что делаем](../issues/296-project-по-папке-worktree-вне-корня.md#что-делаем)
- Риски и пробелы test-ов: диск читается по разу на каждую живую Session, и только при смене account-а.

## 6. Assistant и «Needs you»

Code: `src/main/assistant/core/sources.ts:58-59` · key lines: 59

```ts
  if (best !== null || platform !== process.platform) return best?.id ?? null
  return projectOfFolder(projects, cwd)?.id ?? null
```

- Что делает: если путь ничего не дал, спрашивает общую функцию; для путей чужой системы — нет.
- Почему здесь: Ticket этот поиск не назвал: он свой, не `projectForCwd`. Заголовок Ticket-а — «находит свой Project везде».
- Без него: вопрос Session-а из worktree вне корня не появлялся бы в «Needs you».
- Требование: [Что делаем](../issues/296-project-по-папке-worktree-вне-корня.md#что-делаем)
- Риски и пробелы test-ов: ветка для Windows-путей проверена прежними test-ами, git в ней не участвует.

## 7. Кеш «Needs you» не переживает папку

Code: `src/main/asks/sources.ts:396-404` · key lines: 400, 401

```ts
        const info = parts.sessions.list().find((each) => each.sessionId === sessionId)
        // The folder may be another repository's since it was last looked up (projectOfFolder): its former Project loses the Ask.
        let former: string | null = null
        if (info !== undefined && event.type === 'init') {
          former = projectOfCwd.get(info.cwd) ?? null
          projectOfCwd.delete(info.cwd)
        }
        if (info !== undefined) projectOfSession.set(sessionId, projectOf(info.cwd))
        const projectId = projectOfSession.get(sessionId)
```

- Что делает: на `init` Session-а забывает Project её папки и ищет его заново; прежний Project ниже по функции узнаёт, что его список изменился.
- Почему здесь: «Needs you» держит свой кеш по папке; прежний Project остался бы в нём и после того, как общая память его забыла.
- Без него: вопрос из нового репозитория в той же папке попал бы в «Needs you» прежнего Project-а.
- Требование: [Что делаем](../issues/296-project-по-папке-worktree-вне-корня.md#что-делаем)
- Риски и пробелы test-ов: `init` приходит на каждый ход, это один лишний поиск на ход.

## 8. Что сознательно не меняли

- MCP-серверы canvas, browser и mind map спрашивают корень репозитория у git: замена изменила бы их ответ для worktree
  submodule-а и для удалённого worktree.
- `src/main/link/caller.ts` — граница доступа Linked machine — и закрытие Session-ов в «Remove project» по-прежнему
  судят по пути. Причины — в «Итог» Ticket-а.

## 9. Как проверено

- `node scripts/vitest-electron.mjs test/contract/project-of-folder.test.ts test/contract/project-of-folder-places.test.ts test/contract/asks-hub.test.ts --repeats 9` — exit 0.
- Те же test-ы мест до перехода на общую функцию — exit 1, 11 красных.
- Mutant-ы выбора между несколькими Project-ами (первый в списке вместо найденного или самого глубокого, старая запись памяти), переставленной ссылки и порядка в кеше «Needs you» — красные.
- Mutant «поиск только по пути» на каждом из 11 мест и 7 mutant-ов памяти и кеша — все красные.
- Test-ы затронутых модулей, 141 файл — exit 0. `pnpm lint` и `pnpm typecheck` — exit 0. gate fast не запускался: полный run — CI.

## Проверить себя

### 1. Worktree удалили, а папку создали заново без git. Чей это Project и почему?
Ответ: прежний: другого репозитория там нет, а живая Session продолжает писать в папку, и Masking не должен выключиться.
Строки: `src/main/projects/project-of-folder.ts:58-62`

### 2. Почему память проверяется, только когда не помогли ни путь, ни git-файлы?
Ответ: пока worktree на месте, его файлы точнее памяти; память нужна только папке, которая уже ничего о себе не скажет.
Строки: `src/main/projects/project-of-folder.ts:82-100`

### 3. Что получит Session в worktree чужого репозитория, которого нет в списке Project-ов?
Ответ: null, то есть Limits первого account-а и ничего от Project-ов.
Строки: `src/main/agent/project-limits.ts:98-101`
