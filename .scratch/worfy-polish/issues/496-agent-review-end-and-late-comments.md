# 496 — Agent review: конец хода, сбой хода и комментарий после конца видны человеку

Type: task
Status: done 2026-12-26T18:29Z
PR: #3514
Branch: worfy-polish/496
Blocked by: None — can start immediately
Source: чтение main aff3e52b1, 2026-12-26: Agent review pull request-а от старта до Submit. Каждый пункт показан красным test-ом

## Что происходит и что делаем

1. **Упавший ход выглядит как законченное review.** `lookNow` (`src/main/github/pr-review-agent.ts`) считает любой `idle` после хода за `done`, а Session стоит `idle` и после `result` с `isError` (Limits, ошибка API) и после Interrupt. Полоса пишет «Your review · No comments yet» или «3 comments (3 by the agent)», о сбое ни слова. Делаем: такой ход даёт `stopped`, причина словами видна в полосе. Написанные комментарии остаются в черновике.
2. **«Agent is writing the review…» не кончается, когда ход короче 500 ms.** `turned` ставится, только если взгляд раз в 500 ms застал `busy`. Делаем: конец хода берётся из событий Session, а не из пойманного `busy`. Правка общая с пунктом 1. Ожидание фоновых задач (`workOver`) остаётся.
3. **Комментарий, дописанный агентом после конца review, пропадает при Submit.** Человек просит в Session «прокомментируй ещё строку 3»; комментарий ложится в черновик, открытый Review mode его не показывает (watch снят), Submit уходит без него и удаляет его из черновика без слова. Делаем: изменение черновика после `done` доходит до открытого окна; Submit отказывает словами, если в файле есть комментарий, которого окно не показало. Комментарий, который человек сам убрал через Remove, отказа не даёт.

## Готово, когда

- [ ] Test-ы на пункты 1–3 красные на коде до правки, зелёные после; отдельный test на убранный через Remove комментарий.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9` on pr-review-agent, pr-review-submit, finish-review-dialog, review-mode, session-message-between-processes exit 0 · mac - · 073cc1720f423520c26899c33e275ad25120d4f8
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9` on pr-review-agent, agent-controls, schedule-review-drafts exit 0 · mac - · f5a4d9fb916dc06218eb282f666927c7bd3d9e56
  - evidence: review pass · PR #3511 · - - · 702a7b82944f80dc6bf6b0b93ad413ff8efa87e4
- [ ] Обычное review, review с фоновыми задачами, черновики Schedule и перезапуск worfy ведут себя как раньше (прежние test-ы зелёные).
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` on 29 test files of the touched modules and their callers exit 0 · mac - · 073cc1720f423520c26899c33e275ad25120d4f8
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` on 29 test files of the touched modules and their callers, after the review, exit 0 · mac - · f5a4d9fb916dc06218eb282f666927c7bd3d9e56
  - evidence: review pass · PR #3511 · - - · 702a7b82944f80dc6bf6b0b93ad413ff8efa87e4
- [ ] Страницы `docs/features/` и `docs/guide/` говорят то же, что код; `node scripts/check-feature-docs.mjs` exit 0.
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0 · mac - · 073cc1720f423520c26899c33e275ad25120d4f8
  - evidence: review pass · PR #3511 · - - · 702a7b82944f80dc6bf6b0b93ad413ff8efa87e4
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3511 · - - · 702a7b82944f80dc6bf6b0b93ad413ff8efa87e4

## Где в коде

- `src/main/github/pr-review-agent.ts`
- `src/main/github/pr-review-submit.ts`
- `src/main/agent/session.ts` (чем кончился последний ход)
- полоса Review mode в `src/renderer/`

## Чего не делаем

Повтор упавшего хода сам собой, правка `harness/bin/pr-review-draft`.

## Итог

Подтвердились все три пункта, каждый сначала показан красным test-ом.

1. **Упавший ход.** Session теперь сама говорит, сколько её ходов кончилось и чем кончился последний (`Session.turnsEnded`). Ошибка, смерть процесса или Interrupt
   дают `stopped`, а не `done`. В полосе рядом с «Agent stopped» стоит первая строка причины, например «You've hit your limit · resets 7:10am (UTC)»;
   после Interrupt — «The turn was interrupted». Комментарии остаются в черновике, Finish review работает.
2. **Короткий ход.** Конец хода виден по счётчику ходов, поэтому ход короче 500 ms тоже кончает review. Ожидание фоновых задач не изменилось.
3. **Комментарий после конца.** Пока Session законченного review открыта, worfy следит за черновиком и дальше: дописанный комментарий сразу появляется на своей
   строке. Файл читается, только пока Session работает, и один раз после. Если диалог Finish review был открыт раньше, Submit отказывает: «Not submitted: the draft
   has a comment this dialog did not show — src/upload.ts:4. Close the dialog and press Finish review again to see it». Ничего не уходит, комментарий остаётся.
   Убранные через Remove комментарии окно теперь называет main процессу отдельно (`removed`), и отказа они не дают.

После review добавлено:

- **Продолжение в той же Session.** Review, которое остановилось само (Limits, ошибка API, Interrupt), продолжается, когда человек пишет в ту же Session: полоса снова
  «Agent is writing the review…», комментарии попадают в черновик, конец хода отмечает review. Раньше скрипт отказывал словами про Stop, которого никто не нажимал.
  Отметка возвращается по событию начала хода, а не по взгляду раз в 500 ms. После Stop и Take over review остаётся остановленным.
- **Restart зависшего хода** считается прерванным ходом.
- В причине домашняя папка пишется `~`, длина не больше 200 символов.

Что стоит знать:

- После перезапуска worfy продолжить остановившееся review можно, когда Review mode открыли на этом pull request при открытой Session. До этого скрипт отказывает.
- Отказ касается любого комментария, которого диалог не показал, в том числе написанного человеком в другом окне.
- У Submit, который GitHub не подтвердил, прежняя проверка: уходят только те же тексты. Но `harness/bin/pr-review-draft` всё ещё пишет в такой черновик, и тогда
  поиск уже отправленного review может его не найти. Скрипт по ticket-у не менялся, это отдельная работа.
- Папки `docs/guide/` в репозитории нет. Guide в приложении изменённому поведению не противоречит, он не менялся.
- 46 mutant-ов, 45 красные. Один выжил, потому что поведения не меняет: старый сбой не засчитывается, а Agent review всегда начинает новую Session, где старых ходов нет.
- Не проверено: настоящий Claude Code, приложение целиком (e2e), Windows и Linux до CI.
