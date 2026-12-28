# 557: Чат Assistant-а делает в worfy всё, что делают кнопки

Type: task
Status: open
Blocked by: None — can start immediately
Source: слова владельца 2026-12-28: «давай дадим конкретно чату ассистента полную свободу действий, что бы юзер при обращении к нему чувствовал что он всевидящий и всемогущий в инфраструктуре ворфи»

Кто: агент. Глубина review — `high`.

## Что делаем

У чата есть только два десятка tools `worfy-app`, и почти всё в них — предложение, которое человек потом принимает кнопкой. У окна worfy — больше трёхсот каналов `invoke` с именем, схемой входа и схемой ответа (`src/shared/ipc/`). Вместо нового tool-а на каждую просьбу чат получает их все двумя tools.

1. **`worfy_find { query, limit? }`** — поиск функций worfy по словам: имя канала, что он делает (одна строка из комментария у канала или написанная для него), схема входа как JSON Schema, читает он или меняет, на какой Machine. Ответ ограничен по размеру.
2. **`worfy_call { channel, input, machine? }`** — вызывает функцию тем же обработчиком, что и окно: та же проверка входа, те же отказы, их текст приходит целиком. Ответ проходит `redactSecrets`, чужие тексты в нём — `outside-text`; большой ответ режется с указанием, сколько осталось и как взять следующую часть.
3. **Вызывающий** — свой клиент без окна (`src/main/clients.ts`), не притворяется окном и не Linked machine. Обработчик, которому нужно именно окно (фокус, показать вид), получает открытое окно пользователя, а без него отвечает понятным отказом.
4. **`machine`** — вторая Machine пары или другая Linked machine: по её уровню доступа, как для окна.
5. **Закрытый список исключений**, коротким перечнем в одном месте с причиной у каждого: то, что показывает или принимает ключи, token-ы и пароли; раскрытие значений Masking; служебные каналы самого чата (отправить сообщение самому себе, New chat). Новый канал открыт сам, а test называет каждый канал, который упоминает ключ или token в схеме и не решён ни так, ни так.
6. **Изменение — карточкой с Accept** (владелец, 2026-12-28, второе слово: «в таких ситуациях все таки лучше карточку, потому что агент может не совсем так понять юзера, лучше предложить юзеру дать кнопку accept с визуализацией что произойдет/поменяется при ее нажатии»). Чтение, поиск и показ места в worfy `worfy_call` делает сразу. Функция, которая что-то меняет, не вызывается: `worfy_call` ставит в чат карточку и отвечает модели «ждёт Accept».
   - **Карточка показывает, что случится, а не имя канала:** заголовок обычными словами; для настройки — «было → станет» по полям с именами из окна; для нового Schedule — имя, Project, дни и время с ближайшими запусками, Prompt целиком под раскрытием; для Session — где, на какой модели, с каким текстом; для архива или удаления — список того, что уйдёт, и можно ли вернуть. Готовые карточки (`ScheduleProposalCard`, «before → after» настроек) взять как есть. Для функции без своей карточки — общая: что за действие, поля входа с их именами, текущее значение рядом с новым, где его можно прочитать.
   - Значения на карточке берёт main из самого входа и текущего состояния, а не из слов модели: показанное и выполненное совпадают. Состояние изменилось до Accept — карточка перечитывает «было» и говорит об этом.
   - Несколько изменений одной просьбы — одна карточка со списком и одним Accept.
   - Кнопки: Accept, Dismiss и поле «что поправить», которое уходит в чат как сообщение. После Accept карточка говорит, что сделано, даёт ссылку на место и Undo, где есть обратная функция; отказ обработчика виден на ней же. Модель узнаёт исход со следующим сообщением.
   - Карточка переживает перезапуск worfy; New chat убирает ждущие.
7. Каждое изменение через `worfy_call` — строка в журнале действий: функция, что изменилось, сообщение чата, которое об этом просило.
8. Tools есть только у чата и только в положении «Everything» (Ticket 556); у пробуждений их нет; test.
9. Правила чата (файл Ticket-а 556) получают раздел: искать функцию прежде, чем ответить «этого я не могу»; прочитать текущее состояние прежде, чем менять.

