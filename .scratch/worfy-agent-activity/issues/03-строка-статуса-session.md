# 03 — Строка статуса в Session view и на Session Node у каждой Session, Claude Code и Codex

Type: task
Status: claimed 2026-12-04T21:57Z
Blocked by: 02
Source: [spec.md](../spec.md), «Ticket-ы», 3; «Решение», пункт 1; «Решения по test-ам», Seam 3; истории 1, 2, 3, 9, 10,
20, 21; «Волны», Wave 2

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Session view во время хода показывает chip `busy`, после 10 минут без признаков жизни — `busy · quiet N min`
  (`docs/features/sessions.md`). Строка статуса есть только у Product Session.
- На Canvas у Session Node во время хода последний текст или `Working…` (`src/renderer/canvas/nodes/SessionNode.tsx`).

## Что строить

1. Пока идёт ход, строка статуса из модуля Ticket-а 02 стоит в конце transcript-а в Session view — у каждой Session,
   Claude Code и Codex.
2. На Session Node строка заменяет `Working…`. Строка короткая и обрезается по ширине Node.
3. Когда ход кончился, строки нет, и Session view и Node выглядят как сейчас.
4. Product Session: её строка и Live summary остаются как сейчас; второй строки у неё нет.

## Где в коде

- `src/renderer/session/Transcript.tsx` — конец transcript-а и строка статуса Product Session
- `src/renderer/canvas/nodes/SessionNode.tsx` — `Working…` на Session Node
- `src/renderer/canvas/overlays/SessionNodes.tsx` — Session Node-ы на Canvas
- `test/unit/session-nodes.test.tsx`, `test/unit/session-node-product.test.tsx` — component test-ы Session Node
- `test/e2e/session-view.spec.ts` — e2e Session view

## Готово, когда

- [ ] Component test: во время хода в Session view в конце transcript-а стоит строка статуса со временем шага; после
      конца хода строки нет.
- [ ] Component test: Session Node показывает строку статуса вместо `Working…`; длинная строка обрезается.
- [ ] Codex Session показывает строку по тем же правилам (test на событиях Codex).
- [ ] Product Session выглядит как до Ticket-а: одна строка статуса и Live summary.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
