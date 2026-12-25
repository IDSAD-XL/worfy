# Code story — worfy-polish 471: Ссылка в Evidence не открывает PR чужого репозитория

Kind: pr · Epic: worfy-polish · Ticket: 471 · PR: - · Language: ru

## 1. Что было не так

В Project-е из нескольких репозиториев у Ticket-а стоит `Repo: lib`, а в Evidence — `PR #12`. Щелчок открывал PR 12 репозитория корня. Человек принимал чужой PR за доказательство и нажимал Pass.

- Требование: [Что происходит и что делаем](../issues/471-evidence-opens-the-right-repository.md#что-происходит-и-что-делаем)

## 2. Чья это страница

Code: `src/renderer/workflow/pr-url.ts:48-55` · key lines: 52, 53, 54

```ts
export function evidenceRepoOf(ticket: Pick<Ticket, 'repo' | 'repos'>, repoUrl: string | null | undefined, project: ProjectRepositories | undefined): EvidenceRepo {
  const own: EvidenceRepo = { repoUrl: repoUrl ?? null, elsewhere: null }
  const { repos } = repoFactsOf(ticket)
  const [name] = repos
  if (name === undefined || (project !== undefined && project.repos.length < 2)) return own
  if (repos.length > 1) return { repoUrl: null, elsewhere: `one of the repositories ${repos.join(', ')}` }
  return project !== undefined && isRoot(name, (repoUrl ?? '').replace(/\/+$/u, ''), project) ? own : { repoUrl: null, elsewhere: `repository ${name}` }
}
```

- Что делает: решает для Ticket-а, есть ли у его Evidence страница. Она есть без `Repo:`, в Project-е из одного репозитория и когда единственный `Repo:` — это корень. Иначе страницы нет, и возвращаются слова для подсказки.
- Почему здесь: ticket называет `pr-url.ts` и просит передавать матрице адрес, уже решённый для Ticket-а.
- Без него: оба места, где рисуется матрица, строили бы ссылку от корня.
- Требование: [Что происходит и что делаем](../issues/471-evidence-opens-the-right-repository.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: Ticket без `Repo:` в Project-е из нескольких репозиториев считается Ticket-ом корня, как и в `prUrl`.

## 3. Корень узнают по папке

Code: `src/renderer/workflow/pr-url.ts:17-21` · key lines: 19, 20

```ts
function isRoot(name: string, page: string, project?: ProjectRepositories): boolean {
  const wanted = name.toLowerCase()
  const clone = project?.repos.find((each) => each.name.toLowerCase() === wanted)
  return project !== undefined && clone !== undefined ? sameFolder(clone.path, project.root) : wanted === page.slice(page.lastIndexOf('/') + 1).toLowerCase()
}
```

- Что делает: ищет в Project-е клон с этим именем и сравнивает его папку с корнем. Имя на GitHub решает, только если такого клона нет.
- Почему здесь: правило было внутри `prUrl` (ticket 436); теперь его берут и PR, и Evidence.
- Без него: папка с другим именем осталась бы без ссылки, а чужой клон с подходящим именем получил бы ссылку на корень.
- Требование: [Что происходит и что делаем](../issues/471-evidence-opens-the-right-repository.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: сравнение путей Windows проверяют test-ы самого `sameFolder`, здесь его нет.

## 4. Acceptance: ссылки, по которым нажимают Pass

Code: `src/renderer/acceptance/AcceptanceView.tsx:311-313` · key lines: 313

```tsx
  // Pass is decided by these links: none to the root's repository for a Ticket of another one, nor for one whose `Repo:`
  // is not known, as the model does not hold it.
  const evidenceRepo = evidenceRepoOf(full ?? {}, full === undefined && !single ? null : repoUrl, project)
```

- Что делает: решает адрес той же функцией. Если модель не держит Ticket, а репозиториев несколько, ссылок нет.
- Почему здесь: Acceptance — второе место, где рисуется матрица; ticket называет его.
- Без него: в Acceptance чужой PR по-прежнему сходил бы за доказательство.
- Требование: [Что происходит и что делаем](../issues/471-evidence-opens-the-right-repository.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: окно Electron не открывалось.

## 5. Вкладка Work ждёт список репозиториев

Code: `src/renderer/epic-overview/WorkTab.tsx:67-68` · key lines: 68

```tsx
            // Until main said which repositories the Project has, a named one is not told from the root's.
            const url = pr.repo !== null && project === undefined ? null : prUrl(pr, repoUrl, project)
```

- Что делает: передаёт в `prUrl` репозитории Project-а. Пока их нет, PR с именем репозитория — текст.
- Почему здесь: ticket просит передать репозитории, как делает Acceptance.
- Без него: ссылка решалась бы по имени на GitHub и могла вести не туда.
- Требование: [Что происходит и что делаем](../issues/471-evidence-opens-the-right-repository.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: вкладка теперь зовёт `checks.repos`, один раз на Project; GitHub и модель она не зовёт.

## 6. Что сознательно не меняли

- Адрес другого репозитория не угадывается.
- Вкладка Tickets показывает PR с именем репозитория текстом, как раньше.

## 7. Как проверено

- Test-ы всех пунктов были красными до исправления; mutant-ы и команды с exit code — в «Итоге» ticket-а.
- gate fast, e2e, окно Electron и Windows не запускались.

## Проверить себя

### 1. Почему у Ticket-а с двумя `Repo:` нет ссылок, хотя один из них — корень?
Ответ: строка Evidence не говорит, в каком из двух репозиториев этот PR. Ссылка могла бы открыть чужой.
Строки: `src/renderer/workflow/pr-url.ts:48-55`

### 2. Почему имени на GitHub мало, чтобы узнать корень?
Ответ: имя клона задаёт Profile, и другой клон может называться так же, как корень на GitHub. Папка у корня одна.
Строки: `src/renderer/workflow/pr-url.ts:17-21`
