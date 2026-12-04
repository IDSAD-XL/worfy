# 05 — Шаги работающего Subagent-а в Session view: строка открывается, шаги идут live, свой короткий список

Type: task
Status: claimed 2026-12-04T20:03Z
Branch: worfy-agent-activity/05
Blocked by: 04
Source: [spec.md](../spec.md), «Ticket-ы», 5; «Решение», пункт 3; «Решено советником» («Шаги Subagent-ов не
вытесняют главный поток», «Источник шагов»); «Решения по реализации» («Store Session»); «Решения по test-ам», Seam 3;
истории 6, 7, 8, 21; «Риски» (вытеснение главного потока); «Волны», Wave 3

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Fold рисует только главный поток Session (`src/renderer/session/fold.ts`). Чтобы увидеть шаги Subagent-а, нужно
  открыть его transcript из rail; он перечитывается раз в 2 с.
- Окно держит 5000 событий на Session (`KEEP_EVENTS`, `src/renderer/session/store.ts`), и это общий предел.

## Что строить

1. Строку работающего Subagent-а в transcript можно открыть щелчком и клавишей. Внутри live идут его последние шаги:
   у каждого время и итог (готово или ошибка).
2. Когда Subagent закончил, строка снова закрыта и выглядит как сейчас.
3. **Store Session** держит для каждого Subagent-а свой короткий список последних шагов. Он не делит предел
   `KEEP_EVENTS` с главным потоком: шаги Subagent-ов не вытесняют события главного потока.
4. Источник шагов — тот, что выбрал Ticket 01: `tool_use` и `tool_result` с `parentToolUseId` в потоке Session, для
   foreground и background Subagent-ов; хвост файла — только для Session, которую worfy не держит.
5. Задача `task_type: local_bash` (вызов Bash Subagent-а длиной от ~3 с) — не Subagent. Сейчас разбор делает из неё
   событие `subagent` (`src/shared/vendors/claude/events.ts:267-284`), и `fold.ts` заводит на неё отдельную строку
   Subagent-а (`src/renderer/session/fold.ts:212-234`). Строка и шаги Subagent-а её не считают, и отдельной строки
   Subagent-а она не даёт.

## Где в коде

- `src/renderer/session/store.ts` — store Session, `KEEP_EVENTS`
- `src/renderer/session/fold.ts` — что рисуется в transcript
- `src/renderer/session/Transcript.tsx` — строка Subagent-а в transcript
- `src/renderer/session/agent-tails.ts` — хвост файла transcript-а, для Session, которую worfy не держит
- `src/shared/vendors/claude/events.ts` — разбор `task_started` и `task_progress`
- `src/shared/transcript/subagents.ts` — дерево Subagent-ов, сигнал `started`
- `test/e2e/session-view.spec.ts` — e2e Session view

## Готово, когда

- [ ] Component test: строка работающего Subagent-а открывается щелчком и клавишей; внутри шаги со временем и итогом;
      новый шаг появляется без перезагрузки.
- [ ] Component test: после конца Subagent-а строка закрыта и выглядит как до Ticket-а.
- [ ] Unit test store: шаги многих Subagent-ов не вытесняют события главного потока из окна в 5000 событий; список
      шагов одного Subagent-а ограничен.
- [ ] Unit test: `task_started` и `task_notification` с `task_type: local_bash` не дают строки Subagent-а и не входят
      в его шаги; шаг этого вызова Bash начинается с `tool_use` и кончается `tool_result`.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
