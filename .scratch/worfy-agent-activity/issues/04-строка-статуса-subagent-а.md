# 04 — Строка статуса работающего Subagent-а: Subagent Node, Subagents rail, строка Subagent-а в transcript

Type: task
Status: open
Blocked by: 01, 02
Source: [spec.md](../spec.md), «Ticket-ы», 4; «Решение», пункт 2; «Решено советником» («Источник шагов», «Codex»,
«Linked machine»); «Решения по реализации» («Строка Subagent-а на Canvas»); «Решения по test-ам», Seam 3; истории 4,
5, 10, 12, 21; «Риски» (Codex, Linked machine); «Волны», Wave 2

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Subagent Node показывает задачу, статус и таймер (`src/renderer/canvas/nodes/SubagentNode.tsx`). Subagents rail и
  строка Subagent-а в transcript показывают спиннер `running`.
- Источник шагов каждого вида Subagent-а выбрал spike, Ticket 01 («Итог» Ticket-а 01). Если для Subagent-а Codex
  источника нет, у него остаётся статус, как сейчас.
- Linked machine получает Subagent-ов одним ответом, и он должен помещаться в одно сообщение Link
  (`docs/features/sessions.md`, раздел «On a Linked machine»).

## Что строить

1. Строка статуса работающего Subagent-а из модуля Ticket-а 02, по источнику из «Итог» Ticket-а 01:
   - на Subagent Node;
   - в Subagents rail;
   - на строке Subagent-а в transcript Session view.
2. Когда Subagent закончил, строки нет, и всё выглядит как сейчас.
3. **Linked machine:** строки статуса Subagent-ов идут в том же ответе про Subagent-ы. Строка короткая и обрезается,
   ответ помещается в одно сообщение Link.

## Где в коде

- `src/renderer/canvas/nodes/SubagentNode.tsx` — Subagent Node
- `src/renderer/canvas/sources/subagents.ts` и `src/renderer/claude-home/subagents.ts` — Subagent-ы на Canvas
- `src/renderer/session/rail/SubagentsRail.tsx` — Subagents rail
- `src/renderer/session/fold.ts` и `src/renderer/session/Transcript.tsx` — строка Subagent-а в transcript
- `src/main/vendors/codex/subagents.ts` — Subagent-ы Codex
- `src/main/ipc/linked.ts` и `src/shared/ipc/claude-home.ts` — ответ про Subagent-ов для Linked machine
- `test/unit/subagent-nodes.test.tsx`, `test/unit/subagent-trees.test.tsx` — component test-ы Subagent-ов

## Готово, когда

- [ ] Component test-ы: строка статуса работающего Subagent-а на Subagent Node, в Subagents rail и на строке в
      transcript; у закончившего Subagent-а строки нет.
- [ ] Источник строки для foreground и background Subagent-а Claude Code и для Subagent-а Codex — тот, что выбрал
      Ticket 01; test на каждый источник.
- [ ] Test: ответ про Subagent-ов для Linked machine со строками статуса помещается в одно сообщение Link; длинная
      строка обрезается.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
