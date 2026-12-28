# 518: Needs you и Allow card: список не пропадает из-за чужого файла, кнопки подписаны, ранний запрос виден

Type: task
Status: done 2026-12-28T13:16Z
PR: #3610
Blocked by: None — can start immediately
Source: поиск ошибок 2026-12-28, область «perm», head `17d054100`

Кто: агент. Глубина review — `medium`. Номера строк — по этому head.

## Что получает человек

Needs you показывает всё, что ждёт ответа, даже если один файл журнала не читается. На второй Machine кнопки Allow и Deny всегда подписаны. Запрос, пришедший до
перезагрузки окна, не теряется за более поздним.

## Что делаем

1. **[med] Журнал Autopilot-а прячет весь Needs you** (`src/main/asks/sources.ts:355`, `src/main/asks/hub.ts:272`, `src/main/autopilot/journal.ts:280`). Ошибка `lastRun` роняет общий
   `Promise.all`. Ошибку журнала ловить отдельно, нечитаемый файл пропускать со строкой в log. Проверить так же остальные источники списка: один отказавший не прячет других.
2. **[med] Первый удачный список после неудачного не приходит в окно** (`src/main/asks/hub.ts:291-294`). Рассылать первый список, если до него `list()` ответил отказом.
3. **[med] Все кнопки Allow card с одной подписью** (`src/main/agent/client-events.ts:67`, рисует `src/renderer/session/PermissionCard.tsx:400`). Когда Masking не может закрыть текст, `Allow`,
   `Always allow` и `Deny` на Linked machine становятся одинаковым «Not shown here…». Подпись — по `kind`: это слова worfy, а не текст человека. Так же у Codex и у карточки Profile-а.
4. **[low] Ранний из двух запросов** (`src/renderer/session/open-requests.ts:72-75`). Окно, где уже есть один запрос, не спрашивает об остальных. Спрашивать один раз при каждом открытии.
5. **[low] Красная ошибка под решённой карточкой** (`src/renderer/session/PermissionCard.tsx:409`). Показывать её, только пока запрос открыт, и без имени канала.
6. **Подозрения, проверить:** отказ `agent.requests` проглочен, и окно пишет «cannot show» без повтора (`src/renderer/session/store.ts:690`, `SessionView.tsx:471`); при том же отказе у Ask в Needs
   you нет ни кнопок, ни причины (`src/renderer/project-panel/NeedsYou.tsx:126`); потерянный ответ назван «did not go through» (`src/renderer/session/question-toast.ts:92`); два вопроса,
   одинаковые после Masking, делят один ключ ответа. Неподтверждённое — в «Итог» с причиной.
7. **[low] Скрытый символ в строке Needs you** (добавлено 2026-12-28; `src/main/asks/sources.ts:156`, `src/shared/asks/asks.ts:368`, `src/main/agent/app-orchestrators.ts:169`). Команда с U+202E
   стоит в строке как есть, а карточка и уведомление пишут `\u202E`. Форма — как в `src/main/notify.ts:423`: `visible(mask(tool))` и `visibleLines(mask(command))`, сначала Masking.

## Готово, когда

- [x] Test на пункты 1–5 и 7, красный без исправления; каждое подозрение подтверждено test-ом или записано в «Итог» с причиной.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/asks-hub.test.ts test/contract/autopilot-journal.test.ts test/contract/linked-texts.test.ts test/unit/project-panel-needs-you.test.tsx test/unit/question-card.test.tsx test/unit/waiting-requests.test.tsx --repeats 9` exit 0 (each file alone) · mac - · 77480f058e8d0021745f69506fc10abfe3b5c212
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/permission-card.test.tsx test/unit/question-card.test.tsx` exit 0 · mac - · 77480f058e8d0021745f69506fc10abfe3b5c212
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/asks-hub-journal.test.ts test/contract/autopilot-wiring.test.ts --repeats 9` exit 0 (each file alone) · mac - · 7b35d4210210c334d7fb0fe48ceff18dcf927ac8
  - evidence: review pass · PR #3600 · - - · 214914e8c7fbfedc6a7900a5d38de938c2ffbf01
- [x] `docs/features/` говорит то же, что код; `node scripts/check-feature-docs.mjs` — exit 0.
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0 · mac - · 77480f058e8d0021745f69506fc10abfe3b5c212
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0 · mac - · 7b35d4210210c334d7fb0fe48ceff18dcf927ac8
  - evidence: review pass · PR #3600 · - - · 214914e8c7fbfedc6a7900a5d38de938c2ffbf01
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/asks/`, `src/main/autopilot/journal.ts` (только чтение списка), `src/main/agent/client-events.ts`, `src/renderer/session/`, `src/renderer/project-panel/`

