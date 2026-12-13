# 08 — прошлая неделя в Limits ledger не считает живые ответы, пришедшие после её конца

Type: task
Status: claimed 2026-12-13T12:51Z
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
- [ ] Ни один существующий test не изменён; остальные test-ы файла, `test/contract/transcript-index-worker.test.ts` и
      `test/contract/usage-service.test.ts` зелёные.
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/contract/ledger-live-run.test.ts` — критерий 1 (extend: блок «the questions of a Run through the port», `:423`; `asked` `:425`; образец `:447`)
- `test/contract/transcript-index-worker.test.ts`, `test/contract/usage-service.test.ts` — критерий 2 (без изменений)

## Где в коде

- `src/main/usage/ledger-view.ts` — `responsesOf` (`:200`, границы `:209`, отбор живых `:211`–`:212`).
- `src/shared/work-track/lanes.ts` — `periodBounds` (`:112`, неделя `:115`).
- `test/contract/ledger-live-run.test.ts` — `NOW` (`:52`), `WEEK` (`:53`), блок `:423`, `asked` (`:425`), `port.ledgerView` с периодом (`:447`).
