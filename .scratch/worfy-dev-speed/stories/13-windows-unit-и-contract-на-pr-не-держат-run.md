# Code story — worfy-dev-speed 13: Job-ы `windows` (unit и contract test-ы на Windows) не держат code run PR дольше 12 min

Kind: pr · Epic: worfy-dev-speed · Ticket: 13 · PR: - · Language: ru

## 1. Что было не так

Замер Ticket-а 10: медиана code run-а CI на PR — 17.4 min при цели ≤ 15, а чаще всего последним кончается семейство
`windows` (185 из 365 code run-ов). По шагам job-ов тех же run-ов: очереди нет, установка — 1.6 min, остальное — test-ы,
и в 117 из 185 последней кончается одна из двух частей shell test-ов Harness (`harness-scripts 1/2`, `2/2`, 12–14 min
job). Части делились по алфавиту, каждое второе имя, без учёта секунд.

- Требование: [Что сделать](../issues/13-windows-unit-и-contract-на-pr-не-держат-run.md#что-сделать)

## 2. Три части shell test-ов на Windows вместо двух

Code: `.github/workflows/ci.yml:556-570` · key lines: 568, 569, 570

```yaml
  # shards of every file but the Harness shell tests, and three parts of those shell tests. For
  # ci-ok, needs.windows.result is the result of all six: a failed or cancelled one makes it red.
  windows:
    needs: changes
    if: fromJSON(needs.changes.outputs.expect)['windows']
    strategy:
      fail-fast: false
      matrix:
        shard:
          - 1/3
          - 2/3
          - 3/3
          - harness-scripts 1/3
          - harness-scripts 2/3
          - harness-scripts 3/3
```

- Что делает: шесть вызовов `windows-tests.yml` вместо пяти; каждая часть `harness-scripts <i>/3` гонит треть shell
  test-ов (`HARNESS_SCRIPTS_PART`), vitest shard-ы не тронуты.
- Почему здесь: Ticket, п. 2, вариант (а) — больше частей shell test-ов, поделённых по измеренному времени. Прикидка на
  365 code run-ах окна: 2 части — медиана самого долгого job-а `windows` 12.4 min, 3 части — 10.1, 4 — тоже 10.1
  (дальше держат vitest shard-ы и `land.test.sh`, который одна часть гонит целиком).
- Без него: самый долгий job `windows` остаётся медианой 13.3 min (≤ 12 min — в 128 из 365 run-ов).
- Требование: [Что сделать, п. 2](../issues/13-windows-unit-и-contract-на-pr-не-держат-run.md#что-сделать)
- Риски и пробелы test-ов: выигрыш — прикидка по прошлым run-ам; настоящая медиана после merge — п. 3 «Готово, когда».

## 3. Части делятся по измеренным секундам

Code: `test/harness-shell-tests.ts:268-284` · key lines: 276, 278, 279, 281

```ts
/**
 * `names` in `count` groups by `measured` seconds, each in start order: in start order each name goes to
 * the group that would end first with it (fileEnds, group `at` from 0 running slots(at) at once), the
 * lowest index on a tie (longest processing time first).
 */
function splitBySeconds(names: readonly string[], count: number, slots: (at: number) => number, measured: Seconds): string[][] {
  const groups: string[][] = Array.from({ length: count }, () => [])
  const taken: number[][] = Array.from({ length: count }, () => [])
  for (const name of startOrder(names, measured)) {
    const seconds = secondsOf(measured, name)
    const ends = taken.map((group, at) => fileEnds([...group, seconds], slots(at)))
    const first = ends.indexOf(Math.min(...ends))
    taken[first]?.push(seconds)
    groups[first]?.push(name)
  }
  return groups
}
```

- Что делает: самый долгий shell test — первым, в ту группу, которая с ним кончится раньше (`fileEnds`: сумма секунд на
  число слотов, но не раньше самого долгого). Это прежний код `inFile`, вынесенный общим; `inPart` зовёт его с пятью
  слотами на часть (`SHELL_TESTS_AT_ONCE`), `inFile` — с `atOnce` файла, как раньше.
- Почему здесь: Ticket называет `test/harness-shell-tests.ts` и `MEASURED`; деление по алфавиту по
  `MEASURED_SECONDS.windows` давало две части на 314 и 457 s, по секундам три части кончаются на 345, 345, 345 s.
- Без него: три части по алфавиту кончались бы на 311, 264 и 345 s — неровно, и любая новая запись сдвигала бы тесты
  между частями случайно.
- Требование: [Что сделать, п. 2](../issues/13-windows-unit-и-contract-на-pr-не-держат-run.md#что-сделать)
- Риски и пробелы test-ов: модель — снимок секунд 2026-11-16; новый shell test считается за 20 s. Linux и macOS тоже
  делят свои части по своим секундам (`other`): три части — 97, 97, 97 s.

## 4. Цена: три Linux shard-а, предел 20 job-ов проверяет test

Code: `test/contract/ci-workflow.test.ts:393-412` · key lines: 397, 401, 404, 410, 411

```ts
  it('asks for at most 20 Linux and Windows jobs in one run, counted at their largest', () => {
    const LIMIT = 20
    const macos = (os: string): boolean => os.startsWith('macos')
    const count = (name: string): number => {
      const lines = job(name)
      const runsOn = value(lines, 'runs-on')
      if (runsOn === '${{ matrix.os }}') return items(under(under(under(lines, '    strategy:'), '      matrix:'), '        os:')).filter((os) => !macos(os)).length
      // windows calls windows-tests.yml, whose job full-suite runs on windows-latest.
      if (runsOn !== undefined && macos(runsOn)) return 0
      if (!lines.includes('    strategy:')) return 1
      const shard = value(under(under(lines, '    strategy:'), '      matrix:'), 'shard')
      // A matrix from scripts/ci-scope.mjs: at most the shards of a full run.
      if (shard === '${{ fromJSON(needs.changes.outputs.windows-e2e-shards) }}') return E2E_SHARDS['windows-e2e']
      expect(shard, `${name}: a matrix this test does not count`).toBe('')
      return matrix(name).length
    }
    const counted = Object.fromEntries(JOBS.filter((name) => name !== 'changes' && name !== 'ci-ok').map((name) => [name, count(name)]))
    expect(counted).toEqual({ 'lint-typecheck': 1, 'linux-tests': 3, 'macos-tests': 0, 'macos-e2e': 0, 'macos-package': 0, windows: 6, 'windows-e2e': 8, 'harness-standalone': 2 })
    expect(Object.values(counted).reduce((sum, n) => sum + n, 0)).toBeLessThanOrEqual(LIMIT)
  })
```

- Что делает: считает Linux и Windows job-ы, которые run может попросить сразу: macOS — 0, `windows-e2e` — 8 shard-ов
  полного run-а, `harness-standalone` — строки `os` не macOS. `changes` и `ci-ok` не считаются: первый кончается до
  старта остальных, второй стартует после них. Шестой job `windows` дал бы 21, поэтому `linux-tests` идёт в три
  shard-а вместо четырёх (`.github/workflows/ci.yml`, матрица `linux-tests`).
- Почему здесь: Ticket, п. 2 и «Готово, когда», п. 2 — run просит не больше 20 Linux и Windows job-ов (шапка `ci.yml`);
  до этого test-а число держал только комментарий.
- Без него: лишний job молча ждёт свободного runner-а, и ожидание ложится на critical path.
- Требование: [Готово, когда](../issues/13-windows-unit-и-contract-на-pr-не-держат-run.md#готово-когда)
- Риски и пробелы test-ов: Linux shard в окне шёл 4.0–5.3 min (медиана), с тремя — прикидка около 6.5 min, это не
  измерено. Test читает матрицы как текст: новый вид матрицы он отвергает (`a matrix this test does not count`), а не
  считает молча.

## 5. Что сознательно не меняли

- `windows-e2e` — 8 shard-ов: семь вернули бы его самый долгий shard выше 10 min (цель Ticket-а 01).
- vitest shard-ы `windows (1/3)` … `(3/3)`: они держат run в 66 из 185, когда PR гонит весь набор (около 15 min test-ов);
  это не shell test-ы, и п. 2 Ticket-а их не называет.
- Вариант (б) (на PR — только shell test-ы изменённых скриптов) не нужен: (а) по прикидке даёт медиану 10.1 min без потери
  покрытия.

## 6. Как проверено

- `node scripts/vitest-electron.mjs test/contract/ci-workflow.test.ts` до правки — exit 1, 7 failed; после — exit 0,
  325 passed.
- Мутанты: `linux-tests` снова 4 shard-а; `inPart` снова по алфавиту; часть `harness-scripts 3/3` убрана — все красные.
- `ci-scope-e2e`, `windows-tests-workflow`, `affected-tests`, `dev-speed`, `e2e-shard`, `auto-approve-shell-sh`,
  `cards-watch-edits` с `ci-workflow` — exit 0; четыре `harness-scripts-<n>.test.ts` — exit 0, и с
  `HARNESS_SCRIPTS_PART=3/3` — exit 0 (98 s на Mac).
- `pnpm typecheck`, `pnpm lint` — exit 0. Windows verdict — CI на head PR.

## Проверить себя

1. Почему не четыре части shell test-ов на Windows?
   - Ответ: часть не кончится раньше своего самого долгого shell test-а, а `land.test.sh` (345 s) — в одной из трёх
     частей, и все три уже кончаются на 345 s; четвёртая не укоротит run, но съест ещё одно место из 20.
   - Строки: `test/harness-shell-tests.ts:279`, `test/contract/ci-workflow.test.ts:411`
2. Почему в предел 20 не входят `changes` и `ci-ok`?
   - Ответ: они не идут вместе с остальными: `changes` кончается до их старта, `ci-ok` ждёт их всех.
   - Строки: `test/contract/ci-workflow.test.ts:409`
3. Что делится по секундам на Linux и macOS после правки?
   - Ответ: их части shell test-ов тоже, по таблице `other`: `inPart` один для всех систем.
   - Строки: `test/harness-shell-tests.ts:276`

## 7. Что нашёл review и что осталось

> VERIFIED
>
> Ticket worfy-dev-speed 13 (Windows unit/contract jobs do not hold the PR code run). `inPart` is a partition: for 1–6 parts on the `windows` and `other` tables every shell test lands in exactly one part, including tests missing from `MEASURED_SECONDS`, and the result does not depend on input order (5 shuffles). Windows 3 parts end at 345 / 344.8 / 344.8 s. The 20-job limit is in the `ci.yml` header on main and in the ticket; Linux+Windows jobs stay 20 (1+4+5+8+2 → 1+3+6+8+2). A `linux-tests` shard at ~6.5 min stays below the `windows` part (~10 min) and `windows-e2e` (9.4 min), so it does not become the last job. `ci-ok` needs job ids, not part names; the required check stays `ci-ok` (ADR-0083 item 8); `land` accepts `linux-tests (2/3)`. `scripts/ci-scope.mjs` changed only in a comment. No assertion weakened.
>
> Low findings (do not block):
> 1. `scripts/windows-verdict-scope.mjs:13-14` — the comment still names `harness-scripts 1/2` and `2/2`.
> 2. `test/contract/ci-workflow.test.ts:933-948` — the real-table bound (spread ≤ longest shell test, 345 s) also passes the old alphabetical split (314 / 457 s); the synthetic `inPart`/`shareOf` tests catch it.
>
> Commands: pnpm install --frozen-lockfile exit 0; vitest on ci-workflow, ci-scope-e2e, windows-tests-workflow, affected-tests (520 passed) exit 0; partition check exit 0 (0 violations); mutant `inPart` ignores seconds → exit 1 (2 failed); mutant matrix `harness-scripts 3/4` → exit 1 (7 failed).
> Not checked: real Windows part times (17 Windows tests without a measurement count as 20 s); the Windows CI jobs on this head decide (platform PR).
>
> Review depth: medium — ticket worfy-dev-speed 13
> Review tokens: 92096

Code: `scripts/windows-verdict-scope.mjs:13-14` · key lines: 13

```mjs
// `windows (3/3) / full-suite`, `windows (harness-scripts 1/2) / full-suite` and
// `windows (harness-scripts 2/2) / full-suite` of the pull request's own CI run on the head (part of
```

Code: `test/contract/ci-workflow.test.ts:933-948` · key lines: 933

```ts
  it('splits the real shell tests into parts that end together: no two further apart than the longest shell test', () => {
    const shell = shellTests(join(REPO, 'harness'))
    for (const [platform, seconds] of Object.entries(MEASURED_SECONDS)) {
      const longest = Math.max(...shell.map((name) => seconds[name] ?? UNMEASURED_SECONDS))
      const partEnds = (count: number): number[] =>
        Array.from({ length: count }, (_, at) => fileEnds(inPart(shell, { index: at + 1, count }, seconds).map((name) => seconds[name] ?? UNMEASURED_SECONDS), SHELL_TESTS_AT_ONCE))
      for (const count of [2, 3, 4]) {
        const ends = partEnds(count)
        expect(Math.max(...ends) - Math.min(...ends), `${platform} ${count}: ${ends.join(' ')}`).toBeLessThanOrEqual(longest)
        // A job of a part that runs no shell test is red (harnessScripts): every part has one.
        expect(Math.min(...ends), `${platform} ${count}: ${ends.join(' ')}`).toBeGreaterThan(0)
      }
    }
    // The Windows jobs of ci.yml: their longest part ends sooner than the longer of two parts did.
    const windows = MEASURED_SECONDS.windows
    const partsOf = (count: number): number => Math.max(...Array.from({ length: count }, (_, at) => fileEnds(inPart(shell, { index: at + 1, count }, windows).map((name) => windows[name] ?? UNMEASURED_SECONDS), SHELL_TESTS_AT_ONCE)))
```
