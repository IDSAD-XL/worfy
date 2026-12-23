# Code story — worfy-polish 346: Changes: ветка из строки Branch:, свежая Session Codex в «To», удалённая папка worktree

Kind: pr · Epic: worfy-polish · Ticket: 346 · PR: - · Language: ru

## 1. Что было не так

Changes искал worktree только среди веток `<epic>/<NN>` и не показывал незакоммиченную работу на ветке из строки `Branch:`. «To» не знал
времени Session Codex и выбирал старую Session Claude Code. Удалённая руками папка worktree давала ошибку «No base branch».

- Требование: [Что происходит](../issues/346-changes-ветка-из-строки-branch-to-и-удалённый-worktree.md#что-происходит)

## 2. Worktree ищется по той же ветке, что и Ticket

Code: `src/main/changes/subjects.ts:109-123` · key lines: 109, 114, 118, 122

```ts
      const listed = await ticketWorktrees(path, run, true, (branch) => branchNamesTicket(branch, ticket)).catch(() => [])
      const kept = await Promise.all(
        listed.map(async (entry) => {
          if (await there(nativePath(entry.path, platform))) return [entry]
          // Of a submodule or a checkout made with --separate-git-dir git lists the git directory, not the checkout.
          const own = await workTreeOn(entry.branch, path, run)
          if (own !== null) return [{ ...entry, path: own.top }]
          // Only from a git directory: from a folder left without `.git` git walks up into a repository around it.
          const listedDir = await workTreeOn(entry.branch, entry.path, run)
          return listedDir !== null && (await samePlace(listedDir.gitDir, entry.path, platform)) ? [{ ...entry, path: listedDir.top }] : []
        }),
      )
      const worktrees = kept.flat()
      const worktree = worktrees.find((entry) => entry.branch === ticket.branch) ?? worktrees[0]
      if (worktree) return { repo: name, checkout: path, cwd: nativePath(worktree.path, platform), kind: 'worktree', branch: worktree.branch, head: 'HEAD', headSha: worktree.head }
```

- Что делает: просит у `ticketWorktrees` worktree-ы своего Ticket-а, пропускает удалённые, для папки git-а (submodule, `--separate-git-dir`) находит настоящий checkout, и из оставшихся предпочитает ветку строки `Branch:`.
- Почему здесь: `src/main/changes/subjects.ts` назван в «Где в коде»; фильтр по умолчанию в `ticketWorktrees` остался, потому что ticket требует не менять Board и watch.
- Без него: незакоммиченная работа в Silent mode не видна.
- Требование: [Что делаем](../issues/346-changes-ветка-из-строки-branch-to-и-удалённый-worktree.md#что-делаем)
- Риски и пробелы test-ов: если строка называет ветку без worktree, а рядом есть worktree старой ветки `<epic>/<NN>`, читается он, как и раньше.

## 3. Папка без .git — не worktree

Code: `src/main/changes/subjects.ts:66-70` · key lines: 67, 69

```ts
const hasGit = (folder: string): Promise<boolean> =>
  stat(join(folder, '.git')).then(
    () => true,
    (error: unknown) => !['ENOENT', 'ENOTDIR'].includes(String((error as NodeJS.ErrnoException).code)),
  )
```

- Что делает: проверяет, что в папке worktree есть `.git`. «Нет» — только ENOENT и ENOTDIR, при другой ошибке worktree остаётся.
- Почему здесь: пометки git-а `prunable` мало: её нет у worktree с `git worktree lock`. Причина записана в комментарии и в «Итог» ticket-а.
- Без него: git запускался бы в несуществующей папке, и ответ «ветки нет» читался бы как «нет базы».
- Требование: [Что делаем](../issues/346-changes-ветка-из-строки-branch-to-и-удалённый-worktree.md#что-делаем)
- Риски и пробелы test-ов: папку могут удалить между проверкой и командой git: тогда ошибка прежняя, до следующего Refresh.

## 4. Время последней записи у обоих Vendor-ов

Code: `src/main/changes/targets.ts:70-83` · key lines: 77, 78, 80

```ts
export async function lastRecords(sources: RecordSources, root: string, sessionIds: readonly string[], waitMs = CODEX_RECORDS_WAIT_MS): Promise<Map<string, number>> {
  const wanted = new Set(sessionIds)
  const times = new Map<string, number>()
  for (const { sessionId, lastAt } of await sources.claude(root)) {
    const at = lastAt === undefined ? Number.NaN : Date.parse(lastAt)
    if (wanted.has(sessionId) && !Number.isNaN(at)) times.set(sessionId, at)
  }
  if (times.size === wanted.size) return times
  await within(sources.codex.settled(root), waitMs).catch(() => false)
  for (const { id, updatedAt } of sources.codex.cached(root)) {
    if (wanted.has(id) && updatedAt !== null) times.set(id, updatedAt)
  }
  return times
}
```

- Что делает: берёт времена из истории Claude Code, а недостающие — из списка thread-ов Codex, подождав его не дольше 2 секунд.
- Почему здесь: `src/main/changes/targets.ts` назван в «Где в коде»; почему предел именно 2 секунды — не записано.
- Без него: у Session Codex нет времени, и по умолчанию комментарий уходит старой Session Claude Code.
- Требование: [Что делаем](../issues/346-changes-ветка-из-строки-branch-to-и-удалённый-worktree.md#что-делаем)
- Риски и пробелы test-ов: список Codex бывает старше на 30 секунд, поэтому только что начатая Session Codex может стоять последней до следующего Refresh. Настоящий Codex в test-ах не запускался.

## 5. Что сознательно не меняли

- Board и watch: `ticketWorktrees` без нового параметра отвечает как раньше, с удалёнными папками тоже.
- `src/main/ipc/actions.ts`: действия на PR берут только Session Claude Code, время Codex им не нужно.

## 6. Как проверено

- Test-ы `changes-read`, `changes-targets`, `changes-targets-app` и `workflow-reader` — exit 0; новые test-ы с `--repeats 9` — exit 0.
- 18 mutant-ов, все красные. `pnpm lint`, `pnpm typecheck` — exit 0. gate fast не запускался: полный run — CI. Windows не проверялась.

## Проверить себя

### 1. Почему нельзя было просто расширить фильтр `ticketWorktrees` для всех?
Ответ: по нему Board и watch берут статус Ticket-а из worktree. Поэтому правило передаёт только Changes, а по умолчанию оно прежнее.
Строки: `src/main/changes/subjects.ts:109-109`

### 2. Codex завис. Что увидит человек в «To»?
Ответ: через 2 секунды список придёт с прежним временем Codex; если его не было, Session Codex встанет после остальных.
Строки: `src/main/changes/targets.ts:70-83`

### 3. Чем опасна папка worktree без `.git` внутри checkout-а?
Ответ: git поднимется выше и ответит за сам checkout, и чужие изменения выйдут за изменения Ticket-а.
Строки: `src/main/changes/subjects.ts:66-70`
