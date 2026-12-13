# worfy-profile-proposal: агент предлагает изменение Profile, владелец принимает его в карточке

Status: ready-for-agent — просьба владельца 2026-12-13 (раздел «Просьба владельца»). Решения D1–D6 Orchestrator принял
без владельца (раздел «Решения без владельца»), владелец может отменить любое из них.
Source: просьба владельца 2026-12-13 в Session Orchestrator-а; карта кода [map.md](map.md). Номера строк в spec-е, в
карте и в Ticket-ах сверены с main `12ac5c3c9`.
Ticket-ы: Epic `worfy-profile-proposal`, 6 Ticket-ов в 5 Wave-ах, `issues/01`–`issues/06`. Шапка — `Type:` /
`Status:` / `Blocked by:` / `Source:`. Порядок — раздел «Волны».

Слова:

- **Profile** — `profile.json` Project-а в Harness: команды, ветки, условия merge. Читает `bin/profile`, пишет
  `bin/profile-set` (ADR-0073).
- **Поле условия merge** — поле Profile, от которого зависит, готов ли PR к merge: список `MERGE_FIELDS`
  (`harness/hooks/guard.mjs:1565`). Агенту hook guard запрещает менять их через `profile-set`.
- **Предложение** — вызов агентом нового tool `profile_propose`: поле, новое значение и причина.
- **Карточка** — карточка запроса permission Session-а (`src/renderer/session/PermissionCard.tsx`), не Card на
  Canvas. Она стоит в Session view и в Needs you панели Project-а.

## Просьба владельца

Агент сказал владельцу три вещи. Агенту нельзя менять `workflow.ci_check` в Profile. Без этого поля `land` ничего не
вливает. Значение владелец должен сам ввести в форму Edit profile. Ответ владельца 2026-12-13:

> «для таких случаев пусть вылазит карточка с возможностью принять изменения, что бы юзеру вручную не приходилось
> лезть в профиль»

## Проблема

- **Агенту запрещено, и это правильно.** Hook guard отказывает любой Session агента в `profile-set --set` или
  `--reset` поля условия merge (`marksAndFields`, `harness/hooks/guard.mjs:1772-1799`, отказ
  `profile-set-merge-fields`). Правило записано в ADR-0115 (`docs/adr/0115-harness-guarantees-in-hook-and-land.md:31-36`).
  Его основание — ADR-0098: настройка, которая разрешает агенту больше, не лежит там, где агент её сам переключит
  (`docs/adr/0098-approval-policy.md:68-70`).
- **Текст отказа посылает владельца туда, где поля нет.** Отказ говорит «only the owner changes it, in the Edit profile
  form of worfy or in a terminal» (`guard.mjs:1794-1795`). Подсказка `land` при Profile без `workflow.ci_check` даёт
  команды `profile-set` для терминала (`guard.mjs:2359-2362`). Но в форме Edit profile поля `workflow.ci_check` нет:
  список полей формы — `PROFILE_EDIT_FIELDS` (`src/shared/ipc/profile-edit.ts:26-57`). Нет там и `workflow.merge`,
  `workflow.ci`, `workflow.ci_batch_run`, `tickets.root`. Из полей условия merge в форме есть только `worktree.base`
  (`:54`). Совет «введи в Edit profile» был невыполним.
- **У агента Project Session нет способа предложить изменение.** Он может спросить словами (`AskUserQuestion`) или
  оставить Ticket «Waits: owner». Владелец потом сам идёт в терминал. Похожие кнопки «принять» уже есть, но не для
  Profile: `proposal_create` у Assistant меняет только его собственные настройки
  (`src/shared/assistant/app-tools.ts:97`), Schedules принимают своё (`docs/features/schedules.md:80-84`).

## Решение

1. **Новый tool `profile_propose {field, value, reason}`** на MCP server `worfy-canvas`. Project берётся из Session, не
   из аргумента.
2. **Tool задаёт вопрос через PermissionGate своей Session** с ответами Accept и Decline. Карточка показывает поле,
   текущее значение, предложенное значение и причину. Она появляется там же, где любой запрос permission: в Session
   view и в Needs you панели Project-а (глагол Allow, `docs/features/project-panel.md:101`).
