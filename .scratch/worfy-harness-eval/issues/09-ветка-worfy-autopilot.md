# 09: Ветка worfy-Autopilot: проект Harness с локальным finish, Ticket, `/worfy:epic-wave`

Type: task
Status: done 2026-11-30T22:27Z
PR: #2457
Branch: worfy-harness-eval/09
Blocked by: 08
Source: [spec.md](../spec.md), «Ticket-ы», 09; «Решения владельца», «Задачи пилота» (Q17: worfy в обычной работе и в
Autopilot; Q19: две ветки worfy); «Решения по реализации» («Ветки пилота», worfy Autopilot; «Отбор» — правило 15 USD);
«Риски» (Autopilot-ветка может оказаться дорогой); «Волны», Wave 3

Кто: агент. Глубина ревью — `medium`.

Бесплатно: stub `claude` и stub container-а, как в Ticket-е 08. Цену ветки меряет отбор (Ticket 11).

## Что происходит

- Runner Ticket-а 08 гоняет worfy в обычной работе и Claude Code без plugin-а. Внешний читатель хочет видеть отдельно,
  что даёт сам plugin и что даёт конвейер Autopilot: implementer, reviewer-ы и gate.
- Autopilot шлёт команду `/worfy:epic-wave tickets <NN> of epic <epic>` (skill `harness/skills/epic-wave/`). Ему нужен
  проект Harness: Profile с `workflow.finish`, папка Ticket-ов, команда test-ов.

## Что строить

- В container-е ветки runner регистрирует репозиторий задачи как проект Harness: Profile с локальным finish
  (`local-green`) и командой test-ов задачи; папка состояния Harness — внутри container-а.
- Задача приходит Ticket-ом `.scratch/<eval>/issues/01-*.md` (текст Ticket-а — из prompt-а задачи, Ticket 10), команда
  — та же, что шлёт Autopilot: `/worfy:epic-wave tickets 01 of epic <eval>`. Никто не отвечает на вопросы.
- Запись run-а этой ветки — та же, что у остальных (Ticket 08), плюс вызванные subagent-ы и стоимость каждого.
- Правило отбора: если медиана цены run-а Autopilot-ветки на отборе выше 15 USD по ценам API, ветка идёт на половине
  задач, поровну из каждого семейства. Функция выбора задач — здесь, решение — в Ticket-е 11.
- Profile проекта задачи не попадает в `~/.claude/worfy-harness/` машины: только в container.

## Где в коде

- `scripts/eval-pilot/` (Ticket 08) — ветка Autopilot
- `harness/bin/project-connect`, `harness/bin/profile` — только вызов: регистрация проекта задачи
- `harness/skills/epic-wave/SKILL.md` — только читать: команда Autopilot
- `test/contract/eval-pilot.test.ts` — test-ы ветки

## Test-ы

- Contract test-ы со stub-ом `claude` и container-а: ветка получает команду `/worfy:epic-wave tickets 01 of epic <eval>`,
  Profile с `local-green` и командой test-ов задачи; Profile и состояние Harness — только в папке container-а; правило
  15 USD выбирает половину задач поровну из семейств.
- Сначала падающий test: ветка Autopilot отсутствует в плане `--dry-run`.
- Без моделей в CI; настоящий binary Codex не запускается.

## Готово, когда

- [ ] Ветка worfy-Autopilot в runner-е: проект Harness с локальным finish в container-е, Ticket, команда Autopilot.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs run test/contract/eval-pilot.test.ts` exit 0 · mac - · b1fd101a6786045de45c8b8bc8e7ebd9ee8c0ed9
  - evidence: test-run pass · `node scripts/vitest-electron.mjs run test/contract/eval-pilot.test.ts` exit 0 · mac - · 7e9ff5835
  - evidence: review pass · PR #2457 · - - · f7babd301bdd364f88a9e30bc9bf9a686006a285
- [ ] Правило 15 USD — чистая функция с test-ами.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs run test/contract/eval-pilot.test.ts` exit 0 · mac - · b1fd101a6786045de45c8b8bc8e7ebd9ee8c0ed9
  - evidence: test-run pass · `node scripts/vitest-electron.mjs run test/contract/eval-pilot.test.ts` exit 0 · mac - · 7e9ff5835
  - evidence: review pass · PR #2457 · - - · f7babd301bdd364f88a9e30bc9bf9a686006a285
