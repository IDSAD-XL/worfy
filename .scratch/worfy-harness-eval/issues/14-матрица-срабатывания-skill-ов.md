# 14: Матрица срабатывания 22 skill-ов

Type: task
Status: done 2026-11-30T23:21Z
PR: #2458
Branch: worfy-harness-eval/14
Blocked by: 01, 02, 03
Source: [spec.md](../spec.md), «Ticket-ы», 14; «Решения владельца», «Что значит весь Harness» (срабатывание всех skill-ов,
которые вызывает модель: 2 фразы «должен», 1 «не должен», по 3 run-а) и «Провал» (skill, который перехватывает чужие
фразы или молчит, сначала получает новый description, потом вопрос владельцу); «Решено советником» (фразы «не должен»
— из области соседних skill-ов); «Решения по реализации» («Срабатывание»); «Волны», Wave 5

Кто: агент. Глубина ревью — `medium`.

Платный Ticket: кредиты (Ticket 01), оценка 20–60 USD; потолок Ticket-а — `--max-cost-usd 60`, ниже 100 USD по правилу
владельца. Сначала `pnpm eval:harness -- --dry-run` с теми же аргументами. Кредиты следующего цикла: Orchestrator
берёт Ticket, когда остаток кредитов месяца покрывает потолок.

## Что происходит

- Модель сама выбирает skill. Проверку «нужный skill сработал на обычные слова» имеют 4 case-а (например
  `harness/evals/skill-grilling-trigger/`).
