# Code story — mutation-2026-12-13 01: Claude Code, запущенный в terminal, не считается брошенным процессом worfy: test на `previous()`

Kind: pr · Epic: mutation-2026-12-13 · Ticket: 01 · PR: - · Language: ru

## 1. Что было не так

После перезапуска worfy проверяет, остался ли живой процесс Claude Code на Session, которую worfy вёл до выхода, и
процесс, названный брошенным, получает SIGKILL. Процесс другой программы (terminal, Claude desktop: `entrypoint: 'cli'`)
брошенным не считается. Ни один test этого не проверял: mutant «`ours` всегда `true`» оставлял все test-ы зелёными.
С таким кодом worfy убил бы Claude Code, который человек сам запустил в terminal, если окно terminal-а закрыто.

- Требование: [Что происходит](../issues/01-claude-code-из-terminal-не-считается-брошенным-процессом.md#что-происходит)

## 2. Условие, которое охраняет test

Code: `src/main/agent/app-orchestrators.ts:312-315` · key lines: 314, 315

```ts
        if (state === 'gone') continue
        // Another program's Claude Code (a terminal, Claude desktop) is never the Session worfy left behind.
        const ours = found.entrypoint === undefined || found.entrypoint === 'sdk-ts'
        return { pid: found.pid, orphan: ours && state === 'orphan' }
```

- Что делает: процесс считается брошенным, только если его запустил worfy (`entrypoint` нет или `'sdk-ts'`) и его
  родителя нет (`parentState` даёт `orphan`).
- Почему здесь: Ticket называет `previous()` и строку `ours`; этот PR код не меняет.
- Без него: `kill` шлёт SIGKILL Claude Code чужой программы на той же Session.
- Требование: [Что происходит](../issues/01-claude-code-из-terminal-не-считается-брошенным-процессом.md#что-происходит)
- Риски и пробелы test-ов: часть `state === 'orphan'` новым test-ом не охраняется: в обоих случаях test-а родителя
  нет.

## 3. Подмена списка процессов

Code: `test/contract/vendor-account-homes.test.ts:38-44` · key lines: 40, 43

```ts
// The process listing the check of a previous process reads (`ps`, or Win32_Process on Windows): a test sets its own,
// none runs the real one then; null keeps the module's own.
const listing = vi.hoisted(() => ({ text: null as string | null }))
vi.mock('../../src/main/agent/continuity', async (original) => {
  const real = await original<typeof import('../../src/main/agent/continuity')>()
  return { ...real, processListing: (...args: Parameters<typeof real.processListing>) => (listing.text === null ? real.processListing(...args) : Promise.resolve(listing.text)) }
})
```

- Что делает: заменяет в модуле `continuity` только `processListing`; пока `listing.text` равен `null`, зовётся
  настоящая функция.
- Почему здесь: Ticket предлагает `vi.mock` модуля `continuity` с подменой только `processListing`; остальные test-ы
  файла не задают `listing.text` и идут как раньше.
- Без него: test зависел бы от настоящего `ps`, где у процесса test-а родитель жив, и случая `orphan` не получить.
- Требование: [Что делаем](../issues/01-claude-code-из-terminal-не-считается-брошенным-процессом.md#что-делаем)
- Риски и пробелы test-ов: `parentState` остаётся настоящим, подменён только вход.

## 4. Test: чужой процесс и контрольный

Code: `test/contract/vendor-account-homes.test.ts:211-222` · key lines: 213, 215, 218

```ts
    // The process of the live record is listed with no parent (pid 1 on macOS and Linux): parentState gives `orphan`.
    listing.text =
      process.platform === 'win32' ? JSON.stringify([{ ProcessId: process.pid, ParentProcessId: 1, CreationDate: null }]) : `${process.pid} 1\n`
    try {
      expect(await restartCheckParts().previous(project, record)).toEqual({ pid: process.pid, orphan: false })
      // The same record written by worfy's own Agent SDK process: it is the one left behind.
      writeFileSync(entry, JSON.stringify({ ...recorded, entrypoint: 'sdk-ts' }))
      expect(await restartCheckParts().previous(project, record)).toEqual({ pid: process.pid, orphan: true })
    } finally {
      listing.text = null
      writeFileSync(entry, JSON.stringify({ ...recorded, entrypoint: 'cli' }))
    }
```

- Что делает: процесс живой записи Session (сам процесс test-а) стоит в списке с родителем pid 1; запись
  `entrypoint: 'cli'` даёт `orphan: false`, та же запись с `'sdk-ts'` — `orphan: true`. Затем всё возвращается как было.
- Почему здесь: Ticket называет этот файл: в нём уже есть живая запись `entrypoint: 'cli'` и зов `restartCheckParts()`.
- Без него: mutant «`ours` всегда `true`» не виден ни одному test-у.
- Требование: [Готово, когда](../issues/01-claude-code-из-terminal-не-считается-брошенным-процессом.md#готово-когда)
- Риски и пробелы test-ов: ветка Windows (JSON `Win32_Process`) на Mac не запускалась; её проверяет job Windows в CI.

## 5. Как проверено

- `node scripts/vitest-electron.mjs test/contract/vendor-account-homes.test.ts` — exit 0, 7 test-ов.
- С mutant-ом `const ours = true` — exit 1 (`orphan: true` вместо `false`). С mutant-ом `const ours = found.entrypoint === undefined` —
  exit 1 (контрольный случай: `orphan: false` вместо `true`). Mutant-ы сняты `git checkout`.
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Зачем в test-е второй случай с `entrypoint: 'sdk-ts'`?
   Ответ: без него `orphan: false` мог бы получиться и оттого, что родитель процесса жив; второй случай доказывает,
   что подменённый список даёт `orphan`.
   Строки: `test/contract/vendor-account-homes.test.ts:218`
2. Почему остальные test-ы файла не видят подмены списка процессов?
   Ответ: подмена отдаёт свой список, только пока `listing.text` не `null`, а test возвращает `null` в `finally`.
   Строки: `test/contract/vendor-account-homes.test.ts:43`

## 6. Что нашёл review и что осталось

> VERIFIED
>
> Ticket mutation-2026-12-13 01 (Claude Code started from a terminal is not taken for an orphaned worfy process). Test-only: no file under src/ changed, no existing test changed (only new `it` blocks, imports and mocks). The new test asserts behaviour, mocks nothing under test, adds no sleep or timing bound, builds paths with `join`. The «Итог» line numbers match the tests; every evidence SHA is an ancestor of the branch.
>
> Mutants (`node scripts/vitest-electron.mjs <the PR's test file>`, each undone with git checkout): `ours = true` → exit 1; reviewer's own `ours` without `'sdk-ts'` → exit 1; clean → exit 0 (7/7). The new `vi.mock` replaces only `processListing` and calls the real function when `listing.text === null`; the `entrypoint: 'cli'` record is restored in `finally`; the other 6 tests of the file stay green.
> pnpm install --frozen-lockfile exit 0.
>
> Review depth: medium — ticket mutation-2026-12-13 01 (one reviewer for six test-only PRs)
> Review tokens: 100449 for the six PRs together
>
> Rebased onto main after the epic docs PR merged: `git range-diff` shows both commits identical (`=`); reviewed head 094219f61, now 62e5a9ea0.
