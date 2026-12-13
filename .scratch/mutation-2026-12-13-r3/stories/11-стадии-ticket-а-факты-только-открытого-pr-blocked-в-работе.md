# Code story — mutation-2026-12-13-r3 11: Стадии Ticket-а: headSha и marks только открытого PR; blocked Ticket остаётся в работе

Kind: pr · Epic: mutation-2026-12-13-r3 · Ticket: 11 · PR: - · Language: ru

## 1. Что было не так

Pipeline board считает Stage каждого Ticket-а в `src/main/workflow/stages.ts`. Head SHA и marks Ticket-а берутся у
открытого PR его ветки (`open`), а репозитории читаются только для Ticket-ов в работе (`inWork`: `work` или
`blocked`). Два mutant-а выживали: M10 — `open` равен любому PR ветки, и Ticket получает marks старого PR; M11 —
`inWork` без `'blocked'`, и Ticket, который ждёт владельца, теряет PR и checks. Код верен и сейчас: PR добавляет
только test-ы.

- Требование: [Что происходит](../issues/11-стадии-ticket-а-факты-только-открытого-pr-blocked-в-работе.md#что-происходит)

## 2. Test 1: закрытый PR не даёт Ticket-у marks старого head-а

Code: `test/contract/workflow-stages.test.ts:604-613` · key lines: 605, 608, 613

```ts
    // The closed PR was reviewed on its own head; the branch has a new commit since.
    const closed = { ...tracked(4, 'demo/04'), state: 'CLOSED', headSha: OLD, checks: green, markStatuses: reviewed } as unknown as TrackedPull
    const gitCalls: string[][] = []
    const plain = stubGit(() => 1, gitCalls)
    const git: NonNullable<StageSources['git']> = async (cwd, args) => (args[0] === 'for-each-ref' ? { code: 0, stdout: `demo/04\t${NEW}\n` } : plain(cwd, args))
    const asked: [string, string[]][] = []
    const snapshot = await readerOver(markedProfile, () => [closed], asked, () => 1, gitCalls, git).read(root, modelOf(root, [claimed(4, null)]))
    expect(asked).toEqual([[root, ['demo/04']]])
    // No open PR and no mark on the new head: the Ticket is still being implemented.
    expect(ticket(snapshot, 4)).toMatchObject({ stage: 'implementing', passed: ['queued'], rework: false })
```

- Что делает: Ticket в работе, у его ветки закрытый PR с review-mark-ом `success` на старом head-е, а ветка ушла на
  новый коммит (stub git отдаёт его в `for-each-ref`). Ожидается Implementing: открытого PR нет, на новом head-е нет
  marks.
- Почему здесь: Ticket называет этот файл и helper `tracked`; test стоит в том же describe и берёт его stub-ы.
- Без него: `open`, равный любому PR (M10), даёт Ticket-у head и review-mark закрытого PR, Ticket проходит
  Implementing и встаёт на CI, а test-ы файла остаются зелёными.
- Требование: [Готово, когда, п. 1](../issues/11-стадии-ticket-а-факты-только-открытого-pr-blocked-в-работе.md#готово-когда)
- Риски и пробелы test-ов: Ticket просит `MERGED` PR, test берёт `CLOSED`. У влитого PR все Stage-и до merge
  засчитаны и без marks (`stageOfOne` в `src/shared/workflow/pipeline.ts`), так что M10 там ничего видимого не
  меняет; почему так — в «Итог» Ticket-а. Поля `headSha` и `marks` snapshot не отдаёт, test судит по Stage.

## 3. Test 2: blocked Ticket с открытым PR читается в своём репозитории

Code: `test/contract/workflow-stages.test.ts:618-624` · key lines: 619, 622, 624

```ts
    const open = { ...tracked(5, 'demo/05'), checks: green, markStatuses: reviewed } as unknown as TrackedPull
    const blocked: Ticket = { ...claimed(5, null), statusRaw: 'blocked 2026-10-17T15:00Z', state: 'blocked', blockedReason: 'waits for the owner', waits: 'owner' }
    const asked: [string, string[]][] = []
    const snapshot = await readerOver(markedProfile, () => [open], asked).read(root, modelOf(root, [blocked]))
    expect(asked).toEqual([[root, ['demo/05']]])
    // The open PR passes Implementing and CI, the review mark on its head passes Agent review.
    expect(ticket(snapshot, 5)).toMatchObject({ stage: 'check/windows', passed: ['queued', 'implementing', 'ci', 'agent-review'], blocked: { reason: 'waits for the owner' }, waits: 'owner' })
```

- Что делает: Ticket со статусом `blocked` (ждёт владельца) и открытый PR его ветки с зелёным CI и review-mark-ом на
  head-е. Ожидается, что PR его ветки спрошен и Ticket стоит на `check/windows` с флагом blocked.
- Почему здесь: Ticket называет этот файл; Pipeline с `check/windows` взят как в профиле проекта.
- Без него: `inWork` без `'blocked'` (M11) не читает репозиторий для такого Ticket-а: PR не спрошен, Ticket стоит на
  Implementing, и на доске не видно, что его PR готов.
- Требование: [Готово, когда, п. 1](../issues/11-стадии-ticket-а-факты-только-открытого-pr-blocked-в-работе.md#готово-когда)
- Риски и пробелы test-ов: blocked Ticket в Project-е над несколькими репозиториями и в Silent mode test не берёт;
  они идут через тот же `inWork`.

## 4. Как проверено

- Без mutant-ов `node scripts/vitest-electron.mjs test/contract/workflow-stages.test.ts` — exit 0, 37 test-ов.
- Mutant M10 (`open = pull`, `src/main/workflow/stages.ts:234`) — exit 1, красный test 1 (Stage `ci` вместо
  `implementing`).
- Mutant M11 (`inWork` только `'work'`, `src/main/workflow/stages.ts:95`) — exit 1, красный test 2 (`asked` пуст).
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Почему test 1 берёт закрытый PR, а не влитый?
   Ответ: у влитого PR Stage-и до merge засчитаны без marks, и M10 не меняет Stage; закрытый PR Stage не учитывает, и
   Stage зависит только от head-а и marks.
   Строки: `test/contract/workflow-stages.test.ts:605`
2. Что именно с M11 делает test 2 красным раньше проверки Stage?
   Ответ: PR ветки `demo/05` не спрашивается вовсе, `asked` пуст.
   Строки: `test/contract/workflow-stages.test.ts:622`
