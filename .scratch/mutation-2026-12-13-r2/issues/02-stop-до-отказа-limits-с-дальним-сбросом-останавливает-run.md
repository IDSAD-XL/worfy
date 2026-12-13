# 02 — Stop, нажатый до отказа Limits со сбросом дальше 24 h, останавливает run Autopilot без ожидания

Type: task
Status: claimed 2026-12-13T02:21Z
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находка M1

Кто: агент. Глубина review — `medium`.

## Что происходит

На коммите `9bd6ece6f` Autopilot (автоматический прогон Волн Epic-а) обрабатывает Stop и отказ по Limits (лимиты
подписки Vendor-а) так:

- `src/main/autopilot/run.ts:1961` — `stop` сразу зовёт `run.requestStop()` (`:1183`, ставит `stopRequested`), а
  остальное делает шагом в очереди run-а (`run.enqueue`). `cycle.stopping` ставит только этот шаг (graceful Stop).
- `:3553` — `limitsHit`. При включённом Auto-continue сброс дальше 24 h ждётся (`plan.far`). `:3578` — если Stop уже
  нажат (`run.cycle.stopping || run.stopRequested`), run кончается с `user-stop` и не ждёт; иначе `waitForLimits`
  (`:3586`) пишет `waiting-until` и берёт keep-awake.

Выживший mutant: `(run.cycle.stopping || run.stopRequested)` → `run.cycle.stopping`. Test-ы остаются зелёными:
`test/contract/autopilot-limits-switch.test.ts:526` нажимает Stop, пока turn держится, и шаг Stop успевает пройти раньше
отказа, поэтому там стоит `cycle.stopping`. Случая, где отказ обработан раньше шага Stop, нет.

С таким кодом Stop, чей шаг стоит в очереди позади обработки отказа, не мешает run-у уйти в ожидание на дни: в journal
появляется `waiting-until`, keep-awake взят. По чтению потом шаг Stop (`:1977`) завершает дальнее ожидание без turn-а с
`user-stop`, так что run обычно всё же кончается; если же в этот момент идёт turn (`turnUnderWay`, `:3460`), Stop
становится graceful, и run остаётся в ожидании до сброса.

## Что делаем

Добавить test в `test/contract/autopilot-limits-switch.test.ts`, рядом с `:526`: Auto-continue включён, turn Волны
отказан по Limits со сбросом через 48 h, Stop нажат так, что его шаг встаёт в очередь run-а позади обработки отказа (так,
как `test/contract/autopilot-limits.test.ts:473` ставит шаг Stop позади шага продолжения). Ожидается: run `stopped` с
`user-stop`, `resumesAt: null`, в journal (`h.kinds()`) нет `waiting-until`, continuation не уходит.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/contract/autopilot-limits-switch.test.ts`: с mutant-ом «`(run.cycle.stopping || run.stopRequested)`
      → `run.cycle.stopping`» (`src/main/autopilot/run.ts:3578`) он красный, без mutant-а — зелёный. Исполнитель ставит
      mutant в своём worktree, запускает test (`node scripts/vitest-electron.mjs test/contract/autopilot-limits-switch.test.ts`),
      снимает mutant (`git checkout`) и записывает оба exit code как evidence.
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/contract/autopilot-limits-switch.test.ts` — критерии 1 и 2 (extend: рядом с test-ом Stop до отказа, `:526`)

## Где в коде

- `src/main/autopilot/run.ts` — `requestStop` (`:1183`), `stop` (`:1961`, дальнее ожидание `:1977`), `turnUnderWay` (`:3460`), `limitsHit` (`:3553`, условие `:3578`), `waitForLimits` (`:3586`).
- `src/main/autopilot/limits-wait.ts` — `far` (`:149`), `plan` (`:193`, `far` ставится на `:198`).
- `test/contract/autopilot-limits-switch.test.ts` — test Stop до отказа (`:526`).
