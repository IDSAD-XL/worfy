# 529: Чат Codex виден после перезапуска, обновляется сам и заканчивает прерванные вызовы

Type: task
Status: done 2026-12-28T13:16Z
PR: #3610
Blocked by: None — can start immediately
Source: поиск ошибок 2026-12-28, область «codex», head `17d054100`

Кто: агент. Глубина review — `medium`. Номера строк — по этому head.

## Что получает человек

Codex Session открывается с текстом и сразу после старта worfy. Codex, который работает в терминале, обновляется в окне сам. Прерванный вызов не крутится вечно, а упавший ход говорит причину.

## Что делаем

1. **[med] Пустой чат после старта** (`src/renderer/claude-home/useClaudeHome.ts:178`, `:310-320`; `src/main/vendors/codex/sessions-on-canvas.ts:201-203`; `src/main/ipc/claude-home.ts:697`, `:750`): перечитать открытый чат, когда история впервые
   назвала Session или сменился её `modifiedAt`, как `src/renderer/claude-home/subagents.ts:166`. То же для продолженного Orchestrator-а (`src/renderer/session/SessionView.tsx:247`) и для Sequence.
2. **[med] Открытая Session из терминала не обновляется:** та же причина. Читать с конца заново, не по cursor-у (`sessions-on-canvas.ts:103`): параллельный вызов не показан дважды, результат не потерян. Место чтения человека не прыгает.
3. **[med] Прерванный вызов MCP tool «running» навсегда** (`src/main/vendors/codex/items.ts:320`): `endCalls` отдаёт `tool_result` с `CUT_OFF_TEXT` и `cutOff: true`, как `history.ts:187`. Поздний настоящий результат не даёт второго.
4. **[low] Причина упавшего хода после перезапуска** (`src/main/vendors/codex/history.ts:204-226`): `turn.error` и `turn.status`.
5. **Подозрения, проверить по типам закреплённой версии Codex:** `webSearch`, `imageView` и план хода не рисуются (`items.ts:505-507`); `model/rerouted`, `warning`, `configWarning` нигде не показаны (`:409-411`);
   `item/tool/requestUserInput` получает отказ молча (`session.ts:879-883`). Маленькое исправить, большое описать в «Итог».

## Готово, когда

- [ ] Пункты 1–4: test, красный без исправления, на записанных событиях Codex.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/codex-chat-follows.test.tsx test/unit/codex-items.test.ts test/unit/codex-history.test.ts test/unit/session-history-tail.test.tsx` exit 0 · mac - · cd66e5ed229e56fddc3530b2d4fabaa23bdfe02f
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/codex-chat-follows.test.tsx test/unit/codex-items.test.ts test/unit/codex-history.test.ts test/unit/session-history-tail.test.tsx test/unit/session-prompt-after-restart.test.tsx` exit 0 · mac - · d3c6196ef9ad2f0287fec44614e9974766da593a
  - evidence: review pass · PR #3599 · - - · 214914e8c7fbfedc6a7900a5d38de938c2ffbf01
- [ ] Число чтений transcript-а в минуту для открытой и неподвижной Session не выросло.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/codex-chat-follows.test.tsx` exit 0 · mac - · cd66e5ed229e56fddc3530b2d4fabaa23bdfe02f
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/codex-chat-follows.test.tsx` exit 0 · mac - · d3c6196ef9ad2f0287fec44614e9974766da593a
  - evidence: review pass · PR #3599 · - - · 214914e8c7fbfedc6a7900a5d38de938c2ffbf01
