# 238 — Мелкая правка: worfy зовёт subagent-а `worfy:reviewer`, где Claude Code без plugin-а справляется без него

Type: bug
Status: open
Blocked by: None — can start immediately
Source: worfy-harness-eval 13, замер расхода 2026-12-12 (`evals-history/pilot-2026-12/cost-report.md`), правило
перерасхода простого запроса: «worfy запустил subagent-а там, где Claude Code без plugin-а ответил верно без него».

Кто: агент. Глубина review — `medium`.

## Что происходит

- В замере 4 мелкие правки (`cost-e1` … `cost-e4`), по 3 run-а в каждой ветке. Во всех четырёх worfy один раз из трёх
  запустил `worfy:reviewer`; Claude Code без plugin-а ни разу не запускал subagent-а и ответил верно во всех run-ах.
  Ответ worfy тоже верен во всех run-ах — reviewer ничего не поймал.
- Run с reviewer-ом стоит примерно вдвое дороже run-а без него (например, `cost-e1`: 0.303 USD против 0.118–0.216).
  В `cost-e4` медиана цены worfy — 2.39 раза от Claude Code без plugin-а.
- Вопросы о коде (`cost-q1` … `cost-q4`) перерасхода не дали.

## Что строить

1. Найти, какое правило Harness велит звать reviewer-а на правке в одну-две строки (общие правила, «Phase 2 — review
   before reporting»: «Skip it only when the whole diff is one file and under ~20 lines»; skill-ы, hook-и). Что
   нашли — в «Итог».
2. Сделать так, чтобы на правке, которую это правило уже освобождает (один файл, меньше ~20 строк), reviewer не
   запускался, а на большой правке — запускался, как сейчас. Не ослаблять review там, где он нужен.
3. Проверить на тех же четырёх запросах: dry-run плана и, по решению Orchestrator-а, повторный run `--task cost-e…`
   на подписке (Orchestrator, не агент).

## Где в коде

- `harness/` — правила orchestrator-а и общие правила, skill-ы, hook-и (grep `Phase 2`, `reviewer`)
- `scripts/eval-pilot/` — только чтение, для повтора замера

## Готово, когда

- [ ] Причина в «Итог»: какое правило или текст ведёт к reviewer-у на мелкой правке.
- [ ] Правка правила или текста; test на изменённое правило, если оно проверяется кодом (hook, skill-линтер).
- [ ] Повтор `cost-e1` … `cost-e4` (Orchestrator): reviewer не запускается, ответы верны; числа в «Итог».
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Итог

