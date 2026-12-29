# 181 — `/btw` в Session worfy: короткий вопрос в сторону из поля ввода

Type: task
Status: done 2026-12-03T03:32Z
PR: #2558
Branch: worfy-polish/181
Blocked by: None — can start immediately
Source: решение владельца 2026-11-28 (тема claude-projects-parity, Q5, пункт 5д: «все да») —
[просьба Product Session](../../../docs/product/claude-projects-parity/для-orchestrator-а-polish.md), раздел 2;
[заметка темы](../../../docs/product/claude-projects-parity/research-что-уже-есть-разговор-library-удобства.md),
раздел C, строки C1 и C19.

Кто: агент. Глубина review — `medium`.

## Что происходит

- `/btw` в Claude Code — короткий вопрос в сторону, который не попадает в основной контекст. Своего такого действия у
  worfy нет.
- Slash-команды из поля ввода Session доходят до Claude Code. Перехватывается только `/worfy:epic-wave`
  (`src/main/ipc/agent.ts:278`, `parseChatCommand`); остальной текст уходит сообщением пользователя.
- Меню «/» строится из того, что сообщает сам Claude Code: `supportedCommands()` и `system/init`
  (`src/main/agent/commands.ts`; `docs/features/sessions.md:125-129`).
- Но типы SDK 0.3.289 описывают `/btw` как отдельный control request (side question), а не как текст. Текстом `/btw`
  может не сработать — не проверено.
- В `node_modules` основного checkout лежит SDK 0.3.289, а `package.json` закрепляет 0.3.322 (`package.json:29`).
- Неизвестная запись transcript-а становится событием `unknown` (`docs/features/transcripts-and-usage.md:57`).

## Что строить

1. Проверить на SDK, который закрепляет `package.json`, работает ли `/btw`, если набрать его в поле ввода Session
   worfy.
2. Если нет — поддержать `/btw` в Session worfy.

## Где в коде

- `src/main/ipc/agent.ts` — отправка сообщения Session и перехват `/worfy:epic-wave`.
- `src/main/agent/commands.ts` — slash-команды для меню «/».
- `package.json` — версия SDK.

## Готово, когда

- [ ] Сначала — проверка SDK: поддерживает ли версия SDK, которую закрепляет `package.json` на origin/main (сейчас
  0.3.322), `/btw` как control request (side question) и работает ли `/btw`, набранный текстом в поле ввода Session
  worfy. Ответ записан в «Итог» этого Ticket-а: версия, место в типах SDK, как проверено и где виден ответ. Если `/btw`
  уже работает — Ticket закрывается этим ответом. Если в SDK нет control request-а для `/btw` — implementer
  останавливается и сообщает Orchestrator-у; обходной путь не строится.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/side-question-sdk.test.ts` exit 0 · mac - · 3a9e3221006aab7abf1005d95f2460a0a49410d3
  - evidence: review pass · PR #2558 · - - · 00344e86f58edfbd31dd01048aadd24e5ebf085c
- [ ] Если поддержка нужна: `/btw <вопрос>` из поля ввода Session worfy получает ответ, и вопрос с ответом не попадают
  в основной контекст Session. Test на это, красный до правки.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/session-side-question.test.tsx test/contract/agent-side-question.test.ts test/contract/side-question-sdk.test.ts test/unit/side-question.test.ts test/unit/session-view.test.tsx test/unit/link-access.test.ts` exit 0 (red before the code: exit 1) · mac - · 3a9e3221006aab7abf1005d95f2460a0a49410d3
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/session-side-question.test.tsx test/unit/session-node-drop.test.tsx test/contract/agent-side-question.test.ts test/contract/side-question-sdk.test.ts` exit 0 (red before the rework: exit 1, 12 failed) · mac - · f7e7cbb612a9949ac7d7375e6530cbc11b0a03d6
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/session-side-question.test.tsx` exit 0 (red before round 3: exit 1, 4 failed) · mac - · ef4372fd76bd961f807bf2bd503ca7b553ef50c9
  - evidence: review pass · PR #2558 · - - · 00344e86f58edfbd31dd01048aadd24e5ebf085c
