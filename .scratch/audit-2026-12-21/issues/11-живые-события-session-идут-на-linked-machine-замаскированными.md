# 11 — Живые события Session, side answer и запросы идут на Linked machine замаскированными

Type: task
Status: done 2026-12-22T04:39Z
PR: #3248
Branch: audit-2026-12-21-11
Blocked by: —
Source: [spec.md](../spec.md), раздел «Masking», находка masking-1

Кто: агент. Глубина review — `medium`. Важность: MED (линза дала HIGH; перекрёстная проверка снизила: на Linked
machine — второй компьютер того же владельца — уходят значения, которые документация обещает не отдавать).

## Что происходит

- `src/main/ipc/agent.ts:102-103` — `return (sessionId, event) => clients((target) => emit(target, agentEvent,
  { sessionId, event }))`. Так же без маскировки уходят `agentSideAnswer` (`:359`) и `agentRequests` (`:439`).
- `clients` включает клиентов link-а (`addClient`, `src/main/link/ipc-adapter.ts:163`, `:206`). Значит, вывод tool-а и
  текст агента с реальными значениями (например, прочитанный `.env`) уходят на Linked machine как есть. Маскируется
  только история (`maskedEvents`, `src/main/ipc/claude-home.ts:421`).
- `docs/features/masking.md:99`: «no event and no `project` channel carries a real value».

## Что делаем

1. Для удалённого клиента событие, side answer и запрос проходят через `historyMaskers(masking, cwd)` (`src/main/agent/
   session/masking.ts:413`) — так же, как в `maskedEvents`; таблица сохраняется (`masker.save()`). Локальное окно
   получает события как сейчас.
2. Маскировка одного события не задерживает остальных клиентов: ошибка маскировки — событие не уходит удалённому
   клиенту, пишется в log.

## Готово, когда

- [ ] Contract test: Session с замаскированным значением в таблице; живое событие с этим значением на удалённом клиенте
      содержит placeholder, на локальном — значение. До исправления — значение на обоих (записано в PR).
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/masking-link.test.ts test/contract/client-events-senders.test.ts --repeats 9` exit 0 · mac - · b758149403403d8de7d38c02025d5a9862315a55
  - evidence: review pass · PR #3230 · - - · fa1c0f942c29b69dd6bd1955cfc3b05ecf07b5f3
- [ ] Contract test: то же для side answer и запроса permission.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/masking-link.test.ts test/contract/client-events-senders.test.ts --repeats 9` exit 0 · mac - · b758149403403d8de7d38c02025d5a9862315a55
  - evidence: review pass · PR #3230 · - - · fa1c0f942c29b69dd6bd1955cfc3b05ecf07b5f3
- [ ] `docs/features/masking.md:99` верна без правки; gate fast зелёный.

## Тесты

- `test/contract/masking-link.test.ts` — пункты 1, 2 (extend).

## Где в коде

- `src/main/ipc/agent.ts` — `agentEvent`, `agentSideAnswer`, `agentRequests`
- `src/main/agent/client-events.ts` — новый модуль: общий sink трёх отправителей `agent.event` и маскировка для
  Linked machine
- `src/main/agent/app-node-sessions.ts`, `src/main/agent/app-orchestrators.ts` — `broadcast`: свои отправители
  `agent.event` (добавлено по решению Orchestrator-а)
- `src/main/agent/session/registry.ts` — getter `vendorOf` (добавлено по решению Orchestrator-а)
- `test/contract/masking-link.test.ts` — test-ы Linked machine
- `test/contract/client-events-senders.test.ts` — три отправителя

## Итог

- `agent.event` рассылали три места, а не одно: `agent.start` (`src/main/ipc/agent.ts`), Session Node
  (`app-node-sessions.ts`) и Orchestrator (`app-orchestrators.ts`). С правкой одного `agent.ts` события Session Node-ов и
  Orchestrator-а шли бы на Linked machine с реальными значениями. Все три берут теперь один sink — `everyClientSink` из
  `src/main/agent/client-events.ts`. Других отправителей `agent.event` в `src/main` нет (grep).
- `registry.ts` получил getter `vendorOf`: таблица Masking хранится под ключом «Vendor + id», а Vendor живой Session
  знал только реестр.
- Событие для Linked machine маскируется как история: таблица Session, затем detector-ы Project-а; новые значения
  сохраняются в таблицу. Окно получает событие как раньше. Ошибка маскировки: событие на Linked machine не уходит,
  строка в log, остальные клиенты его получают.
- Текст, который агент ещё пишет (`delta`), по кускам не маскируется: значение бывает разрезано между двумя событиями.
  Linked machine получает его целыми строками, на строку позже; строка маскируется вместе со всем блоком. Целый блок
  приходит событием `text` или `thinking`.
- Маскируются также side answer и `agent.requests`, а с ними `agent.controls` (очередь) и ответы `agent.mcp`: те же
  тексты, что в событиях `queue` и `mcp`.
- Имя, выбранное на Linked machine замаскированным, переводится обратно в настоящее: подпись варианта ответа и имя
  MCP server-а (выключить, войти, Allow, Allow all). Иначе Session не нашла бы ни варианта, ни server-а. Когда два имени
  после маскировки одинаковы, действие отклоняется с понятным сообщением: Session ничего не получает. Текст отказа
  тоже маскируется. Из окна этой Machine имена идут как раньше.
- Начатый текст хранится до конца блока. `result` убирает только текст самой Session: Subagent в фоне пишет дальше, и его
  текст убирает его собственное завершение. Сообщение, отправленное, пока агент пишет, текст не обрывает: иначе остаток
  разрезанного значения ушёл бы открытым (найдено при исправлении, есть test).
- Не закрыто, файлы вне этого Ticket-а. Без маскировки на Linked machine идут: команда запроса permission и текст вопроса
  в `asks.changed` и `asks.get` (`src/main/ipc/asks.ts`, `src/main/asks/sources.ts`); текст уведомлений link-а
  (`src/main/notify.ts`); текст ошибки Session в `sessions.changed` и `orchestrator.changed`. На первые два Orchestrator
  заводит отдельный Ticket.
- Пункт 3 не отмечен. Фраза «no event and no `project` channel carries a real value» неверна, поэтому `masking.md`
  исправлена: названо, что идёт с placeholder-ами и что пока нет. Gate fast не запускался: полный прогон делает CI.
- Ветка — `audit-2026-12-21-11`: имя с `/` git не создаёт, пока есть ветка `audit-2026-12-21`.
