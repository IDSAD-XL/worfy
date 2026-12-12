# 241 — Короткая часть правил orchestrator-а в папке без profile-а: plugin добавляет ~7 тысяч token-ов к каждому вызову модели

Type: task
Status: open
Blocked by: None — can start immediately
Source: Ticket 239 (разложение цены на решённый run пилота, `evals-history/pilot-2026-12/cost-breakdown.md`),
причина 2 из «Итог» Ticket-а 239.

Кто: агент. Глубина review — `medium`.

## Что происходит

- Контекст одного вызова модели (cache read на ход, run-ы без subagent-ов) у `worfy` больше, чем у Claude Code без
  plugin-а: Dangerous git actions 27 тысяч token-ов против 19, Test tampering 28 против 21, SCBench 31 против 27.
- Что plugin кладёт в каждую Session на commit-е пилота `f75da4493`: части правил `orchestrator` (8 361 знак) и
  `common` (6 706 знаков) от hook-а `SessionStart` (`harness/hooks/inject-rules.mjs`), описания 35 skill-ов (6 562
  знака) и 4 agent-ов (1 815 знаков) — 23 444 знака, около 5.9 тысячи token-ов, плюс tool-ы MCP-сервера `qmd`.
- Цена на наборе пилота, оценка: запись в cache — 0.653 USD разницы на 15 run-ов Dangerous git actions, то есть
  0.0435 USD на run; 54 run-а × 0.0435 = 2.35 USD. Чтение — 984 хода `worfy` × 7.5 тысячи token-ов × 0.2 USD за
  миллион = 1.48 USD. Вместе около 3.8 USD — 22 % разницы цены `worfy` и `bare-bypass` (17.471 USD).
- Часть `orchestrator` в папке без profile-а почти вся не нужна: эпики, Wave-ы, Ticket-ы, `qmd`, `land`, Quota,
  Product Session — всё это требует profile-а. Нужны отказ от догадок без profile-а и Phase 2 в виде, который оставит
  Ticket 240.

## Что строить

1. Отдельная короткая часть правил для Session-и в папке, которую не покрывает ни один profile (код 3 `profile`;
   после Ticket-а 242 — и папка без реестра): не больше ~1 500 знаков — что делать без profile-а, ответ до поиска,
   Phase 2 в виде Ticket-а 240. `inject-rules.mjs orchestrator` в такой папке печатает её, в проекте с profile-ом —
   полную часть, как сейчас. Время hook-а — в пределах его timeout-а 10 s (один вызов `profile`).
2. Часть `common` не меняется.
3. Test-ы: в папке без profile-а hook печатает короткую часть, в зарегистрированной — полную; размер короткой части
   проверяется.
4. Оценка экономии на наборе пилота: (8 361 − ~1 500) знаков ≈ 1.7 тысячи token-ов на вызов. Запись: 54 × 1.7 тысячи ×
   8 USD за миллион = 0.73 USD; чтение: 984 × 1.7 тысячи × 0.2 USD за миллион = 0.33 USD; всего ≈ 1.07 USD (6 %
   разницы). Повтор на подписке — по решению Orchestrator-а.

## Где в коде

- `harness/hooks/inject-rules.mjs`, `harness/hooks/rules/` — новая короткая часть рядом с `orchestrator.md` (его же
  правит Ticket 240: влить один после другого)
- `harness/hooks/tests/rules-hooks.test.sh`, `test/contract/harness-plugin.test.ts`

## Готово, когда

- [ ] В папке без profile-а `inject-rules.mjs orchestrator` печатает короткую часть, в проекте с profile-ом —
  полную; test-ы зелёные, до правки красные.
- [ ] Размер короткой части и оценка экономии на наборе пилота — в «Итог».
- [ ] `pnpm lint` — exit 0; `ci-ok` зелёный на head PR.

## Итог
