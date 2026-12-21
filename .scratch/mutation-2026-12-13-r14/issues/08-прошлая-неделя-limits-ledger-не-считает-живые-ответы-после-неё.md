# 08 — прошлая неделя в Limits ledger не считает живые ответы, пришедшие после её конца

Type: task
Status: done 2026-12-21T02:47Z
PR: #3193
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находка S24-M2

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `d2e77091b` Limits ledger (учёт токенов и стоимости по Run-у, Session или периоду) для периода берёт
ответы из прочитанных transcript-ов и живые ответы, увиденные с тех пор (`live`), — только те, что внутри границ
периода: `const inBounds = (record) => record.ts >= bounds.start && record.ts < bounds.end` (`responsesOf`,
`src/main/usage/ledger-view.ts:200`, отбор `:211`–`:212`; границы недели — `periodBounds`,
`src/shared/work-track/lanes.ts:112`, конец `+ 7 дней` на `:115`).

Выживший mutant S24-M2: `record.ts < bounds.end` удалено. Прошлая неделя (кнопка «Earlier» в Work track) считает в свой
ledger каждый живой ответ Codex, увиденный после её конца: токены и стоимость этой недели завышены. Прямые test-ы модуля
(`test/contract/ledger-live-run.test.ts`) спрашивают только текущую неделю `WEEK` (`:53`), где все живые ответы внутри.

## Что делаем

Добавить test в `test/contract/ledger-live-run.test.ts`, блок «the questions of a Run through the port» (`:423`). Вопрос
Run-а, как его шлёт сервис, даёт helper `asked` (`:425`); `port.ledgerView` с периодом — образец `:447`.

1. `const question = await asked(source(1))`; порт — как в test-е `:432` (`toldIndex`, `inThread`).
2. Живой ответ: один `UsageRecord` (`src/shared/usage/response.d.mts:4`) Session `S1` с `ts = NOW` (`:52`, внутри `WEEK`)
   и ненулевым usage.
3. `port.ledgerView({ ...question, scope: { kind: 'period', period: WEEK }, runs: [], live: [record] })` →
   `ledger.total.responses` на 1 больше, чем тот же вопрос с `live: []` (ответ внутри недели считается).
4. Прошлая неделя: `period = { kind: 'week', start: <WEEK.start минус 7 дней> }`, тот же `live: [record]` →
   `ledger.total.responses` равно ответу с `live: []`.

С mutant-ом на шаге 4 ответов на 1 больше.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/contract/ledger-live-run.test.ts`: с mutant-ом «`record.ts >= bounds.start && record.ts < bounds.end`
      → `record.ts >= bounds.start`» (`src/main/usage/ledger-view.ts:211`) красный, без mutant-а — зелёный. Исполнитель
      ставит mutant в своём worktree, запускает test (`node scripts/vitest-electron.mjs test/contract/ledger-live-run.test.ts`),
      снимает mutant (`git checkout -- src/main/usage/ledger-view.ts`) и записывает оба exit code как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/ledger-live-run.test.ts` exit 1 with the replacement mutant (both upper bounds removed, ledger-view.ts:211 and ledger.ts:479; only the new test red), exit 0 without it (15 of 15); S24-M2 alone is equivalent: buildLedger drops responses outside the period at src/shared/usage/ledger.ts:479 and ledgerView cuts cache losses by the same bounds at src/main/usage/ledger-view.ts:296 · mac - · a8b9f4e7c114c11fb0aad2ce768d08069262e7f2
- [ ] Ни один существующий test не изменён; остальные test-ы файла, `test/contract/transcript-index-worker.test.ts` и
      `test/contract/usage-service.test.ts` зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/ledger-live-run.test.ts test/contract/transcript-index-worker.test.ts test/contract/usage-service.test.ts` exit 0, 61 passed 1 skipped; the diff only adds one test · mac - · a8b9f4e7c114c11fb0aad2ce768d08069262e7f2
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/contract/ledger-live-run.test.ts` — критерий 1 (extend: блок «the questions of a Run through the port», `:423`; `asked` `:425`; образец `:447`)
- `test/contract/transcript-index-worker.test.ts`, `test/contract/usage-service.test.ts` — критерий 2 (без изменений)

## Где в коде

- `src/main/usage/ledger-view.ts` — `responsesOf` (`:200`, границы `:209`, отбор живых `:211`–`:212`).
- `src/shared/work-track/lanes.ts` — `periodBounds` (`:112`, неделя `:115`).
- `test/contract/ledger-live-run.test.ts` — `NOW` (`:52`), `WEEK` (`:53`), блок `:423`, `asked` (`:425`), `port.ledgerView` с периодом (`:447`).

## Итог

- Новый test `a period counts the live responses within it, and a week that ended before them counts none of them` в
  `test/contract/ledger-live-run.test.ts:455-470`, блок «the questions of a Run through the port»: живой ответ Codex Session
  `S1` с `ts = NOW` через `port.ledgerView` с периодом добавляет 1 к `ledger.total.responses` недели `WEEK` и 0 к неделе
  до неё (старт `WEEK` минус 7 дней). Без mutant-ов — exit 0, 15 passed; существующие test-ы не тронуты.
- **Mutant S24-M2 эквивалентен, критерий 1 в его виде невыполним.** С ним (`record.ts >= bounds.start && record.ts <
  bounds.end` → `record.ts >= bounds.start`, `src/main/usage/ledger-view.ts:211`) test-ы файла зелёные — exit 0, 15
  passed. Причина: `buildLedger` сам отрезает ответы по периоду (`inPeriod`, `src/shared/usage/ledger.ts:479`, пропуск
  `:491`), а потери cache `ledgerView` отрезает по тем же границам (`src/main/usage/ledger-view.ts:296`). Лишний живой
  ответ после конца недели не доходит ни до total, ни до потерь cache: прошлая неделя и сейчас не завышена. Код верен,
  правки кода нет.
- Другие mutant-ы на этом test-е: обе верхние границы сняты сразу (`ledger-view.ts:211` и `ledger.ts:479`) — exit 1,
  «expected 1 to be +0», красный только новый test; только граница `ledger.ts:479` — exit 0 (её держит отбор
  `ledger-view.ts:211` для живых ответов); первый живой ответ недели отброшен (`live.filter(inBounds).slice(1)`) — exit 1,
  «expected 6 to be 7».
- Orchestrator принял S24-M2 как эквивалентный mutant (`buildLedger`, `src/shared/usage/ledger.ts:479`, и отбор потерь
  cache, `src/main/usage/ledger-view.ts:296`, режут по тем же границам периода); пункт 1 держит замена — обе верхние
  границы сняты (`ledger-view.ts:211` и `ledger.ts:479`), новый test красный (exit 1), без mutant-а зелёный (exit 0).
- Code story: [stories/08-прошлая-неделя-limits-ledger-не-считает-живые-ответы-после-неё.md](../stories/08-прошлая-неделя-limits-ledger-не-считает-живые-ответы-после-неё.md).
