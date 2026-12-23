# 326 — Finish review показывает Summary прошлого review или пустое поле вместо текста агента

Type: task
Status: claimed 2026-12-23T05:49Z
Branch: worfy-polish/326
Blocked by: None — can start immediately
Source: чтение Review mode на main `ffebe36ba` агентом Orchestrator-а, 2026-12-23; два test-а, которые это показывают, красные

Кто: агент. Глубина review — `low`.

## Что происходит

1. Agent review готов → Finish review → Cancel → Discard → новое Agent review. Диалог показывает Summary удалённого review, и Submit
   отправляет его на GitHub с новыми комментариями.
2. Finish review → Cancel на пустом Summary → Ask the agent to add comments. Агент пишет Summary, диалог показывает пустое поле. Submit
   уходит с пустым Summary, а draft агента переписан.

Причина: Cancel запоминает и нетронутый текст (`src/renderer/pr-review/FinishReviewDialog.tsx`, `close`), при открытии он стоит выше
Summary из draft-а, и Discard эту память не чистит.

## Что делаем

- Cancel запоминает только текст, который человек изменил. Нетронутый не запоминается, и прежняя память о нём уходит.
- Discard, отправленный review и начало нового чистят память этого PR.
- Человек изменил Summary, а потом агент написал свой: текст человека остаётся в поле, и диалог говорит, что у агента есть свой Summary,
  с действием, которое его покажет или вставит. Ни один текст не пропадает молча.

## Готово, когда

- [ ] Test-ы на оба случая: красные до правки.
- [ ] Test: изменённый текст человека переживает Cancel; рядом с новым Summary агента видны оба.
- [ ] Test: после Discard и после Submit память пуста.
- [ ] `docs/features/pr-inbox.md` обновлена. Mutant-ы красные.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/renderer/pr-review/FinishReviewDialog.tsx`
- `src/renderer/pr-review/ReviewMode.tsx`
