# 493 — Остатки review batch-а 48: недостающие test-ы, текст файла в ошибке review-history, PR глав Epic-а

Type: task
Status: done 2026-12-26T18:29Z
PR: #3514
Branch: worfy-polish/493
Blocked by: None — can start immediately
Source: review PR-ов 3501, 3502 и 3503, 2026-12-26

Кто: агент. Глубина review — `medium`.

## Что происходит и что делаем

1. **review-history повторяет кусок файла.** `harness/bin/review-history:271` и `:1053` печатают слова `JSON.parse`, а в них кусок текста. Место называет `harness/lib/json-place.cjs`, как в `pr-reply-draft`.
2. **PR глав Epic-а.** `prepareEpic` в `src/main/stories/by-button.ts` читает PR каждой главы из первого репозитория Project-а. Репозиторий берётся из строки `PR:` Ticket-а, как в story по PR (ticket 485).
3. **«Move to line» для комментария, удалённого в другом окне**, кончается отказом (`src/renderer/pr-review/review-comments.tsx`). Перенос прекращается с тем же toast-ом, что закрытие Edit.
4. **Stop во время чтения красного main** (`src/main/autopilot/run.ts:3538` на `a9f43046e`) заканчивает Run с `main-red`, а не `user-stop`. Сначала красный test; если причина остановки ничего не меняет для человека, не менять.
5. **Недостающие test-ы.** `boundaryWaits` с другим Project-ом в `waveBoundary.projects`; Wave, который хранится, пока Update ждёт (`src/main/agent/continuity.ts:994`); передача `changed` и настоящий `clones` в приложении (`src/main/ipc/pr-review.ts`, `src/main/ipc/stories.ts`).

## Готово, когда

- [x] Test на каждый подтверждённый пункт, красный без исправления или без сторожимой строки.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs <7 changed test files> --repeats 9 -t <changed titles>` exit 0; `bash harness/bin/tests/review-history.test.sh` exit 0 · mac - · c4751a7ec0aed37115c2f93fb8c1d105bf547e6d
  - evidence: test-run pass · `node scripts/vitest-electron.mjs <4 test files changed after the review> --repeats 9 -t <their new titles>` exit 0; 4 mutants red · mac - · 67ae2967fd1396e48226a88a5ba516ee35044971
- [x] Прежние test-ы тронутых модулей зелёные; страницы `docs/features/` говорят то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs <99 test files of the touched modules and their callers>` exit 0; `node scripts/check-feature-docs.mjs` exit 0 · mac - · c4751a7ec0aed37115c2f93fb8c1d105bf547e6d
  - evidence: test-run pass · `node scripts/vitest-electron.mjs <99 test files of the touched modules and their callers>` exit 0; `node scripts/check-feature-docs.mjs` exit 0 (after the review) · mac - · 67ae2967fd1396e48226a88a5ba516ee35044971
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3510 · - - · 702a7b82944f80dc6bf6b0b93ad413ff8efa87e4

## Где в коде

- `harness/bin/review-history`, `src/main/stories/by-button.ts`, `src/renderer/pr-review/review-comments.tsx`, `src/main/autopilot/run.ts`, `src/main/update/wave-boundary.ts`, `src/main/agent/continuity.ts`

## Итог

Пункты 1–4 подтвердились: новые test-ы красные на `aff3e52b1`. В пункте 5 код верный, не было test-ов: каждый новый
красный без своей строки. По commit-у на пункт, ещё два commit-а только с test-ами.

1. **review-history.** Битый JSON назван местом: «… is not valid JSON at line 2, column 14», слов файла в строке нет. Файл,
   который не прочитался, теперь так и назван («not read: …»), а не «not valid JSON».
2. **PR глав Epic-а.** PR каждой главы читается по правилу story по PR: строка `PR: <repo>#N`, иначе `Repo:`, иначе первый
   clone. Глава с одной строкой `PR: lib#31` раньше считалась главой без PR. PR репозитория, которого у Project-а на
   GitHub нет, — «not ready» с причиной «docs is not a repository of the Project on GitHub». Clone-ы не прочитались —
   сборка кончается этой причиной.
3. **«Move to line».** Комментарий удалили или изменили в другом окне — перенос кончается toast-ом «The comment on
   <файл>:<строка> was deleted or changed elsewhere.». Открыт ещё и его Edit — toast один. Save этого комментария в этом
   же окне перенос не обрывает: переносится сохранённый текст.
4. **Stop при красном main.** Для человека причина меняет многое: `main-red` — «failed» в Run history и срочная строка у
   Assistant-а, `user-stop` — нет. Поэтому исправлено: Run кончается с `user-stop`. То же с Force stop. Ticket, который ждал
   продолжения, следующий Run берёт, как после `main-red`, и после перезапуска worfy тоже.
5. **Недостающие test-ы.** `boundaryWaits` только для своего Project-а; Wave, который хранится, пока Update ждёт, при снятии
   паузы даёт свою строку в чате; приложение передаёт `changed` в `prReview` и все clone-ы (не только с GitHub) в story.

Что стоит знать:

- Запрос story Epic-а по-прежнему читает checkout первого репозитория: у запроса одна папка. Код главы из другого
  clone-а окно показывает так, как его цитирует story.
- После review (REJECTED): в первой версии пункта 4 следующий Run такой Ticket не брал и сразу кончался с
  `no-ready-wave`: `checkpoint.ts` не читал Ticket-ы у `user-stop`. Теперь читает. Лишнего Run не возьмёт: `run.ts`
  называет Ticket-ы у `user-stop`, только когда над ними никто не работает; Stop посреди Wave не называет ни одного.
  Добавлены test-ы для трёх выживших mutant-ов review: Stop перед set-aside, Save другого комментария при переносе, первый
  clone не на GitHub.
- 16 mutant-ов, все красные. Пять из первых двенадцати сначала выжили: на них добавлены test-ы, а одно лишнее условие убрано.
- gate fast, e2e и окно Electron не запускались.
