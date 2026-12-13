# Code story — worfy-polish 245: `land --watch` не ждёт documents PR, который влил другой run

Kind: pr · Epic: worfy-polish · Ticket: 245 · PR: - · Language: ru

## 1. Что было не так

Главный цикл `land <state.json> --watch` хранил результат flush-а очереди документов (docs queue — общая очередь
Evidence-строк и отметок `done` вливших PR) с прохода на проход: `flushed` получал новое значение только на проходе,
где flush нужен (`flushDue` или открытый documents PR). Когда documents PR влил другой run `land`, следующие проходы
flush не делали, старое «ждёт CI» оставалось, и run писал «waiting 300 s for CI» до `LAND_WATCH_S` (6600 s), а в
конце давал `LAND=unverified`. Так завис land PR #2928 после merge.

Первая правка (r0) сбрасывала `flushed` в начале каждого прохода. Review r1 показало, что так red run становится
green: held-запись с red, которую flush нашёл на первом проходе, пропадала, если второй проход ничего не flush-ил.

- Требование: [Что происходит](../issues/245-land-watch-не-ждёт-documents-pr-который-влил-другой-run.md#что-происходит)

## 2. `flushDocs` называет ожидание самого documents PR

Code: `harness/bin/land:1912-1918` · key lines: 1917

```js
                save(qf, q)
                const line = `${d.pr ? "#" + d.pr : `documents ${d.branch}`} waits: ${e.message}`
                log(line)
                lines.push(line)
                results.push(d.result)
                prWait = { line, result: d.result }
                return
```

- Что делает: кроме строк и результатов flush возвращает `prWait` — строку и результат ожидания самого documents PR
  (не held-записи). По нему главный цикл потом выбрасывает ровно это ожидание и его строку.
- Почему здесь: это единственное место, где flush записывает ожидание documents PR целиком; held-записи пишутся выше,
  отдельно. Тикет называет `flushDocs` в «Где в коде».
- Без него: главный цикл не отличит ожидание documents PR от held-записи того же вида и выбросит лишнее или ничего.
- Требование: [Что делаем, пункт 1](../issues/245-land-watch-не-ждёт-documents-pr-который-влил-другой-run.md#что-делаем)
- Риски и пробелы test-ов: строка сравнивается как текст; две одинаковые строки в одном flush-е не встречаются —
  у ожидания PR после него сразу `return`.

## 3. Проход без flush-а выбрасывает только ожидание CI documents PR

Code: `harness/bin/land:2179-2199` · key lines: 2180, 2195, 2197

```js
                if (watch && (flushDue(qf) || docsPrOpen(qf))) {
                    flushedNow = true
                    try {
                        flushed = await flushDocs(qf)
                    } catch (e) {
                        if (!(e instanceof Wait)) throw e
                        flushed = { lines: [`docs queue waits: ${e.message}`], results: [{ status: "waits", kind: e.kind }] }
                    }
                }
            }
        }
        // a pass without a flush keeps the last flush's result but the documents PR's wait for CI: with no flush due and no
        // documents PR open in the queue, another run merged or closed that PR meanwhile, and its old wait must not keep
        // the run polling (or its verdict unverified) until LAND_WATCH_S. Held entries, a red and the merges of that flush
        // stay in the result. (A pass that skips the documents drops the wait too; while the PR is open, the next pass that
        // reaches the documents flushes again, and the last pass always reaches them.)
        if (!flushedNow && flushed.prWait && flushed.prWait.result.kind === "ci") {
            const w = flushed.prWait
            flushed = { lines: flushed.lines.filter((l) => l !== w.line), results: flushed.results.filter((r) => r !== w.result) }
        }
        const flushCi = flushed.results.some((r) => r.status === "waits" && r.kind === "ci")
```

- Что делает: проход с flush-ем, как и до тикета, заменяет `flushed` целиком. Проход без flush-а сохраняет результат
  последнего flush-а, но выбрасывает ожидание CI documents PR и его строку. Тогда `flushCi` ложно, и run кончается,
  как только ничего не ждёт; held-записи, red и merge-и раннего прохода остаются в verdict-е и выводе.
- Почему здесь: тикет называет главный цикл `--watch`, `flushed` и `flushCi`. Review r1 потребовало выбрасывать только
  ожидания `waits`/`ci` и сохранять остальные виды.
- Без него: либо зависание до `LAND_WATCH_S` (как до тикета), либо при сбросе каждого прохода (r0) red run кончается
  `LAND=green`.
- Требование: [Что делаем, пункт 1](../issues/245-land-watch-не-ждёт-documents-pr-который-влил-другой-run.md#что-делаем)
- Риски и пробелы test-ов: ожидание вида `ci` у held-записи или у `docs queue waits: …` сохраняется, как до тикета; если
  такое бывает, run ждёт до `LAND_WATCH_S`. Test-а на это нет.

## 4. Test-ы: чужой merge заканчивает run, red первого прохода доживает до verdict-а

Code: `harness/bin/tests/land-docs-hold.test.sh:299-307` · key lines: 302, 303, 304

```bash
rm -f "$GHD/merge-fail-900"
running "$(head_of 900)"
touch "$GHD/runs-done-on-sleep"
LAND_POLL_S=1 LAND_WATCH_S=8 "$LAND" "$S" --watch >"$W/out" 2>&1; rc=$?
[ "$rc" = 2 ] && tail -n 1 "$W/out" | grep -qx 'LAND=red' && grep -q '^docs of #1 (e 01) held: evidence-check found 1 findings' "$W/out" \
    && grep -qx '#901 merged [0-9a-f]\{40\}' "$W/out" && grep -qx 'docs queue: flushed #3; pending 1 (1 held)' "$W/out" && grep -qx '#900 merged [0-9a-f]\{40\}' "$W/out" \
    && [ "$(merged_of 901)" = 1 ] && [ "$(grep -cx 1 "$GHD/sleep.log")" = 1 ] && [ "$(q "$Q" 's.prs.map((p) => p.number).join(",")')" = 1 ] \
    && ok "watch: the second pass flushes nothing -> the held red and the merge of the first pass's flush stay, LAND=red, exit 2" \
    || bad "watch kept: exit $rc: $(cat "$W/out") sleeps $(tr '\n' ' ' <"$GHD/sleep.log" | head -c 80)"
```

- Что делает: «watch kept» — сценарий review. b.json держит documents PR #900 от `--docs now`, он ждёт CI до poll-а.
  Flush первого прохода держит #1 (red, находка privacy check) и вливает #901 для #3; второй проход вливает #900 и
  ничего не flush-ит. Ждём exit 2, `LAND=red`, строку held и строки #901. Рядом ещё два случая. «watch gone»: другой
  run вливает documents PR во время poll-а (gate state — `$GHD`, файлы `on-sleep/` подменяют очередь и PR 900), run
  кончается после одного poll-а, `LAND=green`. «watch red»: red documents check, очередь опустошил другой run —
  red остаётся.
- Почему здесь: тикет называет `harness/bin/tests/land-docs-hold.test.sh`, файл со случаями `--watch` очереди.
- Без него: ни зависание, ни потеря red не ловятся. «watch gone» красный до тикета (exit 3); «watch kept» и «watch red»
  красные на голове r0 (exit 0 вместо 2).
- Требование: [Готово, когда](../issues/245-land-watch-не-ждёт-documents-pr-который-влил-другой-run.md#готово-когда)
- Риски и пробелы test-ов: «другой run» — подмена файлов, а не второй процесс `land`. В «watch kept» `merged_of 900`
  не проверяется: отказ `pr merge` из run-а с `--docs now` тоже пишется в log stub-а. На Windows случаи локально не
  запускались, только в CI.

## 5. Что сознательно не меняли

- Цикл `land --docs-flush --watch` (`flushOne`): он присваивает `res = await flushDocs(qf)` на каждом проходе, и `ci`
  считается только по этому проходу — та же ошибка там невозможна.
- Ожидание вида red у documents PR, который влил другой run: оно остаётся, verdict red, а не green.
- Существующие test-ы, `LAND_POLL_S` и `LAND_WATCH_S` по умолчанию.

## 6. Как проверено

- `bash harness/bin/tests/land-docs-hold.test.sh` — exit 0, `passed 38, failed 0`.
- Mutant-ы (правка в своём дереве, потом возврат): сброс в начале каждого прохода (голова r0) — красные «watch kept» и
  «watch red»; без выбрасывания `prWait` — красный «watch gone»; выбрасывать `prWait` любого вида — красный «watch red»;
  выбрасывать и на проходе с flush-ем — красные «watch held» и «watch gone».
- `land.test.sh`, `land-check`, `land-docs-queue`, `land-epic-story`, `land-stage`, `land-story` — exit 0.
- `node scripts/vitest-electron.mjs test/contract/ci-workflow.test.ts` — exit 0.
- `pnpm lint` — exit 0, `pnpm typecheck` — exit 0.

## Проверить себя

1. Почему проход без flush-а не сбрасывает `flushed` целиком?
   Ответ: в нём могут быть held-записи с red и merge-и раннего прохода; сброс сделал бы verdict green и стёр их строки.
   Строки: `harness/bin/land:2195-2197`
2. Почему ожидание вида red у documents PR не выбрасывается?
   Ответ: review требует, чтобы red, который видел этот run, дошёл до verdict-а; выбрасывается только ожидание CI,
   из-за которого run ждал бы впустую.
   Строки: `harness/bin/land:2195-2195`

## 7. Что нашёл review и что осталось

> VERIFIED: worfy-polish/245 — a pass that flushes nothing keeps the last flush result and drops only the documents PR's own CI wait
>
> Review depth: medium (narrow round 2, lens correctness).
>
> - The round 1 finding is closed: with the round 1 head's land, "watch kept" and "watch red" are red (exit 0 instead of 2); with 09d65b6da both are green. "watch gone" (the original endless "waiting 300 s for CI") stays green on both heads.
> - Loop read at harness/bin/land:2159-2203: a stale `ci` wait is dropped on a pass without a flush, a flushing pass replaces `flushed` whole, a fresh red is not lost (only `kind === "ci"` is dropped). The two CI waits still kept (a held entry, a failed flush's own wait) are pre-existing and not made worse.
> - harness/bin/land:2195 [low] — when the queue file cannot be read between passes (a broken file or EACCES), `docsPrOpen` and `flushDue` answer false and a pass-1 `ci` wait is dropped: green where main would say unverified. Read only, not reproduced; keep the wait when the queue read fails.
>
> Checked: mutants "drop a wait of any kind" (watch red FAIL) and "never drop" (watch gone FAIL, exit 3) are red; land-docs-hold.test.sh 38 passed, land.test.sh, land-check, land-docs-queue, land-epic-story, land-stage, land-story exit 0; story-check exit 0 on 09d65b6da; «Итог» and the code story match the code.

Code: `harness/bin/land:2195-2195` · key lines: 2195

```
        if (!flushedNow && flushed.prWait && flushed.prWait.result.kind === "ci") {
```
