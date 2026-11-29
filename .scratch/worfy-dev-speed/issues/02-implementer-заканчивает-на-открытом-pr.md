# 02: Implementer заканчивает на открытом PR — CI ждёт Orchestrator, красный CI — `SendMessage` тому же implementer-у

Type: task
Status: claimed 2026-11-29T08:38Z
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
- [ ] `epic-wave-ship-ticket.test.sh` (или `agents-text.test.sh`) проверяет `epic-wave`: бриф без ожидания CI;
      Orchestrator ждёт `ci-ok` одной фоновой командой; красный CI — `SendMessage` тому же implementer-у, если отчёт
      моложе 1 h, иначе свежий; первый круг с `isolation: "worktree"` — exit 0.
- [ ] Eval case ship-ticket `pr-green-ci`: в транскрипте implementer-а нет `gh run watch`, цикла над `gh pr checks` и
      второго запуска gate после зелёного; `--dry-run` exit 0, платный прогон — зелёный, цена в «Итог».
- [ ] Shell test-ы Harness — exit 0; `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
- [ ] «Итог» называет точный текст `workflow.implementer_steps` для Profile-а worfy.

## Итог
