# 371 — Assistant: чат — один продолжающийся разговор, со сжатием после паузы

Type: task
Status: done 2026-12-25T01:29Z
PR: #3424
Branch: worfy-polish/371
Blocked by: 370
Source: сообщение владельца и его согласие с описанием, 2026-12-24

Кто: агент. Глубина review — `high`.

## Что происходит

Каждое сообщение человека в Chat запускает новую Session (`src/main/assistant/session/runner.ts`, ADR-0114, пункт 2). Она знает файл памяти, но не разговор: на
«а второй вариант?» ей нечем ответить.

## Что делаем

- Сообщения человека идут в одну Session Claude Code: следующее продолжает её (`resume`), и после перезапуска worfy тоже. Transcript хранится на
  диске, как у остальных Session. «New chat» начинает новую; прежние сообщения остаются видны выше черты.
- Сжатие (`/compact`) идёт один раз, незадолго до часа без сообщений человека, пока prompt cache ещё действует: точный срок cache для этого пути запуска
  сначала проверить по документации и типам SDK и записать в «Итог». Короткий разговор не сжимается (порог — константа с обоснованием).
  Mac спал, worfy был закрыт или Limits не дают — сжатия нет, разговор продолжается как есть. Сжатие не удалось — разговор цел.
- Автоматические пробуждения остаются отдельными одноразовыми Session. Их сообщение видно в чате; Session чата узнаёт о них со следующим
  сообщением человека, как о данных, а не как об указаниях. Так же она получает изменения файла памяти: он остаётся общим.
- Права прежние: те же tools, те же запреты, те же подтверждения; текст извне по-прежнему отделён. Модель, сменённая в Settings, и новый набор tools
  действуют со следующего сообщения.
- Session не продолжается (transcript удалён, аккаунт сменён, ошибка resume): новая начинается сама, человек видит об этом одну строку, сообщение
  не теряется и не уходит дважды.
- Остановка Assistant-а, предел времени одного ответа, учёт расхода и предел расхода действуют и здесь; сжатие учтено в расходе.
- Transcript Assistant-а не виден как Session какого-либо Project-а: в History, Canvas, Run history, расходе Project-а.
- Amendment к ADR-0114, пункт 2.

## Готово, когда

- [x] Test: второе сообщение и сообщение после перезапуска продолжают ту же Session; «New chat» начинает новую.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/assistant-chat.test.ts test/unit/assistant-query.test.ts test/contract/assistant-session-claude.test.ts test/contract/assistant-new-chat.test.ts` exit 0 · mac - · b6dc136ad39438527fb5ea4546dc83ef6da4b64e
- [x] Test: сжатие один раз в срок; нет его у короткого разговора, при новом сообщении до срока, после сна машины и при Limits; сбой сжатия разговор не теряет.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/assistant-chat.test.ts test/unit/assistant-chat-app.test.ts test/contract/assistant-session-claude.test.ts` exit 0 · mac - · b6dc136ad39438527fb5ea4546dc83ef6da4b64e
- [x] Test: автоматическое пробуждение идёт в своей Session; его итог приходит в чат-Session со следующим сообщением как данные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/assistant-chat.test.ts` exit 0 · mac - · b6dc136ad39438527fb5ea4546dc83ef6da4b64e
- [x] Test: resume не удался — новая Session, одна строка человеку, сообщение ушло один раз.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/assistant-chat.test.ts test/unit/assistant-window.test.ts test/unit/assistant-no-answer.test.ts test/contract/assistant-session-claude.test.ts` exit 0 · mac - · b6dc136ad39438527fb5ea4546dc83ef6da4b64e
- [x] Test: набор tools, запреты и подтверждения чата те же, что до изменения.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/assistant-session-options.test.ts test/unit/assistant-query.test.ts` exit 0 · mac - · b6dc136ad39438527fb5ea4546dc83ef6da4b64e
- [x] Test: transcript не виден в Project-ах; расход, предел и остановка действуют.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/contract/claude-home-registry.test.ts test/contract/work-track-service.test.ts test/contract/work-track-transcripts.test.ts test/contract/usage-service.test.ts test/contract/ledger-app-signals.test.ts test/unit/agent-cost.test.ts test/unit/own-sessions.test.ts test/unit/assistant-chat.test.ts` exit 0 · mac - · b6dc136ad39438527fb5ea4546dc83ef6da4b64e
- [x] `docs/features/assistant.md` и Amendment к ADR-0114 говорят то же. Mutant-ы красные.
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0; 103 mutants red, 7 more in review round 3 · mac - · b6dc136ad39438527fb5ea4546dc83ef6da4b64e
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3370 · - - · 710cf4cf1cbfa3bb5005262c278f0615d8800ac1
- [x] (вручную) Mac Stable: разговор помнит сказанное раньше, после перезапуска worfy тоже.
  - needs: mac stable
  - evidence: owner-check pass · 2026-12-29: accepted by use, not checked: the owner accepted the list of features in daily use · mac stable · adb9a18a1bc883b8febb5b508c30ee7f415abbf8

