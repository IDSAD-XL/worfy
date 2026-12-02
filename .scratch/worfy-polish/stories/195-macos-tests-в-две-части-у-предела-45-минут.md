# Code story — worfy-polish 195: macos-tests в две части: полный набор идёт 41–45 минут при лимите job-а 45

Kind: pr · Epic: worfy-polish · Ticket: 195 · PR: - · Language: ru

## 1. Что было не так

На push в `main` job `macos-tests` гонял весь `pnpm test` одним job-ом с лимитом 45 минут. 2026-12-02 он шёл 40:40,
43:31, 43:53 и 44:53, а на run 46869624041 упёрся в лимит и был отменён: упавших test-ов не было, но отменённый job
делает `ci-ok` красным. Лимит поднимать нельзя (правило владельца).

- Требование: [Что происходит](../issues/195-macos-tests-в-две-части-у-предела-45-минут.md#что-происходит)

## 2. Сколько частей: три для полного набора, одна для списка PR

Code: `scripts/ci-scope.mjs:705-706` · key lines: 706

```js
/** The parts, `i/n`, of macos-tests that runs `files`: one for a list, MACOS_TESTS_SHARDS for every file (none named). */
const macosTestsShards = (files) => (files.length > 0 ? ['1/1'] : e2eShards(null, [], {}, MACOS_TESTS_SHARDS))
```

- Что делает: пишет output `macos-tests-shards`. Пустой список значит «все файлы», и тогда частей три
  (`MACOS_TESTS_SHARDS`); список PR идёт в одной части `1/1`. Сам список частей `1/n … n/n` строит прежняя
  `e2eShards`.
- Почему здесь: Ticket называет `scripts/ci-scope.mjs` среди файлов; тем же способом `ci.yml` уже получает части
  `macos-e2e`. Почему три, записано в комментарии у `MACOS_TESTS_SHARDS`: `vitest --shard` делит по хешу пути, и по
  временам файлов на Mac владельца две части получают 64 % и 36 % работы, три — 45 %, 29 % и 26 %.
- Без него: либо полный набор снова идёт одним job-ом у лимита, либо PR со списком из двух десятков файлов занимает
  три macOS runner-а из пяти.
- Требование: [Что строить](../issues/195-macos-tests-в-две-части-у-предела-45-минут.md#что-строить)
- Риски и пробелы test-ов: доли сняты на Mac владельца, а не на runner-е. Push в `main` теперь просит 7 macOS job-ов
  при пределе 5, два ждут. Время части проверяет только run на `main` после merge.

## 3. Job берёт части из matrix, лимит прежний

Code: `.github/workflows/ci.yml:342-346` · key lines: 342, 346

```yaml
    timeout-minutes: 45
    strategy:
      fail-fast: false
      matrix:
        shard: ${{ fromJSON(needs.changes.outputs.macos-tests-shards) }}
```

- Что делает: каждая часть — свой runner; `fail-fast: false` доводит до конца остальные, когда одна упала.
- Почему здесь: Ticket называет `.github/workflows/ci.yml` среди файлов; форма та же, что у `macos-e2e`.
- Без него: output `macos-tests-shards` никто не читает, и набор идёт одним job-ом.
- Требование: [Готово, когда](../issues/195-macos-tests-в-две-части-у-предела-45-минут.md#готово-когда)
- Риски и пробелы test-ов: `ci-ok` не менялся: он ждёт job `macos-tests`, а у matrix-job-а один итог на все части. Это
  поведение GitHub, локальный test его не проверяет — он закрепляет строку `needs`.

## 4. Harness shell test-ы — своей долей после части

Code: `.github/workflows/ci.yml:392-399` · key lines: 394, 399

```yaml
      - name: Run the Harness shell tests, one part
        env:
          SHARD: ${{ matrix.shard }}
          HARNESS_SCRIPTS: test/contract/harness-scripts-1.test.ts test/contract/harness-scripts-2.test.ts test/contract/harness-scripts-3.test.ts test/contract/harness-scripts-4.test.ts
          TEST_FILES: ${{ needs.changes.outputs.macos-tests-files }}
        run: |
          run=; [ -n "$TEST_FILES" ] || run=yes; for file in $TEST_FILES; do case " $HARNESS_SCRIPTS " in *" $file "*) run=yes ;; esac; done
          if [ -z "$run" ]; then echo 'The list has no harness-scripts file: nothing to run'; else HARNESS_SCRIPTS_PART="$SHARD" pnpm test $HARNESS_SCRIPTS; fi
```

- Что делает: шаг перед ним гоняет `vitest --shard` без файлов Harness shell test-ов (`WORFY_TEST_EXCLUDE`), этот —
  только их, долю `i/n`, по пять сразу. Скрипт слово в слово из `linux-tests`.
- Почему здесь: Ticket требует, чтобы файл Harness shell test-ов шёл один раз на все части.
- Без него: `--shard` отдал бы файл `harness-scripts-1.test.ts` одной части, и с долей `i/n` она прогнала бы только
  треть shell test-ов, а остальные не прогнал бы никто.
- Требование: [Что строить](../issues/195-macos-tests-в-две-части-у-предела-45-минут.md#что-строить)
- Риски и пробелы test-ов: упал первый шаг — shell test-ы этой части не идут, как и в `linux-tests`; раньше они шли в
  одном прогоне со всеми.

## 5. Test: каждый файл ровно в одной части

Code: `test/contract/ci-workflow.test.ts:784-792` · key lines: 788, 789

```ts
  it('runs each test file in exactly one part of the whole suite, and each Harness shell test in exactly one', async () => {
    const parts = await windowsJobs(steps(MACOS_TESTS_SHARDS), excluded())
    const per = jobsPerTest(parts)
    expect(per.size).toBeGreaterThan(400)
    expect(inJobs(per, (n) => n === 0), 'in no part').toEqual([])
    expect(inJobs(per, (n) => n > 1), 'in two parts or more').toEqual([])
    // Every part has work of both kinds.
    for (const part of parts) expect(part.name.startsWith('harness-scripts') ? part.shellTests.length : part.files.length, part.name).toBeGreaterThan(0)
  })
```

- Что делает: берёт список файлов у `vitest list`, делит его sequencer-ом самого vitest на части из
  `MACOS_TESTS_SHARDS`, а shell test-ы — функцией `shareOf`, и требует ровно одну часть на каждый файл и shell test.
- Почему здесь: Ticket называет этот файл; модель двух шагов — та же, что у Windows job-ов.
- Без него: пропавший exclude или чужая доля оставили бы test-ы без прогона или прогнали их дважды, и `ci-ok` был бы
  зелёным.
- Требование: [Готово, когда](../issues/195-macos-tests-в-две-части-у-предела-45-минут.md#готово-когда)
- Риски и пробелы test-ов: test не запускает сам набор на macOS runner-е; сумму файлов частей показывает лог run-а.

## 6. Что сознательно не меняли

`timeout-minutes: 45` и пределы test-ов. `scripts/ci-ok.mjs` и `needs` у `ci-ok`. `linux-tests`, `windows`,
`macos-e2e`. Набор macOS-only файлов PR. `scripts/dev-speed.mjs` уже убирает `(i/n)` из имени job-а.

## 7. Как проверено

`pnpm test test/contract/ci-workflow.test.ts` до правки — exit 1 (11 test-ов красные), после — exit 0. Восемь мутантов
`ci.yml` и `ci-scope.mjs` — все красные, контрольная правка без смысла — зелёная. Остальные test-файлы CI, `pnpm lint`,
`pnpm typecheck` и gate fast — коды выхода в «Итог» Ticket-а. Electron, e2e и run на GitHub локально не запускались.

## Проверить себя

1. Почему PR, у которого список macOS-only файлов составить не удалось, получает три части, а не одну?
   - Ответ: пустой список значит «все файлы», а весь набор в одном job-е упирается в 45 минут.
   - Строки: `scripts/ci-scope.mjs:705-706`
2. Что сломалось бы, если оставить `HARNESS_SCRIPTS_PART` равным доле, но не исключить файлы shell test-ов из `--shard`?
   - Ответ: shard, куда попал такой файл, прогнал бы shell test-ы без доли, и они шли бы второй раз рядом с другими
     test-ами.
   - Строки: `.github/workflows/ci.yml:383-399`

## 8. Что нашёл review и что осталось

> VERIFIED
>
> Head c348623cd. One reviewer, lens correctness of the CI change. No high or med finding. Every test file and every Harness shell test runs in exactly one part; a pull request with a list stays one part; the timeout is unchanged.
>
> Noted (low): windows-tests.yml:273 names macos-tests as the job with part 1/1 (a comment); "no more runners than before" holds for a pull request with a list, not for one whose list cannot be drawn up (3 instead of 1); the Amendment of ADR-0083 does not repeat the owner's limit for the macOS queue (median wait over 10 minutes for pull requests: the shards are merged); continue-on-error of ci.yml jobs is not pinned by a test (so before).
> Not verified: the parts 1/3 to 3/3 on a GitHub runner and their time, GitHub behaviour with an empty matrix: the main run after the merge shows it (ticket item 2). ci-ok of this head was pending at the review.
>
> Review depth: medium — the ticket's line
> Review tokens: 125164
