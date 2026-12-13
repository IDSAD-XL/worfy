# Code story — mutation-2026-12-13-r12 04: restore.mjs не уносит собственный `.git` Harness home

Kind: pr · Epic: mutation-2026-12-13-r12 · Ticket: 04 · PR: - · Language: ru

## 1. Что было не так

Перенос старого Harness из `~/.claude` делает `git init` в Harness home, только если там ещё нет репозитория, и тогда
пишет в manifest `harnessGitInit = true`. `restore.mjs` уносит `.git` в `<backup>/after/harness-git/` только при этом
флаге. Прогон mutation testing убрал условие `manifest.harnessGitInit &&`, и все test-ы остались зелёными: test
проверял только случай, когда `.git` сделал перенос. С таким кодом собственный репозиторий человека остаётся без
истории.

- Требование: [Что происходит](../issues/04-restore-не-уносит-собственный-git-harness-home.md#что-происходит)

## 2. Код, который test держит

Code: `src/main/harness/migrate/restore.ts:435-445` · key lines: 436, 445

```ts
  revert(claudeHome, manifest.commits.claudeHome, log)
  if (!manifest.harnessGitInit) revert(harnessHome, manifest.commits.harnessHome, log)

  // A path the move never touched (it stopped before) stays as it is.
  for (const { target, source } of touched) {
    removeTree(target)
    mkdirSync(dirname(target), { recursive: true })
    cpSync(source, target, { recursive: true, verbatimSymlinks: true })
  }
  for (const { path } of created) removeFile(path)
  if (manifest.harnessGitInit && existsSync(harnessGit)) keepAside(afterDir, 'harness-git', '.git', harnessGit, log, true)
```

- Что делает: чужой (не созданный переносом) репозиторий Harness home откатывается commit-ом и остаётся на месте;
  `.git`, который сделал перенос, уходит в `after/harness-git`.
- Почему здесь: Ticket называет `restore.ts` (`:436`, `:445`) в разделе файлов; код не менялся.
- Без него: `.git` человека уходит в `after/`, Harness home остаётся без истории.
- Требование: [Что происходит](../issues/04-restore-не-уносит-собственный-git-harness-home.md#что-происходит)
- Риски и пробелы test-ов: случай, когда перенос не делал commit в Harness home (нет Profile-ов и состояний), test
  не проверяет.

## 3. Test: Harness home — git-репозиторий человека до переноса

Code: `test/contract/harness-migrate-boundaries.test.ts:79-100` · key lines: 81, 87, 92, 93, 96, 99

```ts
  it("restore.mjs leaves a Harness home's own .git in place: the person's repository keeps its history, after/ has no harness-git", async () => {
    writeFileSync(join(sandbox.harnessHome, 'notes.md'), 'a note the person committed before the move\n')
    git(sandbox.harnessHome, 'init', '-q')
    git(sandbox.harnessHome, 'add', 'notes.md')
    git(sandbox.harnessHome, 'commit', '-q', '-m', 'A commit made before the move')
    const own = git(sandbox.harnessHome, 'rev-parse', 'HEAD').trim()

    expect((await applyMigration(selection(plan()), applyOptions())).outcome).toBe('done')
    expect(readJson(join(backupDir(), 'manifest.json')).harnessGitInit).toBe(false)

    const restored = runRestore()
    expect(restored.stderr).toBe('')
    expect(restored.status).toBe(0)
    expect(existsSync(join(sandbox.harnessHome, '.git', 'HEAD'))).toBe(true)
    expect(git(sandbox.harnessHome, 'log', '--format=%H %s')).toContain(`${own} A commit made before the move`)
    // The move's commit in that repository is reverted by a commit; no tracked file differs from it
    // (the plugin folder and the backup were never tracked).
    expect(git(sandbox.harnessHome, 'log', '-1', '--format=%s')).toMatch(/^Revert "/)
    expect(git(sandbox.harnessHome, 'status', '--porcelain', '--untracked-files=no').trim()).toBe('')
    expect(read(join(sandbox.harnessHome, 'notes.md'))).toBe('a note the person committed before the move\n')
    expect(existsSync(join(backupDir(), 'after', 'harness-git'))).toBe(false)
  })
```

- Что делает: делает Harness home песочницы репозиторием с одним commit-ом, переносит, запускает `restore.mjs` отдельным
  процессом и требует: `.git` на месте, commit человека в истории, commit переноса откачен, `after/harness-git` нет.
- Почему здесь: Ticket просит test в блоке «boundaries, races and what changed after the move» рядом с test-ом того,
  что изменилось после переноса, и с `runRestore`.
- Без него: mutant S20-M4 выживает, как в прогоне.
- Требование: [Готово, когда, п. 1](../issues/04-restore-не-уносит-собственный-git-harness-home.md#готово-когда)
- Риски и пробелы test-ов: проверки `Revert "` и чистых tracked-файлов — сверх тикета; они ловят mutant «откат Harness
  home убран» (`restore.ts:436`). `status` смотрит без untracked: папка `plugin/` и backup не tracked ни до, ни после.

## 4. Как проверено

- `node scripts/vitest-electron.mjs test/contract/harness-migrate-boundaries.test.ts` без mutant-ов — exit 0, 15 test-ов.
- Mutant S20-M4 (`manifest.harnessGitInit &&` убрано, `restore.ts:445`) — exit 1, упал новый test.
- Mutant `if (false) revert(harnessHome…)` (`restore.ts:436`) — exit 1, упал новый test.
- Mutant `if (true)` вместо `if (!isRepoRoot(harnessHome))` (`apply.ts:722`) — exit 1, упал новый test.
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Почему после `restore.mjs` в репозитории человека появляется новый commit, а не пропадает commit переноса?
   Ответ: репозиторий не создан переносом (`harnessGitInit` — `false`), и `restore.mjs` откатывает его commit-ом
   `revert`, не трогая историю.
   Строки: `src/main/harness/migrate/restore.ts:436`
2. Почему test смотрит `git status` без untracked-файлов?
   Ответ: папка `plugin/` и backup лежат в Harness home и не tracked ни до переноса, ни после отката; tracked-файлы
   должны совпасть с commit-ом отката.
   Строки: `test/contract/harness-migrate-boundaries.test.ts:94-97`
