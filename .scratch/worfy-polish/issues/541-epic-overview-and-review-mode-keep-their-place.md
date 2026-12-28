# 541: Epic overview и Review mode не теряют место и считают верно

Type: task
Status: open
Blocked by: None — can start immediately
Source: поиск ошибок 2026-12-28, чтение кода, head `17d054100`

Кто: агент. Глубина review — `medium`. Номера строк — по этому head.

## Что получает человек

Открытый PDF не перелистывается на первую страницу, пока идёт работа. Одно неудачное чтение не убирает Epic overview. В Review mode число новых commit-ов верное, а комментарий к удалённой строке не уходит под чужую строку.

## Что делаем

1. **[med]** PDF в Materials открывается заново, только когда изменился сам файл (`src/renderer/epic-overview/MaterialsTab.tsx`, `PdfView`; `EpicOverview.tsx:472`).
2. **[low]** Ошибка фонового чтения Epic-а оставляет показанное и говорит причину строкой над ним (`useEpicRead`).
3. **[med]** «N new commits since you started»: список идёт от нового к старому, счёт — `at` (`src/renderer/pr-review/ReviewMode.tsx`, `commitsFor`); stub в tests отдаёт тот же порядок, что main.
4. **[med]** Base PR-а сменился без push: текст строки LEFT сверяется с `anchors[i].text` и на экране, и перед Submit (`src/main/github/pr-review-submit.ts`, `review-comments.tsx`); не совпал — «Not on a changed line».
5. **[low]** «Suggest change» есть и на пустой добавленной строке.
6. **[low]** Discard, Submit и Viewed доходят до второго окна (`src/main/ipc/pr-review.ts`).

## Готово, когда

- [ ] Каждый взятый пункт: test, красный без исправления. Пункт, который test-ом не подтвердился, назван в «Итоге» с причиной.
- [ ] Страницы docs/features говорят новое поведение.
- [ ] CI PR-а зелёный.
