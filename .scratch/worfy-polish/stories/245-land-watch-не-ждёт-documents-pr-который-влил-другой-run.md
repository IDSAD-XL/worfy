# Code story — worfy-polish 245: `land --watch` не ждёт documents PR, который влил другой run

Kind: pr · Epic: worfy-polish · Ticket: 245 · PR: - · Language: ru

## 1. Что было не так

Главный цикл `land <state.json> --watch` хранил результат flush-а очереди документов (docs queue — общая очередь
Evidence-строк и отметок `done` вливших PR) с прохода на проход: `flushed` получал новое значение только на проходе,
где flush нужен (`flushDue` или открытый documents PR). Когда documents PR влил другой run `land`, следующие проходы
flush не делали, старое «ждёт CI» оставалось, и run писал «waiting 300 s for CI» до `LAND_WATCH_S` (6600 s), а в
конце давал `LAND=unverified`. Так завис land PR #2928 после merge.

- Требование: [Что происходит](../issues/245-land-watch-не-ждёт-documents-pr-который-влил-другой-run.md#что-происходит)

## 2. Каждый проход начинает с пустого flush-а

Code: `harness/bin/land:2157-2161` · key lines: 2161

```js
    for (;;) {
        // a pass: the code PRs in order, then the documents (queued, or the documents PR) once no code PR still waits for CI
        // only this pass's flush counts: a documents PR another run merged meanwhile leaves no flush due and none open, and
        // the wait an earlier pass's flush saw must not keep the run polling (or its verdict unverified) until LAND_WATCH_S
        flushed = { lines: [], results: [] }
```

- Что делает: в начале прохода `flushed` пустой, поэтому `flushCi` (ждать ли ещё poll) и verdict после цикла
  считаются только по flush-у этого прохода. Нет flush-а — нет и его ожидания.
- Почему здесь: тикет называет `main` и главный цикл `--watch` в `harness/bin/land`; бриф предложил либо сброс в
  начале прохода, либо `flushCi` только по этому проходу. Выбран сброс: второй путь оставил бы старое «ждёт CI» в
  verdict-е, и run кончался бы с `LAND=unverified` (mutant M2 ниже).
- Без него: run, чей documents PR влил другой land, опрашивает CI до `LAND_WATCH_S` и кончается `LAND=unverified`,
  exit 3.
- Требование: [Что делаем, пункт 1](../issues/245-land-watch-не-ждёт-documents-pr-который-влил-другой-run.md#что-делаем)
- Риски и пробелы test-ов: последний проход всегда доходит до шага документов (нет code PR, ждущего CI, или проход
  последний), поэтому итог — по свежему состоянию очереди. Но если flush влил documents PR на раннем проходе, а run
  ждал дальше из-за documents PR в самом state-файле (`--docs now` раньше), строки «#N merged» этого flush-а в итог
  не попадут; verdict от этого не меняется. Такой случай test-ом не покрыт.

## 3. Test: documents PR влил другой run во время poll-а

Code: `harness/bin/tests/land-docs-hold.test.sh:267-280` · key lines: 268, 271, 274, 275, 276

```bash
new_world watch-gone 1
GATE_STATE="$GHD"; export CLAUDE_GATE_STATE="$(tn "$GHD")"; Q="$GHD/docs-queue-land-test.json"
S="$W/a.json"; state 1
"$LAND" "$S" >/dev/null 2>&1
set_age "$(ago 90)"
git -C "$W/origin.git" rev-parse refs/heads/main >"$GHD/moved-900"
mkdir -p "$GHD/on-sleep"
node -e 'const fs=require("fs"),[f,t]=process.argv.slice(1),q=JSON.parse(fs.readFileSync(f));q.prs=[];q.docs=[];fs.writeFileSync(t,JSON.stringify(q))' "$Q" "$GHD/on-sleep/docs-queue-land-test.json"
printf '{"state":"MERGED","mergeCommit":{"oid":"%s"}}\n' "$(git -C "$W/origin.git" rev-parse refs/heads/main)" >"$GHD/on-sleep/pr-900.json"
LAND_POLL_S=1 LAND_WATCH_S=8 "$LAND" "$S" --watch >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && [ "$(creates)" = 1 ] && [ "$(merged_of 900)" = 0 ] && [ "$(grep -cx 1 "$GHD/sleep.log")" = 1 ] && [ "$(grep -c 'waiting 1 s for CI' "$W/a.log")" = 1 ] \
    && grep -q '#900 waits: the head moved' "$W/a.log" && tail -n 1 "$W/out" | grep -qx 'LAND=green' && ! grep -q 'waits' "$W/out" && [ "$(q "$Q" 's.prs.length')" = 0 ] \
    && ok "watch: the documents PR of its flush merged by another run during the poll -> the next pass ends the run, one poll, LAND=green" \
    || bad "watch gone: exit $rc: $(cat "$W/out") sleeps $(tr '\n' ' ' <"$GHD/sleep.log" | head -c 80)"
```

- Что делает: gate state мира — `$GHD`, поэтому stub `sleep` на первом poll-е переносит файлы из `on-sleep/` прямо на
  место очереди и PR 900: очередь пуста, #900 `MERGED` — так выглядит работа другого run-а. head #900 «сдвигается»
  после первого просмотра (`moved-900`), поэтому flush ждёт CI сразу, без повторов `mergeable`, и первый `sleep` — это
  poll. Проверки: exit 0, `LAND=green`, ровно один poll, #900 этим run-ом не вливается, в выводе нет `waits`.
- Почему здесь: тикет называет `harness/bin/tests/land-docs-hold.test.sh`, файл со случаями `--watch` очереди.
- Без него: зависание run-а после чужого merge не ловится. До правки случай красный: exit 3, `LAND=unverified`,
  десятки poll-ов до `LAND_WATCH_S=8`.
- Требование: [Готово, когда](../issues/245-land-watch-не-ждёт-documents-pr-который-влил-другой-run.md#готово-когда)
- Риски и пробелы test-ов: «другой run» здесь — подмена файлов, а не второй процесс `land`; гонка двух настоящих run-ов
  за замком главной ветки не воспроизводится. На Windows случай локально не запускался, только в CI.

## 4. Что сознательно не меняли

- Цикл `land --docs-flush --watch` (`flushOne`): он присваивает `res = await flushDocs(qf)` на каждом проходе, и `ci`
  считается только по этому проходу — та же ошибка там невозможна.
- Существующие test-ы, `LAND_POLL_S` и `LAND_WATCH_S` по умолчанию.

## 5. Как проверено

- `bash harness/bin/tests/land-docs-hold.test.sh`: до правки exit 1, `passed 35, failed 1` (watch gone: exit 3,
  `LAND=unverified`); после — exit 0, `passed 36, failed 0`.
- Mutant-ы (правка в своём дереве, потом возврат): M1 — без сброса (как до правки) — красный; M2 — `flushCi` только
  по flush-у этого прохода, `flushed` не сбрасывается — красный (один poll, но exit 3, `LAND=unverified`); M3 — сброс
  только строк, `results` прежние — красный.
- `land.test.sh`, `land-check`, `land-docs-queue`, `land-epic-story`, `land-stage`, `land-story` — exit 0.
- `node scripts/vitest-electron.mjs` на `test/unit/gate-state.test.ts`, `test/unit/dev-speed.test.ts`,
  `test/contract/ci-workflow.test.ts`, `test/contract/harness-evals-run.test.ts` — exit 0.
- `pnpm lint` — exit 0, `pnpm typecheck` — exit 0.

## Проверить себя

1. Почему не хватает считать `flushCi` только по flush-у этого прохода?
   Ответ: verdict после цикла тоже читает `flushed.results`; старое «ждёт CI» сделало бы его `unverified`, хотя
   ничего не ждёт.
   Строки: `harness/bin/land:2161-2161`
2. Почему сброс в начале прохода не теряет ожидание documents PR, который ещё открыт?
   Ответ: пока PR в очереди открыт, `docsPrOpen` истинно, и каждый проход, дошедший до шага документов, делает
   flush заново и получает свежее «ждёт CI».
   Строки: `harness/bin/land:2161-2161`