Общие файлы с Ticket-ом 556: options Session и правила чата; строки туда — отдельным маленьким commit-ом.

## Готово, когда

- [ ] `worfy_find` находит функцию по словам «schedule», «archive session», «masking level», «github account»; test.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/assistant-calls-catalog.test.ts` exit 0 · mac - · ecadae2ce1e92f3e9d97ac1af55a405eb6999bb3
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/assistant-calls-catalog.test.ts` exit 0 · mac - · fb3f3f1ff27d0c6d2180e69e266c4a423ac5a7af
- [ ] По просьбе создать Schedule, поменять настройку Project-а, архивировать Session в чате появляется карточка; до Accept ничего не меняется, после него работает тот же обработчик, что у окна; test на каждый.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/assistant-calls.test.ts` exit 0 · mac - · ecadae2ce1e92f3e9d97ac1af55a405eb6999bb3
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/assistant-calls.test.ts` exit 0 · mac - · fb3f3f1ff27d0c6d2180e69e266c4a423ac5a7af
- [ ] Карточка показывает то, что будет выполнено, из входа и текущего состояния; test на расхождение со словами модели и на состояние, которое изменилось до Accept.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/assistant-calls.test.ts` exit 0 · mac - · ecadae2ce1e92f3e9d97ac1af55a405eb6999bb3
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/assistant-calls.test.ts` exit 0 · mac - · fb3f3f1ff27d0c6d2180e69e266c4a423ac5a7af
- [ ] Снимки карточек в обеих темах: Schedule, настройка, несколько изменений, общая карточка, после Accept, отказ.
- [ ] Неверный вход, отказ обработчика, неизвестная и закрытая функция дают понятный текст и ничего не меняют; test.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/assistant-calls.test.ts` exit 0 · mac - · ecadae2ce1e92f3e9d97ac1af55a405eb6999bb3
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/assistant-calls-outcomes.test.ts` exit 0 · mac - · fb3f3f1ff27d0c6d2180e69e266c4a423ac5a7af
- [ ] Исключения перечислены, test ловит новый нерешённый канал с ключом или token-ом.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/assistant-calls-catalog.test.ts` exit 0 · mac - · ecadae2ce1e92f3e9d97ac1af55a405eb6999bb3
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/assistant-calls-catalog.test.ts` exit 0 · mac - · fb3f3f1ff27d0c6d2180e69e266c4a423ac5a7af
- [ ] Linked machine: только для чтения — изменение отказано, с Full access — сделано; test.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/assistant-calls.test.ts` exit 0 · mac - · ecadae2ce1e92f3e9d97ac1af55a405eb6999bb3
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/assistant-calls.test.ts` exit 0 · mac - · fb3f3f1ff27d0c6d2180e69e266c4a423ac5a7af
- [ ] Журнал и отмена; test.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/assistant-calls.test.ts` exit 0 · mac - · ecadae2ce1e92f3e9d97ac1af55a405eb6999bb3
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/assistant-calls.test.ts` exit 0 · mac - · fb3f3f1ff27d0c6d2180e69e266c4a423ac5a7af
- [ ] `docs/features/assistant.md` и русская страница описывают, что умеет чат.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/check-feature-docs.test.ts` exit 0 · mac - · ecadae2ce1e92f3e9d97ac1af55a405eb6999bb3
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/check-feature-docs.test.ts` exit 0 · mac - · fb3f3f1ff27d0c6d2180e69e266c4a423ac5a7af
- [ ] CI PR-а зелёный.

## Где в коде

- `src/shared/ipc/channels.ts` — `definitionOf`, метки доступа; `src/main/ipc/index.ts` — обработчики
- `src/main/link/ipc-adapter.ts` — образец вызова обработчиков без окна; `src/main/link/remote-calls.ts` — вызов на другой Machine
- `src/main/mcp/app-server.ts`, `src/shared/assistant/app-tools.ts`
- `src/main/assistant/actions/journal.ts`

## Итог

Чат в положении «Everything» получил сервер `worfy-functions` с двумя tools: `worfy_find` ищет функцию worfy по словам, `worfy_call` вызывает её обработчиком окна.
Чтение и показ — сразу, изменение — карточкой с Accept. Ветка стоит на ветке Ticket-а 556: без его положения «Everything» давать сервер некому.