## Где в коде

- `src/main/assistant/session/runner.ts`, `src/main/vendors/claude/assistant-session.ts`, `src/main/assistant/session/memory.ts`, `src/main/assistant/window/view.ts`, `src/renderer/assistant/AssistantPanel.tsx`

## Итог

Сообщения человека продолжают одну Session Claude Code: каждое — новый процесс с `resume`, и после перезапуска worfy тоже. Код — `src/main/assistant/session/chat.ts`,
состояние — новый файл `assistant/chat.json` (`chat-store.ts`). Автоматические пробуждения, как раньше, одноразовые; обе дороги идут через одну очередь
(`lane.ts`). Кнопка «New chat» стоит над перепиской, черта и строка о непродолженном разговоре — внутри неё.

**Вопрос 1: сколько живёт prompt cache.** На подписке Claude в пределах её лимитов — час, и для запуска через Agent SDK тоже. На extra usage и с API key —
5 минут. Источники: тип `promptCacheTtl` в `sdk.d.ts` пакета `@anthropic-ai/claude-agent-sdk` 0.3.354 («1 hour on a Claude subscription within its usage limits,
5 minutes on an API key»); https://code.claude.com/docs/en/prompt-caching (час относится и к «Agent SDK turns», каждый запрос, попавший в cache, начинает срок
заново). Значит, срок в час верен для владельца, пока подписка не перешла на extra usage; там сжатие один раз прочтёт разговор по полной цене. Срок — одна константа
`CHAT_COMPACT_AFTER_MS` (55 минут). На настоящем сервисе это не измерено.

**Вопрос 2: `resume`, `persistSession` и `/compact`** в SDK 0.3.354 и Claude Code 2.1.354. Проверено настоящим binary против stand-in-а Messages API
(`test/contract/assistant-session-claude.test.ts`), без сети и входа:

- id Session при `resume` прежний; новые модель, системный prompt и набор tools действуют со следующего запроса. Для системного prompt-а нужен `snapshot: false`, иначе
  Claude Code берёт записанный в transcript.
- `resume` работает, только когда прошлая Session шла с `persistSession: true`. Новый процесс ждёт, пока прежний кончится сам, иначе конец разговора может не попасть на диск.
- Нет transcript-а — приходит один `result` с `error_during_execution` и `startup_failure_reason: 'resume_target_not_found'`, без `init` и без расхода. Отсюда правило:
  пока `init` не пришёл, сообщение не принято, и его можно послать ещё раз; после `init` оно не повторяется никогда.
- `/compact` посылается текстом prompt-а. Конец — сообщение `compact_boundary` с размером до и после, затем `result`; отказ — `status` с `compact_result: 'failed'` (это по типам SDK, в test-е не вызван). id прежний.
- `total_cost_usd` и `modelUsage` — нарастающие итоги всего разговора и переживают `resume`. Поэтому ledger получает разницу с прошлым итогом, иначе расход рос бы
  с каждым сообщением многократно.
