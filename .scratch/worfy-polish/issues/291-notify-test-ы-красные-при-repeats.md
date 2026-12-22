# 291 — Два test-а notify.test.ts красные при повторе в одном процессе

Type: task
Status: done 2026-12-22T15:56Z
PR: #3280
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
  - evidence: commit pass · worfy-polish/291: two tests of notify.test.ts leave nothing for their repeat · - - · b21d4a6cb
- [ ] `--repeats 9` по всему файлу — exit 0; время и пороги test-ов не подняты.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/notify.test.ts --repeats 9` exit 0 · mac - · 25ef5d1f2f0baf0d4dc59889c9a6aef70291e319
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3263 · - - · e6c03d7c7db88e1bfa44df7328fe97c155cee6ad

## Где в коде

- `test/unit/notify.test.ts`

## Итог

- От первого прохода оставались две вещи. Список открытий workflow hub-а в подставных `appHubs` не очищался, и второй
  проход видел два открытия вместо одного. Id окна 3 оставался в `watched` (`src/main/notify.ts`): test снова открывал
  уже закрытое окно и не закрывал его, поэтому за новым окном с тем же id main не следил.
- `appHubs` создаётся заново в `beforeEach`; test закрывает окно и во второй раз. Время, пороги и проверки те же.
- Код приложения не менялся: Electron не выдаёт id окна повторно.