### Обработчики, которым нужен вызывающий

`invoke`-каналов 466: 244 канала Project-ов с меткой `read` или `write`, 218 `local`, 3 `desktop`, 1 `link`.

| Вид | Примеры | Что получает чат |
|---|---|---|
| Подписка: вызов начинает слать события вызвавшему | `*.open`, `*.watch` | свой клиент `assistant:<n>` на один вызов; ответ приходит, события никуда не идут, подписка кончается с вызовом |
| Проверка «вызов с другой Machine» (`isRemoteCall`) | пути, Masking, local-only Project | чат — человек у этого экрана, как его окно |
| Диалог системы над окном | `projects.pickFolder`, `harness.install`, `update.rollback`, `shell.openInEditor`, вход Vendor-ов | открытое окно worfy; без него — отказ «ask the user to open worfy» |
| Открытое живёт, пока жив вызвавший | `terminal.open`, `vendors.openSignInTerminal` | вызов идёт от имени открытого окна, Terminal остаётся ему; без окна — отказ словами |
| Ответ приходит позже событием | `agent.sideQuestion` | клиент чата слушает `agent.sideAnswer` со своим `id`, не дольше 5 минут |
| Показ внутри самого окна по `webContents` | `browser.page.live`, `browser.screen`, `results.picture.*`, `epic.pdf.*` | закрыто: другому вызывающему это ничего не даёт |
| Только с Linked machine | `assistantHome.*` | закрыто; Machine называют в `machine` |

### Закрытые функции (`src/main/assistant/calls/closed.ts`)

- **Ключи и token-ы:** `integrations.setSecret`, `projects.connect.signIn`, `signInInput`, `signInResize`, `signInClose`, `link.open`, `link.pair`, `link.close` (код связи). `link.state` открыт, но без поля `code`.
- **Masking:** `agent.maskingTable`, `maskingInput`, `maskPaste`, `maskPiece`, `maskAlways`, `maskPreview`, `maskReview`, `projects.masking.words.get` и `.set`.
- **Сам чат:** `assistant.open`, `send`, `answer` (ответ на вопрос Claude Code, Ticket 556), `newChat`, `item`, `rate`, `apply`, `undo`, `dismissProposal`, `shown`, `cardClosed`, `summary`, `offer` и всё `assistantChanges.*`.
- **Между Machine:** `assistantHome.*`, `linked.invoke`, `linked.open`, `link.ping`.
- **Страница окна о себе самой:** `autopilot.confirm.answer`, `browser.page.live`, `browser.screen`, `browser.frames.watch`, `claudeHome.watchAgentTurn` и `unwatchAgentTurn`, `projects.hold`, `terminal.resize`, `terminal.takeSize`, `terminal.snippet.attach` и `.resize`, `cardApi.confirm`, `diagnostics.rendererLog`, `diagnostics.windowError`, `epic.pdf.*`, `memory.open` и `.close`, `menu.ready`, `menu.library`, `notify.pending`, `results.picture.*`, `results.prototype.*`.

Канал с ключом, token-ом, паролем или кодом в схеме, не решённый ни здесь, ни в `DECIDED_OPEN`, роняет test; новый канал `assistant.*` — тоже.

### Решено без владельца

- Описание функции — комментарий у канала в `src/shared/ipc/`, прочитанный при первом поиске. Второго списка нет; канал без комментария находится по имени и схеме.
- `worfy_find` отвечает 5 функциями (не больше 10), схема — до 2 500 символов; точное имя даёт её до 24 000. `worfy_call` режет ответ на части по 20 000 символов.
- Канал без метки считается изменением, пока его не назвали читающим в `effects.ts`. `shell.openExternal` и `shell.openInEditor` — изменения: адрес может вынести данные, файл может быть программой.
- Изменения одного ответа собираются на одной ждущей карточке, до 20. Первый отказ останавливает остальные, Try again выполняет оставшиеся.
- Undo отказывает, если значение с тех пор изменили.
- Prompt нового Schedule стоит на карточке открытым полем, а не под раскрытием: взята готовая карточка Schedule-ов.
- Модель узнаёт об изменении «сделано» или причину отказа; ответ обработчика получает только от функций, которые вызывают ради ответа (`ANSWERING`).

