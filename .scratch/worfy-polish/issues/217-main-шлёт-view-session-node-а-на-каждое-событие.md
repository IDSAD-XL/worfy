# 217 — main шлёт view Session Node-а на каждое событие Session, даже когда изменилась только `version`

Type: bug
Status: done 2026-12-05T23:54Z
PR: #2714
Branch: worfy-polish/217
Blocked by: —
Source: review PR #2702 (worfy-polish 214), раунд 2, линза perf, 2026-12-05. Follow-up: правка 214 убрала лишние
перерисовки в renderer-е, но main по-прежнему шлёт `sessions.changed` на каждую порцию текста.

Кто: агент. Глубина review — `medium`.

## Что происходит

- `src/main/agent/node-sessions.ts` (`apply` → `setView` → `publish`, строки ~771–792 и ~839 на 367a1dce7) строит и
  отсылает новый view Session Node-а на каждое событие Session, в том числе на каждую порцию текста. Почти всегда в нём
  меняется только `version`.
- У Session, которая работает над Ticket-ом, это около 18–25 сообщений `sessions.changed` в секунду. Каждое main
  сериализует, а renderer разбирает. После PR #2702 renderer такие view не перерисовывает
  (`acceptSessionNodeView`, `src/renderer/session/node-sessions.ts`), но IPC и разбор остаются.
- Сколько это стоит в миллисекундах главного потока и renderer-а, не измерено.

## Что строить

1. Сначала измерить на fixture Session с потоком порций текста: сколько сообщений `sessions.changed` в секунду и
   сколько времени главного потока и renderer-а они берут. Числа — в «Итог».
2. main не отсылает view, если от прошлого отосланного он отличается только `version`. Для версии, которую ждут другие
   (ответ `sessions.views`, проверка опоздавших view в renderer-е), выбрать и описать в «Итог» способ: слать её реже,
   слать вместе со следующим настоящим изменением, или вовсе не слать.
3. Session Node, строка агента на карточке Ticket-а и sidebar показывают то же, что раньше: изменения статуса, Subagent-ов
   и перезапуска доходят без задержки.

## Где в коде

- `src/main/agent/node-sessions.ts` — `apply`, `setView`, `publish`
- `src/renderer/session/node-sessions.ts` — `acceptSessionNodeView`, если меняется проверка версий
- `src/shared/` — тип view Session Node-а, если меняется форма сообщения
- `test/unit/`, `test/contract/` — test-ы этих модулей

## Готово, когда

- [ ] Измерение до правки: сообщений `sessions.changed` в секунду и время главного потока на fixture — в «Итог».
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --config test-results/p217/vitest.measure.config.ts` exit 0 (measurement outside the repo, numbers in Итог) · mac - · c259dac82caf905a78ce09a8803f7f93e3598d73
  - evidence: review pass · PR #2714 · - - · 30eff29f586d527b5c2636804723f33efe810ef5
- [ ] Test: поток порций текста без изменения view не даёт ни одного `sessions.changed`; изменение статуса даёт ровно
      одно; красный до правки.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/node-sessions.test.ts` exit 0, red before the fix · mac - · c259dac82caf905a78ce09a8803f7f93e3598d73
  - evidence: review pass · PR #2714 · - - · 30eff29f586d527b5c2636804723f33efe810ef5
