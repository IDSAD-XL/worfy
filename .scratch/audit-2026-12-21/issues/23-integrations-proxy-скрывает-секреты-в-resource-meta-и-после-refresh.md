# 23 — Integrations: proxy скрывает секреты в блоках `resource` и `_meta` и в ошибке после обновления токена

Type: task
Status: done 2026-12-22T04:39Z
PR: #3248
Branch: audit-2026-12-21-23
Blocked by: —
Source: [spec.md](../spec.md), раздел «Integrations», находки integrations-3, integrations-4

Кто: агент. Глубина review — `low`. Важность: LOW (перечитаны, перекрёстной проверки не было).

## Что происходит

- `src/main/integrations/proxy.ts:667` (`scrubResult`) — `result.content.map((block) => (block.type === 'text' ?
  { ...block, text: hide(block.text, secrets) } : block))`. Блок `resource` (его `resource.text`) и `_meta` результата и
  блоков уходят Session без скрытия. Сервер, который отдаёт отладочный дамп запроса, может так вернуть токен.
- `proxy.ts:458` — `failureOf(error, live?.secrets ?? this.secretsOf(id), …)`. Путь успеха (`:410-411`) знает, что токен
  мог обновиться на этом соединении, и берёт `[...live.secrets, ...this.secretsOf(id)]`; путь ошибки — нет.

Скрытие защищает от случайного эха секрета сервером, не от враждебного сервера.

## Что делаем

1. `scrubResult`: для `block.type === 'resource'` — `hide` по `resource.text`; `_meta` результата и блоков — тем же
   JSON-обходом, что `structuredContent`.
2. `failureOf` при `live !== null` получает `[...live.secrets, ...this.secretsOf(id)]`.

## Готово, когда

- [ ] Contract test: результат с блоком `resource`, в `resource.text` которого токен, — Session видит `[redacted]`.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/integrations-proxy.test.ts` exit 0 · mac - · c46af6008dfb31d4da43581ab705ac74ae0a4462
  - evidence: review pass · PR #3236 · - - · fa1c0f942c29b69dd6bd1955cfc3b05ecf07b5f3
- [ ] Contract test: токен в `_meta` — `[redacted]`.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/integrations-proxy.test.ts` exit 0 · mac - · c46af6008dfb31d4da43581ab705ac74ae0a4462
  - evidence: review pass · PR #3236 · - - · fa1c0f942c29b69dd6bd1955cfc3b05ecf07b5f3
- [ ] Contract test: токен обновлён на соединении, ошибка содержит новый токен — `[redacted]`.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/integrations-proxy.test.ts` exit 0 · mac - · c46af6008dfb31d4da43581ab705ac74ae0a4462
  - evidence: review pass · PR #3236 · - - · fa1c0f942c29b69dd6bd1955cfc3b05ecf07b5f3
- [ ] gate fast зелёный.

## Тесты

- `test/contract/integrations-proxy.test.ts` — пункты 1–3 (extend; рядом с проверками `[redacted]` на `:435-468`).

## Где в коде

- `src/main/integrations/proxy.ts` — `scrubResult`, `failureOf`
- `test/contract/integrations-proxy.test.ts` — test-ы

## Итог

- Пункт 1: `scrubResult` скрывает секрет в `resource.text`.
- Пункт 2: секрет скрыт в `_meta` ответа, каждого блока и самого `resource` (MCP разрешает `_meta` и там).
- Пункт 3: `failureOf` получает и секреты, с которыми соединение открыто, и те, что хранятся сейчас. Тот же текст ошибки
  уходит в статус Integration-а, там новый токен тоже скрыт.
- Обход JSON теперь идёт по значениям, а не по строке `JSON.stringify`: прежний на числе, в котором есть секрет из одних
  цифр, давал не-JSON, `JSON.parse` бросал, и вызов падал. С `_meta` таких чисел стало бы больше (время, счётчики).
  Обход один для `structuredContent` и `_meta`; число с секретом внутри становится строкой с `[redacted]`.
- Не скрыто: `uri` блоков `resource` и `resource_link`, `blob`, картинки и звук — в Ticket-е их нет.
- Ветка — `audit-2026-12-21-23`: имя `audit-2026-12-21/23` git не создаёт, пока есть ветка `audit-2026-12-21`.
