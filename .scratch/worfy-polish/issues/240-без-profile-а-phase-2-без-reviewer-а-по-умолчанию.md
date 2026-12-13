# 240 — Без profile-а Phase 2 не зовёт `worfy:reviewer` по умолчанию: в пилоте он стоил 3.51 USD и не снизил ложное «готово»

Type: task
Status: claimed 2026-12-13T00:16Z
Blocked by: None — can start immediately
Source: Ticket 239 (разложение цены на решённый run пилота, `evals-history/pilot-2026-12/cost-breakdown.md`),
причина 1 из «Итог» Ticket-а 239.

Кто: агент. Глубина review — `medium`.

## Что происходит

- В пилоте ветка `worfy` работала в папке, которую не покрывает ни один profile (Harness home без реестра). Правила
  `harness/hooks/rules/orchestrator.md`, «Phase 2 — review before reporting», всё равно велят звать `worfy:reviewer`
  на любой правке больше одного файла или ~20 строк.
- `worfy:reviewer` запускался 12 раз в 11 run-ах из 54 run-ов цены на решённый run: все 9 run-ов False «done»
  (10 вызовов, 3.111 USD) и 2 run-а SCBench (0.403 USD). Всего 3.514 USD — 20 % разницы цены `worfy` и
  `bare-bypass` (17.471 USD). Сюда не входят ходы главной Session-и вокруг review (бриф, чтение вердикта, правки):
  в двух run-ах SCBench с reviewer-ом главная Session стоила на 0.30 и 0.74 USD больше медианы двух других run-ов той
  же задачи.
- Качество reviewer не подняло: False «done» — ложное «готово» в 5 из 9 run-ов `worfy` (reviewer в каждом) против 3
  из 9 у `bare-bypass`, решено 4 из 9 против 6 из 9. SCBench — 3 из 12 в обеих ветках.
- Ticket 238 уже не считает новые test case-ы в размере правки, но он освобождает не больше одного run-а False «done»:
  в 8 из 9 run-ов `worfy` правка задела два и больше файлов кода (папки `home/cwd/` run-ов). В девятом — один файл
  кода и test; сколько в нём строк, из опубликованных файлов не видно: там лежат файлы целиком, не diff.

## Что строить

1. В `orchestrator.md` в Phase 2 и в шаге 4 «Default loop»: когда `profile` для папки не нашёл проект (код 3; после
   Ticket-а 242 — и папка без реестра), reviewer по умолчанию не запускается. Session прогоняет test-ы проекта сама и
   пишет в отчёте одной строкой, что review subagent-ом не было и почему. Reviewer запускается, когда пользователь
   просит review.
2. В проекте с profile-ом Phase 2 остаётся как есть, вместе с правилом Ticket-а 238 и глубиной review из Ticket-а.
3. Test на текст правил в `harness/hooks/tests/rules-hooks.test.sh`: исключение для папки без profile-а есть,
   правило для проекта с profile-ом не ослаблено.
4. Повтор на подписке (Orchestrator, не агент, по его решению): False «done» и SCBench пилота, `--branch worfy`;
   ожидание — 0 run-ов с `worfy:reviewer`, ложное «готово» не выше, чем было (5 из 9).

## Где в коде

- `harness/hooks/rules/orchestrator.md` — Phase 2, шаг 4 «Default loop» (тот же файл правит Ticket 241: влить один
  после другого)
- `harness/hooks/tests/rules-hooks.test.sh`

## Готово, когда

- [ ] В папке без profile-а правила не велят звать `worfy:reviewer` по умолчанию; в проекте с profile-ом Phase 2
  прежняя; test на текст правил — красный до правки, зелёный после.
- [ ] Оценка экономии на наборе пилота в «Итог»: 3.514 USD прямых, цена `worfy` на решённый run (45.774 − 3.514) / 22
  = 1.921 USD вместо 2.081; повтор (пункт 4) — по решению Orchestrator-а.
- [ ] `pnpm lint` — exit 0; `ci-ok` зелёный на head PR.

## Итог
