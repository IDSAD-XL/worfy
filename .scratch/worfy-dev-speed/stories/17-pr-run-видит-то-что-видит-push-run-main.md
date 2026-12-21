# Code story — worfy-dev-speed 17: PR run видит то, что видит push run `main`

Kind: pr · Epic: worfy-dev-speed · Ticket: 17 · PR: - · Language: ru

## 1. Что было не так

Аудит 25 красных push run-ов `main` (2026-11-18 … 12-12) нашёл 10 детерминированных поломок, которых PR run не видел, трёх
видов: Node 24.23.0 пришёл с образом runner-а, а не PR-ом; e2e spec с проверкой «на одной строке» шёл на PR только на
Windows, где шрифт уже; изменённый contract test с гонкой прошёл один раз на Linux и Windows и висел в push run-е на всех
системах.

- Требование: [Что сделать](../issues/17-pr-run-видит-то-что-видит-push-run-main.md#что-сделать)

## 2. Одна точная версия Node из `.nvmrc`

Code: `.github/workflows/ci.yml:251-254` · key lines: 253

```yaml
      - uses: actions/setup-node@v7
        with:
          node-version-file: .nvmrc
          cache: pnpm
```

- Что делает: шаг `setup-node` ставит версию из `.nvmrc` (`24.24.0`), а не «последнюю 24 образа». Так же — все 11 шагов в
  `ci.yml` и `windows-tests.yml`.
- Почему здесь: Ticket, п. 1; файлы названы в «Где в коде». Версия 24.24.0 — та, на которой зелёный весь набор push run-а
  50430518276 (лог «Setup Node» на Linux, macOS и Windows).
- Без него: новая patch-версия Node приходит с образом runner-а в середине дня, и `main` краснеет без PR.
- Требование: [Что сделать, п. 1](../issues/17-pr-run-видит-то-что-видит-push-run-main.md#что-сделать)
- Риски и пробелы test-ов: contract test сверяет текст шагов, не лог GitHub. Новую версию никто не принесёт сам:
  Dependabot `.nvmrc` не обновляет, обновление — ручной PR.

## 3. Spec-и раскладки идут на macOS, когда их гонит Windows

Code: `scripts/ci-scope.mjs:957-962` · key lines: 957, 962

```js
  const layout = lists.layout.filter((spec) => windows.includes(spec))
  const macosPaths = code.filter((path) => isMacosPath(path, darwin))
  const named = macosPaths.length === 1 ? `the macOS path ${macosPaths[0]}` : `the macOS paths ${macosPaths.join(' ')}`
  const asked = e2eSpecs(macosPaths, specs, rules, quarantined)
  if (asked.files === null) return full(`${named}: ${asked.why}`)
  const files = [...new Set([...smoke, ...besides, ...layout, ...asked.files])].sort()
```

- Что делает: из списка `layout` таблицы `scripts/e2e-specs.table.json` (12 spec-ов, чьи test-ы меряют текст на шрифте
  системы) берёт те, что PR выбрал для `windows-e2e`, и кладёт их в `macos-e2e-files` рядом со smoke-списком. Список, который
  не читается или называет несуществующий spec, — `macos-e2e` гоняет всё.
- Почему здесь: Ticket, п. 2 — «такой spec, выбранный PR-ом для `windows-e2e`, идёт и в `macos-e2e`»; `macosE2e` уже
  собирает список macOS.
- Без него: `product-session.spec.ts` на PR #2615 прошёл только на Windows и красил каждый macOS push run.
- Требование: [Что сделать, п. 2](../issues/17-pr-run-видит-то-что-видит-push-run-main.md#что-сделать)
- Риски и пробелы test-ов: список составлен чтением test-ов; новый test «на одной строке» в spec-е вне списка его не
  получит. Цена — +367 s macOS e2e у 76 % PR с кодом (таблица в «Итог»); как она уходит из critical path — шаг 4.

## 4. Больше 7 min test-ов — 2 shard-а `macos-e2e`

Code: `scripts/ci-scope.mjs:407-411` · key lines: 409, 410

```js
export function macosPullRequestShards(files, specs, seconds) {
  const shards = e2eShards(files, specs, seconds, E2E_SHARDS['macos-e2e'])
  if (shards.length > 1 || files.length < 2) return shards
  return specSeconds(files, seconds) > MACOS_E2E_PULL_REQUEST_SPLIT_SECONDS ? shardList(2) : shards
}
```

- Что делает: когда test-ы spec-ов, выбранных для `macos-e2e` PR, идут дольше 420 s по macOS времени
  `test/e2e/timings.json`, PR получает 2 shard-а вместо одного; `scripts/e2e-shard.mjs` делит тот же список по той же
  таблице. Случай #2615 — 28 spec-ов, 604 s → 303.9 s и 300.4 s, ≈ 7.3 min каждый с установкой против ≈ 12 min в одном.
- Почему здесь: решение владельца 2026-12-21, вариант (в) из «Итог» Ticket-а; `macosE2e` уже считает shard-ы через
  `e2eShards`, у которого доля от полного прогона (3 shard-а по ≈ 1130 s) даёт 1 shard почти любому PR.
- Без него: spec-и `layout` удлиняют `macos-e2e (1/1)` до ≈ 12 min, и медиана code run-а PR выходит за цель 15 min.
- Требование: [Итог, п. 4](../issues/17-pr-run-видит-то-что-видит-push-run-main.md#итог)
- Риски и пробелы test-ов: оценка — по таблице времени, не по живому run-у; spec без времени считается самым долгим, так
  что порог скорее делит лишний раз, чем не делит. Ожидание второго macOS runner-а test не меряет.

## 5. Изменённый test-файл — и в `macos-tests`

Code: `scripts/ci-scope.mjs:746-773` · key lines: 748, 761, 769, 770, 773

```js
  const changed = changedTestFiles(code)
  const shell = code.filter((path) => HARNESS_SCRIPTS_FILE.test(path))
  if (shell.length > 0) notes.push(`${shell.join(' ')}: Harness shell tests, which run in their own steps on Linux and Windows, not in macos-tests and not again`)
  if (darwin === null || darwin.length === 0) {
    // A test file the script cannot read or name plainly: when in doubt, the whole suite.
    notes.push('the macOS-only test files could not be listed, so macos-tests runs every file')
    return { expect, files: [], changed: changed ?? [], e2e, notes }
  }
  if (changed === null) {
    // A name the shell would split: macos-tests hands the list to pnpm test unquoted.
    notes.push('a test file the pull request changes has a name the shell would split, so macos-tests runs every file')
    return { expect, files: [], changed: [], e2e, notes }
  }
  // The job macos-tests of ci.yml changed: ci.yml stays in `code` only when it packages the app.
  const asked = ci?.macosTests ? CI_WORKFLOW : code.find((path) => isMacosPath(path, darwin))
  const own = changed.filter((file) => !darwin.includes(file))
  const also = own.length === 0 ? '' : ` and the ${own.length} test files the pull request changes`
  if (asked === undefined) {
    if (own.length === 0) {
      expect['macos-tests'] = false
      notes.push('no macOS path, so no macos-tests')
      return { expect, files: [], changed, e2e, notes }
    }
    notes.push(`no macOS path, so macos-tests runs only the ${own.length} test files the pull request changes`)
    return { expect, files: own, changed, e2e, notes }
  }
  notes.push(`${asked} is a macOS path, so macos-tests runs the ${darwin.length} macOS-only test files${also}`)
  return { expect, files: [...darwin, ...own], changed, e2e, notes }
```

- Что делает: unit- и contract test-файлы, которые PR добавляет или меняет и которые есть в HEAD, идут в
  `macos-tests-files`: без macOS пути — они одни, с ним — после macOS-only файлов, каждый один раз. Файлы shell
  test-ов Harness (`harness-scripts-<n>.test.ts`) сюда не идут, note говорит, где они идут.
- Почему здесь: Ticket, п. 3 (а) называет выход `macos-tests-files` `ci-scope.mjs`.
- Без него: изменённый test проверялся до merge только на Linux и Windows, а push run гоняет его и на macOS.
- Требование: [Что сделать, п. 3](../issues/17-pr-run-видит-то-что-видит-push-run-main.md#что-сделать)
- Риски и пробелы test-ов: новый job `macos-tests (1/1)` у 68 % PR с кодом занимает macOS runner на 2–3 min (оценка
  установки, не замер). Изменённый shell test Harness на macOS до merge не идёт: такой файл один в списке оставлял
  vitest без файлов (`WORFY_TEST_EXCLUDE`) и валил job, а весь набор shell test-ов в одной части 1/1 — минуты.

## 6. Какие test-ы повторять: те, что тронул diff

Code: `scripts/ci-scope.mjs:815-840` · key lines: 826, 829, 831, 832, 837, 838

```js
export function changedTestNames(text, changed) {
  const lines = text.split(/\r?\n/)
  const indent = (line) => line.length - line.trimStart().length
  const names = new Set()
  for (const [at, line] of lines.entries()) {
    const test = TEST_TITLE.exec(line)
    if (test === null) continue
    const depth = test[1].length
    let start = at
    // `])('title'`: the test starts at the `it.each([` above it, as deep as this line.
    if (!TEST_OPENING.test(line)) {
      start = lines.findLastIndex((above, row) => row < at && indent(above) === depth && above.trim() !== '' && TEST_OPENING.test(above))
      if (start < 0) continue
    }
    let end = lines.findIndex((below, row) => row > at && below.trim() !== '' && indent(below) <= depth)
    if (end < 0) end = lines.length - 1
    // The line that closes the call stands as deep as the test; a shallower one closes its describe.
    else if (indent(lines[end]) < depth || !/^[})]/.test(lines[end].trimStart())) end -= 1
    if (!changed.some((number) => number - 1 >= start && number - 1 <= end)) continue
    const title = (test[2] ?? test[3] ?? test[4]).replace(/\\(.)/g, '$1')
    // A title of holes alone (`'%s'` of an it.each) becomes `.*`, which matches every test of every
    // file the step runs: it would repeat them all. It names no test, like a title on the next line.
    if (title.replace(TITLE_HOLE, '').trim() === '') continue
    names.add(title.split(TITLE_HOLE).map(escapeTitle).join('.*'))
  }
  return [...names]
```

- Что делает: по строкам diff находит test-ы, внутри которых они лежат (от `it(` или `it.each([` до `})` той же глубины), и
  отдаёт их названия как шаблон для `vitest -t`: `%s`, `$name`, `${…}` — любой текст, остальное экранировано.
- Почему здесь: Ticket, п. 3 (б) оставляет «сколько раз и в каком job-е» на implementer-а по цене в минутах; весь файл
  `harness-install.test.ts` десять раз — около 23 min на Linux, его новые test-ы десять раз — секунды.
- Без него: пришлось бы повторять файлы целиком (минуты на PR) или повторять реже, и гонка #2317 проходила бы.
- Требование: [Что сделать, п. 3](../issues/17-pr-run-видит-то-что-видит-push-run-main.md#что-сделать)
- Риски и пробелы test-ов: правка helper-а, hook-а или import-а не повторяет ни одного test-а (комментарий `shortcut:`);
  название, собранное из выражения (`it(name, …)`) или стоящее на строке после `it(`, не распознаётся — такой файл
  называет note «the changed lines of … name no test» и в `changed-tests` не идёт.
  Название из одних подстановок (`'%s'` у `it.each`) тоже не берётся: шаблон `.*` совпал бы с каждым test-ом каждого файла
  шага — так CI run 50716414944 повторил все test-ы изменённых файлов, и test с symlink-ом упал на повторе.

## 7. Повтор в `linux-tests`

Code: `.github/workflows/ci.yml:394-403` · key lines: 395, 402, 403

```yaml
      - name: Run the changed tests again, one shard
        if: needs.changes.outputs.changed-test-names != ''
        env:
          SHARD: ${{ matrix.shard }}
          WORFY_TEST_FILES: ${{ needs.changes.outputs.changed-tests }}
          WORFY_TEST_EXCLUDE: test/contract/harness-scripts-1.test.ts test/contract/harness-scripts-2.test.ts test/contract/harness-scripts-3.test.ts test/contract/harness-scripts-4.test.ts
          NAMES: ${{ needs.changes.outputs.changed-test-names }}
        run: |
          pnpm test "--shard=$SHARD" --repeats 9 -t "$NAMES" --reporter=default --reporter=github-actions --reporter=json "--outputFile.json=$RUNNER_TEMP/repeated.json"
          node scripts/ci-scope.mjs --repeated "$RUNNER_TEMP/repeated.json" "$NAMES"
```

- Что делает: каждый shard `linux-tests` гонит свою часть изменённых файлов, только тронутые test-ы, по 10 раз, и
  пишет JSON report vitest; вторая строка валит шаг, когда `-t` не нашёл ни одного test-а в файле из этого report-а.
- Почему здесь: Linux — самый дешёвый runner и не critical path (`linux-tests` ≈ 4–5 min против ≈ 14.5 min Windows).
- Без него: test с гонкой зелёный в одном прогоне PR и красный в push run-е.
- Требование: [Что сделать, п. 3](../issues/17-pr-run-видит-то-что-видит-push-run-main.md#что-сделать)
- Риски и пробелы test-ов: повтор на Mac сделал старый test #2317 красным (6 timeout-ов из 10), на Linux runner-е не
  проверен; Harness shell test-ы не повторяются. Reporter-ы из командной строки заменяют reporter-ы `vitest.config.ts`
  только в этом шаге: timings первого шага остаются, строки FLAKY повтора не печатаются.

## 8. Проверка, что `-t` что-то нашёл

Code: `scripts/ci-scope.mjs:882-887` · key lines: 885

```js
export function unmatchedFiles(report, pattern) {
  const matches = new RegExp(pattern)
  return (report.testResults ?? [])
    .filter((file) => !(file.assertionResults ?? []).some((test) => matches.test([...(test.ancestorTitles ?? []), test.title].join(' > '))))
    .map((file) => file.name)
}
```

- Что делает: по JSON report-у vitest находит файлы, ни один test которых не подходит под `-t`; названия describe-ов и
  test-а соединены через ` > `, как их сравнивает vitest. Test, который `-t` нашёл, а `skipIf` пропустил, считается найденным.
- Почему здесь: название читается из исходника построчно; прочитанное неверно не находит test, vitest пропускает весь
  файл и выходит с 0 — шаг был бы зелёным без единого повтора (review PR, находка 3).
- Без него: неверное название тихо отключает повтор.
- Требование: [Что сделать, п. 3](../issues/17-pr-run-видит-то-что-видит-push-run-main.md#что-сделать)
- Риски и пробелы test-ов: проверка по файлу, не по названию — если из файла прочитаны два названия и одно верное,
  второе может не повториться незамеченным.

## 9. Что сознательно не меняли

- Расписанный job, который открывает PR с новой Node: PR от `GITHUB_TOKEN` не запускает CI, нужен секрет.
- Список spec-ов `macos-e2e`: все spec-и `layout`, без сужения до `src/renderer/` (вариант (б) отклонён владельцем).

## 10. Как проверено

- `node scripts/vitest-electron.mjs test/contract/ci-workflow.test.ts test/contract/ci-scope-e2e.test.ts`: на исходниках
  `origin/main` (новые test-ы) exit 1, 40 failed; после правки exit 0, 457 passed.
- 17 мутантов (`ci-scope.mjs`, `ci.yml`, `windows-tests.yml`) — все убиты; после review ещё 13 — все убиты.
- Шаг повтора локально с настоящим vitest: верные названия — exit 0, одно неверное — exit 1 с именем файла.
- Старый test #2317 командой шага на дереве 6e602a77f — exit 1 (6 из 10 timeout-ов).
- Mutant «порог всегда даёт 1 shard» в `macosPullRequestShards` — красные 2 test-а `ci-scope-e2e.test.ts`.
- `pnpm lint`, `pnpm typecheck`, `node scripts/check-personal.mjs`, `evidence-check --changed` — exit 0.

## Проверить себя

1. Почему в `linux-tests` повторяются только тронутые test-ы, а не изменённый файл целиком?
   - Ответ: файл целиком ×10 стоит минуты (`harness-install.test.ts` — 136 s за прогон), а гонку несёт новый или изменённый
     test; `-t` с их названиями повторяет только их.
   - Строки: `.github/workflows/ci.yml:394`
2. Когда spec из списка `layout` не попадает в `macos-e2e`?
   - Ответ: когда PR не гонит его и в `windows-e2e`: список фильтруется по spec-ам Windows.
   - Строки: `scripts/ci-scope.mjs:957`
3. Почему `})` на меньшей глубине, чем `it(`, не считается концом test-а?
   - Ответ: это конец `describe`; иначе однострочный test перед ним «владел» бы этой строкой.
   - Строки: `scripts/ci-scope.mjs:820`