## Итог

Needs you показывает всё, что можно прочитать, даже когда один источник отказал. Кнопки Allow card на Linked machine подписаны всегда. Запрос, который окно пропустило, приходит при открытии.
Все семь пунктов подтвердились, в том числе все четыре подозрения пункта 6; у каждого есть test, красный на коде main.

1. **Один нечитаемый файл.** `listRuns` и `readRecentRuns` пропускают journal, который система не даёт прочитать, и один раз пишут об этом в log. Каждый источник в `src/main/asks/sources.ts` читается
   отдельно: у отказавшего нет своих Ask-ов (у Ticket-ов остаётся последний удачный список), причина в log, следующая сборка читает его снова. Так же закрыты layout (Node считается не в архиве) и
   подписка на Acceptance, отказ которой был необработанным rejection. Для journal-а то же: пока не читается journal новее найденного run-а, этот run показан, но не запоминается. Следующую сборку
   worfy назначает само, один раз через 5 секунд; дальше её приносит любое изменение Project-а (Session, Ticket, строка journal-а) или новое открытие последнего окна.
2. **Первый список.** Если `list()` ответил отказом, первый удачный список рассылается.
3. **Подписи кнопок.** Слова, которые worfy написал целиком (`OWN_OPTION_LABELS`), не маскируются никогда. Подпись с чужим словом (`Always allow host …`) маскируется, а когда Masking её закрыть не
   может, говорит `Allow`, `Always allow` или `Deny`. Только по `kind`, как предлагал пункт, было мало: у Codex два отказа, `Decline` и `Decline and stop the turn`.
4. **Ранний из двух запросов.** Окно спрашивает main один раз при каждом открытии Session, что бы у него уже ни было.
5. **Ошибка под карточкой** видна, только пока запрос открыт, и без имени канала. Имени канала нет и у карточки вопроса, у toast-а и в чате Assistant-а.
6. **Подозрения, все подтвердились:**
   - отказ `agent.requests`: окно спрашивает снова через 1, 2, 5 секунд, дальше каждые 10, а чат говорит «worfy could not read what the Session asks, so there are no buttons yet. It is trying again.»;
   - в Needs you у такого Ask стоит та же строка;
   - ответ, потерянный связью с Linked machine: «the answer may have gone through» в toast-е и в обеих карточках;
   - два вопроса, одинаковые после Masking: второй ключ ответа получает ` (2)`, карточка находит ответ по тексту, а если он не один, по порядку.
7. **Скрытый символ.** Строка Needs you и блок статуса Orchestrator-а пишут `\u202E`, как карточка: сначала Masking, потом `visible` и `visibleLines`.

### Решения

- Autopilot читает прошлые run-ы строго (`strict: true` в `src/main/ipc/autopilot.ts`): когда самый новый journal не читается, он не продолжает вместо него более старый Run. Для него ничего не изменилось.
- Окно, у которого запрос уже есть, теперь тоже спрашивает main: один вызов при открытии Session.
- Прежний test «with its request already in this window: asks main nothing» заменён обратным: он закреплял пункт 4.

### Цена

- Пока не читается самый новый journal, Needs you может показать более старый неудачный run как самый новый. В log стоит имя файла. Чей это journal, без чтения не узнать, поэтому до его починки или до
  следующего run-а каждая сборка каждого Project-а читает папку journal-ов заново (не чаще раза в секунду на Project).
- Варианты ответа одного вопроса, одинаковые после Masking, по-прежнему не различить: выбор с Linked machine отклоняется, как раньше.

### Чем проверено

- На `src` из main новые test-ы дают 28 красных. Без исправления зелены два: отказ pull request-ов (он ловился и раньше) и «закрытый вид больше не спрашивает».
- 26 своих mutant-ов на изменённых строках, все красные. Один сначала выжил (ответ чужого вопроса по порядку), для него дописан test.
- После первого review (REJECTED) исправлены два пункта: неполный ответ о самом новом run-е запоминался до перезапуска worfy (`test/contract/asks-hub-journal.test.ts`, настоящие journal-ы и чтение
  приложения), и строку `strict: true` в `src/main/ipc/autopilot.ts` не держал ни один test (теперь держит `test/contract/autopilot-wiring.test.ts`). Ещё 10 mutant-ов, все красные.
- Не проверено: собранное приложение, e2e и настоящая Linked machine.
