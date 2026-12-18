# 248 — Link шлёт Linked machine изменения Subagent-ов, а не весь ответ

Type: task
Status: done 2026-12-18T02:00Z
PR: #3141
Branch: worfy-polish/248
Blocked by: 247
Source: worfy-polish 247 (#3136): замер и «Итог»; владелец 2026-12-18 подтвердил, что его PC был связан с Mac через
Link 16–17 декабря, когда `main-thread.log` писал блоки `claudeHome.watchSubagents` по 1,2 s.

Кто: агент. Глубина review — `medium`.

## Что происходит

- Окно этой Machine получает обновление Subagent-ов patch-ем (`subagentsPush`, `patches`,
  `src/main/ipc/claude-home.ts`): неизменный Subagent идёт индексом. Linked machine получает каждый раз весь ответ:
  `fitSubagentsAnswer` и затем `sendEvent` (`src/main/link/connection.ts:156`) делают `JSON.stringify` всего ответа
  на main thread.
- Замер 247 (`WORFY_MEASURE_SUBAGENTS=1 node scripts/vitest-electron.mjs test/contract/subagents-update-cost.test.ts`):
  после 247 путь Linked machine — 8–10 ms на 100 Subagent-ов и 15–17 ms на 300, линейно; самый долгий блок 5 → 12–13 ms.
  У долгой Session-Orchestrator-а владельца транскрипты Subagent-ов в разы больше fixture, поэтому на ней это доли
  секунды на каждое обновление, и обновления идут очередями.

## Что делаем

1. Linked machine получает обновления Subagent-ов так же, как окно: первый ответ целиком, затем patch-и (неизменный
   Subagent — индексом). Стоимость обновления на main — по изменённому Subagent-у, а не по всем.
2. Совместимость: Machine с этой правкой и Machine без неё (тот же `LINK_PROTOCOL_VERSION` 3, `src/main/link/messages.ts:22`)
   работают вместе, как раньше. Если без смены версии нельзя — поднять версию по правилам комментария в
   `messages.ts` и написать причину в «Итог»; молча ломать связь старых и новых Machine нельзя.
3. Предел `LINK_MAX_PAYLOAD` и `fitSubagentsAnswer` действуют как раньше; patch, который больше предела, заменяется
   полным урезанным ответом.
4. Маскирование (prompt-privacy) не меняется: на Linked machine уходит только замаскированный текст.

## Готово, когда

- [ ] Замер 247 расширен на путь Linked machine с patch-ами: самый долгий блок main на одно обновление при 100 и 300
  Subagent-ах — меньше 10 ms и не растёт больше чем на 2 ms от 100 к 300; цифры до и после — в «Итог».
  - evidence: test-run pass · `WORFY_MEASURE_SUBAGENTS=1 node scripts/vitest-electron.mjs test/contract/subagents-update-cost.test.ts` exit 0 · mac - · 9a8fd6cffeeb067d75e3d759c3699fdc91a27b94
- [ ] Новый test красный до правки: после изменения одного Subagent-а событие для Linked machine содержит только его,
  а собранный на принимающей стороне ответ равен полному чтению.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/link-subagents-patches.test.ts` exit 0 · mac - · 9a8fd6cffeeb067d75e3d759c3699fdc91a27b94
- [ ] Test совместимости: принимающая сторона без поддержки patch-ей (или старая версия протокола) получает рабочий
  полный ответ либо отказ версии по правилам `messages.ts`, без потери связи без объяснения.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/link-subagents-patches.test.ts` exit 0 · mac - · 9a8fd6cffeeb067d75e3d759c3699fdc91a27b94
- [ ] Все существующие test-ы `src/main/link/*`, `ipc/claude-home`, `push/*` и маскирования зелёные; ни один не ослаблен.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs <101 test files of link, clients, push, ipc/claude-home, shared claude-home, masking-link, test-timeout-scale>` exit 0 · mac - · 9a8fd6cffeeb067d75e3d759c3699fdc91a27b94
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0.
  - evidence: test-run pass · `pnpm lint` exit 0, `pnpm typecheck` exit 0 · mac - · 9a8fd6cffeeb067d75e3d759c3699fdc91a27b94
- [ ] `ci-ok` зелёный на head PR.
- [ ] вручную: на Mac владельца, связанном с PC, пока у долгой Session работают Subagent-ы, в `main-thread.log` нет
  блоков `claudeHome.watchSubagents` от 200 ms.

## Тесты

- `test/contract/subagents-update-cost.test.ts` — путь Linked machine с patch-ами.
- Новый contract test на событие Linked machine после изменения одного Subagent-а и сборку ответа.
- Существующие: test-ы, которые импортируют `src/main/link/connection.ts`, `src/main/ipc/claude-home.ts`,
  `src/main/push/scheduler.ts`.

## Где в коде

- `src/main/link/connection.ts` — `deliver`, `sendEvent`
- `src/main/ipc/claude-home.ts` — `subagentsPush`, `fitSubagentsAnswer`, `isRemoteCall`
- `src/main/push/scheduler.ts` — patch-и подписки
- `src/main/link/messages.ts` — версия протокола
- `docs/features/link.md` — если меняется то, что страница говорит о событиях или версии

## Итог

**Как сделано.** Machine говорит в `hello` связи, какие push-подписки она принимает patch-ами: новое необязательное
поле `patches` (`src/main/link/messages.ts`, `PATCHED_PUSHES` = `claudeHome.watchSubagents`). Сервис связи хранит этот
список по соединению, как `accepts` (`src/main/link/service.ts`), и отдаёт его клиенту Linked machine
(`LinkSender.takesPatches`, `src/main/link/ipc-adapter.ts`) по тому соединению, по которому сейчас идут события
(`EventStream.over`: после короткого обрыва — по новому). Push (`src/main/push/handlers.ts`) шлёт такому клиенту то же,
что окну этой Machine: patch против того ответа, который клиент получил последним. Patch, который соединение не берёт
(больше `LINK_MAX_PAYLOAD`), уходит полным ответом, уже урезанным `fitSubagentsAnswer`. Маскирование не тронуто: patch
строится из замаскированного и урезанного ответа, неизменный Subagent — тот же объект (кэши `maskEach` и `cutOnce` из 247).

**Совместимость, версия протокола не меняется (остаётся 3).** Правило ADR-0079, пункт 4: версия поднимается, только когда
меняется смысл уже существующего сообщения или кадра. Новое необязательное поле `hello` смысла не меняет: сборка до этого
тикета отбрасывает незнакомое поле и шлёт ответ целиком, как раньше; сборке до этого тикета новая Machine шлёт ответ
целиком, потому что её `hello` не называет `patches`. Принимающей стороне ничего менять не пришлось: схема события
`claudeHome.subagentsPushed` уже принимает обе формы, а окно собирает ответ из patch-а (`src/renderer/push.ts`, 216) и при
несовпадении версии подписывается заново и получает ответ целиком. Сборки до 216 эту форму не знали бы — им patch не
уходит по той же причине (нет `patches` в `hello`). Подъём версии стоил бы разрыва связи Mac и PC со сборками разного
возраста до обновления обеих.

**Замер** (`WORFY_MEASURE_SUBAGENTS=1 node scripts/vitest-electron.mjs test/contract/subagents-update-cost.test.ts`, этот
Mac, fixture 247, 5 обновлений на размер; «самый долгий блок» — самый долгий синхронный отрезок main от touch до
отправки):

| Путь Linked machine | 100 Subagent-ов: самый долгий блок | 300: самый долгий блок | Размер события, 100 / 300 |
| --- | --- | --- | --- |
| До (ответ целиком) | 2,0–4,9 ms (сумма 4,3–9,0) | 6,3–12,4 ms (сумма 8,0–15,9) | 1 433 610 B / 4 382 128 B |
| После, сборка с `patches` | 0,1–0,5 ms (сумма 2,2–3,4) | 0,2–0,8 ms (сумма 2,1–4,3) | 2 531 B / 6 722 B |

Медиана самого долгого блока после: 0,2 ms при 100 и 0,3 ms при 300 — рост 0,1 ms, предел тикета 2 ms; максимум 0,8 ms
при пределе 10 ms. Замер проверяет оба предела сам. Путь сборки без `patches` в том же прогоне — как «до»:
2,0–4,8 ms и 6,0–6,6 ms.

**Test-ы.** Новый `test/contract/link-subagents-patches.test.ts`: (1) после изменения одного Subagent-а событие несёт
только его, остальные — индексами, без ключа в открытом виде, а собранный ответ равен `claudeHome.subagents` того же
клиента; (2) клиент сборки до 248 и Machine без patch-ей получают ответ целиком; (3) patch, который соединение не взяло,
заменён полным ответом; (4) две настоящие службы связи: patch-и по `hello` с `patches`, после `hello` без них — ответ
целиком, связь не рвётся. До правки красные (1), (3), (4); (2) зелёный и до, и после — это защита совместимости.
После review добавлены ещё три test-а. (5) Соединение не взяло ни patch, ни ответ целиком: следующее обновление
приходит целиком. (6) Короткий обрыв на двух службах: patch хранится и приходит по новому соединению, собранный ответ
равен полному чтению. (7) Обрыв дольше `continueWithinMs`: сохранённый patch не приходит, подписка нового epoch
получает ответ целиком. Мутант scheduler-а, который запоминает `given` и после отказа соединения, красит (5).
Мутанты: без ветки patch-ей для Linked machine — красные (1), (3), (4); без замены слишком большого patch-а полным —
красный (3); `hello` без `patches` не сбрасывает прежний список — красный (4).

**Новый secret растит таблицу маскирования**, и тогда `maskEach` маскирует заново Subagent-ов после изменённого и в
следующем чтении: такой patch несёт больше одного Subagent-а, но остаётся верным. Это поведение 247, не этого тикета.

Токены: не знаю.
