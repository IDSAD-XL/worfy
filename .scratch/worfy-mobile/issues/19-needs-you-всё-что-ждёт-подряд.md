# 19: Needs you: всё, что ждёт, подряд

Type: task
Status: done 2027-01-01T01:47Z
PR: #3734
Blocked by: 04, 06
Source: [spec.md](../spec.md); порядок — [tickets.md](../tickets.md)

Кто: агент. Глубина review — `high`. Размер — L. Номера строк — по commit-у `e7f48acec`, места искать по словам.

## Что получает человек

Открыл, ответил на всё, закрыл.

## Что строить

tab Overview, пока с одним разделом Needs you; на странице пункта — 1 of 4, Next, Open the chat; ответ на Ticket (вопрос, шаг с Done, старый вид) через `ticketAnswerMessage` и `asks.answerSent`; Resume всех видов; Review и Accept строкой с числом; число на tab-е. Poll — строка «Open the chat».

## Готово, когда

- [ ] каждый из 13 видов Ask-а показан: test по списку `ASK_KINDS`, новый вид без экрана — красный;
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --config mobile/vitest.config.ts mobile/test/queue.test.ts` exit 0 · mac - · eafe0fe34cbe98fd2bf740d97f537c160b85af1e
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --config mobile/vitest.config.ts mobile/test/queue.test.ts` exit 0 · mac - · 3bb8c1fcce558bff586871bbe4b8e8495457937d
  - evidence: screenshot pass · `../evidence/19-schedule-light.png` · mac dev · 3bb8c1fcce558bff586871bbe4b8e8495457937d · scrub: 2027-01-01
  - evidence: screenshot pass · `../evidence/19-unknown-kind-light.png` · mac dev · 3bb8c1fcce558bff586871bbe4b8e8495457937d · scrub: 2027-01-01
  - evidence: screenshot pass · `../evidence/19-resume-light.png` · mac dev · 3bb8c1fcce558bff586871bbe4b8e8495457937d · scrub: 2027-01-01
  - evidence: review pass · PR #3731 · - - · b88a481d8a4978cee05b6e37519f135a49d1e15f
- [ ] до ответа на первый пункт не больше двух нажатий;
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --config mobile/uitests/vitest.config.ts mobile/uitests/simulator.test.ts -t "two presses"` exit 0 · mac dev · eafe0fe34cbe98fd2bf740d97f537c160b85af1e
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --config mobile/uitests/vitest.config.ts mobile/uitests/simulator.test.ts -t "two presses"` exit 0 · mac dev · 3bb8c1fcce558bff586871bbe4b8e8495457937d
  - evidence: screenshot pass · `../evidence/19-overview-light.png` · mac dev · 3bb8c1fcce558bff586871bbe4b8e8495457937d · scrub: 2027-01-01
  - evidence: screenshot pass · `../evidence/19-ticket-light.png` · mac dev · 3bb8c1fcce558bff586871bbe4b8e8495457937d · scrub: 2027-01-01
  - evidence: screenshot pass · `../evidence/19-overview-large.png` · mac dev · 3bb8c1fcce558bff586871bbe4b8e8495457937d · scrub: 2027-01-01
  - evidence: screenshot pass · `../evidence/19-undo-dark.png` · mac dev · 3bb8c1fcce558bff586871bbe4b8e8495457937d · scrub: 2027-01-01
  - evidence: review pass · PR #3731 · - - · b88a481d8a4978cee05b6e37519f135a49d1e15f
- [ ] пункт исчез, пока открыт, — «Already answered» и следующий;
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --config mobile/uitests/vitest.config.ts mobile/uitests/simulator.test.ts -t "two presses"` exit 0 · mac dev · eafe0fe34cbe98fd2bf740d97f537c160b85af1e
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --config mobile/uitests/vitest.config.ts mobile/uitests/simulator.test.ts -t "two presses"` exit 0 · mac dev · 3bb8c1fcce558bff586871bbe4b8e8495457937d
  - evidence: screenshot pass · `../evidence/19-gone-dark.png` · mac dev · 3bb8c1fcce558bff586871bbe4b8e8495457937d · scrub: 2027-01-01
  - evidence: screenshot pass · `../evidence/19-not-in-the-list-light.png` · mac dev · 3bb8c1fcce558bff586871bbe4b8e8495457937d · scrub: 2027-01-01
  - evidence: review pass · PR #3731 · - - · b88a481d8a4978cee05b6e37519f135a49d1e15f
