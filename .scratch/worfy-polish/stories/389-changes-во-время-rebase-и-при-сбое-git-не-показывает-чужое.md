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

## 3. Кого спрашивать

Code: `src/main/changes/subjects.ts:183-192` · key lines: 187, 188, 190, 191

```ts
  const worktreeOf = async (listed: WorktreeEntry[], checkout: string) => {
    const ours = async (entries: WorktreeEntry[]) => (await Promise.all(entries.map((entry) => placed(entry, checkout)))).flatMap((entry) => (entry !== null && branchNamesTicket(entry.branch, ticket) ? [entry] : []))
    const isNamed = ({ branch }: { branch: string }): boolean => branch === ticket.branch
    const attached = await ours(listed.filter(({ branch }) => branch !== null && branchNamesTicket(branch, ticket)))
    const sure = ticket.branch ? attached.find(isNamed) : attached[0]
    if (sure) return sure
    // Each detached worktree costs a run of git: they are asked only when no attached one is the answer already.
    const rebased = await ours(listed.filter(({ branch }) => branch === null))
    return rebased.find(isNamed) ?? attached[0] ?? rebased[0]
  }
```

- Что делает: сначала ищет worktree, где ветка Ticket-а открыта. Если ответ ещё не ясен, спрашивает отсоединённые; ветка строки `Branch:` побеждает.
- Почему здесь: рядом с прежним выбором worktree; причина порядка — в комментарии: каждый отсоединённый worktree стоит запуска git.
- Без него: либо rebase не виден, либо каждое чтение запускает git во всех отсоединённых worktree.
- Требование: [Что делаем](../issues/389-changes-во-время-rebase-и-при-сбое-git-не-показывает-чужое.md#что-делаем)
- Риски и пробелы test-ов: если git отказывает внутри самого отсоединённого worktree, ветка неизвестна и читаются её commit-ы.

## 4. Отказ git или папка вне git

Code: `src/main/changes/subjects.ts:202-207` · key lines: 204, 205

```ts
      const list = watched(run)
      const listed = await listWorktrees(path, list.run, true).catch(() => [])
      const refused = list.failure()
      if (refused !== null) return refused.code === 128 && !(await insideRepository(path)) ? null : unread(refused.message)
      const worktree = await worktreeOf(listed, path)
      if (worktree) return { repo: name, checkout: path, cwd: nativePath(worktree.path, platform), kind: 'worktree', branch: worktree.branch, head: 'HEAD', headSha: worktree.head }
```

- Что делает: `watched` помнит первый отказ git-а, который reader принял за пустой список. Код 128 без единого `.git` в папке и выше — папка вне git; всё остальное — запись с `error`.
- Почему здесь: `outsideGit` в reader-е принимает любой 128 за «вне git», а его ответ нужен workflow прежним.
- Без него: чужой владелец и timeout читаются как «нет ни worktree, ни ветки».
- Требование: [Что делаем](../issues/389-changes-во-время-rebase-и-при-сбое-git-не-показывает-чужое.md#что-делаем)
- Риски и пробелы test-ов: отказ подменён stub-ом, настоящей папки другого владельца в test-ах нет.

## 5. Все commit-ы запроса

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

## 6. Что сознательно не меняли

Ответ `ticketWorktrees` для Board и watch прежний, это держит test в `test/contract/workflow-reader.test.ts`. Слова ошибки базы (`src/main/changes/base.ts`) и renderer
не тронуты: ошибку репозитория экран уже показывал.

## 7. Как проверено

- `node scripts/vitest-electron.mjs test/contract/changes-read.test.ts test/contract/changes-pr.test.ts` — exit 0; без исправления 11 test-ов красные.
- Новые test-ы с `--repeats 9` — exit 0. `pnpm lint`, `pnpm typecheck` — exit 0.
- 24 mutant-а, все красные. gate fast не запускался: полный run делает CI.

## Проверить себя

### 1. Почему во время rebase head — это `HEAD` worktree-а, а не ветка?
Ответ: ветка до конца rebase указывает на старые commit-ы, а в папке уже новая база. Поэтому отсоединённая запись остаётся worktree-ом, и `head` у неё `HEAD`.
Строки: `src/main/changes/subjects.ts:202-207`

### 2. Почему кода 128 мало, чтобы сказать «вне git»?
Ответ: тем же кодом git отказывает в папке другого владельца. Различает их наличие `.git` в папке или выше.
Строки: `src/main/changes/subjects.ts:202-207`

### 3. Почему All changes того же PR остаётся локальным, когда Since my review уходит на GitHub?
Ответ: All changes нужны только head и base, а Since my review называет ещё commit, на котором начато review.
Строки: `src/main/ipc/changes.ts:90-93`
