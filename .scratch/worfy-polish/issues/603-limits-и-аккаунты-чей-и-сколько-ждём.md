# 603: Limits и аккаунты: чей аккаунт спрашиваем и сколько ждём

Type: task
Status: claimed 2026-12-30T14:44Z
Branch: worfy-polish/603
Blocked by: None — can start immediately
Source: остатки worfy-polish 568, 570, 576, 581, 583 и 534, проверены по коду 30 декабря 2026

Кто: агент. Глубина review — `high`. Номера строк — по head-у batch 68 (6a15402ea), места искать по словам.

## Что получает человек

Работа не стоит днями из-за чужого окна Limits, и время ожидания показано в поясе того компьютера, за которым сидит человек.

## Что строить

1. `src/shared/autopilot/resume-at.ts:132-143`: названный reset прошёл, своё окно свободно, а другое (`seven_day_opus`) отказывает — после первой попытки ждём его, иногда днями. И наоборот: отказ одним текстом при окне со свободной долей и без статуса повторяется каждые 30 минут до 24 часов. Решить оба случая одной функцией; окно модели, на которой Session не работает, ждать нельзя.
2. `src/main/assistant/actions/closed-list.ts:210`: перед пробуждением Orchestrator-а читаются Limits аккаунта, который выбран в Project, а не того, под которым он работает. Они расходятся после смены аккаунта.
3. `src/main/assistant/actions/limits-waits.ts:167`: время ожидания с Linked machine отформатировано в её поясе. Передавать время числом, форматировать в окне; старая сборка на другой стороне по-прежнему показывает строку.
4. `src/main/projects/accounts.ts:172`: два окна подтвердили смену аккаунта одновременно и не ждут друг друга перед записью.

По каждому пункту: сначала красный test. Красным не стал — пункт неверен, в «Итог» — почему, и код не меняется.

## Где в коде

- `src/shared/autopilot/resume-at.ts`, `src/shared/agent/limits.ts`
- `src/main/assistant/actions/`, `src/main/projects/accounts.ts`
- `docs/features/autopilot.md`, `limits-ledger.md` и русские страницы

## Готово, когда

- [ ] Все test-ы, которые импортируют `resume-at`, `limits-wait`, `limits-gate`, `agent/limits`, и каждый contract test про Autopilot зелёные: список и exit code — в «Итог».
- [ ] На каждый верный пункт — test, красный без правки, и mutant в «Итог».
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