- [ ] ответ на Ticket и отметка о нём: второе не прошло — это сказано, первое не повторяется;
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --config mobile/vitest.config.ts mobile/test/asks.test.ts` exit 0 · mac - · eafe0fe34cbe98fd2bf740d97f537c160b85af1e
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --config mobile/vitest.config.ts mobile/test/asks.test.ts` exit 0 · mac - · 3bb8c1fcce558bff586871bbe4b8e8495457937d
  - evidence: screenshot pass · `../evidence/19-not-marked-dark.png` · mac dev · 3bb8c1fcce558bff586871bbe4b8e8495457937d · scrub: 2027-01-01
  - evidence: review pass · PR #3731 · - - · b88a481d8a4978cee05b6e37519f135a49d1e15f
- [ ] два компьютера: порядок и имена верны.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --config mobile/vitest.config.ts mobile/test/queue.test.ts` exit 0 · mac - · eafe0fe34cbe98fd2bf740d97f537c160b85af1e
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --config mobile/vitest.config.ts mobile/test/queue.test.ts` exit 0 · mac - · 3bb8c1fcce558bff586871bbe4b8e8495457937d
  - evidence: screenshot pass · `../evidence/19-overview-end-dark.png` · mac dev · 3bb8c1fcce558bff586871bbe4b8e8495457937d · scrub: 2027-01-01
  - evidence: screenshot pass · `../evidence/19-only-on-the-computer-light.png` · mac dev · 3bb8c1fcce558bff586871bbe4b8e8495457937d · scrub: 2027-01-01
  - evidence: review pass · PR #3731 · - - · b88a481d8a4978cee05b6e37519f135a49d1e15f
- [ ] Верно всё из раздела «Для каждого Ticket-а» в [tickets.md](../tickets.md).
  - evidence: review pass · PR #3731 · - - · b88a481d8a4978cee05b6e37519f135a49d1e15f

## Итог

- **До кода.** Один запрос qmd («what waits, one after another, on the phone»): решений против этого Ticket-а нет. Нашлись строка «Needs you, один пункт» в `spec.md`, ADR-0119 (ответ на Ticket — обычное сообщение Orchestrator-у) и три вида Question/Action/Waiting из worfy-polish 220.
- **Что получил человек.** Приложение открывается на tab-е Overview: всё, что ждёт, со всех компьютеров одним списком. Нажал на первый пункт, нажал на вариант — ответ ушёл. Сверху «1 of 6», Next ведёт к следующему. На tab-е стоит число.
  На Ticket отвечают вариантом, своими словами или кнопкой Done; старый вид без вопроса — своими словами. То, что стоит, продолжается одним нажатием: Resume, Discard, Start again, Dismiss, Continue, сообщение чату после ошибки, Checked, include. У всего есть четыре секунды Undo.
- **Порядок.** Первым стоит то, что ждёт дольше всех; то, у чего времени нет, — после; Ticket-ы с уже отправленным ответом — в конце, и в «1 of 6» они не считаются. Пока человек внутри, порядок держится: новое встаёт в конец, а пункт, который исчез, остаётся на странице с «Already answered». Сама страница не меняется никогда. Список, который прочитан не весь, никого из этого порядка не убирает.
- **Число на tab-е** — `counts.waits`, как считает worfy, поэтому оно бывает больше числа в «1 of 6»: в нём есть pull request-ы, проверки и пункты после первых двадцати. Их показывает раздел «On the computer», а под ним сказано, что worfy считает все pull request-ы Project-а за один. Если отвечать не на что, а на компьютере что-то ждёт, Overview говорит это, а не «Nothing waits for you».
- **Ответ на Ticket** — два вызова (`mobile/src/data/asks.ts`): `agent.send` Orchestrator-у и `asks.answerSent`. Второй не прошёл — страница говорит, что ответ ушёл, а отметка не сохранилась, и ничего не повторяет. Связь пропала в первом — «неизвестно, дошёл ли», и только человек может нажать «Answer again».
- **Нажатие на то, что стоит,** считается сделанным, когда пункта больше нет в списке компьютера. Если за 15 секунд этого не видно, страница говорит, что компьютер принял нажатие, и сама становится «Done», когда пункт уйдёт. То, что не прошло, сохраняет свою причину и тогда, когда пункта уже нет.
- **«Нет в списке» — ещё не «закончено».** После нового соединения первый список мог прийти без Ask-ов: компьютер ждёт свои источники 2 секунды и отвечает без опоздавших. Телефон принимал это за «больше не ждёт» и давал ответить второй раз.
  Теперь в списке есть поле `asksRead` (`src/shared/ipc/home.ts`): Ask-и прочитаны для этого ответа, и все. Его ставит `src/main/home/sources.ts`. Хранилище Ask-ов (`src/main/asks/hub.ts`) знает ещё об одном случае: не прочитались Ticket-ы, журнал, состояние Autopilot-а или Schedule-ы.
  Список неполон и тогда, когда не прочитался branch хотя бы одного Ticket-а: его статус взят из checkout-а.
  Пункт закончен, только если это сказал новейший список с `asksRead` и без обрезанного хвоста. Имя папки Project-а может быть с пробелом. По другому списку не пропадают ни отметка, ни ответ, ни набранный текст, а страница говорит «Not in the list now».
  Старый worfy этого поля не шлёт, и для него всё «неизвестно»: нажатие так и останется «компьютер принял».
