# 370 — Assistant: Summary рассказывает простыми словами, что происходит в worfy сейчас

Type: task
Status: done 2026-12-24T04:45Z
PR: #3371
Branch: worfy-polish/370
Blocked by: 366, 367
Source: сообщения владельца, 2026-12-24 (замена утренней Summary; после ответа весь текст помечается «обновляется», и Haiku пишет его заново)

Кто: агент. Глубина review — `medium`: снимки экрана смотрит Orchestrator.

## Что происходит

Текст Summary Assistant пишет один раз в рабочий день, на утреннем пробуждении (`reason: 'morning'`), и он висит до следующего утра. Владелец в три часа ночи
видел «доброе утро» и просьбы принять решения, которые уже принял.

## Что делаем

- Вместо утреннего текста — рассказ о том, что происходит сейчас: что человек запустил, что сделано, что ещё идёт, что проверить, кто и по какому
  Project-у ждёт ответа. Простыми словами, без кодов тикетов без пояснения, на языке отчётов человека. Коротко: главное первым, по абзацу на Project.
- Пишет Haiku одним запросом без tools, Session и transcript-а, тем же путём, что `narrator` Product Session. Модель Assistant-а не будится.
- Запрос читает сводку, которую main собирает сам: открытые пункты Assistant-а, состояние Session-ов и их последние сообщения человека и агента,
  Epic-и и тикеты в работе, Autopilot, расписания, PR-ы, которые ждут человека. Вопрос, на который человек уже ответил, назван отвеченным.
  Размер сводки ограничен; Masking действует на неё так же, как на сообщение Session; Project, которому Masking запрещает отправку, в неё не входит.
- Когда писать: вкладка Summary открыта, и состояние изменилось с прошлого текста. Изменение во время показа (ответ человека, новый пункт, конец turn-а или Run-а) сразу
  помечает текст «Updating…», новый запрос идёт после короткой паузы, чтобы несколько изменений подряд дали один. Один запрос за раз; изменение
  во время запроса даёт ещё один после него. Вкладка закрыта — запросов нет. Ничего не изменилось — показан прежний текст.
- Под текстом время, на которое он верен. Запрос не удался или Limits не дают: прежний текст остаётся с пометкой «Not updated since 03:10» и
  причиной; повтор по кнопке и при следующем изменении, не по кругу.
- Числа, «By Project» и «What to take first» считает worfy, как сейчас. Расход запросов виден в строке расхода Assistant-а и входит в его предел.
- Утреннее пробуждение остаётся только для пунктов, накопленных за ночь: без пунктов его нет, текст Summary оно не пишет. Duty «Morning summary» уходит;
  сохранённые настройки с ней читаются без ошибки. Лайк и дизлайк относятся к показанному тексту.
- Amendment к ADR-0114. Текст, пришедший из чужих сообщений (Slack, Jira, PR), в запросе отделён как данные; ссылки и действия из ответа модели не выполняются.

## Готово, когда

