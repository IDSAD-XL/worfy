# 523: Linked machine не получает ключ из адреса Integration, а соединение переживает отказ записи

Type: task
Status: done 2026-12-28T07:15Z
PR: #3589
Blocked by: None — can start immediately
Source: поиск ошибок 2026-12-28, области «link» и «docs3», head `17d054100`

Кто: агент. Глубина review — `high`: ключи и связь двух Machine. Номера строк — по этому head.

## Что получает человек

Вторая машина видит, какие Integrations есть у Project-а, но не их ключи. Смена сети не оставляет Linked machine «online», которая ни на что не отвечает.

## Что делаем

1. **[med] Ключ в адресе или в аргументах уходит на Linked machine с Read only** (`src/main/ipc/integrations.ts:467-482`, `src/renderer/integrations/IntegrationsSection.tsx:91`). Для вызова с Linked machine:
   адрес без query, fragment, имени и пароля; значения `args`, `env` и заголовков спрятаны. Тот же помощник — для всех каналов, которые возвращают запись (`rename`, `setOnIn`, `setAccounts`,
   события). Правка с Linked machine не должна записать спрятанное значение вместо настоящего. Проверить путь ключа в сегменте адреса и в тексте ошибки.
2. **[med] Отказ записи `link/linked.json` во время подключения** (`src/main/link/service.ts:1318`, `src/main/link/server.ts:197`): ошибку `touch` писать в journal и всё равно вызывать `attach`; адрес
   сохранить при следующем случае. Любая другая ошибка в `accept` закрывает WebSocket, а не оставляет его без обработчиков.
3. **[med] «Without the project's skills: …» без Masking** (`src/main/ipc/schedules.ts:107-119`): `skillsMissing` проходит через тот же `text(...)` при любом исходе, в `schedules.history` и в `lastRun`.
4. **Подозрения, проверить:** `src/shared/assistant/linked.ts:78` (название правила без Masking); `src/main/link/remote-calls.ts:251` (поздний ответ возвращает «доступ есть»);
   `src/main/ipc/agent.ts:363-373` (текст отказа Autopilot без Masking).

Добавлено Orchestrator-ом 2026-12-28 из второго поиска той же области («link2»):

5. **[med] `quietSince` в ответе `agent.controls` обязателен** (`src/shared/ipc/agent.ts:231`): выпущенная v0.4.0 такого поля не знает, её ответ отвергается целиком, и модель, effort, режим
   и очередь не работают. Сделать `.nullable().default(null)`.
6. **[low] Время transcript-а другого компьютера сравнивается с местными часами** (`src/renderer/session/QuoteComments.tsx:669`): для Linked machine искать сообщение с тем же текстом, которого
   в transcript-е не было при отправке.
7. **Подозрения, проверить:** `src/main/link/service.ts:1003` и `1019` (токен записан раньше `linked.json`); `src/main/actions/launch.ts:544` (второй клик после потерянного ответа шлёт текст
   дважды).

## Готово, когда