- [ ] Каждое подозрение проверено и записано.
  - evidence: commit pass · worfy-polish/529: the feature pages, and an icon for Codex's web search and its look at an image · - - · cd66e5ed229e56fddc3530b2d4fabaa23bdfe02f
  - evidence: review pass · PR #3599 · - - · 214914e8c7fbfedc6a7900a5d38de938c2ffbf01
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/vendors/codex/`, `src/renderer/claude-home/`, `src/main/ipc/claude-home.ts`

## Итог

Чат Codex Session появляется сам, как только Codex дал свой список, и дальше следует за тем, что добавляет терминал. Прерванный вызов кончается вместе с ходом. Упавший или прерванный ход и после перезапуска говорит причину. Ход, который ещё работает в терминале, прерванным не называется.

### 1. Когда thread читается снова

- **Одно правило** для чата и Sequence — `src/renderer/claude-home/reread.ts`: история впервые назвала Session, а показать ещё нечего; сменился её `modifiedAt`; прошлое чтение не удалось. Codex говорит время целыми секундами, поэтому чтение, которое началось в ту же секунду, повторяется один раз.
- **Session, которая стоит, снова не читается.** Новых вопросов к Codex нет: окно и раньше спрашивало список раз в 30 секунд. Добавленное в терминале видно примерно через минуту: ответ на вопрос окна даёт прошлый список, а Codex main спрашивает следом.
- **Thread читается целиком, без cursor-а.** Показанные строки остаются на своих местах, поздний результат встаёт к своему вызову (`inShownOrder`), поэтому место чтения не прыгает.
- **Codex не ответил:** текст на экране остаётся, следующий список пробует ещё раз. То же, если не удалось самое первое чтение.
- **Продолженная Session и Orchestrator** (`SessionView.tsx`): прошлое перечитывается, пока thread не найден, и ещё один раз, когда Session становится живой: терминал мог дописать ход прямо перед этим. Дальше чат ведут живые события. Исключение — вызов без конца в прошлом: thread читается при его изменениях, пока Codex не даст этому вызову конец.
- **То же место, исправлено:** последний ответ на Node продолженной Session; thread длиннее 5000 событий, который окно показывало пустым.

### 2. Вызов без конца

- Прерванный или упавший ход, ошибка без повтора и закрытый thread заканчивают все вызовы этого хода, как история после Ticket-а 504. Ход, который завершился, заканчивает только вызовы MCP: команда может работать в фоне дальше.
- Поздний настоящий конец второго результата не даёт. Цена: если Codex всё же пришлёт вывод прерванной команды, живой чат его не покажет; он есть в истории.
- Записи прерванного вызова MCP от живого Codex нет: test идёт на сценарии fake app-server `mcp-approval-interrupt.jsonl`. Остальные test-ы — на записях `test/fixtures/codex-messages/`.

### 3. Причина хода после перезапуска

- История даёт тот же `result`, что и живой чат, со временем конца хода. Внутренний ход `/review` Codex всегда записывает как `interrupted`, хотя review прошёл (видно в `threads.jsonl`), поэтому он ничего не даёт.
- **Последний ход без записанного конца** (`interrupted`, без времени конца и без ошибки) считается идущим: ни «Interrupted», ни «Cut off». worfy читает thread своим app-server-ом, и ход, который работает в терминале, выглядит для него так же, как ход, убитый вместе с Codex.
- **Цена:** последний ход, убитый вместе с worfy или терминалом, показывает свой вызов идущим, пока в thread-е не начнётся следующий ход. До этого Ticket-а такой вызов читался как «Cut off» (Ticket 504). Счёт вызовов, которые могли выполниться, при перезапуске тот же.
- **То же сообщение, отправленное снова после Resume,** не прячет упавший ход с такими же словами: `joinPastAndLive` в `store.ts` останавливается на конце хода, который старше живых событий.

### 4. Подозрения, по типам и записям Codex 0.166.0

- **`webSearch`, `imageView`** — подтверждено, исправлено: вызовы с результатом, значком и словами в строке статуса. При перезапуске не считаются внешними действиями.
- **План хода** — подтверждено, не сделано. В записи tool `update_plan` модели недоступен, `item/plan` приходит только в режиме плана, которого worfy не предлагает. Понадобится свой вид строки в чате и новое событие.
- **`model/rerouted`** — подтверждено, исправлено частично: notice называет новую модель, один раз на модель. Шапка и ledger по-прежнему называют запрошенную: для них модель надо хранить на каждый ход.
- **`configWarning`** — подтверждено, исправлено: notice с текстом Codex и путём файла.
- **`warning`** — подтверждено, намеренно не показано: в записи Codex при каждом старте предупреждает о времени своего hook-а `SessionEnd`, человеку это ничего не говорит. Показ потребует списка известных предупреждений.
- **`item/tool/requestUserInput`** — в типах помечен EXPERIMENTAL, а worfy не включает experimental API, поэтому приходить не должен. Отказ остался, но теперь notice повторяет вопрос.
- **Interrupt между ответом на `/compact` и началом хода** ничего не прерывает — подтверждено чтением кода, не исправлено: нужно помнить Interrupt до начала хода, это правка очереди Session.
