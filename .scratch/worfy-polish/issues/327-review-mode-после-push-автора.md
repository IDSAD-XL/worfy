# 327 — Review mode после push автора: набранный комментарий не сохраняется, новый не написать

Type: task
Status: claimed 2026-12-23T05:49Z
Branch: worfy-polish/326
Blocked by: 326
Source: чтение Review mode на main `ffebe36ba` агентом Orchestrator-а, 2026-12-23; три test-а, которые это показывают, красные

Кто: агент. Глубина review — `medium`.

## Что происходит

1. Человек пишет комментарий к строке. Очередное чтение PR (раз в 2 минуты) приносит новый head. Save и ⌘↵ активны, но не делают ничего
   и молчат (`src/renderer/pr-review/review-comments.tsx`, `saveOpen`: `if (!canAdd) return`). Остаётся Cancel, и текст потерян.
2. Кнопка Close закрывает Review mode вместе с набранным текстом, без вопроса; Escape такой текст бережёт (тикет 136). По коду то же,
   когда PR уходит из inbox (`src/renderer/pr-inbox/PrInboxView.tsx`, `reviewGone`); test-а на это нет.
3. Start review, комментариев нет, автор делает push. «+» нет ни в All changes, ни в Show new commits, ни после Refresh, а Discard
   неактивен: комментариев ноль. Написать комментарий к этому PR больше нельзя.

## Что делаем

1. Popover, открытый на строках commit-а draft-а, сохраняется на этот commit и после нового head: текст и строки в нём есть. Если
   сохранить нельзя (draft удалён, Submit в пути), popover говорит почему, и текст остаётся в нём.
2. Close и уход PR из inbox обходятся с набранным текстом, как Escape. Одно правило на три пути.
3. Draft, в котором ничего нет (ни комментария, ни Summary, ни работы агента), начинается заново на новом head сам. Не вышло —
   Discard активен. Draft с текстом человека или агента сам не переезжает.

## Готово, когда

- [ ] Test-ы на все три случая: красные до правки.
- [ ] Test: комментарий, сохранённый после нового head, стоит на commit-е draft-а и уходит на его строку.
- [ ] Test: PR ушёл из inbox с набранным текстом — текст не пропал.
- [ ] Test: draft с комментарием, с Summary или с агентом в работе на новый head сам не переходит; «Discard is inactive with no comment» верно, пока head прежний.
- [ ] `docs/features/pr-inbox.md` обновлена. Mutant-ы красные.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/renderer/pr-review/review-comments.tsx`
- `src/renderer/pr-review/ReviewMode.tsx`
- `src/renderer/pr-review/ReviewBar.tsx`
- `src/renderer/pr-inbox/PrInboxView.tsx`
