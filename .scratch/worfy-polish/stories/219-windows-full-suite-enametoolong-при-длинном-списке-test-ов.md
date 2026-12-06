# Code story — worfy-polish 219: CI Windows: `spawn ENAMETOOLONG`, когда список затронутых test-ов почти весь набор

Kind: pr · Epic: worfy-polish · Ticket: 219 · PR: - · Language: ru

## 1. Что было не так

`scripts/affected-tests.mjs` выбирает test-файлы, которые затрагивает PR, и CI отдаёт их `scripts/vitest-electron.mjs`
через переменную `WORFY_TEST_FILES`. Скрипт клал каждый файл в командную строку процесса vitest. PR #2729 затронул
широко импортируемые модули, список вырос до 879 файлов и 33 075 символов, а Windows не запускает процесс с командной
строкой длиннее 32 767 символов: все три шарда `windows (n/3) / full-suite` упали на spawn до первого test-а.

- Требование: [Что происходит](../issues/219-windows-full-suite-enametoolong-при-длинном-списке-test-ов.md#что-происходит)

## 2. Список длиннее 16 000 символов заменяется всем набором

Code: `scripts/vitest-electron.mjs:51-59` · key lines: 51, 53, 54, 59

```js
const LIST_LIMIT = 16_000
const listed = (process.env.WORFY_TEST_FILES ?? '').split(/\s+/).filter(Boolean)
const listLength = listed.join(' ').length
if (listLength > LIST_LIMIT) {
  process.stderr.write(
    `vitest-electron: WORFY_TEST_FILES names ${listed.length} files in ${listLength} characters, more than the ${LIST_LIMIT} ` +
      'the command line of Windows safely takes: the whole suite runs instead\n',
  )
} else if (listed.length > 0) args.push('--passWithNoTests', ...listed)
```

- Что делает: меряет список так, как он ляжет в командную строку (имена через один пробел). Длиннее 16 000 символов —
  пишет одну строку в stderr и не добавляет к аргументам ничего: vitest получает то же, что без списка, то есть весь
  набор, который `--shard` делит и `WORFY_TEST_EXCLUDE` сужает как обычно. Короче — как раньше, `--passWithNoTests` и
  файлы.
- Почему здесь: Ticket называет этот файл местом, где строится argv процесса vitest, и предлагает вариант «список
  длиннее безопасного предела — весь набор». Предел 16 000 оставляет путям electron и vitest и остальным аргументам
  половину из 32 767; весь набор сегодня — 42 493 символа.
- Без него: любой PR, затронувший больше примерно 32 000 символов имён test-файлов, падает на Windows до запуска
  test-ов, и `ci-ok` красный без единого упавшего test-а.
- Требование: [Что строить](../issues/219-windows-full-suite-enametoolong-при-длинном-списке-test-ов.md#что-строить)
- Риски и пробелы test-ов: предел один на всех системах, поэтому на Linux длинный список тоже гоняет весь набор —
  больше работы, но ничего не теряется. Если рядом с длинным списком передать фильтр файлов аргументом, весь набор
  сузится до этого фильтра; CI так не вызывает, это записано в комментарии. Сам spawn на Windows здесь не запускается:
  это проверит job Windows.

## 3. Test-ы меряют командную строку поддельного vitest

Code: `test/contract/vitest-electron.test.ts:147-156` · key lines: 148, 150, 152, 153, 154

```ts
  it('a list of the whole suite does not reach the command line: the whole suite runs, and stderr says why', () => {
    const files = wholeSuite()
    expect(files.join(' ').length).toBeGreaterThan(LIST_LIMIT)
    const result = runStandInWith({ WORFY_TEST_FILES: files.join(' ') }, 'summary', '--shard=1/3')
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0)
    expect(result.stdout).toContain('ARGS ["run","--shard=1/3"]')
    expect(commandLine(result.stdout)).toBeLessThan(WINDOWS_COMMAND_LINE)
    expect(result.stderr).toContain(`WORFY_TEST_FILES names ${files.length} files in ${files.join(' ').length} characters`)
    expect(result.stdout).toContain('LIST null')
  })
```

- Что делает: берёт имена всех test-файлов `test/unit` и `test/contract` этого репозитория, отдаёт их копии скрипта с
  поддельным vitest и проверяет, что тот получил только `run --shard=1/3`, а длина его командной строки (строка
  `CMDLEN`, которую печатает подделка) меньше 32 767. Соседние test-ы делают то же для синтетического списка на 40 099
  символов и для границы: ровно 16 000 символов проходят списком, 16 001 — уже весь набор.
- Почему здесь: Ticket требует test, красный до правки, на список всего набора и на синтетический в 40 000 символов,
  и называет этот файл.
- Без него: предел можно поднять выше длины, которую Windows примет, и ни один test на Mac или Linux этого не заметит.
- Требование: [Готово, когда](../issues/219-windows-full-suite-enametoolong-при-длинном-списке-test-ов.md#готово-когда)
- Риски и пробелы test-ов: `CMDLEN` считает аргументы через пробел, без кавычек, которые Windows добавила бы пути с
  пробелом; у путей CI пробелов нет, а запас до 32 767 большой.

## 4. Что сознательно не меняли

`scripts/affected-tests.mjs` отвечает как раньше — меняется только его комментарий: PR без затронутых test-ов по-прежнему
получает `run=none` и не запускает ничего, а длинный список по-прежнему пишется в `files`. Workflow-файлы CI и
`vitest.config.ts` не тронуты.

## 5. Как проверено

- `node scripts/vitest-electron.mjs test/contract/vitest-electron.test.ts` — до правки exit 1 (3 упавших из 34), после —
  exit 0 (34 зелёных).
- Те же test-ы плюс `test/unit/affected-tests.test.ts` и все test-файлы, которые упоминают оба скрипта (15 файлов) —
  exit 0.
- Mutant-ы, все красные: `>=` вместо `>`, предел 40 100, список добавляется и после строки в stderr, предел по числу
  файлов вместо символов.
- `pnpm typecheck`, `pnpm lint` — exit 0.

## Проверить себя

1. Почему замена длинного списка всем набором не может пропустить test, который выбрал бы список?
   - Ответ: весь набор — надмножество списка; `--shard` делит его между шардами так же, как делил бы список, и каждый
     файл набора идёт ровно в один шард, а `WORFY_TEST_EXCLUDE` по-прежнему убирает только файлы своих job-ов.
   - Строки: `scripts/vitest-electron.mjs:54-59`
2. Почему переменная окружения с 42 000 символов не мешает, а такая же командная строка мешает?
   - Ответ: предел 32 767 символов Windows ставит командной строке нового процесса; список в переменной дошёл до скрипта
     (CI run 47618127555 упал только на spawn), а скрипт больше не переносит длинный список в аргументы.
   - Строки: `scripts/vitest-electron.mjs:51-59`