3. **Accept пишет поле той же цепочкой, что Edit profile**: `profile-set --read` (fingerprint), `--check`, `--set
   --expect`. Значение, которое не проходит schema, и Profile, изменённый после показа карточки, ничего не пишут.
4. **Результат уходит агенту ответом tool-а**: записано, отклонено или не записано с причиной.
5. **Форма Edit profile получает недостающие поля условия merge**, текст отказа guard-а и подсказка `land` называют
   `profile_propose`.
6. **Amendment ADR-0115**: агент может предложить поле условия merge, но не записать. Запись — клик владельца.

## Решения без владельца

Orchestrator принял их 2026-12-13, не спрашивая владельца. Владелец может отменить любое.

- **D1. Карточка — это запрос permission Session-а.** Handler tool-а спрашивает собственный PermissionGate Session-а
  (`src/main/agent/permissions.ts:66`, `ask` на `:106`) с ответами Accept и Decline. Новой Ask kind нет.
  Почему: самая маленькая правка; та же семья карточек, что владелец уже знает; вызов tool агента просто ждёт ответа,
  как ждёт любой запрос permission. Needs you уже строит из открытого запроса Ask с глаголом Allow
  (`src/shared/asks/asks.ts:336-342`), и ответ уходит в ту же Session (`invoke('agent.permission', …)`,
  `src/renderer/session/PermissionCard.tsx:120`). Известный предел: предложение не переживает перезапуск Session-а и
  worfy. Открытый запрос — Promise живой Session-ы; при её закрытии `cancelAll` его отменяет
  (`permissions.ts:228-230`). Агент получает «нет ответа» и называет изменение в отчёте.
- **D2. Tool `profile_propose {field, value, reason}` на `worfy-canvas`.** Его получают обе Vendor-ы: server описан
  одинаково для Claude Code и Codex (`src/main/vendors/mcp.ts`, `canvasServer`, `src/main/mcp/canvas-server.ts:337-345`).
  Project берётся из контекста Session-а (`CanvasContext.projectId`, `canvas-server.ts:115-128`), никогда из аргумента.
  Product Session и Session без человека (Autopilot, Schedules: `unattended`, `src/main/schedules/run.ts:533`) tool
  видят, но он отказывает. Текст отказа велит агенту записать предложение в отчёт. Почему: так же устроен
  `autopilot_start` (`canvas-server.ts:302-303`); в Session без человека карточку некому принять.
- **D3. Предлагать можно шесть полей**: `workflow.ci_check`, `workflow.merge`, `workflow.ci`, `workflow.ci_batch_run`,
  `worktree.base`, `tickets.root`. Это `MERGE_FIELDS` guard-а (`guard.mjs:1565`) без `workflow.pipeline`: его
  `profile-set --set` не пишет никогда (`harness/bin/profile-set:24-28`). Никогда не предлагаются `mode`,
  `workflow.folder`, `workflow.pipeline` и настройки permission агентов (ADR-0098). Любое другое поле — отказ с текстом,
  который называет список. Почему: просьба владельца — про поля, которые агенту закрыты; поля, открытые агенту, он
  пишет сам и без карточки.
- **D4. Accept пишет той же цепочкой, что Edit profile** (`src/main/ipc/profile-edit.ts:309-329`): `profile-set
  --read` даёт fingerprint, `--check` проверяет значение, `--set --expect <fingerprint>` пишет. Значение не проходит
  schema, или Profile изменился с показа карточки — ничего не пишется, и агент получает причину. Ответ tool-а: принято и
  записано, отклонено или не записано с причиной. Почему: одна проверка значения для формы и для карточки; fingerprint
  не даёт записать поверх изменения, которое владелец не видел.
- **D5. Ошибка, найденная по дороге.** Текст отказа guard-а и подсказка `land` посылают владельца в Edit profile, а
  поля там нет. Форма получает недостающие предлагаемые поля. Текст отказа и подсказка говорят «propose it with
  profile_propose (the owner accepts it in a card)».
