# 09: Sidebar и badge-и — на один расчёт просьб

Type: task
Status: done 2026-12-05T18:41Z
PR: #2687
Branch: worfy-project-panel/09
Blocked by: 04, 07, 08
Source: [spec.md](../spec.md), «Ticket-ы», 09; «Решение», 4; «Решено советником» («Sidebar»); решения владельца Q41,
Q48, Q49; истории 4, 30; «Риски» («Число в sidebar меняет смысл»); «Волны», Wave 5

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Карточка Project-а в sidebar показывает «N busy», «N PR need you» и «N waits»
  (`src/renderer/shell/sidebar/ProjectsSection.tsx`, данные — `src/renderer/projects/useProjectPulse.ts`,
  `src/shared/ipc/project-pulse.ts:49-52`). «N waits» считает любой blocked Ticket и ожидание команды.
- Badge-и View button-ов считают каждый своё (`src/renderer/shell/views.tsx`).
- Sidebar переходит на расчёт, только когда в панели есть все просьбы — поэтому Ticket ждёт 07 и 08 (Q48).

## Что строить

1. На карточке Project-а остаются «N busy» и одно число «N need you» — столько просьб в Needs you этого Project-а, без
   «Sent». «N PR need you» и «N waits» уходят.
2. Щелчок по «N need you» открывает разговор Orchestrator-а этого Project-а с панелью на Work (Q49).
3. Badge-и View button-ов берут число из расчёта просьб. Охват прежний: Acceptance и Schedules — все Project-ы, Pull
   requests и Pipeline — открытый; меняется только источник числа. Точка Pipeline остаётся.
4. Число на вкладке Work и на карточке Project-а — одно и то же.

## Где в коде

- `src/renderer/shell/sidebar/ProjectsSection.tsx`, `src/renderer/projects/useProjectPulse.ts`
- `src/shared/ipc/project-pulse.ts`, `src/main/ipc/project-pulse.ts`, `src/main/claude-home/pulse.ts`
- `src/renderer/shell/views.tsx` — badge-и View button-ов
- `src/renderer/session/navigation.ts` — открыть разговор Orchestrator-а
- `test/unit/sidebar-all-projects.test.tsx`, `test/unit/project-pulse-line.test.tsx`, `test/contract/project-pulse.test.ts`

## Готово, когда

- [ ] Component test: карточка Project-а — «N busy» и «N need you»; «N PR need you» и «N waits» нет; «Sent» в число не
      входит.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/sidebar-all-projects.test.tsx test/unit/project-pulse-line.test.tsx` exit 0 · mac - · 6af6e7368773a7e6b234392e7234021042e2283a
  - evidence: review pass · PR #2687 · - - · 49f8ed6195b9b36d196d12e84b1f83832847ffe6
- [ ] Component test: щелчок по «N need you» открывает разговор Orchestrator-а этого Project-а с панелью на Work.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/sidebar-all-projects.test.tsx` exit 0 · mac - · 6af6e7368773a7e6b234392e7234021042e2283a
  - evidence: review pass · PR #2687 · - - · 49f8ed6195b9b36d196d12e84b1f83832847ffe6
- [ ] Test: число на карточке и на вкладке Work одно и то же для одного снимка просьб.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/sidebar-all-projects.test.tsx` exit 0 · mac - · 6af6e7368773a7e6b234392e7234021042e2283a
  - evidence: review pass · PR #2687 · - - · 49f8ed6195b9b36d196d12e84b1f83832847ffe6
- [ ] Test: badge-и Acceptance и Schedules считают по всем Project-ам, Pull requests и Pipeline — по открытому.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/view-zones.test.tsx test/unit/schedules-view.test.tsx test/unit/acceptance-view.test.tsx` exit 0 · mac - · 6af6e7368773a7e6b234392e7234021042e2283a
  - evidence: review pass · PR #2687 · - - · 49f8ed6195b9b36d196d12e84b1f83832847ffe6
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47553569370/job/145783206921 · ci - · 49f8ed6195b9b36d196d12e84b1f83832847ffe6

## Итог

Красные test-ы первыми: правленые `sidebar-all-projects`, `project-pulse-line`, `view-zones`, `view-registry`,
`schedules-view` и `test/contract/project-pulse.test.ts` против кода origin/main — 43 красных (карточка писала «N PR need
you · N waits», щелчка по числу не было, badge-и считали свои источники, pulse ещё требовал PR inbox и Stages). После
правки test-ы 36 файлов затронутых модулей — exit 0 (1004 test-а); `pnpm typecheck` и `pnpm lint` — exit 0. Весь
`pnpm test`, gate fast и e2e локально не запускались — по брифу их гоняет CI.

- **Карточка Project-а** (`ProjectsSection.tsx`, `useProjectPulse.ts`): «N busy» и одно число «N need you» —
  `needYouCount` списка Ask-ов из того же `useAsks`, что считает вкладку Work, поэтому числа совпадают по построению;
  «Sent» не входит. «N PR need you» и «N waits» ушли, а с ними поля `prNeedYou` и `waits` в `projectPulse` и их
  источники в main (PR inbox и Stages) — pulse теперь только Session-ы.
- **Щелчок по «N need you»** открывает Project, ставит вкладку Work и вызывает `openOrchestrator` из `navigation.ts`;
  сам `navigation.ts` не правился (Ticket 11 правит его после). Щелчок в другом месте карточки — как прежде, только
  открыть Project.
- **Badge-и View button-ов** (`views.tsx`) считают Ask-и: Acceptance и Schedules — по всем Project-ам Machine, Pull
  requests — по открытому. Для этого в `project-panel/asks-store.ts` добавлен `useAsksOf(ids)` — чтение нескольких
  Project-ов тем же `asks.get`, что и `useAsks`.
- **Feature page** `docs/features/app-shell.md` (английская): новая строка карточки, щелчок, источник badge-ей и что
  Ticket, ждущий команду, остался только в точке Pipeline.

Выборы, о которых Ticket молчит:
- Точка Pipeline осталась на своём правиле по доске (blocked или ждёт кого угодно, кроме агента): в Ask-ах есть только
  Ticket-ы, ждущие владельца, а «Риски» spec-а держат точку как место, где виден Ticket, ждущий команду.
- Число Ask-а Pull requests и Ask-а Ready to check читается из начала его текста (`askCount`: «3 PRs need you»,
  «2 checks are ready»), отдельного поля `count` в Ask нет; test сверяет `askCount` со словами `asksOf`, так что смена
  формулировки ломает test.
- Часть «N need you» — не отдельная кнопка, а место внутри кнопки карточки: внутри кнопки нет ничего фокусируемого
  (worfy-polish 147). С клавиатуры Enter на карточке открывает Project, разговор Orchestrator-а — «Go to Orchestrator».
- Панель, свёрнутую владельцем в полосу, щелчок не разворачивает: полоса показывает то же число.
- Вне `## Где в коде` правлены `asks-store.ts` (`useAsksOf`), test-ы badge-ей и карточки (`view-zones`,
  `view-registry`, `schedules-view`, `acceptance-view`, `sidebar-section`) и e2e `sidebar-rail.spec.ts` (Ticket harbor
  теперь `Waits: owner`, карточка «1 busy·1 need you») — e2e запустит CI.
