# 489 — PR search и черновик review: имя в другом регистре, старый CI после Refresh, обещанный повтор

Type: task
Status: done 2026-12-26T18:29Z
PR: #3514
Branch: worfy-polish/489
Blocked by: None — can start immediately
Source: scan модулей GitHub, 2026-12-26, `d6e58642a`, пункты 1, 4 и 5; каждый показан красным test-ом

Кто: агент. Глубина review — `medium`.

## Что происходит и что делаем

1. **Черновик review недоступен, если имя PR набрали другим регистром.** `src/main/github/pr-search.ts:287` и `:498` берут имя репозитория, как его набрал человек (`demo-org/api#41` вместо `Demo-Org/Api`), а `ownDraft` в `src/main/github/pr-review-draft.ts:386` сравнивает его с учётом регистра. Черновик, начатый под одним написанием, под другим не читается: нет комментариев, Finish review и Discard. Имя берётся из ответа GitHub (`nameWithOwner`), сравнение имён не зависит от регистра. На диске, который различает регистр, второй черновик того же PR не заводится; черновики, уже лежащие под набранным именем, читаются.
2. **Refresh результатов поиска показывает старый CI.** `rowsOf` в `src/main/github/pr-search.ts:431` верит памяти при том же `updatedAt`, а конец CI его не двигает. Правило PR inbox (`unsettled` и предел возраста в `src/main/github/inbox.ts`) действует и здесь, одной общей функцией. Число запросов к GitHub не растёт для строк, у которых всё решено и чтение свежее.
3. **«Search paused until …» без повтора.** Когда rate limit приходит на чтении строк, а не на самом поиске, notice называет время, а `pausedUntil` пуст (`pr-search.ts:371`), и обещанного повтора нет.
4. **Chip говорит «me» про чужой login.** Source: чтение main `aff3e52b1`, 2026-12-26. `src/shared/pr-search/query.ts`: chip-ы «Reviewed by me» и «Involves me» забирают себе любое значение своего ключа, и при `reviewed-by:dev-ana` в поле chip показывает «✓ Reviewed by me». «me» он говорит только про `@me`; набранное человеком остаётся в поле. То же проверить у остальных `withKey`.

## Готово, когда

- [ ] Test на каждый пункт, красный без исправления; для пункта 1 есть test с черновиком, записанным прежней версией под набранным именем.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/contract/pr-search.test.ts test/contract/pr-review-draft.test.ts test/contract/harness-pr-review-draft.test.ts test/unit/pr-search-query.test.ts test/unit/pr-search-view.test.tsx` exit 0 · mac - · 6d00b629c53bd67ba79af99480d7a7f572c1a738
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/contract/pr-search.test.ts test/unit/pr-search-view.test.tsx` exit 0 after the rework; each new test was red before the fix or is red under its mutant · mac - · bcda53474448f3a661dafc975c758e2fe72cc16c
  - evidence: review pass · PR #3508 · - - · 702a7b82944f80dc6bf6b0b93ad413ff8efa87e4
- [ ] Test-ы поиска, черновика и inbox зелёные; страницы `docs/features/` говорят то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` on the 55 test files of the touched modules and their callers, 2475 tests, exit 0; `node scripts/check-feature-docs.mjs` exit 0 · mac - · 6d00b629c53bd67ba79af99480d7a7f572c1a738
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` on the 56 test files of the touched modules and their callers, 2496 tests, exit 0; `node scripts/check-feature-docs.mjs` exit 0 · mac - · bcda53474448f3a661dafc975c758e2fe72cc16c
  - evidence: review pass · PR #3508 · - - · 702a7b82944f80dc6bf6b0b93ad413ff8efa87e4
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3508 · - - · 702a7b82944f80dc6bf6b0b93ad413ff8efa87e4

## Где в коде

- `src/main/github/pr-search.ts`, `src/main/github/pr-review-draft.ts`, `src/main/github/inbox.ts`
- `harness/bin/pr-review-draft` — второй писатель того же файла черновика (пункт 1)
- `src/shared/pr-search/query.ts` (пункт 4)

## Итог

Подтвердились все четыре пункта.

1. **Имя в другом регистре.** Запрос деталей PR спрашивает и `nameWithOwner`, и строка PR, открытого по имени, получает написание GitHub, если оно отличается только регистром. Черновик у PR один:
   `keptFile` в `pr-review-draft.ts` находит файл под именем в другом регистре, и на диске, и пока первая запись только ждёт; имена сравниваются без регистра.
   Черновик прежней версии под набранным именем читается, меняется и удаляется под своим именем файла. То же сделано в `harness/bin/pr-review-draft`: без этого
   Agent review старого черновика получал бы отказ «is of demo-org/api#41, not of Demo-Org/Api#41», ведь ему теперь называют имя от GitHub.
2. **Старый CI.** `rereadDue` в `inbox.ts` — одно правило для inbox и поиска: CI шёл, mergeability ещё не посчитана или чтению 30 минут. У закрытого и влитого PR
   mergeability не бывает, поэтому `UNKNOWN` там решённое состояние: иначе поиск перечитывал бы каждый влитый PR. Для решённых строк со свежим чтением вызовов не прибавилось.
3. **Повтор.** `pausedUntil` ответа заполнен и тогда, когда rate limit пришёл на чтении строк; окно само повторяет поиск в это время, и показанные строки при этом остаются. Если строки пришли все, а
   лимит лишь на исходе, повтора нет.
4. **Chip-ы «me».** «Reviewed by me», «Involves me» и «Asked or reviewed» отмечены только при `@me`. Чужой login остаётся в поле и при нажатии на chip. Остальные
   chip-ы с ключом (Review requested, Author, Label, Draft, Review status) показывают само значение, у них неправды нет.

Что стоит знать:

- Тот же поиск в течение минуты по-прежнему отвечает из памяти, и Refresh тоже: так задумано раньше.
- Если на диске, различающем регистр, прежняя версия оставила два черновика одного PR, worfy их не сливает: из поиска откроется тот, чей файл назван как у GitHub. На Mac и Windows такой пары не бывает.
- Переименованный на GitHub репозиторий: PR, открытый по старому имени, остаётся под ним, и черновик под этим именем находится. Обычный поиск даёт новое имя, и черновик там другой.

После review (REJECTED, один med и четыре low):

- Повтор по таймеру больше не убирает строки, выбранный PR и открытый Review mode: ни пока идёт, ни когда GitHub отказал снова. Поиск, который начал человек, работает как раньше.
- Load more неактивна, пока отказанная страница ждёт повтора: раньше она занимала его место, и часть строк терялась.
- Pane не показывает чтение PR, сделанное до ответа поиска: список и pane говорят об одном CI.
- Добавлен test на `mergeStateStatus: null`.

Mutant-ы нового кода: 32, все красные; два выжили сначала, test-ы добавлены, ещё один выжил в круге после review, test добавлен. Черновики проверены и на томе APFS, который различает регистр. gate fast и e2e не запускались.
