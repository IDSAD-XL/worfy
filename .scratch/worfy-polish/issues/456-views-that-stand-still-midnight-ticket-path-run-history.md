# 456 — Work track после полуночи, путь Ticket-а и Run history после «Back» не застывают на старом

Type: task
Status: claimed 2026-12-25T05:22Z
Branch: worfy-polish/456
Blocked by: —
Source: глубокий review Limits и usage, 2026-12-25 (пункты 1 и 2 нашли обе модели, Opus и Fable; пункт 3 — Fable); показано чтением кода на ee1f15a52, test-ов ещё нет

Кто: агент. Глубина review — `medium`.

## Что происходит и что делаем

Сначала покажи каждый пункт красным test-ом. Если пункт не подтвердился, исправления не делай и напиши почему.

1. Work track открыт на Day или Week «сегодня», наступает полночь. Подпись периода переходит на новый день, дорожки и сводка остаются вчерашними, новая работа не появляется (`src/renderer/work-track/store.ts:78-86`, `:147-153`; `WorkTrackView.tsx:113-117`, `:123-131`; `src/main/work-track/service.ts:398-403`). Если начало текущего периода отличается от начала показанного, вид читает заново. То же после сна машины и смены часового пояса.
2. Путь Ticket-а, прочитанный в Queued, остаётся таким до перезапуска, если Ticket прошёл работу, пока Project не был на экране: «Returns» пишет, что возвратов не было, popover «path» показывает старый путь (`src/main/flight-recorder/ticket-path-reader.ts:190-205`, `:214-221`, `:239`, `:329-341`, `:379-381`). Рядом с путём хранятся `state` и `statusAt` Ticket-а; другие в модели — путь читается заново. Предел обращений к `gh` (30 за 5 минут) остаётся, и на Epic из многих Ticket-ов повторное чтение идёт только за изменившимися.
3. Run history живого Run замирает после «Open in Sequence» и «← Run history»: уход из вида закрывает подписку (`src/renderer/flight-recorder/RunHistoryView.tsx:177-179`, `store.ts:151-156`, `:228-231`), возврат её не открывает (`src/renderer/session/navigation.ts:153-157`, `:232-239`). Заголовок говорит «running», новых Wave и остановки не видно. При возврате с выбранным Run вид открывает его снова, выбранный ход и окно времени сохраняются.

## Готово, когда

- [x] Test-ы на каждый пункт, красные без исправления: для 1 fake timers через полночь; для 2 путь прочитан в `open`, без опроса модель даёт `done`; для 3 уход и возврат, затем `runs.patched`.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/work-track-view.test.tsx test/unit/flight-recorder-view.test.tsx test/contract/ticket-path-reader.test.ts test/contract/epic-returns.test.ts --repeats 9` exit 0 · mac - · d66f9ac3802947ccd0e6f5bdd3cfe24985405b4d
- [x] Прежние test-ы трёх видов зелёные, mutant-ы красные. Страницы `work-track.md`, `flight-recorder.md` и страница пути Ticket-а говорят то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` on 21 test files of the three views and their users exit 0, `node scripts/check-feature-docs.mjs` exit 0 · mac - · d66f9ac3802947ccd0e6f5bdd3cfe24985405b4d
- [ ] CI PR-а зелёный.

## Где в коде

- `src/renderer/work-track/`, `src/main/flight-recorder/ticket-path-reader.ts`, `src/renderer/flight-recorder/RunHistoryView.tsx`, `src/renderer/flight-recorder/store.ts`

## Итог

Все три пункта подтвердились: 15 новых test-ов красные без исправления.

- **Work track.** Пока вид на экране, он раз в 15 секунд сравнивает начало периода на экране с началом последнего прочитанного (`catchUpPeriod`, `src/renderer/work-track/store.ts`). Начала разные — вид читает новый период вместе с Limits.
  Так работают и полночь, и сон машины, и смена часового пояса. Month в ночь на первое число тоже: раньше там не менялась даже подпись. Выбранный прошлый день остаётся. Чтение, которое не удалось, само не повторяется, для него есть Retry.
- **Путь Ticket-а.** Рядом с путём лежат `state` и `statusAt` Ticket-а (`standingOf`, `src/main/flight-recorder/ticket-path-reader.ts`). Другие в модели — следующий запрос читает путь заново, до ответа popover показывает «Reading …».
  «Returns» перечитывает только изменившиеся Ticket-ы: один поиск PR-ов и runs их веток. Предел опроса, 30 вызовов `gh` за 5 минут, не тронут.
- **Ответ GitHub за последнюю минуту.** Его хранит `GithubReader`. Без отдельной правки путь после смены статуса собрался бы из ответа, полученного до неё, и остался бы таким. Поэтому такое чтение спрашивает GitHub сразу.
- **Run history.** При возврате вид открывает Run снова (`returnToRunHistory`, `src/renderer/flight-recorder/store.ts`). Выбранный ход, раскрытые строки и окно времени остаются. Если вид покинули до ответа со списком или timeline, при возврате они читаются
  снова: раньше экран так и стоял на «Reading the Runs…». Если Run больше не открывается, над прежним timeline стоит «The timeline stopped following the Run: …».

Что стоит знать:

- `↺N` на Card берёт пути только из опроса Ticket-ов в работе. Ticket, прошедший работу без опроса, получает число возвратов, когда откроют его путь; это прежнее поведение.
- Список Run-ов в заголовке при возврате перечитывается, только если Run на экране за это время остановился.
- Русские страницы не менялись: их переводят отдельно.

Проверено: 15 из 17 новых test-ов красные без исправления, ещё два держат то, что не меняется (выбранный прошлый день, вид открыт заново). Четыре изменённых файла test-ов с `--repeats 9`, ещё 21 файл этих модулей и тех, кто ими пользуется,
`pnpm typecheck` и eslint на изменённых файлах прошли. 15 mutant-ов красные; один сначала выжил, для него добавлена проверка. Не проверялись окно Electron, настоящий сон машины и Windows. gate fast не запускался: полный run делает CI.
