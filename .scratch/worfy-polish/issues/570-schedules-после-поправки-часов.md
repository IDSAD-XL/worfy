# 570: Schedule не запускается лишний раз после поправки часов

Type: task
Status: open
Blocked by: 528
Source: review worfy-polish/528 (PR #3562), находки уровня low, 2026-12-28

Кто: агент. Глубина review — `high`: лишний запуск тратит лимит.

## Что делаем

1. Schedule с датой каждый час, созданный, пока часы отставали, после поправки делает один лишний догоняющий запуск (`src/main/schedules/scheduler.ts:600`).
2. Часы ушли вперёд, потом назад: дата, записанная как Missed, запускается ещё раз (`src/main/schedules/store.ts:259`).
3. «Remove from queue» во время Wave нельзя отменить: ⌘Z возвращает строку, пока Autopilot до неё не дошёл.
4. Причина отказа в `limits.ts:337` и `orchestrator-continue.ts:264` называет время, а не «позже».

## Готово, когда

- [ ] Пункты 1–2: случайные последовательности сдвигов часов из test-а 528 держат и эти правила; test красный без исправления.
- [ ] Пункты 3–4: test на каждый.
- [ ] Фраза о часах в `docs/features/schedules.md` и на русской странице верна. CI PR-а зелёный.

## Где в коде

- `src/main/schedules/scheduler.ts`, `store.ts`; `src/main/agent/limits.ts`, `orchestrator-continue.ts`
