# Code story — mutation-2026-12-13 04: Transcript index видит Run-ы второй папки Claude: test-ы на `answersOf` и `runFile`

Kind: pr · Epic: mutation-2026-12-13 · Ticket: 04 · PR: - · Language: ru

## 1. Что было не так

Transcript index читает все папки Claude Code машины, по одной на аккаунт. `answersOf` отдаёт их список `homes`
чтению Run-ов (`RunReads`) и ledger-у, а `runFile` ищет transcript Session-а Run-а в первой из папок, где он есть. Ни
один test не брал две папки, поэтому два mutant-а выживали: H4 — `homes` обрезан до первой папки, H5 — `runFile`
всегда отдаёт путь в первой. Человек со вторым аккаунтом Claude не видел бы его Run-ов и их стоимости, и test-ы
оставались бы зелёными. Код верен и сейчас: PR добавляет только test-ы.

- Требование: [Что происходит](../issues/04-transcript-index-видит-run-ы-второй-папки-claude.md#что-происходит)

## 2. Test 1: `runFile` находит transcript во второй папке

Code: `test/contract/transcript-index-failed-reads.test.ts:371-373` · key lines: 372

```ts
  it('runFile gives the path in the folder that has the transcript, though it is not the first', () => {
    expect(runFile([first, second], CWD, RUN_SESSION)).toBe(transcriptIn(second, RUN_SESSION))
  })
```

- Что делает: две папки Claude Code, transcript Session-а лежит только во второй (`beforeEach` того же раздела);
  `runFile` должен вернуть путь во второй.
- Почему здесь: Ticket называет этот файл и `runFile`; файл уже импортирует из `protocol.ts`.
- Без него: `runFile`, который всегда отдаёт путь первой папки (H5), проходит все test-ы.
- Требование: [Готово, когда, п. 1](../issues/04-transcript-index-видит-run-ы-второй-папки-claude.md#готово-когда)
- Риски и пробелы test-ов: случай, когда transcript есть в обеих папках (берётся первая), test не проверяет.

## 3. Test 2: ledger через `answersOf` находит Run во второй папке

Code: `test/contract/transcript-index-failed-reads.test.ts:405-409` · key lines: 406

```ts
    try {
      expect(await answersOf(index).ledgerSessions(question)).toEqual([{ session: RUN_SESSION, transcript: transcriptIn(second, RUN_SESSION) }])
    } finally {
      index.close()
    }
```

- Что делает: `TranscriptIndex` с `homes: [first, second]` и вопрос `ledgerSessions` со scope `run`. Run (не live)
  читается через `RunReads` с `homes` индекса; его ответ из второй папки даёт Session, путь к ней — `runFile`. Ожидается
  одна Session с путём во второй папке.
- Почему здесь: Ticket разрешает позвать `answersOf` прямо в этом файле; worker для этого не нужен.
- Без него: `homes`, обрезанный до первой папки (H4), теряет Run второй папки, и ни один test этого не видит.
- Требование: [Готово, когда, п. 1](../issues/04-transcript-index-видит-run-ы-второй-папки-claude.md#готово-когда)
- Риски и пробелы test-ов: ledger-вопросы `ledgerView` и `ledgerCache`, а также live Run (чтение через tail) с двумя
  папками test не берёт; они получают те же `homes` того же `answersOf`.

## 4. Как проверено

- Без mutant-ов `node scripts/vitest-electron.mjs test/contract/transcript-index-failed-reads.test.ts` — exit 0, 17 test-ов.
- Mutant H5 (`runFile` возвращает `paths[0]`, `src/main/usage/transcript-index/protocol.ts:89`) — exit 1, красные оба
  новых test-а.
- Mutant H4 (`homes` обрезан `.slice(0, 1)`, `src/main/usage/transcript-index/protocol.ts:126`) — exit 1, красный test 2.
- `node scripts/vitest-electron.mjs test/contract/transcript-index-failed-reads.test.ts test/contract/transcript-index-worker.test.ts`
  — exit 0; `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Почему test 2 красный и с mutant-ом H5, хотя Run он находит?
   Ответ: путь Session-а в ответе `ledgerSessions` даёт `runFile`; с H5 он указывает в первую папку, а ожидается вторая.
   Строки: `test/contract/transcript-index-failed-reads.test.ts:406`
2. Почему с mutant-ом H4 test 1 остаётся зелёным?
   Ответ: test 1 зовёт `runFile` со своим списком папок, мимо `answersOf`, где H4 обрезает `homes`.
   Строки: `test/contract/transcript-index-failed-reads.test.ts:372`

## 5. Что нашёл review и что осталось

> VERIFIED
>
> Ticket mutation-2026-12-13 04 (transcript-index sees Runs in the second Claude folder). Test-only: no file under src/ changed, no existing test changed (only new `it` blocks, imports and mocks). The new test asserts behaviour, mocks nothing under test, adds no sleep or timing bound, builds paths with `join`. The «Итог» line numbers match the tests; every evidence SHA is an ancestor of the branch.
>
> Mutants (`node scripts/vitest-electron.mjs <the PR's test file>`, each undone with git checkout): H5 `paths[0]` → exit 1; H4 `.slice(0, 1)` → exit 1; clean with transcript-index-worker.test.ts → exit 0 (26 passed, 1 skipped).
> pnpm install --frozen-lockfile exit 0.
>
> Review depth: low — ticket mutation-2026-12-13 04 (one reviewer for six test-only PRs)
> Review tokens: 100449 for the six PRs together
>
> Rebased onto main after the epic docs PR merged: `git range-diff` shows both commits identical (`=`); reviewed head af9a2e4db, now 4258578e1.