- **D6. Amendment ADR-0115**: агент может предложить поле условия merge, но не записать; запись — клик владельца
  Accept. Почему Amendment, а не новый ADR: правило «агент не пишет поля условия merge» живёт в ADR-0115, и поправка
  рядом с ним читается вместе с ним.

## Решено при нарезке

Решения автора spec-а по реализации, тоже без владельца.

- **Значение проверяется до карточки.** Tool сначала читает текущее значение и делает `--check`. Значение, которое
  schema не пропустит, и значение, равное текущему, карточки не дают: агент сразу получает причину. Карточку владелец
  видит, только когда Accept может записать.
- **Ответов два: Accept (`allow`) и Decline (`deny`).** Варианта «Always allow» нет. Gate запоминает только ответы
  `allow_always` (`permissions.ts:184-197`), так что каждое предложение спрашивается заново. Subject запроса — имя,
  которого нет ни у одного tool-а. Поэтому «Always allow» самого вызова `mcp__worfy-canvas__profile_propose` на
  карточку предложения не отвечает.
- **Ждём не дольше 10 минут**, как `autopilot_start` (`CONFIRM_WAIT_MS`, `src/main/autopilot/chat-confirm.ts:67`).
  Потом запрос отменяется, и агент получает «нет ответа за 10 минут».
- **Что стало после Accept, видно сразу под карточкой.** Session view показывает строку вызова tool с его ответом
  («Written…» или «Not written: …»). Новой event-ы нет. В Needs you запрос исчезает после ответа, как любой запрос
  permission.
- **Сам вызов tool-а отдельной карточки не даёт.** В режиме не Bypass permissions Claude Code спрашивает перед любым
  tool (`docs/features/sessions.md:314`). Вызов `profile_propose` сам по себе ничего не пишет. Поэтому Session пропускает
  его без карточки, а вопрос задаёт только карточка предложения.
- **Предложение не идёт через approval policy.** Handler зовёт `PermissionGate.ask` сам, мимо `canUseTool`, поэтому
  правила auto-approval и режим permission на него не действуют. Ответить может только человек.
- **Текст guard-а не обещает tool там, где его нет.** Harness ставится и без приложения worfy. Там у Session нет
  `worfy-canvas`. Поэтому отказ говорит: предложи через `profile_propose`, если у Session он есть; иначе назови
  изменение и причину в отчёте.

## Claude Code и Codex

- **Карточка одна для обеих Vendor-ов.** Запрос permission Codex тоже идёт в PermissionGate Session-а
  (`src/main/vendors/codex/session.ts:725`). Session view и Needs you рисуют его той же `PermissionCard`.
- **Codex получает server `worfy-canvas` по HTTP** (`src/main/vendors/codex/mcp.ts:462-481`). Сейчас resolver canvas
  Codex получает только `cwd` и `resume` (`mcp.ts:349`, `:464`): ни kind Session-а, ни доступа к её gate. Ticket 04
  передаёт туда asker поверх gate, как Ticket 03 делает для Claude Code.
- **Чего Codex может не хватить.** У вызова MCP tool по HTTP может быть свой предел времени. Ticket 04 проверяет, что
  ожидание до 10 минут его не обрывает. Если обрывает — Ticket 04 поднимает предел для `worfy-canvas` или записывает
  предел в «Итог» и в эту строку spec-а.

## Безопасность

- Accept — клик в renderer по IPC `agent.permission`. Агент его вызвать не может.
- Guard по-прежнему отказывает агенту в его собственном `profile-set` этих полей.
- Main проверяет schema и fingerprint в момент Accept. Устаревшее предложение не пишется. Карточка показывает
  настоящее текущее значение из `--read`, а не то, что сказал агент.
- Причину пишет агент. Карточка показывает её как обычный текст, без разметки, с пределом длины.
- Список предлагаемых полей — в коде worfy, агент его не меняет.

## Истории пользователя

1. Как владелец, я вижу карточку «агент предлагает `workflow.ci_check` = `ci-ok`, потому что …», жму Accept, и поле
   записано. В терминал и в Profile я не иду.
