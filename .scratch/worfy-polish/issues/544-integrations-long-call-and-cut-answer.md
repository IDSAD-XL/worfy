# 544: Integrations: долгий вызов на Codex и оборванный ответ сервиса

Type: task
Status: open
Blocked by: None — can start immediately
Source: поиск ошибок 2026-12-28, чтение кода, head `17d054100`

Кто: агент. Глубина review — `high`. Номера строк — по этому head.

## Что получает человек

Долгий tool Integration работает на Codex так же, как на Claude Code. Когда связь с сервисом оборвалась, агент узнаёт об этом сразу, а не через 10 минут.

## Что делаем

1. **[med]** `tool_timeout_sec: 11 * 60` каждому серверу Integration на Codex, без `approval_mode` (`src/main/vendors/codex/mcp.ts:368-379`, `:504-509`).
2. **[med]** Поток SSE закончился или упал без ответа и без event id: завершается именно этот вызов, с причиной; повтора нет, сервис мог его выполнить (`src/main/integrations/proxy.ts`, `notingWaits`).
3. **[low], проверить:** отмена, пришедшая, пока читается список tools (`src/main/mcp/http-server.ts`, `reply`).

## Готово, когда

- [ ] Каждый взятый пункт: test, красный без исправления. Пункт, который test-ом не подтвердился, назван в «Итоге» с причиной.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/integrations-codex.test.ts test/contract/integrations-cut-answer.test.ts test/contract/mcp-http.test.ts` exit 1 before the fixes, exit 0 after · mac - · 26b227be39eb626fb61f3ec141aff5769714577f
- [ ] Страницы docs/features говорят новое поведение.
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0 · mac - · 26b227be39eb626fb61f3ec141aff5769714577f
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/vendors/codex/mcp.ts`, `src/main/mcp/http-server.ts`
- `src/main/integrations/proxy.ts`, `src/main/integrations/cut-answers.ts`
- `test/contract/integrations-cut-answer.test.ts`, `test/contract/integrations-codex.test.ts`, `test/contract/mcp-http.test.ts`, `test/fixtures/integrations/service-stub.ts`
- `docs/features/integrations.md`

## Итог

Подтвердились все три пункта: test каждого красный без исправления.

1. **Codex.** Сервер каждой Integration получает `tool_timeout_sec` 660. Approvals Codex не изменились, `worfy-browser` остался как был.
2. **Оборванный ответ.** Вызов кончается сразу словами «<label>: the connection to the service was cut before its answer. The service may have run the call all the same: check before you repeat it.» Соседний вызов на том же соединении получает свой ответ, повтора нет, следующий вызов открывает новое соединение. То же для списка tools. Обрыв во время открытия соединения назван отдельно, потому что вызов тогда ещё не уходил.
3. **Отмена во время чтения списка tools.** Вызов записывается до чтения списка и после отмены не выполняется.

**Сверх ticket-а.** Поток с event id SDK продолжает сам, но сдаётся тоже молча, и вызов стоял те же 10 минут. Теперь он кончается, когда сервис не продолжает потоки (405) или не принимает вход (401), после двух неудачных попыток подряд и когда продолженный поток закончился ни с чем.

**Найдено рядом, не исправлено.** `fetch` в Node из Electron сам обрывает запрос, если сервис молчит 5 минут: измерено 301 секунда, и до заголовков, и посреди потока. Поэтому молчащий http-tool получает 5 минут, а не 10, одинаково на Codex и Claude Code. Это было и раньше; страница говорит об этом. Чтобы поднять предел, нужен свой dispatcher, то есть новая зависимость `undici`.

Проверено: 23 test-файла затронутых модулей и правил репозитория, 22 mutant-а красные, type check, eslint. Не запускались настоящие Codex и Claude Code, e2e, окно приложения, Windows. Шлёт ли Codex отмену, не закрывая соединения, не проверено.
