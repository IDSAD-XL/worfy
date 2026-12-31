# 07: Assistant открыт телефону как экрану

Type: task
Status: done 2026-12-31T03:58Z
PR: #3709
Blocked by: 02
Source: [spec.md](../spec.md), «Что добавить в worfy», пункт 5; вопрос 3 («да», владелец 2026-12-30)

Кто: агент. Глубина review — `high` (права на Assistant-а).

## Что получает человек

С телефона виден тот же список «ждёт тебя» и тот же чат Assistant-а, что на компьютере. На вопрос чата «можно ли выполнить команду» можно ответить с телефона.

## Что строить

1. Вторая роль рядом с парой — **экран**: телефон с Full access. Ему открыты `assistantHome.open`, `.changed`, `.steps` и `.do`. Каналы пары (`items`, `mark`, `act`, `join`, `yield`, `separate`, `set`, `settings`) закрыты. Домом Assistant-а телефон не бывает. Работает и без пары, и с парой.
2. Компьютер, где Assistant не работает, отвечает словами и именем того, где он работает.
3. Вопросы чата о командах уходят телефону с Full access целиком: команда, причина, варианты. Ответ принимается один раз, второй получает «Already answered». Второй компьютер пары — как раньше, только число.
4. Доступ забрали или телефон убрали — подписки кончаются сразу.
5. Amendment-ы ADR-0066 (доступ Linked machine) и ADR-0129 (один Assistant на две Machine): третий участник — экран.

## Где в коде

- `src/main/assistant/home/caller.ts`, `src/main/ipc/assistant-home-view.ts`, `src/shared/ipc/assistant-home-view.ts`
- `docs/features/assistant.md`, `link.md` и русские страницы

## Готово, когда

- [ ] Contract test: телефон с Full access читает, пишет и отвечает; без Full access, компьютер вне пары и телефон к закрытым каналам получают отказ.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/assistant-home-phone.test.ts test/contract/assistant-home-view.test.ts --repeats 9` exit 0 · mac - · 87a49d9f847b056505069675626b5c51c6fe0392
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/assistant-home-phone.test.ts test/contract/assistant-home-view.test.ts --repeats 9` exit 0 · mac - · 0aa5703590218f55b4fd80c0d3d89980f2c86681
  - evidence: review pass · PR #3705 · - - · a3c1b87d683c4991bbe12c98cdf2fb6df9122fd8
- [ ] Contract test: два ответа на один вопрос — принят один; Remove посреди подписки её кончает.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/assistant-home-phone.test.ts test/contract/assistant-home-view.test.ts --repeats 9` exit 0 · mac - · 87a49d9f847b056505069675626b5c51c6fe0392
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/assistant-home-phone.test.ts test/contract/assistant-home-view.test.ts --repeats 9` exit 0 · mac - · 0aa5703590218f55b4fd80c0d3d89980f2c86681
  - evidence: review pass · PR #3705 · - - · a3c1b87d683c4991bbe12c98cdf2fb6df9122fd8
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.

## Итог

- **До кода.** Один запрос qmd: решений против экрана для телефона нет.
- **Кто.** Телефон узнаётся одной функцией `isPhone` из Ticket-а 02, по платформе, которую Machine назвала последней. Отдельного списка телефонов нет. Телефон с Full access проходит к экрану с парой
  и без неё; каналы пары отказывают ему всегда, даже если его назовёт запись о паре. Обычный компьютер вне пары получает прежний отказ.
- **Для Ticket-а 08: что вызывать и что придёт.**
  - `assistantHome.open` → `{ n, screen }`, потом события `assistantHome.changed` той же формы, не чаще раза в секунду; больший `n` новее, но только внутри одного `open`: после перезапуска worfy счёт снова с 1, и у каждой Machine он свой. Схема экрана — `phoneScreenSchema`. Нет `conversation` — чат прежний.
  - `assistantHome.steps` → имя, состояние и время шагов; что запускалось, не приходит.
  - `assistantHome.do` с `{ op, input }`: `item`, `snooze`, `rate`, `forgetRule`, `dismissProposal`, `start`, `send`, `newChat`, `stop`, `unsend`, `shown`, `apply`, `undo`, `summary`, `answer`. Вход и ответ — как у
    `assistant.<op>`. id пунктов и Project-ов приходят с именем Machine впереди и так же отправляются назад.
  - Вопросы чата — `screen.questions`. Ответ: `do` с `answer` и `{ requestId, optionId }`.
