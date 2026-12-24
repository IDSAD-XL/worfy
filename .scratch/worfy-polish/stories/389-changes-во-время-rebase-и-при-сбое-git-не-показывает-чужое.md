# Code story — worfy-polish 389: Changes во время rebase читает worktree, а сбой git называет сбоем

Kind: pr · Epic: worfy-polish · Ticket: 389 · PR: - · Language: ru

## 1. Что было не так

Пока rebase стоял на конфликте, Changes молча показывал commit-ы ветки до rebase. Когда git отказывал, экран говорил «has no worktree or branch to read».
«Show new commits» в review PR после force-push отвечал «No branch <sha>», хотя commit есть на GitHub.

- Требование: [Что происходит](../issues/389-changes-во-время-rebase-и-при-сбое-git-не-показывает-чужое.md#что-происходит)

## 2. Ветка, которую держит rebase

Code: `src/main/changes/subjects.ts:92-98` · key lines: 93, 95

```ts
async function rebasedBranch(gitDir: string): Promise<string | null> {
  for (const state of ['rebase-merge', 'rebase-apply']) {
    const name = (await readFile(join(gitDir, state, 'head-name'), 'utf8').catch(() => '')).trim()
    if (name.startsWith('refs/heads/')) return name.slice('refs/heads/'.length)
  }
  return null
}
```

- Что делает: читает имя ветки, которое git вернёт в конце rebase, из папки состояния `rebase-merge` или `rebase-apply`.
- Почему здесь: `src/main/changes/subjects.ts` назван в «Где в коде»; ticket требует не менять ответ `ticketWorktrees` остальным читателям.
- Без него: запись `detached` ничья, и вместо worktree читается ветка с commit-ами до rebase.
- Требование: [Что делаем](../issues/389-changes-во-время-rebase-и-при-сбое-git-не-показывает-чужое.md#что-делаем)
- Риски и пробелы test-ов: rebase отсоединённого HEAD пишет в файл «detached HEAD», это не ветка, случай проверен. `git bisect` тоже отсоединяет HEAD, он читается как прежде.

## 3. Один запуск git на любое число worktree

Code: `src/main/changes/subjects.ts:104-121` · key lines: 106, 109, 111, 116, 117

```ts
async function rebasedWorktrees(checkout: string, run: GitRunner): Promise<{ path: string; branch: string }[]> {
  const line = (text: string): string => text.replace(/\r?\n$/u, '')
  const common = resolve(checkout, line(await run(checkout, ['rev-parse', '--git-common-dir'])))
  // As git names the main worktree in its list: the folder of `.git`, or a git directory that lies elsewhere.
  const main = basename(common) === '.git' ? dirname(common) : common
  const linked = (await readdir(join(common, 'worktrees')).catch(() => [])).map((name) => join(common, 'worktrees', name))
  const found = await Promise.all(
    [common, ...linked].map(async (gitDir) => {
      const branch = await rebasedBranch(gitDir)
      if (branch === null) return []
      if (gitDir === common) return [{ path: main, branch }]
      // `<worktree>/.git`; from the git directory itself with worktree.useRelativePaths.
      const link = line(await readFile(join(gitDir, 'gitdir'), 'utf8').catch(() => ''))
      return link === '' ? [] : [{ path: dirname(resolve(gitDir, link)), branch }]
    }),
  )
  return found.flat()
}
```

- Что делает: спрашивает у git общую git-папку, дальше читает файлы: состояние rebase checkout-а и каждого worktree, а папку worktree — из `gitdir`.
- Почему здесь: первая версия запускала git в каждом отсоединённом worktree сразу; review раунда 1 потребовало, чтобы число запусков от них не зависело.
- Без него: в репозитории со 164 отсоединёнными worktree каждое чтение запускало бы 164 git-а.
- Требование: [Что делаем](../issues/389-changes-во-время-rebase-и-при-сбое-git-не-показывает-чужое.md#что-делаем)
- Риски и пробелы test-ов: опирается на раскладку git-папки (`worktrees/*/gitdir`). Относительный `gitdir` записан в test-е руками, а не git-ом 2.48.

## 4. Кому отдать папку

Code: `src/main/changes/subjects.ts:202-215` · key lines: 206, 208, 209, 212, 214

```ts
  const worktreeOf = async (listed: TicketWorktree[], checkout: string): Promise<TicketWorktree | undefined> => {
    const isNamed = ({ branch }: { branch: string }): boolean => branch === ticket.branch
    const kept = await Promise.all(listed.map(async (entry) => ({ ...entry, path: await folderOf(entry.path, `refs/heads/${entry.branch}`, checkout) })))
    const attached = kept.filter((entry): entry is TicketWorktree => entry.path !== null)
    const sure = ticket.branch ? attached.find(isNamed) : attached[0]
    if (sure) return sure
    const held = (await rebasedWorktrees(checkout, run)).filter(({ branch }) => ours(branch))
    const rebased = held.find(isNamed) ?? (attached[0] ? undefined : held[0])
    const path = rebased ? await folderOf(rebased.path, 'HEAD', checkout) : null
    if (path === null) return attached[0]
    const [head, ref] = (await run(path, ['rev-parse', 'HEAD', '--symbolic-full-name', 'HEAD'])).split(/\r?\n/u)
    // Another branch was checked out there since: the rebase was left behind, though its files are still in place.
    return ref === 'HEAD' || ref === `refs/heads/${rebased!.branch}` ? { path, branch: rebased!.branch, head: head! } : attached[0]
  }
```

- Что делает: сначала берёт worktree, где ветка открыта; иначе ищет rebase, который её держит, и спрашивает в его папке `HEAD`. Отказ git-а здесь отклоняет promise и становится `error`.
- Почему здесь: рядом с прежним выбором worktree. Причина проверки `ref` — в комментарии: файлы брошенного rebase остаются на месте.
- Без него: либо rebase не виден, либо Ticket получает папку, где уже открыта другая ветка.
- Требование: [Что делаем](../issues/389-changes-во-время-rebase-и-при-сбое-git-не-показывает-чужое.md#что-делаем)
- Риски и пробелы test-ов: брошенный rebase, после которого HEAD снова отсоединён, от настоящего не отличается; записано в «Итог».

## 5. Отказ git или папка вне git

Code: `src/main/changes/subjects.ts:225-231` · key lines: 227, 228, 230

```ts
      const list = watched(run)
      const listed = await ticketWorktrees(path, list.run, true, ours).catch(() => [])
      const refused = list.failure()
      if (refused !== null) return refused.code === 128 && !(await insideRepository(path)) ? null : unread(refused.message)
      const worktree = await worktreeOf(listed, path).catch((error: Error) => error)
      if (worktree instanceof Error) return unread(worktree.message)
      if (worktree) return { repo: name, checkout: path, cwd: nativePath(worktree.path, platform), kind: 'worktree', branch: worktree.branch, head: 'HEAD', headSha: worktree.head }
```

- Что делает: `watched` помнит первый отказ git-а, который reader принял за пустой список. Код 128 без единого `.git` в папке и выше — папка вне git; всё остальное — запись с `error`.
- Почему здесь: `outsideGit` в reader-е принимает любой 128 за «вне git», а его ответ нужен workflow прежним.
- Без него: чужой владелец и timeout читаются как «нет ни worktree, ни ветки».
- Требование: [Что делаем](../issues/389-changes-во-время-rebase-и-при-сбое-git-не-показывает-чужое.md#что-делаем)
- Риски и пробелы test-ов: отказ подменён stub-ом, настоящей папки другого владельца в test-ах нет.

## 6. Все commit-ы запроса

Code: `src/main/ipc/changes.ts:90-93` · key lines: 91, 92

```ts
function prCommits(pr: ChangesPrRef, scope: ChangesScope): string[] {
  const named = scope.kind === 'commit' ? [scope.sha] : scope.kind === 'compare' && SHA.test(scope.ref) ? [scope.ref] : []
  return [pr.headOid, pr.baseOid, ...named]
}
```

- Что делает: называет commit-ы, без которых локальное чтение невозможно: head, base и тот, что в scope.
- Почему здесь: `src/main/ipc/changes.ts` назван в «Где в коде»; `prSource` там же выбирает между git и GitHub.
- Без него: после force-push Since my review читается локально и падает.
- Требование: [Что делаем](../issues/389-changes-во-время-rebase-и-при-сбое-git-не-показывает-чужое.md#что-делаем)
- Риски и пробелы test-ов: имя ветки вместо SHA сюда не попадает, такой запрос отвечает как раньше.

## 7. Что сознательно не меняли

`src/main/workflow/reader.ts` не изменён: ответ для Board и watch прежний, это держит test в `test/contract/workflow-reader.test.ts`. Слова ошибки базы (`src/main/changes/base.ts`) и renderer
не тронуты: ошибку репозитория экран уже показывал.

## 8. Как проверено

- `node scripts/vitest-electron.mjs test/contract/changes-read.test.ts test/contract/changes-pr.test.ts` — exit 0; без исправления test-ы трёх пунктов красные.
- Новые test-ы с `--repeats 9` — exit 0. `pnpm lint`, `pnpm typecheck` — exit 0.
- 30 mutant-ов, все красные. gate fast не запускался: полный run делает CI.

## Проверить себя

### 1. Почему имя ветки читается из файлов, а не спрашивается у git в каждом worktree?
Ответ: запусков git было бы столько же, сколько отсоединённых worktree. Общая git-папка узнаётся одним запуском, остальное лежит в ней файлами.
Строки: `src/main/changes/subjects.ts:104-121`

### 2. Почему кода 128 мало, чтобы сказать «вне git»?
Ответ: тем же кодом git отказывает в папке другого владельца. Различает их наличие `.git` в папке или выше.
Строки: `src/main/changes/subjects.ts:225-231`

### 3. Почему All changes того же PR остаётся локальным, когда Since my review уходит на GitHub?
Ответ: All changes нужны только head и base, а Since my review называет ещё commit, на котором начато review.
Строки: `src/main/ipc/changes.ts:90-93`
