# 217 — main шлёт view Session Node-а на каждое событие Session, даже когда изменилась только `version`

Type: bug
Status: claimed 2026-12-05T23:26Z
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
- [ ] Test: поток порций текста без изменения view не даёт ни одного `sessions.changed`; изменение статуса даёт ровно
      одно; красный до правки.
- [ ] Test: опоздавший view по-прежнему отбрасывается в renderer-е (`test/unit/session-node-views.test.tsx` зелёный).
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.

## Итог