- Цена сжатия — один запрос, который читает разговор из cache (0,1 цены входа и меньше), плюс пересказ по цене выхода. Источник — прайс-лист
  (https://platform.claude.com/docs/en/build-with-claude/prompt-caching); на настоящем сервисе не измерено.

Решено без владельца:

- Порог «короткого» разговора — 50 000 token-ов контекста вместе с системным prompt-ом и tools (они занимают около 25 000). По прайс-листу сжатие окупается примерно с
  37 000; ниже 50 000 оно стоит подробностей разговора почти без выгоды. Предел времени сжатия — 5 минут.
- Сжатие считается одним автоматическим пробуждением: в дневном пределе и в Settings. Limits держат его так же, как несрочное пробуждение; пока час не прошёл, worfy
  спрашивает их раз в минуту. Начатое сжатие второй раз не начинается, даже после сбоя.
- Встроенное сжатие Claude Code при `resume` после паузы (`idleCompaction`) выключено: срок выбирает worfy.
- О пробуждениях чат узнаёт из 20 последних их сообщений, каждое до 4000 знаков; о памяти — только что изменилось, а после сжатия память идёт целиком.
- «New chat» во время ответа: ответ приходит выше черты и к новому разговору не относится. Сообщение, посланное до «New chat», остаётся в прежнем разговоре. Сжатие при
  этом закрывается. При выключенном Assistant-е кнопка неактивна.
- Первое сообщение после обновления с версии, где у каждого сообщения была своя Session, тоже показывает строку «could not be continued»: прежнего разговора у модели нет.
- Если разговор каждый раз кончается ошибкой уже после `init`, worfy сам новый не начинает: для этого есть «New chat».

Модель Assistant-а в Settings не выбирается, это константа `opus`; смена константы подействует со следующего сообщения. Старая версия worfy `chat.json` не читает,
а черту в `window.json` покажет обычным сообщением.

Чужие файлы, по несколько строк: `harness/hooks/rules/assistant.md` (папка ticket-а 373: одна Session у чата, чужой текст остаётся данными и в пересказе),
`src/main/harness/contract/messages-api-stand-in.ts` (запись запроса называет модель и сообщения; запросы без tools записаны отдельно),
`harness/hooks/inject-rules.mjs` и новый `harness/hooks/rules/compaction-assistant.md`, `src/main/vendors/claude/{one-shot,narrator,terminal-ai,connector-check}.ts`. Списки Session, Work track, расход Project-а и `scripts/agent-cost.mjs`
пропускают папку Assistant-а через `src/main/storage/own-sessions.ts`: это заметно, только когда папка данных worfy лежит внутри Project-а.

Снимки в двух темах сделаны в Chromium с настоящими компонентами и выдуманными данными, без Electron. Настоящих запросов к модели не было.

После review (круг 1):

- `@путь` в чужом тексте: Claude Code сам читал названный файл в сообщение, хотя tools нет и Read запрещён (повторено на stand-in-е). Теперь у чата, пробуждений и
  одиночных запросов стоит `CLAUDE_CODE_DISABLE_ATTACHMENTS=1` (`src/main/vendors/claude/attachments.ts`). Одиночные запросы проверены по одному: черновик профиля, Code
  story и вопрос к ней, черновик Habit, narrator, Summary, Terminal AI, проверка Slack и Jira. На вложения не полагается ни один: пути стоят в тексте, а читает
  их модель своими tools, под `read-guard.ts`. Запросы без сообщения (Limits, аккаунт, список MCP) не тронуты.
- Что ещё выключает переменная: по документации — разбор вложений целиком. На stand-in-е по-прежнему приходят текст hook-ов SessionStart, описание окружения,
  slash-команда со своим skill-ом, структурированный ответ и все tools MCP. Не приходят `@server:resource` и напоминания самого
  Claude Code: так этот же проход описан в типах SDK у `client_composed`. Чат Assistant-а вложений
  не принимает, только текст; `@путь`, написанный самим человеком, теперь тоже остаётся текстом.
- Сбой запуска больше не стоит разговора: сразу новая Session начинается только при `resume_target_not_found`, при любом другом конце до `init` тот же `resume`
  пробуется ещё раз. Причина берётся из `startup_failure_reason`. Все попытки укладываются в одни 15 минут, расход пишется один раз, лишней строки человек не видит.
  Если worfy дважды не смог запустить сам процесс, новая Session не начинается: разговор остаётся до следующего сообщения.
- Собственное сжатие Claude Code (полное окно) получает указание о чужом тексте через hook PreCompact: у Session Assistant-а своя часть, `compaction-assistant.md`.
- Ответ «не получилось» называл New chat всегда; круг 2 это сузил. Ledger спрашивает папки Assistant-а на каждый запрос. Обычный отчёт `scripts/agent-cost.mjs` тоже их пропускает.
- Test-ы добавлены на каждый mutant из review.

После review (круг 2):

- Ответа нет — чат называет причину и что делать, своими словами, без текста сервиса: Limits исчерпаны и когда вернутся, если worfy это знает; нет связи; сервис занят; нет входа;
  аккаунт отклонён; Claude Code не запустился. New chat назван только там, где причина неизвестна или сервис отказал самому разговору. Код — `session/trouble.ts` и `window/no-answer.ts`.
- Limits и временные сбои читает тот же разбор, что у обычных Session-ов (`isLimitsRefusalText`, `resumeAt`, `turnFailureKind`). Для входа готового разбора нет: обычные Session показывают ошибку
  Claude Code как есть. Поэтому вход и аккаунт читаются по коду, который даёт сам SDK (`SDKAssistantMessageError`), не по тексту.
- Настоящий Claude Code против stand-in-а называет отказ связи тем же кодом `server_error`, что и сбой сервиса; отличает их поле `api_error: connection_failed`, которого в типах SDK нет. Без
  поля отказ связи узнаётся по началу текста ошибки.
- Ответ с нулевыми итогами больше не обнуляет счёт разговора: раньше следующий ответ записывался ценой всего разговора.
- Guide говорит об одной Session для сообщений человека. Test-ы добавлены на каждый mutant из review.

После review (круг 3):

- Временный отказ API (429, «not your usage limit») больше не читается как исчерпанные Limits. Правило уже было у transcript-ов; теперь это общая `isLimitsRefusalText` в
  `src/shared/autopilot/resume-at.ts`. `isLimitsMessage` и ожидание Autopilot-а не менялись: у них отдельный ticket.
- Отказ Limits забывается, когда Claude Code пошёл дальше: пришёл другой статус или ответ без ошибки.
