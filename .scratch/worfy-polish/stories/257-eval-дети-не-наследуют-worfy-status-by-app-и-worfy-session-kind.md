# Code story — worfy-polish 257: Eval-дети не наследуют `WORFY_STATUS_BY_APP` и `WORFY_SESSION_KIND`

Kind: pr · Epic: worfy-polish · Ticket: 257 · PR: - · Language: ru

## 1. Что было не так

Платный eval, запущенный из Session worfy, отдавал своим детям переменные этой Session. С `WORFY_STATUS_BY_APP=1`
hook `stage-lines.mjs` молчит, и eval case `status-block` краснел только из-за места запуска.

- Требование: [Что происходит](../issues/257-eval-дети-не-наследуют-worfy-status-by-app-и-worfy-session-kind.md#что-происходит)

## 2. Список переменных, которые не доходят до eval-детей

Code: `scripts/eval-run-env.mjs:72-79` · key lines: 72, 73

```js
  'WORFY_STATUS_BY_APP',
  'WORFY_SESSION_KIND',
  'WORFY_EPIC',
  'WORFY_UNATTENDED',
  'WORFY_SCHEDULED_RUN',
  'WORFY_GUARD_DATA_DIR',
  'WORFY_GUARD_LOG',
  'WORFY_MCP_TOKEN',
```

- Что делает: `cleanEnv` убирает эти имена из окружения; остальные переменные остаются.
- Почему здесь: ticket называет `SESSION_VARIABLES` местом правки. Кроме двух названных там же переменных в списке
  ещё шесть, которые worfy даёт Session-ам: их читают hook-и after-compact и guard, а `WORFY_MCP_TOKEN` — token Session.
- Без него: case проверяет Session, из которой запущен eval, а отказы guard-а попадают в её журнал.
- Требование: [Что делаем](../issues/257-eval-дети-не-наследуют-worfy-status-by-app-и-worfy-session-kind.md#что-делаем)
- Риски и пробелы test-ов: настоящий eval не запускался; `TMPDIR`, `GH_TOKEN` и `GIT_*` по-прежнему наследуются.

## 3. Test замечает новую переменную

Code: `test/contract/eval-session-variables.test.ts:75-78` · key lines: 76

```ts
    const names = namesOfTheApp()
    expect(SESSION_VARIABLES.filter((name) => name.startsWith('WORFY_')).sort()).toEqual(names.filter((name) => !(name in NOT_OF_A_SESSION)))
    // Nothing stays in NOT_OF_A_SESSION after the code stopped naming it.
    expect(Object.keys(NOT_OF_A_SESSION).filter((name) => !names.includes(name))).toEqual([])
```

- Что делает: берёт все имена `WORFY_*`, которые может задать код `src/main` и `src/shared`, вычитает объяснённые
  «не для Session» и требует, чтобы остаток совпал со списком.
- Почему здесь: отдельный файл, потому что он читает весь `src/main`; ticket просит пройти все `WORFY_*` Session-а.
- Без него: следующая переменная Session-а снова дойдёт до eval-детей, и этого никто не увидит.
- Требование: [Что делаем](../issues/257-eval-дети-не-наследуют-worfy-status-by-app-и-worfy-session-kind.md#что-делаем)
- Риски и пробелы test-ов: имя, собранное на ходу, и переменную с другим префиксом он не находит.

## 4. Что сознательно не меняли

`MACHINE_VARIABLES` в `test/contract/codex-parity.test.ts`: у него другая задача, так говорит ticket.

## 5. Как проверено

- `node scripts/vitest-electron.mjs test/contract/eval-session-variables.test.ts` — exit 0.
- `node scripts/vitest-electron.mjs test/contract/harness-evals-outcome.test.ts -t "run environment both"` — exit 0.
- Каждая из восьми переменных, выкинутая из списка, — exit 1 в обоих файлах; новое имя в `src/main` — exit 1.
- `pnpm lint`, `pnpm typecheck` — exit 0. Gate fast не запускался: полный прогон — CI.

## Проверить себя

1. Почему test со списком имён не берёт их из `SESSION_VARIABLES`?
   - Ответ: тогда имя, выкинутое из списка, выпало бы и из test-а, и он остался бы зелёным.
   - Строки: `test/contract/harness-evals-outcome.test.ts:466-473`
2. Что делать, когда test-поиск покраснел на новой переменной Terminal-а?
   - Ответ: записать её в `NOT_OF_A_SESSION` с причиной; переменную Session-а — в `SESSION_VARIABLES`.
   - Строки: `test/contract/eval-session-variables.test.ts:17-32`
