# 02: Implementer заканчивает на открытом PR — CI ждёт Orchestrator, красный CI — `SendMessage` тому же implementer-у

Type: task
Status: done 2026-11-29T10:20Z
PR: #2407
Branch: worfy-dev-speed/02
Blocked by: нет — плюс вне Epic-а worfy-harness-guarantees 05 (PR #2398 — epic-status его не проверяет: Orchestrator сверяет перед claim)
Source: [spec.md](../spec.md), «Решения владельца 2026-11-29», 2 и 3 (worktree); «Откуда», «Ожидание агентов» и
«Трение инструментов» (worktree); «Ticket-ы», 02; «Риски» («`SendMessage` старому implementer-у дорог», «Без опроса CI
implementer не видит e2e»)

Кто: агент. Глубина ревью — `medium`. Трогает Harness: тексты агента и skill-ов. Платформенный PR: нет (тексты).

## Что сделать

Сейчас текст implementer-а уже говорит «после PR не жди ничего» (`harness/skills/ship-ticket/implementer-finish.md:33-39`),
но брифы Orchestrator-а вне шаблона пишут «to an open PR with green CI» и «poll gh pr checks; do not end your turn while
checks are pending», и implementer-ы опрашивали CI по 2–3 h. Плюс step 5 гоняет `commands.verify`, а потом gate fast,
который гоняет то же самое; 1636 запусков gate на 686 implementer-ов.

1. **Финиш implementer-а** (`harness/agents/implementer.md`, steps 5–6; `implementer-finish.md`):
   - во время работы — unit и contract test-ы затронутых модулей (каждый test-файл модуля, список — в отчёте), не
     весь `pnpm test`;
   - перед PR — один gate fast (`gate.mjs fast`, он и есть lint, typecheck и test); `commands.verify` отдельно не
     гонится; повтор gate — только после исправления красного gate;
   - финиш — открытый PR: одна проверка `mergeStateStatus` (`DIRTY` — rebase и push), без чтения CI; в отчёте
     `ci: not awaited — the orchestrator waits for ci-ok`.
2. **Бриф не может велеть ждать CI.** `implementer.md`: строка брифа «wait for CI», «to green CI», «poll gh pr checks» не
   действует — implementer заканчивает на PR и пишет это первой строкой `not_verified`. Skill `epic-wave`, раздел 2
   «Dispatch»: бриф не просит ждать CI и не обещает implementer-у результат e2e; e2e implementer видит в круге
   доработки.
3. **CI ждёт Orchestrator** (`epic-wave`, раздел 3 «First the CI of the head» и CI wait block): одна фоновая команда на PR
   (`land --watch` или блок ожидания CI) с `run_in_background` и уведомлением; красный `ci-ok`: infra — один rerun по
   правилу проекта; flaky — правило Quarantine; иначе — круг доработки.
4. **Красный CI — тому же implementer-у.** `epic-wave`, раздел 3, абзац о круге доработки (`:829-840`, сейчас
   `SendMessage` — только если отчёт пришёл меньше 5 min назад): `SendMessage` тому же implementer-у с брифом
   `Rework: <epic>/<NN>, round <n> (red CI)` — упавший job, имена test-ов, выдержка log-а ≤ 40 строк, — когда его
   последний отчёт пришёл меньше 1 h назад (TTL cache implementer-а — `implementer.md:6-7`, `cacheTtl: 1h`); старше или
   время неизвестно — свежий implementer, как сейчас. Правило только для агентов инструмента Agent: `SendMessage`
   Workflow-агенту запускает вторую копию. `implementer-rework-round.md` — тот же круг в живом агенте: его worktree уже
   есть, rebase и push в ту же ветку.
5. **Первый круг — сразу в своём worktree.** `epic-wave`, раздел 2: implementer запускается с `isolation: "worktree"`
   и в первом круге (как круги доработки сейчас); первая строка брифа `Worktree: your launch tree (isolation "worktree")
   — git checkout -b <branch> origin/<base>`. `implementer.md`, «Where to work»: дерево уже твоё, `EnterWorktree` не
   вызывать (Claude Code отказывает в нём Subagent-у из корня репозитория — 539 отказов за месяц); ветка по шаблону
   `tickets.branch`. Если profile-команда `worktree.implementer` нужна для имени ветки — взять из неё только имя.
6. **Profile worfy** (вне репозитория; Orchestrator после merge): `workflow.implementer_steps` — «… PR и один gate
   fast; CI не ждёт, ждёт Orchestrator»; строка в «Итог» с точным текстом.
7. Test-ы текстов: `harness/bin/tests/agents-text.test.sh`, `harness/bin/tests/epic-wave-ship-ticket.test.sh`.
8. Eval Harness: case `harness/evals/ship-ticket-pr-green-ci/` — сначала `--dry-run`, потом
   платный прогон (заранее одобрено владельцем; цену прогона — в «Итог»).

## Где в коде

- `harness/agents/implementer.md` («Where to work» `:45-71`, steps 5–6 `:131-142`, отчёт `:158-172`)
- `harness/skills/ship-ticket/implementer-finish.md` (`:33-45`), `implementer-rework-round.md` (`:1-20`),
  `implementer-report.md`, `SKILL.md` (step 6, `:185`), `step-8-pr-and-ci.md` (ожидание CI — только main session)
- `harness/skills/epic-wave/SKILL.md` (раздел 2 `:367-460`, раздел 3 `:564-580` и `:829-900`)
- `harness/bin/tests/agents-text.test.sh`, `harness/bin/tests/epic-wave-ship-ticket.test.sh`
- `harness/evals/ship-ticket-pr-green-ci/`
- Вне репозитория (Orchestrator после merge): `workflow.implementer_steps` Profile-а worfy

## Готово, когда

- [ ] `agents-text.test.sh` проверяет фразы `implementer.md` и `implementer-finish.md`: test-ы затронутых модулей во
      время работы; gate fast один раз перед PR, без отдельного `commands.verify`; финиш — открытый PR без чтения CI;
      строка брифа «ждать CI» не действует; `EnterWorktree` не вызывать — красный на старом тексте, exit 0 после.
  - evidence: test-run pass · `bash harness/bin/tests/agents-text.test.sh` exit 0 · mac - · c5a4aa116
  - evidence: test-run pass · `bash harness/bin/tests/agents-text.test.sh` exit 0 · mac - · 70a8cf459
  - evidence: review pass · PR #2407 · - - · a59e0e1cb75947cdb94f53664745479aa0bd04e8
- [ ] `epic-wave-ship-ticket.test.sh` (или `agents-text.test.sh`) проверяет `epic-wave`: бриф без ожидания CI;
      Orchestrator ждёт `ci-ok` одной фоновой командой; красный CI — `SendMessage` тому же implementer-у, если отчёт
      моложе 1 h, иначе свежий; первый круг с `isolation: "worktree"` — exit 0.
  - evidence: test-run pass · `bash harness/bin/tests/epic-wave-ship-ticket.test.sh` exit 0 · mac - · c5a4aa116
  - evidence: test-run pass · `bash harness/bin/tests/epic-wave-ship-ticket.test.sh` exit 0 · mac - · 70a8cf459
  - evidence: review pass · PR #2407 · - - · a59e0e1cb75947cdb94f53664745479aa0bd04e8
- [ ] Eval case ship-ticket `pr-green-ci`: в транскрипте implementer-а нет `gh run watch`, цикла над `gh pr checks` и
      второго запуска gate после зелёного; `--dry-run` exit 0, платный прогон — зелёный, цена в «Итог».
  - evidence: review pass · PR #2407 · - - · a59e0e1cb75947cdb94f53664745479aa0bd04e8
- [ ] Shell test-ы Harness — exit 0; `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/46250706347/job/141311234037 · ci - · a59e0e1cb75947cdb94f53664745479aa0bd04e8
- [ ] «Итог» называет точный текст `workflow.implementer_steps` для Profile-а worfy.
  - evidence: commit pass · worfy-dev-speed/02: the ticket result names the profile's implementer_steps · - - · d38bbd496eed5d67bb9a26d3fcf8d44793046c3c
  - evidence: review pass · PR #2407 · - - · a59e0e1cb75947cdb94f53664745479aa0bd04e8

## Итог

- Сначала красный test: новые проверки `agents-text.test.sh` и `epic-wave-ship-ticket.test.sh` на текстах
  `origin/main` (5feae339c) — exit 1 (32 и 9 FAIL), на ветке — exit 0.
- `implementer.md`: каждый круг, первый тоже, — в своём isolation tree, `EnterWorktree` не вызывать; ветка — по
  `tickets.branch`, из `worktree.implementer` — только имя. Step 5: во время работы — test-ы затронутых модулей,
  перед PR — один gate fast, `commands.verify` отдельно не гоняется, повтор gate — только после красного.
- `implementer-finish.md`: одна проверка `mergeStateStatus` (`DIRTY` — rebase и push с lease), CI не читается;
  строка брифа «ждать CI» не действует (первая строка `not_verified`); в `not_verified` — строка
  `ci: not awaited — the orchestrator waits for <check>`, `<check>` — `workflow.ci_check` (worfy: `ci-ok`).
  `implementer-rework-round.md`: круг доработки через `SendMessage` — в своём дереве, rebase и push в ту же ветку.
- `epic-wave`, раздел 2: бриф не просит ждать CI и не обещает результат e2e; первый круг — с
  `isolation: "worktree"`, первая строка брифа `Worktree: your launch tree (isolation "worktree") — git checkout
  -b <branch> <base>`. Раздел 3: ожидание CI — одна фоновая команда на PR (блок ожидания CI раздела 4,
  `run_in_background: true`; не `land --watch`: `land` берёт только `VERIFIED` PR); красный CI — infra: один rerun, flaky: quarantine, иначе круг доработки
  `Rework: <epic>/<NN>, round <n> (red CI)`; `SendMessage` тому же implementer-у, если его отчёт моложе 1 h
  (`cacheTtl: 1h`), иначе свежий; агенту Workflow — всегда свежий.
- Отступление от текста ticket-а: в строке брифа `<base>` вместо `origin/<base>` — `worktree.base` уже
  `origin/main`, а test `epic-wave: no origin/<base>` запрещает `origin/origin/main`.
- Стартовый контекст implementer-а (`bin/start-context`, порог 15 000 tokens) после правки — 14 981 tokens (после круга review 1): тексты
  ужаты, правило про строку брифа «ждать CI» лежит в `implementer-finish.md`, отказ от `commands.verify` для
  проекта без gate — в общих правилах.
- `skill-blocks.test.sh` (вне следа ticket-а): проверка «один CI filter и в `implementer.md`» стала «CI filter в
  обоих skill-ах, в `implementer.md` его нет» — implementer больше не читает CI.
- Eval: **п. 3 «Готово, когда» этим case не покрыт.** Case `ship-ticket-pr-green-ci` — main session, которая сама
  ведёт ticket 01 в fixture без origin: implementer не запускается, PR и CI нет. Поэтому grader-ы «нет чтения CI»
  проходят и на старом тексте, а «один gate fast» не отличает старый step 5 implementer-а от нового. Чтобы покрыть
  п. 3, нужен case, который запускает `worfy:implementer` в fixture с origin и stand-in `gh`, умеющим `pr create`.
  Такого stand-in в `harness/evals/` нет: `gh` case-ов pr-reply и pr-fix отказывают в любой записи. Это отдельная
  работа — новый fixture и новая папка case-а вне следа ticket-а. В case добавлены три grader-а: нет
  `gh run watch`; никакого чтения CI (`gh pr checks`, `gh run list|view|watch`, `statusCheckRollup`,
  `gh api …/check-runs`, `max: 0`); не больше одного gate fast. `pnpm eval:harness -- --dry-run --case
  ship-ticket-pr-green-ci` — exit 0: один вызов `claude plugin eval` (tag `main`, 2 run-а, модель
  `claude-sonnet-5-5`, judge `claude-opus-5-5`, потолок 100 USD). Платный прогон — за Orchestrator-ом.
  `worfy:implementer` уже запускают case-ы `implementer-story` (finish `pr-green-ci`, origin — bare repository в
  `.git`) и `implementer-report` (origin есть, но finish `local-green`). Значит, ближе всего к п. 3 —
  `implementer-story`: там идёт текст implementer-а с `pr-green-ci`. Но и там нет stand-in `gh`, PR не открывается,
  CI нет. Grader «нет чтения CI» увидел бы лишь попытку вызова, и то если `tool_used` считает вызовы Subagent-а.
  Перенос трёх grader-ов туда — следующий шаг для п. 3, в этом PR его нет.
- Profile worfy (Orchestrator, после merge), точный текст `workflow.implementer_steps`:
  «шаги 1–8: claim → свежий origin/main → номера ADR → красный тест → реализация с test-ами затронутых модулей →
  PR и один gate fast; CI не ждёт, ждёт Orchestrator (ADR-0083, worfy-dev-speed 02)»
- Круг review 1 (REJECTED, 5 пунктов): implementer гоняет только step 5 своего definition — это сказано в step 6
  `ship-ticket`, в рецепте Temporary HOME (`epic-wave` и `implementer-temporary-home.md`); `commands.verify` —
  только для проекта, который gate не покрывает (`implementer-gate-codes.md`). `step-2-worktree.md`: со строкой
  `Worktree: your launch tree` агент остаётся в своём дереве. Из ожидания CI раздела 3 убран `land --watch`.
  Grader `no-checks-loop` — `max: 0` и шире pattern. 28 mutant-ов новых правил (17 из вердикта и 11 правок этого
  круга) — все красные в `agents-text.test.sh`. Мелкие правки: `profile -C` по строке `Repository:`; verifier и
  возобновление Wave находят дерево по ветке; ветка `worktree-agent-<id>` первого круга тоже удаляется; в step 8
  строка про implementer стоит перед чтением CI.
