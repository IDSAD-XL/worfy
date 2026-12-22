# 294 — Case trigger-diagnosing-bugs-1 красный: agent чинит сам и не вызывает skill

Type: task
Status: open
Blocked by: —
Source: платный eval batch #3248 и сравнение с main, 2026-12-22

Кто: агент; платный run делает Orchestrator. Глубина review — `medium`.

## Что происходит

`trigger-diagnosing-bugs-1` на main (ba5119db1) получил 0.63 в четырёх run-ах: три из четырёх по 0.50, agent не вызвал
`diagnosing-bugs`. На объединённой ветке #3248 те же 0.63, на её прежнем head-е 0.50 в трёх run-ах. Текст skill-а batch не
меняет. Соседний case `trigger-diagnosing-bugs-2` в этом же run-е порог прошёл.

## Что делаем

1. Разобрать run-ы через `scripts/eval-trace-excerpt.mjs`: что agent сделал вместо вызова.
2. Решить: описание skill-а (`description` в `SKILL.md`) не называет эту просьбу, или prompt case-а так мал, что skill не
   нужен. Править одно из двух, порог и число run-ов не менять.

## Готово, когда

- [ ] Причина названа в «Итоге» с выдержкой из run-а.
- [ ] Case проходит порог 0.8 двумя прогонами подряд; `trigger-diagnosing-bugs-2` и `-not` остаются зелёными.
- [ ] CI PR-а зелёный.

## Где в коде

- `harness/skills/diagnosing-bugs/SKILL.md`
- `harness/evals/trigger-diagnosing-bugs-1/`
