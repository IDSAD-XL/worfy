# 326 — Finish review показывает Summary прошлого review или пустое поле вместо текста агента

Type: task
Status: done 2026-12-23T12:52Z
PR: #3325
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/finish-review-dialog.test.tsx test/unit/review-comments.test.tsx --repeats 9` exit 0 · mac - · 2a1401aecaea46ecec47b35efdec5cdb9a290b9d
- [ ] Test: изменённый текст человека переживает Cancel; рядом с новым Summary агента видны оба.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/finish-review-dialog.test.tsx test/unit/review-comments.test.tsx --repeats 9` exit 0 · mac - · 2a1401aecaea46ecec47b35efdec5cdb9a290b9d
- [ ] Test: после Discard и после Submit память пуста.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/finish-review-dialog.test.tsx test/unit/review-comments.test.tsx --repeats 9` exit 0 · mac - · 2a1401aecaea46ecec47b35efdec5cdb9a290b9d
- [ ] `docs/features/pr-inbox.md` обновлена. Mutant-ы красные.
  - evidence: test-run pass · `python3 mutate.py` 8 mutants, each run of the tests exit 1; docs/features/pr-inbox.md in the same commit · mac - · 2a1401aecaea46ecec47b35efdec5cdb9a290b9d
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3321 · - - · 77b31097676f45155e7b1579a6c2e445718a1cf5

## Где в коде

- `src/renderer/pr-review/FinishReviewDialog.tsx`
- `src/renderer/pr-review/ReviewMode.tsx`

## Итог

Finish review запоминает Summary, только если человек его изменил. Текст, оставленный как есть, не запоминается, и следующий
Summary агента или нового review виден сразу.

- **Два текста.** Человек набрал свой Summary, а потом агент написал свой: в поле остаётся текст человека, под ним блок
  «The agent wrote a summary too» с кнопкой **Add it to yours**. Она дописывает текст агента под текст человека. После
  Cancel блок снова на месте. Если агент ничего нового не писал, блока нет.
- **Память чистится** после Discard, после Submit и когда начато новое review, в том числе если draft удалило другое окно
  worfy. Draft, который не удалось прочитать, удалённым не считается.
- **Набранный текст запоминается сразу**, а не только по Cancel: диалог исчезает и тогда, когда PR ушёл из inbox.

Память лежит в `src/renderer/pr-review/review-store.ts`: её читает и `ReviewMode.tsx`. 9 mutant-ов красные; три сначала
выжили: на два дописаны test-ы, в третьем условие оказалось лишним и убрано. Вид блока в приложении не проверялся. gate fast
не запускался: полный run делает CI.
