# 248 — Link шлёт Linked machine изменения Subagent-ов, а не весь ответ

Type: task
Status: claimed 2026-12-18T00:12Z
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
- [ ] Новый test красный до правки: после изменения одного Subagent-а событие для Linked machine содержит только его,
  а собранный на принимающей стороне ответ равен полному чтению.
- [ ] Test совместимости: принимающая сторона без поддержки patch-ей (или старая версия протокола) получает рабочий
  полный ответ либо отказ версии по правилам `messages.ts`, без потери связи без объяснения.
- [ ] Все существующие test-ы `src/main/link/*`, `ipc/claude-home`, `push/*` и маскирования зелёные; ни один не ослаблен.
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0.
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
