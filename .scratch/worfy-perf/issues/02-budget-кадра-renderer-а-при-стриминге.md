# 02 — Budget кадра renderer-а при стриминге: e2e на heavy-user fixture

Type: task
Status: claimed 2026-12-01T19:35Z
PR: #2502
Branch: worfy-perf/02
Blocked by: 01
Source: [spec.md](../spec.md), «Ticket-ы», строка 2; «Решения владельца», Q1 (часть 1) и Q2; «Решено Orchestrator-ом»
(«Как мерить кадр renderer-а», «Шум CI решает замер», «Список известных нарушений»); «Решения по test-ам», Seam 2;
истории 3, 10, 11; «Волны», Wave 2

Кто: агент.

Глубина ревью: medium (только test-ы).

## Что происходит

- Каждый `delta` стриминга заменяет весь объект `logs` store-а Session (`src/renderer/session/store.ts:127`) и будит
  всех подписчиков. `useSubagentTrees` и `buildSubagentNodes` пересчитывают деревья и Node-ы всех Session на каждый
  кусок (`src/renderer/claude-home/subagents.ts:288`, `src/renderer/canvas/sources/subagents.ts:351`).
- Ни один test не меряет кадры renderer-а. Рывки Canvas при стриминге видит только пользователь.

## Что строить

1. **E2e test** на собранном приложении (Playwright `_electron`): Project из heavy-user fixture Ticket-а 01 открыт на
   Canvas, на нём Session-ы с деревьями Subagent-ов. Одна Session стримит ответ через fake agent.
2. **Мера кадра** — промежуток между двумя callback-ами `requestAnimationFrame` в окне, пока идёт стриминг (spec,
   «Как мерить кадр renderer-а»). Test печатает p95, p99 и максимум кадра.
3. **Budget** (Q2): кадр ≤ 16 ms при стриминге.
4. **Замер шума CI:** пустой Canvas без стриминга на runner-е macOS CI, 5 прогонов. Если он не держит 16 ms, CI
   проверяет только кадры > 200 ms, а 16 ms проверяет локальная команда. Решение и числа — в «Итог». Это расширение
   правила Q2 на кадры (spec, «Решено Orchestrator-ом»); владелец подтверждает его при приёмке черновика.
5. **Ratchet известного нарушения** — тот же, что у Ticket-а 01 (spec, «Ratchet известных нарушений»). Сегодня test
   нарушает budget, поэтому файл `test/perf/known/06-frames-streaming.ts` (владелец — Ticket 06) хранит измеренные
   максимум и p99 кадра. Test красный, только если кадр вырос выше сохранённого больше чем на запас шума.
6. **Локальная команда** для полного budget-а кадра — script в `package.json`.
7. Spec входит в таблицу e2e по путям: он идёт, когда PR меняет store Session, деревья Subagent-ов или их Node-ы.

## Где в коде

- `test/e2e/frame-budget.spec.ts` — e2e (новый).
- `test/e2e/frame-budget.ts` — разбор кадров и решение по budget-у, без Playwright (новый).
- `test/unit/frame-budget.test.ts` — unit test этого разбора (новый).
- `test/perf/known/frames/06-frames-streaming.ts` — известное нарушение (новый). В подпапке frames, а не прямо в
  `test/perf/known/`: budget test main thread читает каждый `.ts` этой папки как свой сценарий (Orchestrator 2026-12-01).
- `scripts/ci-scope.mjs` — `APP_FILES`: файлы fixture-а Ticket-а 01, которые импортирует e2e
  (`test/contract/perf/budget.ts`, `test/contract/perf/heavy-user.ts`, `test/contract/scratch-gen.ts`).
- `scripts/e2e-specs.table.json` — пути, по которым идёт spec.
- `package.json` — локальная команда кадров.
- Read only: `test/contract/perf/heavy-user.ts`, `test/contract/perf/budget.ts`, `test/e2e/session-history-tail.spec.ts`,
  `test/e2e/app-stall.ts`, `src/renderer/session/store.ts`, `src/renderer/canvas/sources/subagents.ts`.

