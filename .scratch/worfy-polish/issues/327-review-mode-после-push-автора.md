# 327 — Review mode после push автора: набранный комментарий не сохраняется, новый не написать

Type: task
Status: done 2026-12-23T12:52Z
PR: #3325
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/review-comments.test.tsx test/unit/pr-inbox-view.test.tsx test/unit/pr-search-view.test.tsx test/contract/pr-review-draft.test.ts --repeats 9` exit 0 · mac - · 2a1401aecaea46ecec47b35efdec5cdb9a290b9d
- [ ] Test: комментарий, сохранённый после нового head, стоит на commit-е draft-а и уходит на его строку.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/review-comments.test.tsx test/unit/pr-inbox-view.test.tsx test/unit/pr-search-view.test.tsx test/contract/pr-review-draft.test.ts --repeats 9` exit 0 · mac - · 2a1401aecaea46ecec47b35efdec5cdb9a290b9d
- [ ] Test: PR ушёл из inbox с набранным текстом — текст не пропал.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/review-comments.test.tsx test/unit/pr-inbox-view.test.tsx test/unit/pr-search-view.test.tsx test/contract/pr-review-draft.test.ts --repeats 9` exit 0 · mac - · 2a1401aecaea46ecec47b35efdec5cdb9a290b9d
- [ ] Test: draft с комментарием, с Summary или с агентом в работе на новый head сам не переходит; «Discard is inactive with no comment» верно, пока head прежний.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/review-comments.test.tsx test/unit/pr-inbox-view.test.tsx test/unit/pr-search-view.test.tsx test/contract/pr-review-draft.test.ts --repeats 9` exit 0 · mac - · 2a1401aecaea46ecec47b35efdec5cdb9a290b9d
- [ ] `docs/features/pr-inbox.md` обновлена. Mutant-ы красные.
  - evidence: test-run pass · `python3 mutate.py` 25 mutants, each run of the tests exit 1; docs/features/pr-inbox.md in the same commit · mac - · 2a1401aecaea46ecec47b35efdec5cdb9a290b9d
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3321 · - - · 77b31097676f45155e7b1579a6c2e445718a1cf5

## Где в коде

- `src/renderer/pr-review/review-comments.tsx`
- `src/renderer/pr-review/ReviewMode.tsx`
- `src/renderer/pr-review/ReviewBar.tsx`
- `src/renderer/pr-inbox/PrInboxView.tsx`

## Итог

1. **Комментарий после push.** Popover помнит commit, на строках которого открыт, и сохраняет комментарий на него. Нельзя
   сохранить (draft удалён, отправлен, Submit в пути, draft уже на другом commit-е) — popover говорит почему и держит текст.
2. **Одно правило выхода.** С набранным текстом Review mode не закрывается по Escape, Close, ← Inbox и выбору другого PR в
   колонке. PR ушёл из списка — Review mode остаётся на нём и закрывается, когда комментарий сохранён или отменён. То же
   после Submit и Discard: текст можно скопировать, закрывает Cancel.
3. **Пустой draft** начинается заново на новом head сам, отметки Viewed остаются. Открытый popover, диалог Finish review и
   набранный Summary это задерживают. Не вышло — причина над diff-ом, Discard активен и спрашивает «Discard this review?».

**Вне списка файлов**, `src/main/github/pr-review-draft.ts` и канал `src/shared/ipc/pr-review.ts`:

- `prReview.start` получил `restart`. Из окна это были бы Discard и Start review подряд; комментарий, записанный между ними
  агентом или другим окном, пропал бы. Main проверяет draft под lock-ом файла. На commit, с которого пустой draft уже ушёл,
  main его не возвращает: окно могло ещё не прочитать новый head. Discard это забывает.
- `prReview.saveComment`: `head` — commit, чьи строки комментируются, и draft на другом commit-е отказывает. Без этого
  второе окно могло бы записать комментарий со старых строк в переехавший draft, и он ушёл бы на чужую строку.
  После отказа окно само перечитывает draft.

Draft с агентом, даже остановленным и ничего не написавшим, сам не переезжает: для него есть Discard. Смена Project-а
набранный текст по-прежнему теряет: она в тикет не входит.

31 mutant красный; пять сначала выжили, test-ы дополнены. Место popover-а на экране после нового head, e2e и Windows
здесь не проверялись. gate fast не запускался: полный run делает CI.
