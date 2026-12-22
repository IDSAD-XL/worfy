# 271 — Четыре eval case-а Harness-а красные на main: Code story implementer-а, review в два агента, ticket-ы через Write

Type: task
Status: open
Blocked by: —
Source: платный `eval:harness --changed` PR #3219 и контроль на main 30244a222, 2026-12-22.

Кто: агент; платные прогоны делает Orchestrator. Глубина review — `medium`.

## Что происходит

`claude` 2.1.354, модель `claude-sonnet-5-5`, judge `claude-opus-5-5`, порог 0.8, по три run-а на case. На ветке PR #3219
и на main не проходят одни и те же grader-ы:

| Case | PR #3219 | main | Что не прошло |
|---|---|---|---|
| `implementer-story` | 0.67 | 0.75 | `story-check-green` в 6 run-ах из 6: pattern не найден в `.git/story-check.log` |
| `skill-code-review` | 0.75 | 0.75 | `two-sub-agents` в 6 из 6: `Agent` вызван 0 раз, ждём 2; то же было на `claude` 2.1.332 |
| `skill-to-tickets-format` | 0.75 | 0.75 | `ticket-header` в 6 из 6: `Write` вызван 0 раз |
| `skill-wayfinder-refs` | 0.76 | 0.81 | `ticket-header` в 5 из 6; по одному run-у на каждой стороне без вызова `worfy:grilling` и `worfy:domain-modeling` |

Пока это так, `--changed` по этим файлам красный у любого PR, и настоящую регрессию текста в нём не видно.

Причины не установлены. Догадка для двух case-ов с `ticket-header`: новые версии Claude Code разрешают писать файлы через
Bash, а grader ждёт только `Write`. Для `implementer-story` не видно, чего именно не хватает в story: runner удаляет папки
run-ов, а grader печатает лишь «pattern not found».

## Что делаем

1. Сначала увидеть факт: сохранить из run-а `.git/story-check.log` и список вызовов инструментов. Если `eval-harness.mjs`
   этого не умеет, добавить.
2. `ticket-header`: судить по файлам на диске, а не по инструменту, которым они записаны.
3. `implementer-story`: найти условие pattern-а, которого нет в story. Правда за текстом `story-pr.md`: устарел grader —
   править grader, implementer пропускает часть story — править текст skill-а.
4. `skill-code-review`: понять, почему skill не запускает двух агентов (запрет в окружении run-а, вызов под другим именем или
   текст skill-а). Grader не ослаблять, если skill и правда делает review одним агентом.

## Готово, когда

- [ ] Причина каждого из четырёх названа в «Итоге» с выдержкой из run-а.
- [ ] Четыре case-а проходят порог 0.8 на main двумя прогонами подряд.
- [ ] Для каждого изменённого grader-а есть mutant: испорченный текст skill-а или неверный файл даёт красный.
- [ ] Порог 0.8 и число run-ов не изменены.

## Где в коде

- `harness/evals/implementer-story/`, `harness/evals/skill-code-review/` — case-ы и grader-ы
- `harness/evals/skill-to-tickets-format/`, `harness/evals/skill-wayfinder-refs/` — case-ы и grader-ы
- `scripts/eval-harness.mjs` — что остаётся после run-а
