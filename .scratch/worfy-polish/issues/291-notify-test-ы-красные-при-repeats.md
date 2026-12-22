# 291 — Два test-а notify.test.ts красные при повторе в одном процессе

Type: task
Status: claimed 2026-12-22T13:37Z
Branch: worfy-polish/272
Blocked by: —
Source: отчёт PR #3263 (worfy-polish/272), 2026-12-22

Кто: агент. Глубина review — `low`.

## Что происходит

`node scripts/vitest-electron.mjs test/unit/notify.test.ts --repeats 9` — exit 1, без `--repeats` — exit 0. Красные:
«keeps the latest note of a window, and forgets it when the window goes away» и «over 3 minutes without a change of the
files the app's notes start no process…». На commit-е b1045f482, до #3263, красные те же два. CI повторяет изменённые
test-ы девять раз, поэтому следующая правка одного из них сделает PR красным. PR #3263 (worfy-polish/272) такую правку
содержит: этот Ticket идёт до него или вместе с ним.

## Готово, когда

- [ ] Причина названа: что остаётся от первого прохода.
- [ ] `--repeats 9` по всему файлу — exit 0; время и пороги test-ов не подняты.
- [ ] CI PR-а зелёный.

## Где в коде

- `test/unit/notify.test.ts`
