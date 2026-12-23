# 330 — Вход Integration: сбой сервиса не «Sign-in needed», забытый сервисом клиент не закрывает вход

Type: task
Status: claimed 2026-12-23T05:51Z
Branch: worfy-polish/329
Blocked by: 329
Source: чтение Integrations на main `ffebe36ba` агентом Orchestrator-а, 2026-12-23; два test-а, которые это показывают, красные

Кто: агент. Глубина review — `medium`.

## Что происходит

1. Access token истёк, сервер авторизации ответил 503 или связь оборвалась. MCP SDK идёт к новому входу и бросает `UnauthorizedError`, proxy
   считает это отказом входа (`src/main/integrations/proxy.ts`, `failureOf`). Агенту сказано «Ask the user to sign in», статус
   `needs-sign-in` виден в chip-е и Health check. Вход цел, следующий вызов проходит.
2. Refresh отклонён, token-ы удалены, OAuth-клиент остался, а сервис его регистрацию удалил. Каждый Sign in открывает страницу ошибки
   сервиса (`src/main/integrations/auth/oauth.ts`, `clientInformation`). Стирает клиента только Sign out, но при «Sign-in needed» он неактивен.
   Остаётся удалить Integration с её настройками. Как часто сервисы забывают клиентов, не проверено.

## Что делаем

1. Сбой refresh-а (5xx, обрыв, timeout, 2xx без token-а) доходит до proxy своей ошибкой, мимо `UnauthorizedError`: вид `connection`, текст
   говорит, что вход не удалось обновить и вызов можно повторить. Отказ сервиса (`invalid_grant`) — «Sign-in needed», как сейчас.
2. Вход окончился без redirect-а обратно (закрыт человеком, вышло время) и рабочих token-ов нет — сохранённый клиент удаляется, следующий
   Sign in регистрирует нового. Клиент, которого человек ввёл сам, не удаляется никогда. Sign out активен и при «Sign-in needed», если есть что стереть.

## Готово, когда

- [ ] Test: 503, обрыв и 2xx без token-а — статус `error`, не `needs-sign-in`; следующий вызов проходит без входа. Красный до правки.
- [ ] Test: `invalid_grant` и 401 — «Sign-in needed», как сейчас.
- [ ] Test: сервис забыл клиента — второй Sign in регистрирует нового; введённый человеком клиент остаётся. Красный до правки.
- [ ] Test: вход отменён при целых token-ах — ни клиент, ни token-ы не тронуты.
- [ ] `docs/features/integrations.md` обновлена. Mutant-ы красные.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/integrations/auth/oauth.ts`
- `src/main/integrations/proxy.ts`
- `src/renderer/integrations/IntegrationsSection.tsx`
- `src/renderer/settings/IntegrationsSection.tsx`
