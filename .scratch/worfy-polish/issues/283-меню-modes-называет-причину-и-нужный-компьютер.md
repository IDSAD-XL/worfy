# 283 — Меню Modes: причина недоступного режима видна в меню и называет нужный компьютер

Type: task
Status: open
Blocked by: —
Source: review PR #3243 (worfy-polish/270), 2026-12-22

Кто: агент. Глубина review — `low`. Начинать после merge PR #3243.

## Что происходит

- PR #3243 показал в самом меню, почему недоступен Auto-approval. Eco mode и Auto-continue по-прежнему говорят причину
  только в tooltip-е: на недоступном пункте его легко не увидеть.
- В окне, которое показывает Project с Linked machine, причина говорит «this Machine» про другой компьютер.

## Готово, когда

- [ ] Test: причина недоступного Eco mode и Auto-continue видна в меню, той же строкой, что у Auto-approval.
- [ ] Test: в окне Linked machine причина называет тот компьютер, а не «this Machine».
- [ ] Feature doc меню называет это; CI PR-а зелёный.

## Где в коде

- `src/renderer/session/modes/` (меню, `auto-approval.ts`)
- `test/unit/modes-menu.test.tsx`
