# 277 — Два плавающих test-а: меню Modes и e2e обзора Epic-а

Type: task
Status: open
Blocked by: —
Source: проверка PR #3243 и отчёт по PR #3244, 2026-12-22

Кто: агент. Глубина review — `low`.

## Что происходит

- `test/unit/modes-menu.test.tsx`, «a press outside closes the menu and writes nothing; a second click on the button
  closes it too» — красный примерно один раз из десяти. На main (6f8553cbc) с `--repeats 9` — в двух сериях из трёх:
  после второго нажатия меню ещё в DOM с `data-starting-style`.
- `test/e2e/epic-overview.spec.ts:186` — красный дважды подряд на main в run 50950222616 (после #3214), job
  157291290785. На retry самый длинный кадр 515,7 мс; на первой попытке 37,3 мс, то есть причина там другая. Следующие
  run-ы main зелёные.

## Готово, когда

- [ ] Причина первого test-а названа и исправлена; 10 запусков с `--repeats 9` под нагрузкой зелёные; mutant «второе
      нажатие не закрывает меню» красный.
- [ ] Причина красного `epic-overview` названа по журналу job-а и исправлена, или test внесён в quarantine с этим
      тикетом как владельцем.
- [ ] CI PR-а зелёный.

## Где в коде

- `test/unit/modes-menu.test.tsx`
- `src/renderer/theme/kit/Menu.tsx`
- `test/e2e/epic-overview.spec.ts`
