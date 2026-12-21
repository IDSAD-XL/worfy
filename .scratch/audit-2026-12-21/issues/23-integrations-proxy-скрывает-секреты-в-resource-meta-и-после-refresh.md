# 23 — Integrations: proxy скрывает секреты в блоках `resource` и `_meta` и в ошибке после обновления токена

Type: task
Status: open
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
- [ ] Contract test: токен в `_meta` — `[redacted]`.
- [ ] Contract test: токен обновлён на соединении, ошибка содержит новый токен — `[redacted]`.
- [ ] gate fast зелёный.

## Тесты

- `test/contract/integrations-proxy.test.ts` — пункты 1–3 (extend; рядом с проверками `[redacted]` на `:435-468`).

## Где в коде

- `src/main/integrations/proxy.ts` — `scrubResult`, `failureOf`
- `test/contract/integrations-proxy.test.ts` — test-ы