### После review

Review вернул REJECTED: 3 high, 13 med. Исправлены все, и шесть low.

- **«Done» после отказа.** Что значит ответ каждого меняющего канала, записано в одной таблице — `outcomes.ts`: сделано, отказ, «спрашивает ещё раз». Test обходит все такие каналы и все слова в схемах их ответов: канал без строки или новое слово — красный. Неизвестный ответ показан как «worfy answered: …». Ответ `confirm` возвращает изменение на карточку с вопросом, второй Accept — это «да».
- **Перезапуск терял карточки.** Вход может отсутствовать; файл читается по карточкам, нечитаемая не уносит остальные, копия файла остаётся рядом.
- **Accept для Schedule.** Карточка показывает все поля, на которые даётся согласие, и не обещает Undo. Изменение, которое снимает согласие, говорит, что Schedule остановится.
- **Настройки Project-а.** `vendorAccounts`, `integrations` и `assistantRules` отказаны с именем нужной функции; сброс shell и категорий Masking показан; два изменения одного Project-а складываются в одно.
- **Имена вместо id.** Запрос Session показан с текстом и командой; Session, аккаунт, Integration, профиль Browser-а, Machine — по имени. Запрос, который нельзя прочитать, отказан.
- **Undo.** Для Schedule, Habit и паузы сверяется с тем, что оставил Accept; у архива возвращает только свою пачку; без прежнего значения не предлагается; два клика — один запуск.
- **Прерванное изменение** не называется «не выполнено» ни после Dismiss, ни после New chat.

Решено в этом круге: чтения с меткой `write` (`projects.browse`, `projects.connect.accounts`, `projects.connect.check`, `browser.lives.list`, `browser.picture`) отвечают сразу, а Linked machine с Read only отказывает им, как и раньше. `update.check` — изменение: при «Update automatically» он начинает сборку. Снимки сняты со слов `present.ts` в настоящих стилях: девять карточек в обеих темах.

### После второго review

Review вернул REJECTED: 4 med и 5 low. Исправлены все.

- **«Да» говорит только человек.** Поля, которые означают согласие, собраны в `src/main/assistant/calls/yes.ts`; их нет ни во входе от модели, ни в схеме, которую она видит: `confirmed` (`integrations.remove`, `vendors.removeAccount`), `override` (`autopilot.start`), `stop` (`projects.accounts.set`), `loseCanvas` (`projects.remove`, `projects.removeProject`), `endTasks` (`sessions.close`, `agent.close`, `orchestrator.newConversation`), `again` (`epic.save`). Обработчик спрашивает сам, вопрос встаёт на карточку, «да» добавляет следующий Accept. Вопросы, которые обработчик задаёт ошибкой (фоновые задачи, Canvas), теперь тоже вопросы, а не отказ.
- **Второй Accept — на показанный вопрос.** Перед ним обработчик спрошен ещё раз без «да»; другой вопрос показан заново. Клик из окна, где вопроса не было, ничего не выполняет, и вопрос остаётся на карточке.
- **Потери, которые ничего не спрашивают, названы словами:** `asIs`, Masking одного сообщения и раскрытые значения («goes as it is, unmasked»), `clearPlaces`, `rebuild`, `removed`, `lose` при выходе из worfy (список Canvas-ов из самого вопроса), worktree с незакоммиченными изменениями.
- **Undo настроек Project-а** берёт тексты кнопок такими, какие они в момент Undo.
- **Мелкое:** `modelAlias` Schedule виден; побочный вопрос к Session на Linked machine отказан словами; файл карточек без нечитаемой части пишется сразу, вторая копия не появляется; конец подписок держит test.

Test обходит входы всех меняющих функций: новое поле, похожее на согласие и не решённое ни так, ни так, — красный.

### Что не проверено

- Настоящий Claude Code с этими tools: сервер в его списке проверяет `test/contract/assistant-session-claude.test.ts`, его запускает CI.
- Собранное приложение и e2e; окна системы, открытые из чата.