- [ ] Test: опоздавший view по-прежнему отбрасывается в renderer-е (`test/unit/session-node-views.test.tsx` зелёный).
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/session-node-views.test.tsx` exit 0 · mac - · c259dac82caf905a78ce09a8803f7f93e3598d73
  - evidence: review pass · PR #2714 · - - · 30eff29f586d527b5c2636804723f33efe810ef5
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47583369363/job/145876577612 · ci - · 30eff29f586d527b5c2636804723f33efe810ef5

## Итог

**Измерение до правки (пункт 1).** Fixture: настоящие `NodeSessions` и `SessionRegistry` на fake agent, script из
одного turn-а с 2000 text delta подряд; `publish` сериализует view через `v8.serialize` (так копирует IPC Electron-а),
renderer-ная часть — `v8.deserialize` и настоящий `acceptSessionNodeView`. Замер вне PR, в Node под Electron на Mac
(файл в `test-results/`, не в репозитории); два запуска дали одно и то же.

| | до правки | после правки |
|---|---|---|
| `sessions.changed` за turn из 2000 delta | 2006 (1.003 на delta) | 3 (busy, system/init, idle) |
| при 25 delta в секунду (темп Session в `frame-budget`) | 25 в секунду | 0 в секунду, пока идёт текст |
| main: `apply` → `setView` → `publish` с сериализацией | 2.8–2.9 µs на delta, 0.07 ms на секунду streaming-а | 0.6 µs на delta, 0.02 ms на секунду |
| renderer: разбор и `acceptSessionNodeView` | 1.6–1.7 µs на view, 0.04 ms на секунду | ни одного view во время текста |

Размер одного view — около 370 байт. Сама работа JavaScript-а мала: доли миллисекунды в секунду. Чего замер не
видит: доставку каждого сообщения в Chromium (IPC-задача в потоке renderer-а, копия через `contextBridge` каждому
listener-у) и то, что каждое такое сообщение — отдельная задача в потоке renderer-а. Эти 25 задач в секунду правка и
убирает; их цену в кадре надо смотреть в строках `[frames]` CI (`test/e2e/frame-budget.ts`), локально e2e не запускался.

**Что меняет PR.** `NodeSessions.setView` (`src/main/agent/node-sessions.ts:857`) сравнивает новый view с последним,
который он хранит и отослал. Отличается только `version` — view не хранится, не отсылается, и счётчик версий не
растёт (`sameButVersion`, там же, строки 181–190: глубокое сравнение простых данных, вложенный `restart` тоже).
Через `setView` идут все пути: событие Session (`apply`), запуск (`launch`), отказ запуска и `interrupted`.

**Версия: выбран способ «вовсе не слать».** Версия растёт только с настоящим изменением, хранимый view всегда равен
последнему отосланному. Кто читает версию и почему ничего не ломается (grep `SessionNodeView`, `version`,
`sessions.changed`, `sessions.views`, `onSessionNodeView`):
- ответ `sessions.views` (`list`, его читают `src/renderer/session/node-sessions.ts`, `notification-target.ts`,
  `question-toast.ts`) отдаёт хранимый view — с той же версией, что уже есть у окна;
- проверка опоздавших view в renderer-е (`acceptSessionNodeView`: `view.version <= known` — отбросить) опирается на
  то, что из двух view больший номер новее; это верно: номера по-прежнему растут на каждый отосланный view;
- окна Linked machine получают `sessions.changed` через `linked.event` в тот же `acceptSessionNodeView`; путь
  «отличается только версией» там остаётся: Linked machine старой сборки шлёт такие view по-прежнему (комментарий
  обновлён);
- в main: `live-sessions` (`node(view)` — владелец Session по `sessionId`, повтор ничего не меняет) и hub вопросов
  (`appAskNodes`, `src/main/asks/app.ts`) уже отбрасывали view без изменений сами.
Изменения статуса, перезапуска (`restart`) и `sessionId` меняют view и уходят сразу, как раньше. Subagent-ы в view не
входят: они идут событиями `agent.event`, которых правка не касается.

**Test-ы** — `test/contract/node-sessions.test.ts`, describe «the views main sends (worfy-polish ticket 217)», оба
красные до правки: turn script-а `turn` не даёт view на `prompt`, `delta`, `text`, `hook` и `result`, ровно один на
`state:busy` и один на `state:idle`, view-ы turn-а — busy, system/init, idle; версии растут, `sessions.views` отдаёт
последний отосланный. Второй: метка перезапуска уходит сразу, та же метка второй раз — ничего, другая — новый view, и
`sessions.views` всё время отдаёт отосланный. `test/unit/session-node-views.test.tsx` (опоздавший view отбрасывается)
зелёный без изменений.

**Мутанты** (`src/main/agent/node-sessions.ts`, test `test/contract/node-sessions.test.ts`): view без изменений
отсылается — красный; view без изменений хранится с новой версией, но не отсылается — красный (после усиления test-а);
вложенные поля сравниваются по ссылке — красный; вложенные объекты всегда равны — красный. Выжил один: без проверки
числа ключей в `same` view, к которому добавили только `restart`, считался бы равным. Ни один путь сейчас не меняет
только набор ключей (`interrupted` и `launch` меняют и `sessionId`), поэтому test-а на это нет.

Тот же приём уже был у Orchestrator-а: его `setView` (`src/main/agent/orchestrator.ts`) не шлёт view, равный прежнему
(`sameView`). Там сравнение перечисляет поля; здесь выбрано общее сравнение всех полей, кроме `version`: новое поле
view не потеряется молча, если его забудут добавить в список. Бюджет кадров, `frame-budget` и timeout-ы не менялись.