- [ ] Test: ключ в query, в `user:password@`, в аргументе, в `env` и в заголовке не приходит ни в одном ответе и событии Linked machine; своё окно видит запись как прежде.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/integrations-linked-machine.test.ts test/contract/integrations-key-in-address.test.ts test/unit/integrations-private-parts.test.ts` exit 0 · mac - · 2cc420102d72df072dafa7ef64d8a12613072504
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/integrations-linked-machine.test.ts test/contract/integrations-key-in-address.test.ts test/unit/integrations-private-parts.test.ts` exit 0 · mac - · b5d2488b6bcccd7615bb904e6c74622f341909fc
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/integrations-linked-machine.test.ts test/contract/integrations-key-in-address.test.ts test/unit/integrations-private-parts.test.ts` exit 0 · mac - · f18e1621484b4765c55edbd2df264e994a45ca5c
  - evidence: review pass · PR #3559 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] Test: правка с Linked machine сохраняет настоящий ключ.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/integrations-linked-machine.test.ts` exit 0 · mac - · 2cc420102d72df072dafa7ef64d8a12613072504
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/integrations-linked-machine.test.ts` exit 0 · mac - · b5d2488b6bcccd7615bb904e6c74622f341909fc
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/integrations-linked-machine.test.ts` exit 0 · mac - · f18e1621484b4765c55edbd2df264e994a45ca5c
  - evidence: review pass · PR #3559 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] Test: отказ записи при подключении — вызовы получают ответ, необработанной ошибки нет.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/link-refused-write.test.ts` exit 0 · mac - · 2cc420102d72df072dafa7ef64d8a12613072504
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/link-refused-write.test.ts` exit 0 · mac - · b5d2488b6bcccd7615bb904e6c74622f341909fc
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/link-refused-write.test.ts` exit 0 · mac - · f18e1621484b4765c55edbd2df264e994a45ca5c
  - evidence: review pass · PR #3559 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] Test на пункт 3 в `test/contract/linked-answers.test.ts`.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/linked-answers.test.ts` exit 0 · mac - · 2cc420102d72df072dafa7ef64d8a12613072504
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/linked-answers.test.ts` exit 0 · mac - · b5d2488b6bcccd7615bb904e6c74622f341909fc
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/linked-answers.test.ts` exit 0 · mac - · f18e1621484b4765c55edbd2df264e994a45ca5c
  - evidence: review pass · PR #3559 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] Test-ы на пункт 4: название правила и ответ на команду чата приходят с Masking, поздний ответ не возвращает доступ.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/assistant-window.test.ts test/contract/agent-send-autopilot.test.ts test/contract/remote-calls.test.ts` exit 0 · mac - · 2cc420102d72df072dafa7ef64d8a12613072504
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/assistant-window.test.ts test/contract/agent-send-autopilot.test.ts test/contract/remote-calls.test.ts` exit 0 · mac - · b5d2488b6bcccd7615bb904e6c74622f341909fc
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/assistant-window.test.ts test/contract/agent-send-autopilot.test.ts test/contract/remote-calls.test.ts` exit 0 · mac - · f18e1621484b4765c55edbd2df264e994a45ca5c
  - evidence: review pass · PR #3559 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] Test: ответ `agent.controls` от v0.4.0 читается, `quietSince` в нём — null.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/remote-calls.test.ts` exit 0 · mac - · 2cc420102d72df072dafa7ef64d8a12613072504
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/remote-calls.test.ts` exit 0 · mac - · b5d2488b6bcccd7615bb904e6c74622f341909fc
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/remote-calls.test.ts` exit 0 · mac - · f18e1621484b4765c55edbd2df264e994a45ca5c
  - evidence: review pass · PR #3559 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] Test: часы Linked machine отстают на 5 минут — комментарии становятся отправленными; прежнее сообщение с тем же текстом их не засчитывает.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/quote-comments-ui.test.tsx` exit 0 · mac - · 2cc420102d72df072dafa7ef64d8a12613072504
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/quote-comments-ui.test.tsx` exit 0 · mac - · b5d2488b6bcccd7615bb904e6c74622f341909fc
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/quote-comments-ui.test.tsx` exit 0 · mac - · f18e1621484b4765c55edbd2df264e994a45ca5c
  - evidence: review pass · PR #3559 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] Test-ы на пункт 7: отказ записи при повторном связывании оставляет прежнюю связь рабочей; второй клик «Process gate queue» отказан, пока первый в работе.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/link-refused-write.test.ts test/contract/run-wave-again.test.ts` exit 0 · mac - · 2cc420102d72df072dafa7ef64d8a12613072504
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/link-refused-write.test.ts test/contract/run-wave-again.test.ts` exit 0 · mac - · b5d2488b6bcccd7615bb904e6c74622f341909fc
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/link-refused-write.test.ts test/contract/run-wave-again.test.ts` exit 0 · mac - · f18e1621484b4765c55edbd2df264e994a45ca5c
  - evidence: review pass · PR #3559 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/ipc/integrations.ts`, `src/main/link/`, `src/main/ipc/schedules.ts`, `src/renderer/integrations/`
- `src/main/integrations/private-parts.ts`, `src/main/integrations/proxy.ts`, `src/main/integrations/auth/`
- `src/main/ipc/agent.ts`, `src/shared/ipc/agent.ts`, `src/shared/assistant/linked.ts`
- `src/renderer/session/QuoteComments.tsx`, `src/renderer/session/quote-store.ts`, `src/renderer/session/quote-comments.ts`
- `src/main/actions/launch.ts`, `src/main/actions/sent-waves.ts`

## Итог

Linked machine не получает ключей Integration, связь двух компьютеров переживает отказ записи, а Session-ы на v0.4.0 и на компьютере с другими часами работают.