2. Как владелец, я жму Decline, и ничего не меняется. Агент узнаёт, что я отказал.
3. Как владелец, я поменял Profile, пока карточка ждала. Мой Accept ничего не перезаписывает, агент узнаёт причину.
4. Как владелец, я открываю Edit profile и вижу все поля условия merge, которые агенту закрыты.
5. Как владелец Codex Session, я вижу ту же карточку.
6. Как агент в Autopilot, я получаю отказ с советом записать предложение в отчёт.

## Не в этом Epic-е

- Предложение, которое переживает перезапуск Session-а или worfy (своя Ask kind и хранилище). Это предел D1.
- Предложение любых других полей Profile и настроек worfy.
- Предложение с Linked machine: карточка на экране только для чтения не отвечает, как любой запрос permission.
- Перевод feature pages в `docs/features/ru/`: по правилам проекта PR с поведением правит только английскую страницу.

## Ticket-ы

1. **Edit profile получает недостающие поля условия merge** (D5, часть формы). Blocked by: —.
2. **Tool `profile_propose` и запись по Accept в main** (D2–D4): форма tool-а, handler, цепочка `profile-set`.
   Blocked by: 01.
3. **Session Claude Code отдаёт свой gate в canvas** (D1, D2): asker поверх PermissionGate, отказ без человека и в
   Product Session, вызов без лишней карточки. Blocked by: 02.
4. **Session Codex отдаёт свой gate в canvas** (D1, D2), проверка предела времени вызова. Blocked by: 03.
5. **Карточка предложения в Session view и Needs you**: поле, текущее и новое значение, причина, Accept и Decline.
   Blocked by: 02, 03.
6. **Текст guard-а, подсказка `land`, test-ы Harness и Amendment ADR-0115** (D5, часть текста; D6). Blocked by: 04, 05.

## Волны

| Ticket | Файлы (Где в коде) | Migration | Волна |
|---|---|---|---|
| 01 | `src/shared/ipc/profile-edit.ts`, `src/renderer/projects/EditProfile.tsx`, `test/unit/edit-profile.test.tsx`, `test/contract/profile-edit.test.ts`, `docs/features/projects.md` | no | 1 |
| 02 | `src/shared/canvas/tools.ts`, `src/main/mcp/canvas-server.ts`, `src/main/ipc/profile-edit.ts`, `test/contract/profile-propose.test.ts`, `docs/features/cards.md` | no | 2 |
| 03 | `src/main/agent/profile-change.ts`, `src/main/agent/session/types.ts`, `src/main/vendors/claude/session.ts`, `src/main/vendors/claude/query.ts`, `test/contract/profile-propose-session.test.ts` | no | 3 |
| 04 | `src/main/vendors/codex/session.ts`, `src/main/vendors/codex/mcp.ts`, `test/contract/codex-session-mcp.test.ts` | no | 4 |
| 05 | `src/renderer/session/PermissionCard.tsx`, `test/unit/permission-card.test.tsx`, `test/unit/project-panel-needs-you.test.tsx`, `docs/features/sessions.md`, `docs/features/project-panel.md` | no | 4 |
| 06 | `harness/hooks/guard.mjs`, `harness/hooks/tests/guard-merge.test.sh`, `docs/adr/0115-harness-guarantees-in-hook-and-land.md`, `docs/features/skills-agents-and-hooks.md` | no | 5 |

Миграций в проекте нет. Ticket-ы одной Волны (04 и 05) общих путей не имеют. Остальные Волны идут по одному Ticket-у:
каждый ждёт предыдущий по `Blocked by`.

## Риски

- **Агент торопит владельца.** Причину пишет агент, и она может звучать убедительно. Мера: карточка показывает
  настоящее текущее значение и само поле крупно; причина — обычный текст.
- **Карточка теряется при перезапуске** (предел D1). Мера: агент получает «нет ответа» и называет изменение в отчёте.
- **Предел времени вызова MCP tool у Codex.** Мера: проверка в Ticket-е 04.
- **Две карточки на одно предложение** (сначала на сам вызов tool-а, потом на предложение). Мера: Ticket 03 пропускает
  вызов без карточки и проверяет это test-ом.

## Готово, когда

Ticket-ы 01–06 закрыты, `ci-ok` зелёный на каждом PR, и владелец на своём Mac принял поле через карточку (ручной пункт
Ticket-а 05).