## Test-ы

- E2e кадров на heavy-user fixture со стримингом.
- Пустой Canvas без стриминга — тот же e2e, сценарий замера шума.

## Готово, когда

- [ ] E2e на собранном приложении открывает Project heavy-user fixture, стримит ответ Session и печатает p95, p99 и
      максимум кадра.
- [ ] Budget кадра ≤ 16 ms проверяется; без файла в `test/perf/known/` кадр > 16 ms (или > 200 ms, если так решил
      замер шума) делает test красным.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/frame-budget.test.ts` exit 0 · mac - · 3773081a9852734ab9e04400fcf52b620874b7e4
- [ ] Замер шума на runner-е macOS сделан (5 прогонов пустого Canvas); решение и числа — в «Итог».
- [ ] Числа кадров на сегодняшнем коде — в «Итог»: baseline для Ticket-а 06.
- [ ] Файл `test/perf/known/06-frames-streaming.ts` хранит измеренные максимум и p99 кадра; test красный, только если
      кадр вырос выше них больше чем на запас шума.
- [ ] Spec стоит в таблице e2e по путям store Session и деревьев Subagent-ов.
      Orchestrator 2026-12-01: принято без правки таблицы — цена: при правке store Session или деревьев Subagent-ов
      spec идёт на macOS только на push в `main` (и в PR, который меняет сам spec), пока `test/e2e/timings.json` не
      запишет ему 0 s на Windows; причина — в «Итог».
- [ ] Локальная команда из `package.json` проверяет кадр ≤ 16 ms и завершается сама.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: gate pass · `gate fast` exit 0 · mac - · 3773081a9852734ab9e04400fcf52b620874b7e4

## Итог

Раунд 1 — код и unit test-ы; раунд 2 — `APP_FILES` после правки следа (#2498), Code story и PR. Числа кадров и решение
о шуме даст первый прогон macos-e2e PR-а (калибровочный, как у Ticket-а 01).

- **Где лежит.** E2e — `test/e2e/frame-budget.spec.ts`. Всё, что не Playwright (числа кадров, кадр «вовремя», решение о
  шуме CI, вердикт с ratchet-ом, script fake agent-а), — `test/e2e/frame-budget.ts`; его unit test —
  `test/unit/frame-budget.test.ts` (22 test-а). Локальная команда — `pnpm test:frames` (`package.json`): сборка и один
  spec, `--workers=1`, проверяет часть 16 ms всегда (`frameBudgetMode`), завершается сама.
- **Сценарий.** Два запуска приложения. (1) Пустой Canvas: Project без содержимого, 5 замеров по 2 s без стриминга;
  медиана кадра — период обновления экрана. (2) Heavy-user fixture Ticket-а 01 (`writeHeavyUser`, scale 1): все 30
  Project-ов в `projects.json`, открыт Workflow Project, Session 142 MB с деревом 1700 Subagent-ов (5 идут), процесс
  `sleep` играет её Claude Code, writer fixture-а (`startStreaming`) дописывает в transcript и файлы Subagent-ов.
  Orchestrator на fake agent-е стримит ответ из 400 delta, по одной на каждый release (`wait_release`), release из main
  каждые 20 ms — около 8 s стриминга. Test печатает p95, p99, максимум и медиану каждого замера.
- **Кадр «вовремя» — решение, которое подтверждает владелец.** rAF приходит раз в обновление экрана: на 60 Hz ни один
  кадр не короче 16,7 ms, и кадр «≤ 16 ms» буквально не выполним даже на пустом Canvas. Поэтому кадр считается вовремя,
  пока он короче полутора периодов обновления (`onTimeMs`: на 60 Hz — 25 ms, на 120 Hz — 16 ms budget-а). Проверяется
  p99 кадра против этого порога и максимум против 200 ms.
- **Замер шума CI: ещё не сделан.** `RECORDED_FRAME_NOISE` = `null`: пока нет записанного решения, каждый прогон решает
  по своему пустому Canvas и печатает `[frames] WARNING: no recorded decision yet …`. Числа даст первый прогон
  macos-e2e этого PR; после него решение и пять p99 записываются в `RECORDED_FRAME_NOISE`, как `RECORDED_NOISE` у
  Ticket-а 01.
- **Известное нарушение: файл ещё не создан.** Чисел нет: локальный e2e не запускался (бриф), числа даст CI. Файл ляжет
  в `test/perf/known/frames/06-frames-streaming.ts`, не в `test/perf/known/`: `readKnown` main-thread budget test-а
  читает все `.ts` этой папки, и test «has a scenario for every file in test/perf/known/» и проверка `speedMs` эталона
  стали бы красными, а эти файлы в этой Wave не правятся. Подпапку `readKnown` пропускает. Красный прогон печатает
  `[frames] to record as known: {…}` — готовое содержимое файла. Ratchet — Ticket-а 01: `allowance` (50 % или 25 ms) и
  `speedScale` (1–2) из `test/contract/perf/budget.ts`; p99 сравнивается, только когда решение о шуме проверяет 16 ms.
- **Orchestrator 2026-12-01: принято без правки таблицы.** Таблица e2e по путям не правилась. Правило в `scripts/e2e-specs.table.json` действует так: для пути из правила
  windows-e2e идёт только по spec-ам правила, macos-e2e — только для macOS-путей. Store Session и деревья Subagent-ов
  видят десятки spec-ов, а не этот один; правило «store → frame-budget» сузило бы windows-e2e для этих путей до одного
  spec-а, который на Windows пропускается, и не добавило бы прогона на macOS (это не macOS-пути). Сейчас эти пути не в
  таблице, и PR с ними гоняет все spec-ы на Windows; на macOS spec идёт на push в `main`, в PR, который меняет сам spec,
  и (после замера `test/e2e/timings.json`, где у него на Windows будет 0 s) как spec, пропускаемый на Windows.
- **Только macOS.** Spec пропускается вне macOS, кроме `pnpm test:frames`: числа и решение о шуме — с runner-а macOS.
- **Проверки.** `node scripts/vitest-electron.mjs test/unit/frame-budget.test.ts` — сначала красный (модуля нет), потом
  exit 0; с `test/contract/main-thread-budget.test.ts` и `test/contract/ci-scope-e2e.test.ts` — exit 0 (99 passed, 11
  skipped); eslint трёх файлов — exit 0; `tsc -p tsconfig.test.node.json` — exit 0. Восемь mutant-ов
  `test/e2e/frame-budget.ts` (условия шума, границы вердикта, ratchet, `onTimeMs`) — все красные.
- **Раунд 1: gate fast — exit 2.** Красный один test: `test/contract/ci-workflow.test.ts` «every file outside
  test/e2e that the e2e tests import makes a pull request run macos-e2e»: spec импортирует
  `test/contract/perf/budget.ts` и `test/contract/perf/heavy-user.ts`, а их не было в `APP_FILES`
  `scripts/ci-scope.mjs`. Orchestrator добавил этот файл в след (#2498).
- **Раунд 2.** В `APP_FILES` добавлены `test/contract/perf/budget.ts`, `test/contract/perf/heavy-user.ts` и
  `test/contract/scratch-gen.ts` (его импортирует heavy-user): PR, который меняет fixture, теперь гоняет macos-e2e.
  `node scripts/vitest-electron.mjs test/contract/ci-workflow.test.ts` до правки — exit 1 (тот же test), после — exit 0;
  все 8 test-файлов, которые читают `scripts/ci-scope.mjs`, и test-ы кадров — exit 0.
