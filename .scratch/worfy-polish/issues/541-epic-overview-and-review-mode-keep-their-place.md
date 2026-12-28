# 541: Epic overview и Review mode не теряют место и считают верно

Type: task
Status: done 2026-12-28T13:16Z
PR: #3610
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/epic-read.test.ts test/contract/pr-review-draft.test.ts test/contract/pr-review-submit.test.ts test/unit/epic-overview-materials.test.tsx test/unit/epic-overview-view.test.tsx test/unit/review-comments.test.tsx test/unit/review-mode.test.tsx -t "worfy-polish 541|a PDF main refused is asked for again" --repeats 9` exit 0; the same seven files on the src of origin/main: exit 1, 11 red · mac - · 0d2b7b1ded5ef1ebca83db40d860043f3221a669
  - evidence: review pass · PR #3595 · - - · 214914e8c7fbfedc6a7900a5d38de938c2ffbf01
- [ ] Страницы docs/features говорят новое поведение.
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0 · mac - · 0d2b7b1ded5ef1ebca83db40d860043f3221a669
  - evidence: review pass · PR #3595 · - - · 214914e8c7fbfedc6a7900a5d38de938c2ffbf01
- [ ] CI PR-а зелёный.

## Итог

Test-ом подтвердились все шесть пунктов.

1. **PDF.** `epic.read` даёт каждому найденному PDF версию: blob в Full mode, размер и время на диске в Silent mode. Просмотрщик открывается заново, только когда она изменилась. PDF, который main отказался показать, спрашивается снова при следующем чтении, как и раньше.
2. **Неудачное чтение.** Обзор остаётся на своей вкладке, причина стоит строкой под его заголовком. Следующее удачное чтение её убирает.
3. **Счёт commit-ов.** Число равно месту commit-а черновика в списке. Stub в test-ах отдаёт порядок main.
4. **Смена base.** Одно правило `oldLinesChanged` (`src/shared/ipc/pr-review.ts`) стоит на экране и перед Submit. Комментарий к другой теперь строке попадает в «Not on a changed line» с Move to line, а Submit отказывает до POST. Комментарий агента к старой стороне хранится без текста строк, поэтому сверить его не с чем: он стоит по номеру, как раньше.
5. **Suggest change** есть на пустой добавленной строке, и в её Edit тоже. На строках, которых нет в diff-е, кнопки по-прежнему нет.
6. **Второе окно** узнаёт о Discard, Submit и Viewed. Добавлен и Start review: иначе после Discard и нового ревью в первом окне второе осталось бы без черновика.

Не запускались gate fast, e2e, окно приложения и Windows; место и zoom внутри PDF в самом приложении не проверены.
