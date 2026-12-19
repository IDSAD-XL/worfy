# 252 — Eval outcome: сохранённые папки run-ов `claude --keep-temp` удаляются после вызова

Type: task
Status: done 2026-12-19T09:02Z
PR: #3178
Branch: worfy-polish/252
Blocked by: —
Source: ticket 251 «out of scope» и PR #3176: `pnpm eval:harness` после #3176 удаляет сохранённые папки run-ов,
`pnpm eval:outcome` — нет.

Кто: агент. Глубина review — `medium`.

## Что происходит

- `scripts/eval-outcome.mjs` (`argsOf`, около :337) передаёт `claude plugin eval` флаг `--keep-temp`: score
  (`scoreResults` → `copyKeptRun` в `scripts/eval-outcome-lib.mjs`), проверка профиля `--compare-profiles`
  (`profileProblems`) и `compare.json` (`sideOf` → `traceAgents`, trace каждого run-а) читают рабочую папку и trace
  run-а из сохранённой папки. После этого скрипт папки не удаляет.
- Каждый вызов оставляет во временной папке системы по папке на run (`<temp>/e-XXXXXX` в режиме 0500, внутри `sealed/`
  в режиме 000). Обычный `rm -rf` такую папку не удаляет, и они копятся.
- #3176 (ticket 251) добавил `removeKeptRuns` в `scripts/eval-trace-excerpt.mjs`: только папка вида
  `<temp>/<name>/out/trace.jsonl` (`keptRoot`), реальный путь которой лежит прямо во временной папке; сама папка и
  `sealed/` сначала открываются. `scripts/eval-harness.mjs` вызывает её после каждого вызова.
- `--keep-temp` пользователя `pnpm eval:outcome` сейчас уходит в `claude` вторым флагом.

## Что делаем

1. `pnpm eval:outcome` удаляет сохранённые папки run-ов каждого сделанного вызова, когда они больше не нужны: при
   выходе процесса, то есть после score и `compare.json`, на каждом пути после вызова — обычный конец, score с
   проблемами, профиль `--compare-profiles` не дошёл до plugin-а, сигнал во время вызова или score. Удаляет `removeKeptRuns` из `scripts/eval-trace-excerpt.mjs`, без копии кода. Папку не прямо во
   временной папке скрипт не трогает и называет в выводе; exit code от этого не меняется.
2. `--keep-temp` пользователя (`pnpm eval:outcome -- --keep-temp …`) оставляет все папки и говорит об этом; вызов
   получает флаг один раз. `--keep-temp=<что-то>` — usage, exit 2.
3. `--no-score` тоже оставляет папки и говорит об этом: score потом (`node scripts/eval-outcome-score.mjs <results>`)
   читает именно их.
4. README `scripts/eval-outcome/README.md`: повторный score — только с `--keep-temp`; feature page
   `docs/features/harness.md` — то же для `pnpm eval:outcome`.
5. Round 2 (REJECTED round 1): `removeKeptRuns` находит папки только по `tracePath` в `aggregate-result.json`. Вызов,
   который его не записал (claude упал или остановлен посреди вызова), оставляет свои папки, если они есть, и скрипт
   не угадывает, какие папки во временной папке его. На этом пути вывод прямо говорит: папки run-ов этого вызова, если
   есть, остаются в `<tmpdir>/e-*` (вне Windows — или `/tmp/e-*`). README, комментарий в начале скрипта и feature page
   говорят то же. Русский перевод `docs/features/ru/harness.md` не правится: по ADR-0088 он может отставать и
   обновляется пачкой, `scripts/check-feature-docs.mjs` его не читает.

## Готово, когда

- [ ] Test со stub-ом `claude`: run-ы во временной папке скрипта (сама папка 0500, `sealed/` 000) после обычного
  вызова со score удалены, `outcome.json` при этом записан; во временной папке ничего не осталось.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/harness-evals-outcome.test.ts` exit 0 · mac - · a1277638700de5c780640c2884a6819a7c8535b0
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/harness-evals-outcome.test.ts` exit 0 (198 tests) · mac - · 738d8ca24f31de5fcb8dce739a5cbb20d5f837f3
- [ ] Test: сохранённая папка не прямо во временной папке остаётся на месте и названа в выводе, exit code 0.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/harness-evals-outcome.test.ts` exit 0 · mac - · a1277638700de5c780640c2884a6819a7c8535b0
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/harness-evals-outcome.test.ts` exit 0 (198 tests) · mac - · 738d8ca24f31de5fcb8dce739a5cbb20d5f837f3
- [ ] Test: с `--keep-temp` пользователя папки остаются, вывод говорит об этом, в вызове `claude` флаг один; с
  `--no-score` папки остаются, вывод говорит об этом.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/harness-evals-outcome.test.ts` exit 0 · mac - · a1277638700de5c780640c2884a6819a7c8535b0
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/harness-evals-outcome.test.ts` exit 0 (198 tests) · mac - · 738d8ca24f31de5fcb8dce739a5cbb20d5f837f3
- [ ] Test: папки удалены и на путях выхода без score — сигнал во время score (exit 143) и профиль `--compare-profiles`,
  не дошедший до plugin-а (exit 1).
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/harness-evals-outcome.test.ts` exit 0 · mac - · a1277638700de5c780640c2884a6819a7c8535b0
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/harness-evals-outcome.test.ts` exit 0 (198 tests) · mac - · 738d8ca24f31de5fcb8dce739a5cbb20d5f837f3
- [ ] Test: stub `claude` падает посреди вызова (scaffold второго run-а — exit 1), `aggregate-result.json` нет — вывод
  называет `<tmpdir>/e-*`, где остались папки run-ов вызова, папка первого run-а на месте, exit code вызова.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/harness-evals-outcome.test.ts` exit 0 (198 tests) · mac - · 738d8ca24f31de5fcb8dce739a5cbb20d5f837f3
- [ ] Свои mutant-ы (без вызова удаления, без chmod в `removeKeptRuns`, без проверки `--keep-temp`, удаление до score)
  — каждый делает test красным.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/harness-evals-outcome.test.ts -t "claude replaced by a stub"` exit 1 on each of 7 mutants · mac - · a1277638700de5c780640c2884a6819a7c8535b0
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/harness-evals-outcome.test.ts -t "claude replaced by a stub"` exit 1 on each of 9 mutants (round 2) · mac - · 738d8ca24f31de5fcb8dce739a5cbb20d5f837f3
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `node scripts/check-personal.mjs` — exit 0.
  - evidence: gate pass · `gate fast` exit 0 (lint with check-personal, typecheck, pnpm test) · mac - · a1277638700de5c780640c2884a6819a7c8535b0
  - evidence: gate pass · `gate fast` exit 0 (lint with check-personal, typecheck, pnpm test) · mac - · 738d8ca24f31de5fcb8dce739a5cbb20d5f837f3
- [ ] `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · ci-ok and lint-typecheck success on head eed1486 of #3178 · linux - · eed1486adfb215a3c83a0a6f8f79eae071e5fe6c

## Test-ы

- `test/contract/harness-evals-outcome.test.ts` — блок `pnpm eval:outcome` со stub-ом `claude`.

## Где в коде

- `scripts/eval-outcome.mjs` — `--keep-temp` пользователя, удаление сохранённых папок при выходе
- `scripts/eval-outcome/README.md` — повторный score и сохранённые run-ы
- `docs/features/harness.md` — раздел о trace провального run-а
- `test/contract/harness-evals-outcome.test.ts`

## Итог

Заполняется при закрытии.
