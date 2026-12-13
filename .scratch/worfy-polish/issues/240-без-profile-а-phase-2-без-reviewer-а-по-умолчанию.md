# 240 — Без profile-а Phase 2 не зовёт `worfy:reviewer` по умолчанию: в пилоте он стоил 3.51 USD и не снизил ложное «готово»

Type: task
Status: done 2026-12-13T01:07Z
PR: #2903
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
  - evidence: test-run pass · `bash harness/hooks/tests/rules-hooks.test.sh` exit 0 (396 passed; before the rule edit 5 FAIL, exit 1) · mac - · 1a47e4c49bdd956ed609e5605b40025fcfc5beea
  - evidence: test-run pass · `bash harness/hooks/tests/rules-hooks.test.sh` exit 0 (396 passed, after the lens line rewrap) · mac - · 5e74a79102281a05567cf6d48e3b61d6a23a0eb7
  - evidence: review pass · PR #2903 · - - · b8af85f3f7e225042cc6fcbec431511293513311
- [ ] Оценка экономии на наборе пилота в «Итог»: 3.514 USD прямых, цена `worfy` на решённый run (45.774 − 3.514) / 22
  = 1.921 USD вместо 2.081; повтор (пункт 4) — по решению Orchestrator-а.
  - evidence: commit pass · worfy-polish/240: result, saving estimate and evidence in the ticket · - - · bb319c9e927795d276c34bb6c1836b4171d5efcc
  - evidence: review pass · PR #2903 · - - · b8af85f3f7e225042cc6fcbec431511293513311
- [ ] `pnpm lint` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: test-run pass · `pnpm lint` exit 0; `pnpm typecheck` exit 0 · mac - · 1a47e4c49bdd956ed609e5605b40025fcfc5beea
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/49045837638/job/150868020695 · ci - · b8af85f3f7e225042cc6fcbec431511293513311

## Итог

**Правка** (`harness/hooks/rules/orchestrator.md`, три места):

- Phase 2 — новый пункт «No profile — no reviewer by default» первым в списке, до правил размера: когда `profile`
  выходит с кодом 3 (папку не покрывает ни один profile), `worfy:reviewer` не запускается, пока пользователь не
  попросит review. Session прогоняет test-ы проекта сама и пишет в отчёте одной строкой, что review subagent-ом не
  было и почему. Пункт кончается тем, что в проекте с profile-ом решают два правила размера, как были.
- Шаг 4 «Default loop»: «…unless the change is small enough to skip it there or no profile covers the directory».
- Раздел «Project profile», код `3`: в список отказов без profile-а добавлено «no reviewer unless the user asks
  (Phase 2)». Линзы для review без profile-а в пункте «Anything larger» помечены как линзы review, о котором
  попросил пользователь.

Правила Ticket-а 238 не тронуты: Phase 2 по-прежнему начинается с размера diff-а без новых test case-ов, тексты
«Small change» и «Anything larger» прежние, глубина review из Ticket-а побеждает размер. Исключение привязано только
к коду 3: сломанный profile или реестр (коды 1 и 2) исключения не получает. Папка, где у Harness нет реестра вовсе,
сейчас даёт код 1 — её переводит в «нет profile-а» Ticket 242; до него в такой папке Phase 2 прежняя.

**Test** (`harness/hooks/tests/rules-hooks.test.sh`, после блока Ticket-а 238). Проверки:
- пункт без profile-а есть дословно: код 3, без reviewer-а, test-ы сам, одна строка в отчёте, возврат к правилам
  размера в проекте с profile-ом;
- пункт стоит до «Small change»;
- исключение одно и не называет коды `1`, `2`, `4`;
- шаг 4 называет оба освобождения (прежняя дословная проверка шага 4 заменена новой строкой);
- код `3` в «Project profile» называет исключение.

До правки 5 FAIL (391 passed, exit 1), после — 396 passed, exit 0. Mutant-ы в своём worktree, каждый красный, файл
возвращён (первые два прогнаны одним запуском: 3 FAIL, по текстам сообщений 2 от первого и 1 от второго):
1. Исключение на коды `1` или `3` — 2 FAIL (дословный пункт и проверка кодов).
2. Шаг 4 без «or no profile covers the directory» — 1 FAIL.
3. Пункт без profile-а перенесён после «Anything larger» — 1 FAIL.

**Оценка экономии на наборе пилота** (`evals-history/pilot-2026-12/cost-breakdown.md`): `worfy:reviewer` — 12 вызовов,
3.514 USD (False «done» 3.111, SCBench 0.403). Без них цена `worfy` на решённый run — (45.774 − 3.514) / 22 = 1.921 USD
вместо 2.081 (−7.7 %), при условии, что решено по-прежнему 22 из 54. Ходы главной Session-и вокруг review (бриф,
чтение вердикта) в оценку не входят — экономия может быть больше. Повтор False «done» и SCBench с `--branch worfy`
(пункт 4) — по решению Orchestrator-а; код не может проверить, зовёт ли модель reviewer-а.
