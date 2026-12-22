# 257 — Eval-дети не наследуют `WORFY_STATUS_BY_APP` и `WORFY_SESSION_KIND`

Type: bug
Status: done 2026-12-22T04:39Z
PR: #3248
Branch: worfy-polish/257
Blocked by: —
Source: max-review 2026-12-21 (Orchestrator) — вердикт REJECTED по Epic-у worfy-adaptive-rules, находка (1), обе
модели, sceptic подтвердил.

Кто: агент. Глубина review — `medium`.

## Что происходит

- `cleanEnv` (`scripts/eval-run-env.mjs:81-82`) убирает из окружения eval-детей только `SESSION_VARIABLES`
  (`scripts/eval-run-env.mjs:50-62`) — переменные Claude Code. Переменных worfy там нет.
- worfy запускает Orchestrator с `WORFY_STATUS_BY_APP=1`, и его Bash отдаёт её каждому процессу, в том числе
  `pnpm eval:harness`. Hook `stage-lines.mjs` с ней молчит (`harness/hooks/stage-lines.mjs:179`), поэтому eval case
  `status-block` (`harness/evals/status-block/case.yaml`), запущенный из Orchestrator-а, красный только из-за этого.
- `WORFY_SESSION_KIND` уходит так же: с `product` hook-и `stage-lines.mjs:178` и `after-compact.mjs:340` молчат,
  `inject-rules.mjs:80` выбирает правила по ней.
- Репозиторий уже знает эту утечку: contract test убирает обе переменные из своего окружения
  (`test/contract/codex-parity.test.ts:374-379`, `MACHINE_VARIABLES`).
- `WORFY_EPIC` worfy ставит Session-у Wave (`src/main/vendors/session.ts:18`, `src/main/vendors/claude/options.ts:418`),
  а hook `after-compact.mjs` по ней выбирает Epic (`harness/hooks/after-compact.mjs:390`): eval case, который проверяет
  after-compact, из Session Wave увидел бы Epic этой Wave вместо Epic-а своего fixture-а.

## Что делаем

1. Добавить в `SESSION_VARIABLES` `WORFY_STATUS_BY_APP` и `WORFY_SESSION_KIND`; комментарий над списком говорит, что
   там и переменные, которыми worfy меняет поведение hook-ов Session.
2. `WORFY_EPIC`: проверить, читает ли её какой-нибудь eval case или его hook; если да (after-compact) — в список, с
   причиной в комментарии; если нет — записать в «Итог», почему не нужна. Так же пройти остальные `WORFY_*`, которые
   worfy ставит Session-у (`WORFY_GUARD_LOG`, `src/main/vendors/claude/options.ts:425`).
3. Не трогать `MACHINE_VARIABLES` test-а: у него другая задача.

## Готово, когда

- [ ] Test: `cleanEnv` убирает `WORFY_STATUS_BY_APP` и `WORFY_SESSION_KIND` и оставляет прочие переменные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/harness-evals-outcome.test.ts -t "run environment both"` exit 0 · mac - · ce7a6cd40762009e7a05a33539a31573e85d1c05
  - evidence: review pass · PR #3240 · - - · fa1c0f942c29b69dd6bd1955cfc3b05ecf07b5f3
- [ ] Решение по `WORFY_EPIC` и `WORFY_GUARD_LOG` записано в «Итог» с причиной; если они в списке — test на них.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/eval-session-variables.test.ts` exit 0 · mac - · ce7a6cd40762009e7a05a33539a31573e85d1c05
  - evidence: review pass · PR #3240 · - - · fa1c0f942c29b69dd6bd1955cfc3b05ecf07b5f3
- [ ] Mutant: переменная выкинута из `SESSION_VARIABLES` — test красный.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/eval-session-variables.test.ts` exit 1 on each of the eight mutants, exit 0 without them · mac - · ce7a6cd40762009e7a05a33539a31573e85d1c05
  - evidence: review pass · PR #3240 · - - · fa1c0f942c29b69dd6bd1955cfc3b05ecf07b5f3
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0 через gate fast; `node scripts/check-personal.mjs` — exit 0.
- [ ] `ci-ok` зелёный на head PR.

## Тесты

- `test/contract/harness-evals-outcome.test.ts` — проверка `cleanEnv` (`:459-460` строит окружение из
  `SESSION_VARIABLES`; новый случай — с заданными `WORFY_*`).

## Где в коде

- `scripts/eval-run-env.mjs` — `SESSION_VARIABLES`
- `test/contract/harness-evals-outcome.test.ts`

## Итог

`SESSION_VARIABLES` (`scripts/eval-run-env.mjs`) называет теперь все переменные `WORFY_*`, которые worfy даёт своим
Session-ам, — их восемь, не две. `cleanEnv` убирает их из окружения детей всех платных eval-ов.

- `WORFY_STATUS_BY_APP`, `WORFY_SESSION_KIND` — из-за них hook-и молчат или дают другие правила.
- `WORFY_EPIC` — в списке: `harness/hooks/after-compact.mjs:390` выбирает по ней Epic, и eval case из Session Wave
  увидел бы Epic этой Wave вместо Epic-а fixture-а.
- `WORFY_GUARD_LOG` — в списке: `harness/hooks/guard.mjs:99` дописал бы отказы eval-детей в журнал Session, которая
  запустила eval.
- `WORFY_UNATTENDED`, `WORFY_SCHEDULED_RUN`, `WORFY_GUARD_DATA_DIR` — в списке: с ними guard отказывает там, где иначе
  спросил бы или пропустил, и ответ case-а зависел бы от Session.
- `WORFY_MCP_TOKEN` — в списке: token MCP-серверов worfy одной Codex Session (`src/main/vendors/codex/mcp.ts:326`),
  eval-детям он не нужен.

Новую переменную замечает `test/contract/eval-session-variables.test.ts`: он читает `src/main` и `src/shared` парсером
TypeScript и требует, чтобы каждое имя `WORFY_*`, которое код может задать, было в `SESSION_VARIABLES` или в списке
test-а «не для Session» с причиной. Имя, собранное на ходу, он не видит.

Не убираются переменные без префикса `WORFY_`, которые Session тоже получает: `TMPDIR`, `GH_TOKEN`,
`GIT_CONFIG_PARAMETERS`, `GIT_NO_LAZY_FETCH`. Ticket говорит о `WORFY_*`. `MACHINE_VARIABLES` не тронут.

Mutant-ы: каждая из восьми переменных, выкинутая из списка, делает красными оба test-а; новая `WORFY_NEW_ONE` в
`src/main/vendors/session.ts` (константой и ключом объекта) и переименованный `WORFY_MCP_TOKEN` — test-поиск.

Локальный gate fast не запускался (решение Orchestrator-а 2026-12-22): полный прогон — CI.