- **Нажатый push** ведёт на Overview и открывает пункт поверх него: с «1 of 2» и Next, как любой другой. Раньше он ждал страницу `Home`, а с tab-ами открыта всегда страница внутри неё, и пункт не открылся бы никогда. Набранное в полях Ticket-а и чата не теряется.
- **Решения.**
  Continue идёт через `sessions.start`, а не через `sessions.resume`, как в `spec.md`: второй теряет сообщение, которое worfy сохранил на время перезапуска (`src/main/agent/node-sessions.ts`).
  `schedules.resume` закрыт для Linked machine, поэтому Schedule на паузе говорит «Open on the computer». Канал не открывали: это отдельное решение о правах.
  Вопрос Ticket-а в списке обрезан до 300 знаков, а канала одного Ticket-а нет. Страница открывает `workflow.open` со всеми Ticket-ами Project-а и сразу закрывает подписку.
  «Start again» здесь без второго вопроса, который есть на странице Project-а: его заменяет Undo.
  Имя компьютера стоит на каждой странице пункта, если их больше одного: после Next человек видит, чей это запрос.
- **Tab-ы** — `@react-navigation/bottom-tabs` 7.24.0, соседний package того же `native-stack`. При запуске он не ходит в сеть, таймеров не ставит и своего native-кода не несёт. Он вписан в таблицу package-ей ADR-0135. Tab Assistant придёт с Ticket-ом 08.
- **Test-ы на ошибку.** Шестнадцать нарочных ошибок делают test-ы красными. Шесть — первого круга: порядок, раунд, отметка, повтор неизвестного ответа, следующий вопрос того же Ticket-а, пункт, который вернулся.
  Три — на стороне компьютера: прежний список выдан за прочитанный, хранилище Ask-ов не говорит, что Ticket-ы не прочитались, и не шлёт список, когда изменилось только это.
  Семь — на телефоне: пункт закончен по списку без `asksRead`, по обрезанному списку и по любому; новый список стирает ответ в пути; неизвестный ответ не считается ждущим; `workflow.open` не закрыт после сбоя; push ждёт `Home`.
  Опоздавшие Ask-и проверены с настоящим `HomeKeeper` (`mobile/test/asks.test.ts`): ответ не предложен и не отправлен второй раз.
- **Крупный текст.** С размером accessibility-extra-large вариант ответа стоит ниже края экрана: нажатий по-прежнему два, но между ними нужно прокрутить. Девять UI test-ов Overview прокручивают сами и зелёные и там, и в тёмной теме.
- **Не проверено.** Настоящий iPhone; VoiceOver вслух, проверены только подписи; сколько весит `workflow.open` большого Project-а по мобильной сети; окно worfy рядом с телефоном (нужен Electron).
- **`gate fast`** был красным в первом круге, exit 2: из 47 722 test-ов не прошли четыре, все вне этого Ticket-а. После review его не повторяли: так решил Orchestrator.
- **Следующим Ticket-ам.** Новый раздел Overview — ещё один элемент `sections` в `mobile/src/screens/overview.tsx`. Новый вид Ask-а не компилируется без строки в `PAGES` (`mobile/src/data/needs.ts`). Подробнее — `mobile/README.md`, «What waits, one after another».
