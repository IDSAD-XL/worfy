# Code story — worfy-dev-speed 17: PR run видит то, что видит push run `main`

Kind: pr · Epic: worfy-dev-speed · Ticket: 17 · PR: - · Language: ru

## 1. Что было не так

Аудит 25 красных push run-ов `main` (2026-11-18 … 12-12) нашёл 10 детерминированных поломок, которых PR run не видел, трёх
видов: Node 24.23.0 пришёл с образом runner-а, а не PR-ом; e2e spec с проверкой «на одной строке» шёл на PR только на
Windows, где шрифт уже; изменённый contract test с гонкой прошёл один раз на Linux и Windows и висел в push run-е на всех
системах.

- Требование: [Что сделать](../issues/17-pr-run-видит-то-что-видит-push-run-main.md#что-сделать)

## 2. Одна точная версия Node из `.nvmrc`

Code: `.github/workflows/ci.yml:241-244` · key lines: 243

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

Code: `scripts/ci-scope.mjs:895-900` · key lines: 895, 900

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
  получит. Цена — +367 s macOS e2e у 76 % PR с кодом (таблица в «Итог»), это вопрос владельцу.

## 4. Изменённый test-файл — и в `macos-tests`

Code: `scripts/ci-scope.mjs:715-740` · key lines: 728, 736, 737, 740

```js
  const changed = changedTestFiles(code)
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
  `macos-tests-files`: без macOS пути — они одни, с ним — после macOS-only файлов, каждый один раз.
- Почему здесь: Ticket, п. 3 (а) называет выход `macos-tests-files` `ci-scope.mjs`.
- Без него: изменённый test проверялся до merge только на Linux и Windows, а push run гоняет его и на macOS.
- Требование: [Что сделать, п. 3](../issues/17-pr-run-видит-то-что-видит-push-run-main.md#что-сделать)
- Риски и пробелы test-ов: новый job `macos-tests (1/1)` у 68 % PR с кодом занимает macOS runner на 2–3 min (оценка
  установки, не замер).

## 5. Какие test-ы повторять: те, что тронул diff

Code: `scripts/ci-scope.mjs:775-797` · key lines: 786, 789, 791, 792, 795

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
  название, собранное из выражения (`it(name, …)`), не распознаётся.

## 6. Повтор в `linux-tests`

Code: `.github/workflows/ci.yml:379-386` · key lines: 380, 386

```yaml
      - name: Run the changed tests again, one shard
        if: needs.changes.outputs.changed-test-names != ''
        env:
          SHARD: ${{ matrix.shard }}
          WORFY_TEST_FILES: ${{ needs.changes.outputs.changed-tests }}
          WORFY_TEST_EXCLUDE: test/contract/harness-scripts-1.test.ts test/contract/harness-scripts-2.test.ts test/contract/harness-scripts-3.test.ts test/contract/harness-scripts-4.test.ts
          NAMES: ${{ needs.changes.outputs.changed-test-names }}
        run: pnpm test "--shard=$SHARD" --repeats 9 -t "$NAMES"
```

- Что делает: каждый shard `linux-tests` гонит свою часть изменённых файлов, только тронутые test-ы, по 10 раз.
- Почему здесь: Linux — самый дешёвый runner и не critical path (`linux-tests` ≈ 4–5 min против ≈ 14.5 min Windows).
- Без него: test с гонкой зелёный в одном прогоне PR и красный в push run-е.
- Требование: [Что сделать, п. 3](../issues/17-pr-run-видит-то-что-видит-push-run-main.md#что-сделать)
- Риски и пробелы test-ов: повтор на Mac сделал старый test #2317 красным (6 timeout-ов из 10), на Linux runner-е не
  проверен; Harness shell test-ы не повторяются.

## 7. Что сознательно не меняли

- Расписанный job, который открывает PR с новой Node: PR от `GITHUB_TOKEN` не запускает CI, нужен секрет.
- Число shard-ов `macos-e2e` на PR: решение — за владельцем, вместе с ценой п. 2.

## 8. Как проверено

- `node scripts/vitest-electron.mjs test/contract/ci-workflow.test.ts test/contract/ci-scope-e2e.test.ts`: на исходниках
  `origin/main` (новые test-ы) exit 1, 40 failed; после правки exit 0, 457 passed.
- 17 мутантов (`ci-scope.mjs`, `ci.yml`, `windows-tests.yml`) — все убиты.
- Старый test #2317 командой шага на дереве 6e602a77f — exit 1 (6 из 10 timeout-ов).
- `pnpm lint`, `pnpm typecheck`, `node scripts/check-personal.mjs`, `evidence-check --changed` — exit 0.

## Проверить себя

1. Почему в `linux-tests` повторяются только тронутые test-ы, а не изменённый файл целиком?
   - Ответ: файл целиком ×10 стоит минуты (`harness-install.test.ts` — 136 s за прогон), а гонку несёт новый или изменённый
     test; `-t` с их названиями повторяет только их.
   - Строки: `.github/workflows/ci.yml:386`
2. Когда spec из списка `layout` не попадает в `macos-e2e`?
   - Ответ: когда PR не гонит его и в `windows-e2e`: список фильтруется по spec-ам Windows.
   - Строки: `scripts/ci-scope.mjs:895`
3. Почему `})` на меньшей глубине, чем `it(`, не считается концом test-а?
   - Ответ: это конец `describe`; иначе однострочный test перед ним «владел» бы этой строкой.
   - Строки: `scripts/ci-scope.mjs:791`
