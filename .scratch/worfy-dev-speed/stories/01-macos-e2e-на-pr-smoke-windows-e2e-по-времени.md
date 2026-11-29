# Code story — worfy-dev-speed 01: macOS e2e на PR — smoke и пути macOS; `windows-e2e` делится по времени

Kind: pr · Epic: worfy-dev-speed · Ticket: 01 · PR: - · Language: ru

## 1. Что было не так

`macos-e2e` — critical path в 81 % code run-ов PR: три shard-а по 21–23 min и очередь из 5 macOS runner-ов. За ним
стоял `windows-e2e`: Playwright `--shard` делил его по числу test-ов, и последний из 4 shard-ов кончался через
16–22 min после старта run-а.

- Требование: [Что сделать](../issues/01-macos-e2e-на-pr-smoke-windows-e2e-по-времени.md#что-сделать)

## 2. macOS на PR: smoke набор и spec-и путей macOS

Code: `scripts/ci-scope.mjs:719-735` · key lines: 727, 728, 729, 730, 731

```js
function macosE2e(code, darwin, specs, rules, quarantined, seconds) {
  const full = (why) => ({ files: [], shards: FULL_E2E.shards['macos-e2e'], note: `${why}, so macos-e2e runs every e2e spec file` })
  let smoke
  try {
    smoke = readSmokeSpecs(process.cwd())
  } catch (error) {
    return full(`the smoke list of ${SPEC_TABLE} cannot be read (${reason(error)})`)
  }
  const missing = smoke.find((spec) => !specs.includes(spec))
  if (missing !== undefined) return full(`the smoke list of ${SPEC_TABLE} names ${missing}, which does not exist`)
  const macosPaths = code.filter((path) => isMacosPath(path, darwin))
  const named = macosPaths.length === 1 ? `the macOS path ${macosPaths[0]}` : `the macOS paths ${macosPaths.join(' ')}`
  const asked = e2eSpecs(macosPaths, specs, rules, quarantined)
  if (asked.files === null) return full(`${named}: ${asked.why}`)
  const files = [...new Set([...smoke, ...asked.files])].sort()
  const what = asked.files.length === 0 ? 'and no spec file for a macOS path' : `and the spec files of ${named}`
  return { files, shards: e2eShards(files, specs, seconds, E2E_SHARDS['macos-e2e']), note: `macos-e2e runs the smoke list of ${SPEC_TABLE} ${what}: ${files.join(' ')}` }
```

- Что делает: берёт список `smoke` из `scripts/e2e-specs.table.json` и прибавляет spec-и, которые те же правила
  таблицы (`e2eSpecs`) дают путям macOS diff-а (`isMacosPath`). Путь macOS, который таблица не сужает, список smoke,
  который не читается или называет несуществующий spec, — все spec-и в трёх shard-ах.
- Почему здесь: Ticket называет `scripts/ci-scope.mjs` и правило «пути macOS» из worfy-throughput 61; правило «в
  сомнении — все spec-и» — то же, что у `e2eSpecs`.
- Без него: PR с кодом приложения просил бы три macOS shard-а, как раньше.
- Требование: [Что сделать, пункт 1](../issues/01-macos-e2e-на-pr-smoke-windows-e2e-по-времени.md#что-сделать)
- Риски и пробелы test-ов: spec, который на Windows пропущен целиком (9 файлов: `terminal-ai-*`, `finder-path`,
  `update-toolbar` и др.) и не входит в smoke, на PR не идёт нигде — только на push в `main`. Изменённый spec-файл,
  не путь macOS, на macOS PR тоже не идёт.

## 3. Windows — те же spec-и, свои времена

Code: `scripts/ci-scope.mjs:705-709` · key lines: 706, 708, 709

```js
  const windows =
    chosen.files === null
      ? { files: [], shards: FULL_E2E.shards['windows-e2e'], note: `${chosen.why}, so windows-e2e runs every e2e spec file` }
      : { files: chosen.files, shards: e2eShards(chosen.files, specs, seconds['windows-e2e'], E2E_SHARDS['windows-e2e']), note: `windows-e2e runs ${chosen.why}: ${chosen.files.join(' ')}` }
  const macos = macosE2e(code, darwin, specs, rules, quarantined, seconds['macos-e2e'])
```

- Что делает: `windows-e2e` получает те же spec-и, что выбирает diff (`e2e-files`), а число shard-ов считается по
  временам Windows, не macOS.
- Почему здесь: Ticket, пункт 3 — набор `windows-e2e` на PR не меняется; spec, «Ограничения» — полный набор
  `windows-e2e` на PR остаётся.
- Без него: Windows делился бы по временам macOS, которые расходятся с Windows (8 shard-ов по 331–427 s).
- Требование: [Что сделать, пункты 2 и 3](../issues/01-macos-e2e-на-pr-smoke-windows-e2e-по-времени.md#что-сделать)
- Риски и пробелы test-ов: времена Windows — из пяти push-run-ов `main`; новый spec получает медиану таблицы.

## 4. Колонка Windows в `test/e2e/timings.json`

Code: `scripts/e2e-shard.mjs:60-63` · key lines: 62, 63

```js
export function readTimings(root, system = 'macos') {
  const table = JSON.parse(readFileSync(join(root, TIMINGS), 'utf8'))
  if (system !== 'macos' && (!table?.[system] || typeof table[system] !== 'object')) throw new Error(`no "${system}" times`)
  const seconds = system === 'macos' ? table?.seconds : table[system].seconds
```

- Что делает: `readTimings(root, 'windows')` читает `windows.seconds`; без колонки — ошибка, а не времена macOS.
  `--system windows` в командной строке выбирает её.
- Почему здесь: Ticket, пункт 2 — «свои времена Windows (колонка или файл рядом)», если времена macOS делят Windows
  хуже чем на 20 %; разброс по временам macOS — 29 %, по временам Windows — 1 % (362–364 s).
- Без него: shard-ы Windows расходились бы на 29 %.
- Требование: [Что сделать, пункт 2](../issues/01-macos-e2e-на-pr-smoke-windows-e2e-по-времени.md#что-сделать)
- Риски и пробелы test-ов: 0 s у файлов, где на Windows пропущен каждый test; если такой test перестанет
  пропускаться, его время станет видно только после нового замера.

## 5. 8 shard-ов Windows

Code: `scripts/ci-scope.mjs:226-231` · key lines: 226, 231

```js
// stays. windows-e2e has 8: about 363 s of tests each by the Windows times (the longest 433 s in the
// five measured runs) and at most 137 s of setup, within the 10 min of worfy-dev-speed ticket 01; in
// 4 shards of Playwright's --shard the last one ended 16-22 min into the run. Its 8 jobs share the
// limit of 20 Linux and Windows jobs at a time with the 5 of windows and the 5 of lint-typecheck and
// linux-tests: 18 in one run.
export const E2E_SHARDS = { 'macos-e2e': 3, 'windows-e2e': 8 }
```

- Что делает: полный `windows-e2e` — 8 shard-ов. По таблице ~363 s test-ов на shard; в пяти замеренных run-ах самый
  долгий shard — 433 s, установка job-а — до 137 s: ≤ 570 s, ≤ 10 min.
- Почему здесь: Ticket, пункт 2 — число shard-ов в `E2E_SHARDS['windows-e2e']`, самый долгий ≤ 10 min.
- Без него: 4 shard-а по ~730 s test-ов — 12+ min на shard.
- Требование: [Готово, когда, пункт 3](../issues/01-macos-e2e-на-pr-smoke-windows-e2e-по-времени.md#готово-когда)
- Риски и пробелы test-ов: 18 Linux и Windows job-ов одного run-а из общего предела 20; два run-а PR сразу ждут
  runner-ов. Медиана после merge — Ticket 10.

## 6. `windows-e2e` в ci.yml: файлы — из `scripts/e2e-shard.mjs`, без `--shard`

Code: `.github/workflows/ci.yml:588-594` · key lines: 594

```yaml
      - name: Pick the spec files of this shard
        id: shard
        shell: pwsh
        env:
          SHARD: ${{ matrix.shard }}
          E2E_FILES: ${{ needs.changes.outputs.e2e-files }}
        run: $e2e = @(-split $env:E2E_FILES | Where-Object { $_ }); node scripts/e2e-shard.mjs --system windows $env:SHARD @e2e
```

- Что делает: шаг под PowerShell выбирает файлы shard-а по временам Windows и отдаёт их следующему шагу (`files`);
  шаг e2e гоняет `pnpm test:e2e @files` без `--shard`.
- Почему здесь: под PowerShell, как и шаг e2e: Git Bash включил бы привилегии backup и restore (комментарий шага).
  Splat `@e2e` в `node.exe` даёт каждому имени свой аргумент.
- Без него: Playwright делил бы по числу test-ов.
- Требование: [Готово, когда, пункт 2](../issues/01-macos-e2e-на-pr-smoke-windows-e2e-по-времени.md#готово-когда)
- Риски и пробелы test-ов: test-ы PowerShell в `test/contract/ci-workflow.test.ts` локально пропущены (нет `pwsh` на
  Mac); идут на Linux runner-е.

## 7. Как проверено

Test-ы написаны до кода: 24 test-а в трёх файлах были красными (exit 1), после кода — exit 0
(`pnpm test test/unit/e2e-shard.test.ts test/contract/ci-scope-e2e.test.ts test/contract/ci-workflow.test.ts`: 389
passed, 5 skipped — PowerShell). `pnpm lint`, `pnpm typecheck` — exit 0. Времена Windows — из логов 20 job-ов
`windows-e2e` пяти push-run-ов `main`; замер в CI этого PR — после его run-а.

## Проверить себя

1. Почему PR, который правит `package.json`, гоняет на macOS все spec-и, а PR с `playwright.config.ts` — только smoke?
   Ответ: `package.json` — путь macOS (зависимости), и таблица его не сужает, так что `macosE2e` даёт все spec-и;
   `playwright.config.ts` — не путь macOS, ему достаётся только smoke (а на Windows — все spec-и).
   Строки: `scripts/ci-scope.mjs:729-732`
2. Почему у Windows своя колонка времён, а не времена macOS?
   Ответ: по временам macOS 8 shard-ов Windows расходятся на 29 % (331–427 s), больше порога 20 % Ticket-а; по своим — 1 %.
   Строки: `scripts/e2e-shard.mjs:60-63`
3. Где кончается изменение: меняется ли набор spec-ов `windows-e2e` на PR?
   Ответ: нет — `e2e-files` по-прежнему из `e2eSpecs` diff-а; меняются только деление и число shard-ов.
   Строки: `scripts/ci-scope.mjs:705-709`