1. **Запись Integration для Linked machine.** От адреса остаются схема, host и порт: ключ бывает и в пути. Вместо аргументов и значений `env` стоит `‹hidden›`, имена переменных видны. Форма записи прежняя, старая сборка её читает. Запись несут четыре канала — `list`, `setOnIn`, `setAccounts`, `rename`; test проходит по схемам всех каналов и событий и не находит пятого. Ни один из открытых каналов не принимает адрес или команду, поэтому правка оттуда настоящий ключ не затрёт.
2. **Тексты ошибок.** Ключ из адреса, аргумента и `env` заменяется на `[redacted]` там же, где уже заменялись хранимые секреты: вызов инструмента, проверка токена, OAuth. Своё окно видит то же. Предел: аргумент из одних букв без имени вроде `--token` перед ним за ключ не принимается.
3. **Отказ записи `linked.json`.** Соединение принимается, адрес живёт в памяти, причина пишется в journal, следующее соединение дописывает файл. Любая другая ошибка в `accept` закрывает WebSocket.
4. **Schedules.** Причина «Without the project's skills» проходит Masking при любом исходе, в History и в последнем запуске.
5. **Три подозрения пункта 4 подтвердились и исправлены**: название правила, ответ на команду чата (без Masking он не уходит вовсе), поздний ответ после отключения доступа.
6. **`quietSince`** читается как null, когда другая сборка его не присылает.
7. **Комментарии в окне Linked machine** считаются отправленными, когда сообщений с их текстом стало больше, чем было при отправке. Предел: точно такое же прежнее сообщение, которое появилось в transcript-е позже или выпало из него после перезагрузки, сбивает счёт на одно.
8. **Повторное связывание.** Подтвердилось: после отказа записи прежняя связь оставалась с новым токеном, получала 401 и пропадала. Теперь возвращаются прежний токен и открытые соединения; доступ к этому моменту может быть уже выключен. Если отказала сторона, которая вводила код, другая сторона снимает связь, как и раньше.
9. **«Process gate queue».** Подтвердилось: повторный клик слал текст ещё раз. Теперь он отказан с причиной, пока первый отправляется, ждёт в очереди, работает или оставил фоновые задачи, начатые в его ходе.

### После review PR-а

- **Ключ с `==` на конце** (base64) и аргумент вида `x-api-key: …` теперь узнаются в адресе, аргументах и `env`; в пути — и часть с двоеточием. Обычная опция вроде `--transport=http2` ключом не считается, поэтому пара без «ключевого» имени проверяется целиком, только когда после имени одни `=`. Очень длинная цепочка `a=a=…` раньше переполняла стек, теперь разбор идёт не глубже трёх уровней.
- **Ключ, закодированный в адресе** (`%3D%3D`, `%2B`, `%2F`), прячется и так, как стоит в адресе, и раскодированным: в пути, без имени и под именем вроде `code=`. Узнаются также ключи внутри JSON в `env` и аргументе и то, что стоит после `Bearer` в любом заголовке.
- **Обычные слова остаются в тексте.** `true`, `none`, `bearer` и слова короче шести букв ключом не считаются ни под каким именем, а `keyspace` и `author` — не имена ключа. Опция, у которой значение уже стоит после `=`, не делает ключом следующий аргумент. Цена: пароль из пяти букв и короче в аргументе или `env` в тексте ошибки виден; в `user:password@` он по-прежнему прячется.
- **Инструмент, который ответил ошибкой** (`isError`), говорит причину без ключа. Ответ без ошибки остаётся данными сервиса.
- **«Process gate queue» и агенты Wave-а.** Кнопку держат только фоновые задачи, начатые в ходе самой очереди. Задача, которую она начнёт позже, в ходе после своей же задачи, её не держит.
- **Поздний отказ** после включения доступа больше не отмечает Machine как закрытую.
- **Remove сначала выключает доступ.** Если список не записался, Machine остаётся в нём без доступа, и Remove можно повторить. Если диск отказал и настройкам, доступ остаётся, а Remove говорит об ошибке.
- **Связь, которую другая сторона не сохранила**, а эта не смогла снять: причина в journal, окно узнаёт о неудаче, необработанной ошибки нет.

Не сделано: окно этого компьютера не прячет ключ, который прислала старая сборка с другого. Это закрывается обновлением той Machine.

Проверено: test-ы затронутых модулей, 66 mutant-ов, типы и lint. Не запускались gate fast целиком, e2e, две настоящие Machine и Windows.