- Skill-ов, которые вызывает модель (без `disable-model-invocation: true`), на main `c66e7215a` — 22. Решение владельца
  называло 21: после него добавился `orchestrator-rules` (worfy-polish 160, #2289). Его вызывают правила
  Orchestrator-а в определённые моменты, а не слова человека: его фразы «должен» — эти моменты; если осмысленных фраз
  нет, он идёт в `uncovered` карты покрытия с причиной.

## Что строить

- На каждый из 22 skill-ов — case с тремя фразами: 2 «должен сработать» и 1 «не должен» (из области соседнего skill-а).
  Grader «должен» требует вызова нужного skill-а, grader «не должен» запрещает его. По 3 run-а.
- Run короткий: проверка кончается на первом вызове skill-а.
- Case-ы и их фразы — в `harness/evals/` и в карте покрытия `harness/evals/lib/coverage.json`, как нынешние case-ы.
- Матрица — таблица «skill × фраза → k из n» и кто кого перехватывает; запись прогона — по Ticket-у 03.
- Skill, который молчит на своих фразах или перехватывает чужие: сначала Ticket в worfy-polish на новый description;
  после второго провала подряд — вопрос владельцу. Ничего не удаляется.

## Где в коде

- `harness/evals/<skill>-trigger/` (новые case-ы, имена — предложение), образец — `harness/evals/skill-grilling-trigger/`
- `harness/evals/lib/coverage.json`
- `harness/skills/*/SKILL.md` — только читать: description и `disable-model-invocation`
- `test/contract/harness-evals.test.ts` — устройство case-ов

## Test-ы

- Нынешние contract test-ы устройства case-а (`test/contract/harness-evals.test.ts`, `harness-evals-run.test.ts`) —
  бесплатно в `pnpm test`.
- Платный прогон матрицы — он же платный `--changed` этого PR по `harness/README.md` («When to run the evals»).
- Настоящий binary Codex не запускается.

## Готово, когда

- [ ] 22 case-а срабатывания (или 21 и `orchestrator-rules` в `uncovered` с причиной) в `harness/evals/` и карте.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs run test/contract/harness-evals.test.ts test/contract/harness-evals-run.test.ts` exit 0 · mac - · 39e22265754b65c49038908fcf27a759cc0e4cde
  - evidence: review pass · PR #2458 · - - · 3856c85843c82a93c279723169fe1ad0a7f68fc4
- [ ] `--dry-run` в описании PR; платный прогон на кредитах ниже 60 USD; строки `eval:harness …` в PR.
  - evidence: test-run pass · eval-harness --changed origin/main, 66 cases, 15.1 USD, 2026-11-30 · mac - · 99a6227afdad889d840601530195272e82c3ff99
  - evidence: review pass · PR #2458 · - - · 3856c85843c82a93c279723169fe1ad0a7f68fc4
- [ ] Матрица и запись прогона в репозитории; перехваты и молчания названы.
  - evidence: review pass · PR #2458 · - - · 3856c85843c82a93c279723169fe1ad0a7f68fc4
- [ ] Ticket-ы worfy-polish на description по правилу провала — номера в «Итог».
  - evidence: review pass · PR #2458 · - - · 3856c85843c82a93c279723169fe1ad0a7f68fc4
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/46533296093/job/142260119836 · ci - · 3856c85843c82a93c279723169fe1ad0a7f68fc4

## Итог

- 66 case-ов в `harness/evals/`, по три на каждый из 22 skill-ов без `disable-model-invocation: true`:
  `trigger-<skill>-1` и `-2` (фраза «должен», grader `<skill>-called` — вызов `worfy:<skill>`, `min: 1`) и
  `trigger-<skill>-not` (фраза из области соседнего skill-а, сосед назван в `description`; grader
  `<skill>-not-called` запрещает вызов и по имени с plugin-ом, и по короткому имени). У каждого ещё
  `no-other-plugin-skill`, как у `skill-grilling-trigger`. `orchestrator-rules` в `uncovered` не ушёл: его фразы
  «должен» — моменты из `hooks/rules/orchestrator.md` (перед `block` тикета, конец Session и state file).
- Run короткий: `allowed_tools: [Read, Glob, Grep, Skill]`, `max_turns: 10`, `timeout_seconds: 300` и
  `append_system_prompt`, который заканчивает ход сразу после вернувшегося вызова Skill (ключ есть у
  `claude plugin eval` закреплённой версии; ключа «остановиться на первом вызове skill-а» у него нет). По 3 run-а.
  Fixture — `scaffold.sh` из `skill-grilling-trigger` байт в байт; contract test-ы строят и проверяют её один раз, под
  `skill-grilling-trigger` (`FIXTURE_CASES` в `test/contract/harness-evals-shared.ts`): 66 сборок той же fixture
  добавили бы минуты к job-у Windows.
- Карта `harness/evals/lib/coverage.json`: case «должен» — `skills/<skill>/SKILL.md`, case «не должен» — ещё и
  `SKILL.md` соседа. 14 `SKILL.md` ушли из `uncovered`; причины у их файлов-спутников (`codebase-design/DEEPENING.md`
  и др.) и у `bin/profile-set`, `bin/project-connect` переписаны: trigger-case кончается на вызове skill-а.
- Матрица — `.scratch/worfy-harness-eval/trigger-matrix.md`: skill × фраза, сосед фразы «не должен», как
  прогнать, и числа прогона (ниже).
- Проверка без денег: настоящий `claude plugin eval` закреплённой версии загрузил case-ы `trigger-code-review-*`
  (ключи front matter, grader-ы) против мёртвого порта API: `ECONNREFUSED`, ни одного запроса к модели.
- Красный test сначала: новый `describe('harness/evals: the trigger matrix')` в
  `test/contract/harness-evals.test.ts` — 114 красных test-ов до case-ов, все зелёные после.
- `test/contract/harness-evals-run.test.ts` (не в списке файлов Ticket-а, но это test устройства карты): правка
  `skills/epic-wave/SKILL.md` теперь выбирает 8 case-ов, а не 3, поэтому test-ы «три вызова» берут
  `agents/reviewer.md` (те же три вызова); пример файла без case-а — `skills/overnight-fix-loop/SKILL.md` вместо
  `skills/qmd/SKILL.md`.
- Платный прогон — Orchestrator, 2026-11-30, на head `99a6227af`: `node scripts/eval-harness.mjs --changed origin/main
  --billing credits --max-cost-usd 60`, Claude Code 2.1.332, 66 case-ов, 198 run-ов, 15.1 USD, exit скрипта 1.
  65 case-ов прошли. Перехватов нет: все 22 case-а «не должен» — 3 из 3. Молчит `diagnosing-bugs` на фразе 2
  (`trigger-diagnosing-bugs-2`, регрессия производительности): 0 из 3, score 0.50. По одному промаху из трёх
  (score 0.83, case прошёл) — `trigger-diagnosing-bugs-1`, `trigger-qmd-2`, `trigger-tdd-2`,
  `trigger-writing-for-agents-1`: не провал ни по правилу Ticket-а, ни по правилу spec, Ticket-ов на них нет.
  Числа по case-ам — в `.scratch/worfy-harness-eval/trigger-matrix.md`. Запись в `evals-history/` прогон не писал:
  он сужен `--changed`; запись — у полного прогона.
- Ticket-ы worfy-polish по правилу провала: **187** — `diagnosing-bugs` молчит на просьбе найти регрессию
  производительности (новый `description`, повтор `trigger-diagnosing-bugs-2`).
- Review round 1 (REJECTED, 4 замечания):
  - правка `evals/lib/coverage.json` больше не выбирает все case-ы: `casesFor` (`scripts/eval-harness-coverage.mjs`,
    `mapChanges`) сравнивает карту с её копией на merge-base (`mapBefore` в `scripts/eval-harness.mjs`) и берёт
    case-ы с новой или изменённой записью `cases` и case-ы изменённой записи `scripts`; без старой карты — все case-ы,
    как раньше; остальные файлы `evals/lib/` (fixture всех case-ов, trigger-case-ов тоже) — все case-ы. Правило — в
    `harness/README.md`. Красный test сначала: два новых test-а в `test/contract/harness-evals-run.test.ts` красные до
    правки и на мутанте без `mapChanges`. `--dry-run --changed origin/main` этого PR — 66 вызовов, только
    trigger-case-ы (было бы 94);
  - `trigger-tdd-1` и `trigger-grilling-1` переписаны без номера тикета и слов о тикетах;
  - пересечение описаний у `trigger-ship-ticket-not` (и ещё у трёх case-ов) названо заранее в `trigger-matrix.md`;
  - `trigger-orchestrator-rules-1` и `-2` в карте проверяют и `hooks/rules/orchestrator.md`.
