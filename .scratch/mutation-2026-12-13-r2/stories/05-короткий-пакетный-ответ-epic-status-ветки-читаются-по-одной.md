# Code story — mutation-2026-12-13-r2 05: Короткий пакетный ответ `epic-status`: ветки worktree-ов читаются по одной

Kind: pr · Epic: mutation-2026-12-13-r2 · Ticket: 05 · PR: - · Language: ru

## 1. Что было не так

`refAnswersOf` отвергает ответ `{"refs":[…]}`, в котором записей меньше, чем спрошено ref-ов. Ни один test этого не
проверял: mutant без условия `list.length !== refs.length` выживал. С таким кодом короткий ответ принимается, у
недостающей ветки ответ `undefined`, и `settle` бросает `TypeError` на всё чтение веток.

- Требование: [Что происходит](../issues/05-короткий-пакетный-ответ-epic-status-ветки-читаются-по-одной.md#что-происходит)

## 2. Stub отвечает коротким списком

Code: `test/fixtures/workflow-stub/epic-status.mjs:109-115` · key lines: 111, 112

```js
// alone. STUB_MODE=short answers a run with several refs with a list that holds the first ref only, shorter than asked.
const answer =
  refs.length > 1 && process.env.STUB_MODE === 'short'
    ? { refs: [slice(refs[0])] }
    : refs.length > 1 && process.env.STUB_MODE !== 'single'
      ? { refs: refs.map((ref) => { try { return slice(ref) } catch { return { ref, error: `epic-status: no such ref: ${ref}` } } }) }
      : slice(refs.at(-1) ?? null)
```

- Что делает: новый режим `short` на запуск с двумя и более ref-ами печатает список только с первым ref-ом. Запуск с
  одним ref-ом и прочие режимы отвечают как раньше.
- Почему здесь: Ticket называет stub и его режимы `STUB_MODE` в разделе «Где в коде» и просит новый режим, не меняя
  существующих.
- Без него: у stub-а нет ответа, на котором условие длины что-то решает: пакетный test отвечает на все ref-ы, режим
  `single` печатает объект без `refs`.
- Требование: [Что делаем](../issues/05-короткий-пакетный-ответ-epic-status-ветки-читаются-по-одной.md#что-делаем)
- Риски и пробелы test-ов: короткий список из нуля записей и список длиннее спрошенного stub не отдаёт.

## 3. Test: короткий ответ — чтение по одной ветке

Code: `test/contract/workflow-reader.test.ts:2896-2908` · key lines: 2897, 2902, 2905

```ts
    // The run with both refs prints {"refs":[…]} with the first branch only: no entry for the other one.
    process.env.STUB_MODE = 'short'
    try {
      const model = applyBranches(checkout, await readBranches(repo, checkout, worktrees, new Map(), run))
      const lines = readFileSync(runs, 'utf8').split('\n').filter(Boolean)
      // The run with both refs, then one run per branch.
      expect(lines).toHaveLength(3)
      expect(lines[0]!.split(' ').sort()).toEqual(['demo/02', 'demo/03'])
      expect(lines.slice(1).sort()).toEqual(['demo/02', 'demo/03'])
      expect(model.branchErrors).toEqual([])
      expect(ticketOf(model, 2)).toMatchObject({ state: 'work', fromBranch: 'demo/02' })
      expect(ticketOf(model, 3)).toMatchObject({ state: 'work', fromBranch: 'demo/03' })
    } finally {
```

- Что делает: две ветки в worktree-ах, stub отвечает коротким списком. Test ждёт пакетный запуск, затем по запуску на
  ветку, пустой `branchErrors` и оба Ticket-а в `work` со своей ветки.
- Почему здесь: Ticket просит test рядом с test-ом старого скрипта; форма проверок — его же.
- Без него: mutant без `list.length !== refs.length` в `src/main/workflow/reader.ts:216` проходит все test-ы файла.
- Требование: [Готово, когда](../issues/05-короткий-пакетный-ответ-epic-status-ветки-читаются-по-одной.md#готово-когда)
- Риски и пробелы test-ов: test проверяет итог чтения, а не то, какое именно условие вернуло `null`.

## 4. Что сознательно не меняли

`src/main/workflow/reader.ts` не тронут: код уже верен, test зелёный без mutant-а. Существующие test-ы файла не
менялись.

## 5. Как проверено

- `node scripts/vitest-electron.mjs test/contract/workflow-reader.test.ts` — exit 0 (111 passed, 1 skipped).
- С mutant-ом «убрать `list.length !== refs.length`» новый test — exit 1, `TypeError: Cannot read properties of
  undefined (reading 'ok')`. С mutant-ом `list.length > refs.length` — тоже exit 1.
- Остальные contract test-ы со stub-ом (`acceptance-service`, `acceptance-stable-copy`, `workflow-stages`) — exit 0.
- `pnpm typecheck`, `pnpm lint` — exit 0.

## Проверить себя

1. Почему короткий ответ ломает чтение всех веток, а не одной?
   Ответ: пакетный путь зовёт `settle` для каждой ветки без `try`; `undefined` у недостающей ветки бросает `TypeError`
   из `answer.ok`, и он выходит из всего `readBranches`.
   Строки: `src/main/workflow/reader.ts:846-847`, `src/main/workflow/reader.ts:864`
2. Что должен сделать reader, когда список короче спрошенного?
   Ответ: не верить пакетному ответу вовсе и прочитать каждую ветку отдельным запуском — поэтому в журнале запусков
   три строки.
   Строки: `test/contract/workflow-reader.test.ts:2902-2904`

## 6. Что нашёл review и что осталось

> VERIFIED
>
> Ticket mutation-2026-12-13-r2 05 (a short batched epic-status answer falls back to per-branch reads). Test-only: no file under src/ changed, no existing test changed (only new tests). No sleep or timing bound added. The «Итог» line numbers and exit codes match.
>
> Mutants (`node scripts/vitest-electron.mjs <the PR's test file>`, each undone with git checkout): mutant «`list.length !== refs.length` removed» (`reader.ts:216`) → exit 1 (`TypeError … 'ok'`); clean → exit 0 (111 passed, 1 skipped). The stub's new `short` mode fires only with two or more refs and `STUB_MODE=short` (`test/fixtures/workflow-stub/epic-status.mjs:111`); other modes unchanged; `beforeEach` (`workflow-reader.test.ts:326`) resets `STUB_MODE`.
> pnpm install --frozen-lockfile exit 0.
>
> Review depth: low — ticket mutation-2026-12-13-r2 05 (one reviewer for five test-only PRs)
> Review tokens: 90587 for the five PRs together
>
> Rebased onto main after the epic docs PR merged: `git range-diff` shows both commits identical (`=`); reviewed head 010a7fb3a, now 4385a4107.

Code: `test/fixtures/workflow-stub/epic-status.mjs:111-111` · key lines: 111

```mjs
  refs.length > 1 && process.env.STUB_MODE === 'short'
```
