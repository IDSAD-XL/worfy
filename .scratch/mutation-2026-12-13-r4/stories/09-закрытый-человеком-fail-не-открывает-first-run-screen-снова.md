# Code story — mutation-2026-12-13-r4 09: Закрытый человеком fail не открывает first-run screen снова

Kind: pr · Epic: mutation-2026-12-13-r4 · Ticket: 09 · PR: - · Language: ru

## 1. Что было не так

На старте handler `firstRunStartup` открывает first-run screen только из-за fail, которого не было, когда человек
закрыл screen: mark `first-run.json` хранит строки в fail (`failing`). Test-ы блока `the first-run screen at start`
писали mark только с `failing: []`, поэтому mutant «убрать `&& !mark.failing.includes(check.id)`» оставался зелёным, хотя
с ним screen открывается на каждом старте из-за fail, который человек уже видел и закрыл.

- Требование: [Что происходит](../issues/09-закрытый-человеком-fail-не-открывает-first-run-screen-снова.md#что-происходит)

## 2. Условие «новый fail», которое test держит

Code: `src/main/ipc/first-run.ts:404-404` · key lines: 404

```ts
    const fresh = local.checks.some((check) => opensAtStart(check) && !mark.failing.includes(check.id))
```

- Что делает: screen открывается, когда есть строка, которая открывает его на старте (`opensAtStart`: fail, не
  `opensFirstRun: false`, не строка Project-а), и которой нет в `mark.failing`.
- Почему здесь: Ticket называет эту строку (`:404`); причина правила «только новый fail» в ticket-е — человек уже видел
  и закрыл этот fail.
- Без него: строка не менялась, PR её только проверяет; без `!mark.failing.includes(check.id)` screen открывается на
  каждом старте, пока строка в fail.
- Требование: [Что происходит](../issues/09-закрытый-человеком-fail-не-открывает-first-run-screen-снова.md#что-происходит)
- Риски и пробелы test-ов: test берёт одну строку `harness`; случай, где в mark одна строка, а в fail две, отдельно
  не проверен.

## 3. Test: тот же fail с mark и без него

Code: `test/contract/first-run-checks.test.ts:1466-1478` · key lines: 1469, 1472, 1473, 1476, 1477

```ts
  it('a fail the user already saw and closed does not open the screen again; the same fail not in the mark does', async () => {
    const app = await handlers(() => 'fail')
    // The screen was closed with the Harness row in fail: the mark remembers it.
    writeFileSync(join(data, 'first-run.json'), `${JSON.stringify({ closedAt: new Date(0).toISOString(), failing: ['harness'] })}\n`)
    const seen = (await app.startup()) as { show: boolean; report: FirstRunReport }
    expect(checkOf(seen.report, 'harness')).toMatchObject({ status: 'fail' })
    expect(checkOf(seen.report, 'harness').opensFirstRun).not.toBe(false)
    expect(seen.show).toBe(false)

    // The same row, closed while nothing failed: the fail is new, and the screen opens.
    writeFileSync(join(data, 'first-run.json'), `${JSON.stringify({ closedAt: new Date(0).toISOString(), failing: [] })}\n`)
    expect(await app.startup()).toMatchObject({ show: true })
  })
```

- Что делает: строка `harness` в fail; mark с `failing: ['harness']` → `show: false`, тот же mark с `failing: []` →
  `show: true`. Проверка `opensFirstRun` не `false` показывает, что `show: false` дал именно mark, а не правило
  `opensAtStart`.
- Почему здесь: Ticket называет этот блок и helper `handlers`.
- Без него: mutant «убрать `!mark.failing.includes(check.id)`» и mutant «`readMark` теряет `failing`» остаются зелёными.
- Требование: [Готово, когда](../issues/09-закрытый-человеком-fail-не-открывает-first-run-screen-снова.md#готово-когда)
- Риски и пробелы test-ов: mark пишется в файл рукой, а не через `close()`; запись mark при закрытии проверяет прежний
  test того же блока.

## 4. Как проверено

- `node scripts/vitest-electron.mjs test/contract/first-run-checks.test.ts -t "the first-run screen at start"` — exit 0
  без mutant-а (8 test-ов).
- Mutant «убрать `&& !mark.failing.includes(check.id)`» (`first-run.ts:404`) — exit 1, красный только новый test.
- Mutant «`readMark` отдаёт `failing: []`» (`first-run.ts:286`) — exit 1, красный только новый test.
- Mutant «`&&` → `||`» (`first-run.ts:404`) — exit 1, красные новый test и четыре прежних.
- `node scripts/vitest-electron.mjs test/contract/first-run-checks.test.ts` — exit 0, 114 test-ов; `pnpm typecheck` —
  exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Зачем test проверяет, что у строки `harness` `opensFirstRun` не `false`?
   Ответ: иначе `show: false` мог бы дать фильтр `opensAtStart`, а не mark, и test не отличил бы mutant от верного кода.
   Строки: `test/contract/first-run-checks.test.ts:1472-1473`
2. Почему вторая половина test-а пишет mark с `failing: []`, а не удаляет его?
   Ответ: без mark handler отвечает `show: true` раньше, ещё до проверки строк; с пустым `failing` ответ решает именно
   условие «новый fail».
   Строки: `test/contract/first-run-checks.test.ts:1476-1477`