- [ ] `--dry-run` показывает ветку в плане.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs run test/contract/eval-pilot.test.ts` exit 0 · mac - · b1fd101a6786045de45c8b8bc8e7ebd9ee8c0ed9
  - evidence: test-run pass · `node scripts/vitest-electron.mjs run test/contract/eval-pilot.test.ts` exit 0 · mac - · 7e9ff5835
  - evidence: review pass · PR #2457 · - - · f7babd301bdd364f88a9e30bc9bf9a686006a285
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/46522386784/job/142222127967 · ci - · f7babd301bdd364f88a9e30bc9bf9a686006a285

## Итог

- Ветка `worfy-autopilot` в `scripts/eval-pilot.mjs` готова и входит в план по умолчанию. В container-е, после
  команды `seed` задачи, runner через `docker exec … node` пишет Ticket `.scratch/eval/issues/01-task.md` (текст —
  prompt задачи, в «Done when» — команда test-ов), регистрирует рабочую папку `/eval/home/cwd` вызовом
  `/eval/plugin/bin/project-connect --no-qmd` и спрашивает `bin/profile -C /eval/home/cwd --field workflow.finish`.
  Сбой любого из трёх шагов — run со статусом `infra` до вызова `claude` (ревью, раунд 1): runner останавливается
  с exit 1, run повторяется на `--resume`; сбой `seed` задачи остаётся `error`. Prompt run-а —
  `/worfy:epic-wave tickets 01 of epic eval`, ответа на вопрос нет.
- Profile проекта `eval-task` (`autopilotDraft` в `scripts/eval-pilot/lib.mjs`): Full mode, `parallel: single`,
  `workflow.finish: local-green`, `commands.test` и `commands.verify` — команда test-ов задачи. Состояние Harness —
  `HARNESS_HOME=/eval/home/.claude/worfy-harness`, то есть папка run-а `runs/<id>-<попытка>/home/.claude/`; в
  публикацию она не идёт (как и остальной `.claude/` HOME run-а).
- `task.json` получил два необязательных поля: `test` (строка команды test-ов) и `family` (семейство). Ветка
  Autopilot берёт только задачи с `test`.
- Правило 15 USD — чистая функция `autopilotTasks(tasks, medianCostUsd, seed)`: при медиане выше 15 USD — половина
  задач с `test`, из каждого семейства половина с округлением вверх (чтобы ни одно семейство не выпало), выбор по
  seed; иначе все. Медиану в план передаёт `--autopilot-median-usd <n>` (только в новом плане с этой веткой);
  решение по ней — Ticket 11. `--dry-run` печатает команду ветки и сколько задач она берёт и почему.
- Запись каждого run-а (всех веток) получила `subagent_costs`: на каждый вызов subagent-а — тип, цена по API и
  token-ы ответов под ним (`parent_tool_use_id`), каждый ответ один раз по `message.id`, по правилу
  `src/shared/usage/response.mjs`.
- Stub container-а (`test/fixtures/eval-pilot-stub/container.mjs`) теперь переводит пути container-а в аргументах,
  окружении и JSON на stdin (`exec -i`) в папки хоста; stub `claude` отвечает за каждого subagent-а одним ответом.
- Gate в Profile задачи ничего не запускает (`pm: null`, пустые `root`): gate умеет только scripts пакета, а задача
  даёт команду; вердикт — `commands.verify` с кодом выхода, как skills делают для проекта вне gate.
- Сначала падающий test: 6 новых test-ов в `test/contract/eval-pilot.test.ts` (в том числе «ветка Autopilot в плане
  `--dry-run`») были красными до реализации, `node scripts/vitest-electron.mjs run test/contract/eval-pilot.test.ts`
  — exit 1; после — exit 0. `pnpm lint` exit 0, `pnpm typecheck` exit 0, gate fast — exit 0, `[gate] green (fast)`.
- Не проверено: настоящий `docker` и настоящий `claude` в образе задачи — платный run, его делает Orchestrator
  (Ticket 11, сначала `--dry-run`).
