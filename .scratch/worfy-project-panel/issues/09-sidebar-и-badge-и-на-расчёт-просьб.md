# 09: Sidebar и badge-и — на один расчёт просьб

Type: task
Status: claimed 2026-12-05T18:03Z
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
- [ ] Component test: щелчок по «N need you» открывает разговор Orchestrator-а этого Project-а с панелью на Work.
- [ ] Test: число на карточке и на вкладке Work одно и то же для одного снимка просьб.
- [ ] Test: badge-и Acceptance и Schedules считают по всем Project-ам, Pull requests и Pipeline — по открытому.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