- **Отказы, которые увидит человек.** Read only: `An iPhone sees the Assistant only with Full access: Settings → Machines on <name>`; для `do` — прежние слова link-а о Read only, при Off — «access is off». Assistant на другой
  Machine: `The Assistant works on <name>`. Он уехал, пока телефон смотрел: одно событие `{ screen: null, elsewhere: <name> }`, а когда вернулся — экран целиком. Поздний ответ: `Already answered`, ничего не выполняется.
- **Переезд ещё идёт:** `The Assistant is moving to <name>`, с `. Last try: <причина>`, если попытка не удалась; в событии рядом с `elsewhere` стоит `moving: { reason? }`. Новое событие — только когда что-то из этого изменилось.
- **tab Summary** после `elsewhere` на компьютере забыт: иначе текст писался бы ни для кого. Экран вернулся — приложение снова шлёт `summary` с `open`.
- **Ошибки без путей этого компьютера:** у телефона на их месте `[path]`. После пути без кавычек может пропасть и слово за ним. Вторая Machine пары получает ошибки, как раньше.
- **Вопрос целиком.** Уходят все поля, и будущие. Секреты скрывает `requestOfNoSession` (`src/main/agent/client-events.ts`) — те же правила, что у запроса обычной Session-ы через link: placeholder-ы вида `‹API_KEY_1›`, а команда внутри
  значения видна. Test сравнивает оба на девяти примерах. Вторая Machine пары получает число, как раньше, а на её `answer` приходит отказ.
- **Что `redactSecrets` скрывал, а запрос Session-ы показывает.** Сравнение на 47 формах команд и 15 видах значений: почти всюду видны ссылка на переменную (`$TOKEN`) и `changeme`, часто — слова через точку (`horse.battery`); короткое, из одних букв
  или с точкой после `Authorization: Bearer`, `token` и без схемы; слово из одних букв после имени строчными, `X-Api-Key`, `Private-Token`, в `access_token=` и `_authToken=`; ключ с точкой (`hvs.…`) в `--token` и `Bearer`. Ключ с буквами и цифрами без точки
  длиной 16 знаков скрыт во всех формах.
- **Remove, Read only и Off** кончают подписку в том же вызове, соединения для этого не ждут.
- **Проверка наоборот.** 13 нарочных ошибок в коде, каждая делает test-ы красными. Две сначала прошли: test ждал «ничего не пришло» раньше, чем новость могла уйти, и не было случая, когда Machine называет себя телефоном уже после связи.
  Оба test-а исправлены. После review — ещё 9 ошибок, все красные, среди них строка «сказать один раз», которую прежний test пропускал.
- **Документы.** Amendment-ы 2026-12-31 в ADR-0066, ADR-0129 и [ADR-0133](../../../docs/adr/0133-a-phone-as-a-linked-machine.md) (уточняет пункт 3), страницы Assistant и Link на двух языках.
- **Известные ограничения.**
  - Full access на Machine, где работает Assistant, открывает телефону через Assistant-а и вторую Machine пары, какой бы уровень ни был у него там. Записано в ADR-0066, ADR-0129 и на странице.
  - Machine, куда Assistant едет, может не знать о переезде: пока запись до неё не дошла или после перезапуска worfy. Тогда она называет прежнюю, пока обе не соединятся.
  - Карточек того, что чат изменил в worfy (Undo), у телефона нет, как и у второй Machine пары.
  - Слова Masking отдельного Project-а в чате и вопросах видны.
  - Сразу после переезда новая `home` ещё может назвать старую: приложение спрашивает снова. Телефону, связанному только с той Machine, где Assistant не работает, никто не скажет, что он туда приехал, пока экран не откроют снова.
  - Вопрос, который не влезает в одно сообщение link, задержит экран.
  - В окне компьютера поздний ответ, как и раньше, только убирает карточку.
- **Не проверено:** весь `pnpm test`, `gate fast`, e2e, приложение worfy в работе, настоящий телефон, Windows (его проверит CI).