- [x] (вручную) Сделай: в Stable worfy в Session с разговором набери в поле ввода `/btw` и короткий вопрос → Должно
  быть: ответ виден в Session, а следующее обычное сообщение агент продолжает так, будто вопроса в сторону не было.
  - needs: mac stable
  - evidence: owner-check pass · 2026-12-29: accepted by use, not checked: the owner accepted the list of features in daily use · mac stable · adb9a18a1bc883b8febb5b508c30ee7f415abbf8
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47024662445/job/143986501552 · ci - · 00344e86f58edfbd31dd01048aadd24e5ebf085c

## Итог

**Ответ шага 1 (SDK 0.3.332, Claude Code 2.1.332 — их закрепляет `package.json`). Набранный текстом `/btw` не работает, control
request для него есть.** Всё прочитано в установленной версии; настоящий Claude Code не запускался (sign-in нет).

- Текстом: в бинарнике Claude Code `btw` объявлен как `type:"local-jsx"` — команда экрана терминала. В Session SDK остаются
  команды `prompt` и `local` с `supportsNonInteractive` (функция `E6n`), `btw` отсеян. По коду ветка
  `cmd_unavailable_headless` не спрашивает модель и кладёт в разговор строку `/btw …` и отказ «isn't available in this
  environment»: вопрос остаётся в основном контексте, ответа нет.
- Control request: `side_question`. В типах он назван только в комментарии `SDKControlRequestProgressMessage`
  (`sdk.d.ts:5645`); в `SDKControlRequestInner` (`sdk.d.ts:5642`) и в `interface Query` (`sdk.d.ts:3221`) его нет. В коде
  он есть: `sdk.mjs`, класс `Query`, метод `askSideQuestion(question, options)` шлёт `{subtype:"side_question", question}` и
  возвращает `{response, synthetic}` или `null`. worfy зовёт его у того же объекта query.
- Как отвечает Claude Code (по бинарнику): fork разговора в один ход, `maxTurns:1`, `skipTranscript:true`, инструменты
  запрещены; во время хода берёт живые сообщения и ход не прерывает.
- Доказано test-ом на настоящем SDK с подставным процессом (`test/contract/side-question-sdk.test.ts`): наружу уходит control
  request, сообщений `user` нет, отказ и закрытие query дают ошибку. **Не доказано:** что настоящий Claude Code отвечает и не
  помнит вопроса — это ручной пункт владельца. Ответ виден над полем ввода Session view.

**Сделано.** `/btw <вопрос>` в поле ввода Session view идёт каналом `agent.sideQuestion`, ответ приходит событием
`agent.sideAnswer` и стоит над полем (`SideQuestions.tsx`) до ×; на отказ main текст возвращается в поле. Это не сообщение, не событие Session, не строка transcript-а;
текст не пишется в log. Ответы по случаям:
- ход идёт — отвечает, ход продолжается, в очередь ничего не встаёт;
- Product Session — отвечает; Orchestrator под Autopilot — отвечает, Run об этом не узнаёт (человек не вмешался);
- Codex и Claude Code без метода — отказ «takes no side questions»; агент не запущен — отказ «is not running»;
- Linked machine с Read only — поле выключено, канал `write`; пустой вопрос и вопрос с файлами — отказ, поле их сохраняет.

Выбор там, где ticket молчит:
- Метод SDK не объявлен в типах. Он ищется на query; нет его — отказ словами и нет строки в меню. `QueryHandle` и manifest
  SDK не менялись. Следующая версия SDK без метода уронит `side-question-sdk.test.ts`.
- Ответ идёт событием, а не результатом вызова: вызов через Link ждёт 30 с (`src/main/link/connection.ts`). Если связь с Linked
  machine оборвалась до ответа, вопрос остаётся «Answering…» до ×.
- Вопрос и ответ живут в памяти окна, по Node и разговору; перезагрузка окна, удаление и архив Node их убирают. История вопросов в сторону в Claude Code не
  передаётся: каждый вопрос отдельный.