- [x] Test: ответ человека при открытой вкладке: «Updating…» сразу, один запрос, в его сводке вопрос назван отвеченным, новый текст на экране.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/assistant-summary.test.ts test/unit/assistant-summary-text.test.tsx` exit 0 · mac - · 282cebb9a1a20bfc822a20dcc6e7d58ad06eb0d3
- [x] Test: пять изменений подряд дают один запрос; изменение во время запроса — ещё один; закрытая вкладка и неизменное состояние — ни одного.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/assistant-summary.test.ts test/unit/assistant-summary-text.test.tsx test/contract/assistant-summary.test.ts` exit 0 · mac - · 282cebb9a1a20bfc822a20dcc6e7d58ad06eb0d3
- [x] Test: сбой и Limits: прежний текст с временем и причиной, повторов по кругу нет.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/assistant-summary.test.ts test/unit/assistant-summary-text.test.tsx test/unit/assistant-summary-app.test.ts` exit 0 · mac - · 282cebb9a1a20bfc822a20dcc6e7d58ad06eb0d3
- [x] Test: Masking в сводке; размер сводки ограничен; расход записан.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/assistant-summary-digest.test.ts test/unit/assistant-summary-sessions.test.ts test/unit/assistant-summary-request.test.ts test/unit/assistant-usage-ledger.test.ts` exit 0 · mac - · 282cebb9a1a20bfc822a20dcc6e7d58ad06eb0d3
- [x] Test: утро без пунктов не будит модель; настройки с Duty «Morning summary» читаются.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/assistant-wake-planner.test.ts test/unit/assistant-wake-loop.test.ts test/unit/assistant-duties.test.ts` exit 0 · mac - · 282cebb9a1a20bfc822a20dcc6e7d58ad06eb0d3
- [x] Снимки на обеих темах: готовый текст, «Updating…», не обновлено. Только свои компоненты. Нет данных владельца.
  - evidence: screenshot pass · agent check of the tab Summary (a finished text, Updating…, not updated), dark and light, with invented data, kept outside the repo; owner accepted an agent check (owner decision 2026-11-11 Q3) · mac dev · 396219293187959d295adb97913d6b5c67b16ceb
- [x] `docs/features/assistant.md` и Amendment к ADR-0114 говорят то же. Mutant-ы красные.
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0; 66 mutants red · mac - · 282cebb9a1a20bfc822a20dcc6e7d58ad06eb0d3
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3368 · - - · 20658757d87bf1f9458a2f7ed81ac7bd934f5ffb
- [x] (вручную) Mac Stable: после ответа в Session текст Summary меняется и больше не просит этого решения.
  - needs: mac stable
  - evidence: owner-check pass · 2026-12-29: accepted by use, not checked: the owner accepted the list of features in daily use · mac stable · adb9a18a1bc883b8febb5b508c30ee7f415abbf8

## Где в коде

- `src/main/vendors/claude/narrator.ts`, `src/main/agent/narrator.ts`, `src/main/assistant/window/view.ts`, `src/main/assistant/wake/planner.ts`, `src/shared/assistant/window.ts`, `src/renderer/assistant/AssistantPanel.tsx`

## Итог

Во вкладке Summary вместо утреннего текста стоит карточка «What goes on now». Текст пишет Haiku одним запросом, пока вкладка на экране и что-то
изменилось; код в `src/main/assistant/summary/`, запрос в `src/main/vendors/claude/assistant-summary.ts`, карточка в
`src/renderer/assistant/SummaryText.tsx`. Утреннее пробуждение осталось только для пунктов, накопленных до начала рабочих часов. Duty «Morning summary» убрана;
файл настроек с ней читается, её строки отбрасываются.

Решено без владельца, записано в Amendment к ADR-0114:

- Десять запросов Summary считаются за одно пробуждение дневного предела (`SUMMARY_REQUESTS_PER_WAKE`). Пробуждения они не задерживают. Кнопка «Update now»
  проходит и предел, и порог 80 %; останавливает её только отказ Limits.
- Запрос идёт через 3 секунды после последнего изменения, не позже 15 секунд после первого и не чаще раза в 20 секунд; ответа ждёт минуту.
- Когда Limits отпустили, worfy сам не повторяет: только кнопка или следующее изменение, как сказано в «Что делаем».
- Настройки Masking «не отправлять» нет. Из сводки уходит целиком Project, чьи настройки Masking не читаются. Режим Detect only для сводки прячет
  значения тоже. Секрет и на экране остаётся «[hidden]».
- «Updating…» и «Not updated since …» стоят над текстом: под длинным текстом пометка уходила за край панели. Под текстом — время, на которое он верен.
- Не о чем рассказать — запроса нет, старый текст убран.

О Session-ах worfy знает то, что услышал с запуска: transcript-ы не читаются. После restart-а показан прежний текст, а ход до restart-а попадёт в
новый, только когда Session продолжится. Более старая версия worfy файл `assistant/usage.json` с новым видом `summary` отложит и начнёт счёт заново.

Для 371 (чат Assistant-а — одна Session): в `src/main/assistant/session/runner.ts` изменена одна строка, причина утреннего пробуждения. Summary Session-ом
не пользуется и модель Assistant-а не будит; у неё общий с ним только ledger. Утреннее пробуждение обзора не пишет, его текст, как и текст пачки,
приходит в чат через `AssistantWindow.noteWakeRun`; `'morning'` остаётся среди причин сообщения. Оценка `summary` относится к id текста.

После review (круг 1): запрос идёт, только пока текст видно, — открыт раздел Assistant-а, а не просто вкладка внутри него; страница окна после сбоя
тоже не считается открытой. Ход, который агент начал сам (кончилась его фоновая работа), виден как работа и считается одним изменением, а не изменением на
каждую фразу. Ответ человека стоит в записи своей Session, сразу после слов, на которые он ответил. У каждого вида записей своя доля сводки. Когда всё, о чём
говорил текст, старше 16 часов, текст убран. Test-ы добавлены на каждое правило, чей mutant выжил в review.

После review (круг 2): среди того, что ждёт, срочный пункт идёт в сводку первым, каким бы старым он ни был. Test-ами закрыты Masking последних слов
прошлого хода и ответа человека в записи Session и то, что новое сообщение убирает прежний ответ из неё.

Снимки в двух темах сделаны в Chromium с настоящими компонентами и выдуманными данными, без Electron. Настоящих запросов к модели не было: качество текста
Haiku и цену запроса покажет ручная проверка. `harness/hooks/rules/assistant.md` ещё говорит «the morning summary»: папка у ticket-а 373.
