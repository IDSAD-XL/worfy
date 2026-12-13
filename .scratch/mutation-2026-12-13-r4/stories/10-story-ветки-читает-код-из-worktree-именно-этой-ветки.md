# Code story — mutation-2026-12-13-r4 10: Story ветки читает код из worktree именно этой ветки

Kind: pr · Epic: mutation-2026-12-13-r4 · Ticket: 10 · PR: - · Language: ru

## 1. Что было не так

Код был верен, но его условие ничем не держалось. `worktreeOf` (`src/main/ipc/stories.ts:174`) ищет в выводе
`git worktree list --porcelain` блок, одна из строк которого ровно `branch refs/heads/<ветка>`. Mutation testing
оставил выжившего mutant-а: точное совпадение строки → поиск подстроки (`block.includes(…)`). Test-ы были зелёные:
ни в одном нет двух веток, где имя одной — начало имени другой. С таким кодом story PR ветки `feat` читала бы код из
worktree ветки `feat-2`, если тот стоит в списке раньше.

`worktreeOf` зовёт сборка story кнопкой (`stories.make`, `checkout` в `appMaker`), а не вопрос `stories.ask`, как
писал тикет: поэтому test идёт через `stories.make`.

- Требование: [Что происходит](../issues/10-story-ветки-читает-код-из-worktree-именно-этой-ветки.md#что-происходит)

## 2. Test: worktree ветки `feat`, а не `feat-2`, что стоит раньше

Code: `test/contract/stories-handler.test.ts:343-369` · key lines: 347, 348, 352, 361, 368

```ts
  it("a build of a PR reads the worktree of the PR's own branch, not that of a branch whose name starts with it", async () => {
    git(mocks.root, 'remote', 'add', 'origin', 'https://github.com/shop/demo-cart.git')
    const longer = join(mocks.root, '.claude', 'worktrees', 'a-feat-2')
    const own = join(mocks.root, '.claude', 'worktrees', 'b-feat')
    git(mocks.root, 'worktree', 'add', '-q', '-b', 'feat-2', longer)
    git(mocks.root, 'worktree', 'add', '-q', '-b', 'feat', own)
    // The worktree of feat-2 comes before that of feat in the list, so a match by substring would take it.
    const listed = execFileSync('git', ['worktree', 'list', '--porcelain'], { cwd: mocks.root, encoding: 'utf8' })
    expect(listed.indexOf('branch refs/heads/feat-2')).toBeGreaterThan(-1)
    expect(listed.indexOf('branch refs/heads/feat-2')).toBeLessThan(listed.indexOf('branch refs/heads/feat\n'))
    const making = handle('stories.make', { storyId: 'by-button', projectId: 'p1', target: { kind: 'pr', repo: null, number: 212 } }) as Promise<unknown>
    let settled = false
    void making.finally(() => (settled = true))
    while (!settled) {
      for (const call of mocks.waiting.splice(0)) {
        call.answer(
          call.args[1] === 'diff'
            ? 'diff --git a/a.txt b/a.txt\n'
            : JSON.stringify({ title: 'Cart total in cents', body: '', author: { login: 'dev-me' }, headRefOid: 'a'.repeat(40), headRefName: 'feat', comments: [] }),
        )
      }
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    await making
    expect(mocks.requests).toHaveLength(1)
    expect(mocks.requests[0]!.opts.readFolders).toEqual([own])
  })
```

- Что делает: в репозитории Project-а заводит worktree ветки `feat-2`, потом ветки `feat`, и сначала проверяет, что
  блок `feat-2` стоит в списке раньше. Затем собирает story PR #212 кнопкой; stub gh отвечает на `pr view` PR-ом с
  `headRefName: 'feat'` и на `pr diff` непустым diff-ом. Требует, чтобы запрос сборки читал папку worktree-а `feat`.
- Почему здесь: Ticket называет этот файл; test стоит в блоке `stories.make`, потому что `worktreeOf` зовёт именно
  сборка кнопкой.
- Без него: точное совпадение строки можно заменить поиском подстроки, и story ветки читала бы чужой код; ни один
  test этого не заметил бы.
- Требование: [Готово, когда, п. 1](../issues/10-story-ветки-читает-код-из-worktree-именно-этой-ветки.md#готово-когда)
- Риски и пробелы test-ов: порядок блоков задаёт git (test его проверяет, а не предполагает); ветка, чьё имя — конец
  имени другой (`x/feat`), не взята — mutant подстроки её тоже не спутал бы, так как строка начинается с
  `branch refs/heads/`.

## 3. Что сознательно не меняли

Код `src/main/ipc/stories.ts` не тронут: без mutant-а новый test зелёный, так что код и сейчас верен. Существующие
test-ы не менялись.

## 4. Как проверено

- `node scripts/vitest-electron.mjs test/contract/stories-handler.test.ts` — exit 0 без mutant-ов (18 из 18); exit 1
  с mutant-ом «`block.split('\n').includes(…)` → `block.includes(…)`»; exit 1 с mutant-ом «`checkout` всегда отдаёт
  папку репозитория». Красный в обоих случаях только новый test; каждый mutant снят `git checkout`.
- `pnpm typecheck` — exit 0; `pnpm lint` (с `evidence-check --changed`) — exit 0.

## Проверить себя

1. Зачем test перед сборкой проверяет порядок блоков в `git worktree list --porcelain`?
   Ответ: `worktreeOf` берёт первый подходящий блок; если бы `feat` стоял раньше `feat-2`, поиск подстроки тоже нашёл
   бы `feat`, и test был бы зелёным с mutant-ом.
   Строки: `test/contract/stories-handler.test.ts:352`
2. Откуда сборка знает ветку PR, чей worktree она читает?
   Ответ: из `headRefName` ответа `gh pr view`; stub gh здесь отдаёт `feat`.
   Строки: `test/contract/stories-handler.test.ts:361`