- `/btw` из поля Session Node на Canvas отказан словами: показать ответ там негде.
- `/btw` добавлен в меню «/», когда query умеет отвечать; сам Claude Code его в Session SDK не перечисляет.
- Прогресс `control_request_progress` не показывается: иначе он стал бы событием `unknown`.
- Расход вопроса в сторону в transcript не попадает, значит и в счёт токенов по transcript-ам тоже.
- Кроме «Где в коде» тронуты драйвер Claude, `src/main/agent/session.ts`, IPC и Session view: без них ответ некому получить и показать.

Проверки (Mac):
- красный test сначала: `agent-side-question`, `side-question-sdk`, `side-question` — exit 1 (модулей нет); test поля Session view написан после кода, красный мутантами (поле шлёт сообщение, файлы уходят, ответ чужому вопросу).
- 158 файлов unit и contract тронутых модулей — exit 0, 3434 passed, 11 skipped; `pnpm typecheck` и `pnpm lint` — exit 0.
- 14 мутантов — все красные: `agent.send` пропускает `/btw`; вопрос виден как ввод человека; уходит сообщением; пустой не
  отказан; драйвер без метода не отказан; агент не запущен — не тот отказ; текст Claude Code вместо ответа; прогресс стал
  событием; ошибка не поймана; поле шлёт сообщение; файлы уходят; ответ чужому вопросу; `/btwhat`; строка меню всегда.

**Review раунд 1 (оба взгляда REJECTED на 95ed1ecb3) — доработано:**
- `askAside` ждёт ответ `agent.sideQuestion`: отказ или ошибка вызова убирает вопрос, текст и черновик возвращаются в поле.
- Вопрос хранит id Session и id разговора, `renamed` переносит оба. Другой разговор на том же Node не показывает ни вопроса, ни
  позднего ответа; тот же разговор после Resume — показывает.
- Поле Session Node отказывает `/btw` до `ensure()`: Session не запускается, текст остаётся. Удалённый Node и Node в архиве теряют
  вопросы. Нет `role="alert"` внутри `aria-live`; имя кнопки × содержит вопрос. Своя команда или skill `btw` — фраза на странице фичи.
- Test-ы сначала: 12 красных до кода. Мутанты review a–h и мутанты новых строк — 27, все красные (b2, 2f, 2g выжили в первом запуске:
  b2 — сам мутант был неверен, `compose` отказывает тексту с «/»; для 2f и 2g test-ы усилены). Прежние 14 — снова красные.
- 237 файлов unit и contract — exit 0, 5239 passed, 13 skipped (первый запуск — exit 1: мой новый test оставлял отложенную запись
  комментария следующему, исправлено в test-е); `pnpm typecheck`, `pnpm lint` — exit 0.

**Review раунд 2 (correctness REJECTED на 563023939) — раунд 3, узкий:**
- Отказ, пришедший когда в поле уже следующее сообщение: оно не тронуто, вопрос остаётся над полем с причиной. В пустое поле текст
  возвращается, вопроса над полем нет. Правило обычных сообщений не менялось.
- Вызов через Link не ответил вовремя: вопрос остаётся с причиной, поздний ответ её заменяет. «is unreachable» — обычный отказ.
- `renamed` переносит вопросы только с временного id `pending-…`. С другого id это другой разговор (например, после `/clear`),
  поэтому не переносится и id Session: иначе вопрос был бы виден в новом разговоре.
- 4 test-а красные на 563023939; test пустого поля был зелёным и проверен мутантом r3b. 8 новых мутантов красные, прежние 27 — снова
  красные. 245 файлов unit и contract — exit 0, 5484 passed, 22 skipped; `pnpm typecheck`, `pnpm lint` — exit 0.

Не проверено: настоящий Claude Code (ручной пункт); вид в обеих темах; Windows; e2e не писался; `ci-ok` ждёт Orchestrator.
Gate fast не запускался (слово брифа).
