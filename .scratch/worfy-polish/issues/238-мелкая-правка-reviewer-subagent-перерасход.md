# 238 — Мелкая правка: worfy зовёт subagent-а `worfy:reviewer`, где Claude Code без plugin-а справляется без него

Type: bug
Status: done 2026-12-12T23:17Z
PR: #2889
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
  - evidence: commit pass · worfy-polish/238: size the review exemption without the tests · - - · f29552d2db1a7c729ba16d7e7ac60d0566b177fd
  - evidence: review pass · PR #2889 · - - · aa48a34d2e829ba504f6e9ac8ff1e10f64d12b38
- [ ] Правка правила или текста; test на изменённое правило, если оно проверяется кодом (hook, skill-линтер).
  - evidence: test-run pass · `bash harness/hooks/tests/rules-hooks.test.sh` exit 0 · mac - · f29552d2db1a7c729ba16d7e7ac60d0566b177fd
  - evidence: review pass · PR #2889 · - - · aa48a34d2e829ba504f6e9ac8ff1e10f64d12b38
- [x] Повтор `cost-e1` … `cost-e4` (Orchestrator): reviewer не запускается, ответы верны; числа в «Итог».
  - evidence: review pass · PR #2889 · - - · aa48a34d2e829ba504f6e9ac8ff1e10f64d12b38
  - evidence: test-run pass · `pnpm eval:pilot -- --task cost-e1-clear-cookie-max-age --task cost-e2-cookie-max-age-null --task cost-e3-forwarded-host-list --task cost-e4-send-205 --branch worfy --branch bare-bypass --runs 3` EVAL_EXIT=0, «runs: 24 counted»; 0 subagents in all 24 runs, solved 24/24; `node scripts/eval-pilot/overspend.mjs` exit 0: no overspend on cost-e1…e4; results folder 2026-12-12T23-19-45-824Z (raw, outside the repo) · mac - · 47411d7e96900b0b03b0847f38309617d5b0c5d7
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: test-run pass · `pnpm lint && pnpm typecheck` exit 0 · mac - · f29552d2db1a7c729ba16d7e7ac60d0566b177fd
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/49029922339/job/150816072357 · ci - · aa48a34d2e829ba504f6e9ac8ff1e10f64d12b38

## Итог

**Причина.** В run-ах замера нет ни одного skill-а (столбец Skills — `none` во всех run-ах
`cost-report.md`), так что reviewer-а зовут правила, которые hook `SessionStart` даёт главной Session-и:
`harness/hooks/rules/orchestrator.md`. Два места:

- «Phase 2 — review before reporting» начиналась с приказа «Run a `worfy:reviewer` agent over the diff»,
  а освобождение стояло одной оговоркой после него: «Skip it only when the whole diff is one file and
  under ~20 lines».
- Шаг 4 «Default loop» — «Review before reporting (Phase 2).» — без условий.

Главное: ни одна из четырёх правок замера под это освобождение не попадает. Каждый prompt
(`scripts/eval-pilot/tasks/cost-e1…e4/prompt.md`) просит исправление в коде Express **и** test-ы рядом
с существующими — это всегда два файла (`lib/…` и `test/…`). По букве правила reviewer нужен во всех 12
run-ах. Session-и следовали ему в 4 run-ах из 12 и пропускали в 8. Посылка Ticket-а «правило уже
освобождает эту правку» неверна: если только сделать освобождение «ясным», reviewer пойдёт во все run-ы,
и расход вырастет.

**Правка** (`harness/hooks/rules/orchestrator.md`):

- Phase 2 начинается с решения: сначала размер diff-а без новых test case-ов. Новые блоки `it`/`test`,
  которые только проверяют эту правку, в счёт не идут — в новом test-файле и в существующем.
- Любая другая правка test-ов считается как код: изменённая, удалённая или пропущенная проверка или
  test, helper, fixture, mock, конфигурация test-ов.
- Остаток — один файл и меньше ~20 строк: отчёт без `worfy:reviewer`.
- Ticket, который называет глубину review, ревьюится на этой глубине при любом размере.
- Всё крупнее — reviewer по всему diff-у, test-ы включены; линзы, параллельные линзы и запрет заменять
  review своей проверкой — как были.
- Шаг 4 «Default loop» говорит, что маленькую правку можно не ревьюить.

Review не ослаблен там, где правка кода больше одного файла или ~20 строк: правило для неё то же.
Расширено одно: новые test case-ы, добавленные к маленькой правке, больше не превращают её в «большую».
Изменённая или ослабленная проверка в существующем test-е по-прежнему считается.

**Test.** Текст правил проверяет `harness/hooks/tests/rules-hooks.test.sh`. Новый блок «Phase 2»
проверяет шесть вещей:
- раздел открывается размером без новых test case-ов, а прочие правки test-ов считаются;
- ticket с глубиной review ревьюится на ней;
- фразы «since running them checks them» нет;
- маленькая правка идёт без reviewer-а;
- крупная — с reviewer-ом по всему diff-у;
- шаг 4 называет освобождение.

Первый раунд: до правки 4 FAIL (exit 1), после 390 passed, exit 0. Rework после review (счёт по test
case-ам, а не по файлам; глубина review из Ticket-а): до правки 3 FAIL (exit 1), после 392 passed,
exit 0. Пять mutant-ов в своём worktree, каждый красный, файл возвращён:
1. Шаг 4 вернули к «Review before reporting (Phase 2).».
2. Счёт снова с test-ами.
3. Reviewer крупной правки смотрит только код.
4. Убрано предложение «Every other test edit counts like code».
5. Убрано правило о глубине review из Ticket-а.

**Что проверит поведение.** Код не может проверить, зовёт ли модель reviewer-а. Это проверит повтор
замера `scripts/eval-pilot` с `--family cost --task cost-e1-clear-cookie-max-age … cost-e4-send-205`
(пункт 3, Orchestrator). Ожидание: 0 run-ов с `worfy:reviewer` в ветке `worfy`, ответы верны.

**2026-12-13: повтор замера выполнен** (Orchestrator, на подписке, origin/main 47411d7e9 — с правилом этого Ticket-а).
24 run-а: `cost-e1` … `cost-e4`, ветки `worfy` и `bare-bypass`, по 3 run-а. EVAL_EXIT=0, «runs: 24 counted».
Ни в одном run-е нет subagent-а (`worfy:reviewer` не запускался ни разу; до правки — 4 run-а из 12 в ветке `worfy`),
верно решены 24 из 24. Отчёт `overspend.mjs`: перерасхода нет ни на одной из четырёх правок.

| Запрос | медиана `worfy`, USD | медиана `bare-bypass`, USD | отношение (было 2026-12-12) |
| --- | --- | --- | --- |
| cost-e1-clear-cookie-max-age | 0.162 | 0.120 | 1.35 (1.83) |
| cost-e2-cookie-max-age-null | 0.175 | 0.167 | 1.05 |
| cost-e3-forwarded-host-list | 0.156 | 0.168 | 0.93 |
| cost-e4-send-205 | 0.151 | 0.118 | 1.28 (2.39) |

Сырые записи run-ов — вне репозитория. Остаток разницы цены — больше token-ов на ход у `worfy` (правила и hook-и в
контексте: 206–237 тыс. против 124–177 тыс.), это не subagent и не предмет этого Ticket-а.
