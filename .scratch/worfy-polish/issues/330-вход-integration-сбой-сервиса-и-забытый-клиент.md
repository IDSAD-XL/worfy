# 330 — Вход Integration: сбой сервиса не «Sign-in needed», забытый сервисом клиент не закрывает вход

Type: task
Status: done 2026-12-23T12:52Z
PR: #3325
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/integrations-oauth.test.ts test/unit/integrations-section.test.tsx test/unit/settings-integrations.test.tsx --repeats 9` exit 0 · mac - · d75be3dce31643c20110809bcf44caec463d89c9
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/integrations-oauth.test.ts --repeats 9` exit 0 after the rework, a 403 page too · mac - · 7ce043d447a1a3d41317c285f498e75aa59b019f
- [ ] Test: `invalid_grant` и 401 — «Sign-in needed», как сейчас.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/integrations-oauth.test.ts test/unit/integrations-section.test.tsx test/unit/settings-integrations.test.tsx --repeats 9` exit 0 · mac - · d75be3dce31643c20110809bcf44caec463d89c9
- [ ] Test: сервис забыл клиента — второй Sign in регистрирует нового; введённый человеком клиент остаётся. Красный до правки.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/integrations-oauth.test.ts test/unit/integrations-section.test.tsx test/unit/settings-integrations.test.tsx --repeats 9` exit 0 · mac - · d75be3dce31643c20110809bcf44caec463d89c9
- [ ] Test: вход отменён при целых token-ах — ни клиент, ни token-ы не тронуты.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/integrations-oauth.test.ts test/unit/integrations-section.test.tsx test/unit/settings-integrations.test.tsx --repeats 9` exit 0 · mac - · d75be3dce31643c20110809bcf44caec463d89c9
- [ ] `docs/features/integrations.md` обновлена. Mutant-ы красные.
  - evidence: test-run pass · `python3 mutants.py` 16 mutants, each run of the tests exit 1 · mac - · d75be3dce31643c20110809bcf44caec463d89c9
  - evidence: commit pass · worfy-polish/330: a failed refresh is not "Sign-in needed", and a forgotten client registers anew · - - · 3da84b3c42f91cd9d1c3c6a6cd533ad84478cebd
  - evidence: test-run pass · `python3 mutants.py` 20 mutants after the rework, each run of the tests exit 1 · mac - · 7ce043d447a1a3d41317c285f498e75aa59b019f
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3322 · - - · 77b31097676f45155e7b1579a6c2e445718a1cf5

## Где в коде

- `src/main/integrations/auth/oauth.ts`
- `src/main/integrations/proxy.ts`
- `src/renderer/integrations/IntegrationsSection.tsx`
- `src/renderer/settings/IntegrationsSection.tsx`

## Итог

Сбой сервера авторизации больше не выглядит как отказ входа, а забытый сервисом клиент не закрывает вход навсегда.

- **Что считается сбоем refresh-а** (`refreshTrouble`, `src/main/integrations/auth/oauth.ts`): 5xx, 4xx без отказа OAuth (например
  403 с HTML от proxy или VPN, 408, 429), 2xx без token-а, обрыв. Агент слышит «<label>: the sign-in could not be refreshed: … The
  sign-in is kept; try again later. If it goes on, sign in again in worfy.», статус `error`, token-ы целы, следующий вызов обновляет вход сам.
- **Сервис, который отказывает своими словами** (`invalid_request`, пустой 401, 200 с `bad_refresh_token`), выглядит как сбой каждый раз.
  Выход назван в тексте, а в Settings → Integrations у OAuth Integration-а со статусом `error` есть Sign in, как Re-sign in в панели Project-а.
- **Почему своя ошибка.** `auth()` из MCP SDK любую другую ошибку refresh-а глотает и идёт к новому входу. `TemporarilyUnavailableError` он
  отдаёт как есть, по этому классу proxy её и узнаёт.
- **Соединение остаётся**: вызовы других Session на нём не обрываются. Session, начатая во время сбоя, получает последний известный список tools.
- **Отказ** — только `invalid_grant`, `invalid_client` и `unauthorized_client` в ответе 4xx: «Sign-in needed», как раньше.
- **Забытый клиент.** Вход окончился без redirect-а (окно закрыто, вышло время), рабочих token-ов нет — клиент удаляется, следующий Sign in
  регистрирует нового. Рабочие — access token, который сервис не отклонял, или refresh token: отклонённый не хранится.
- **Клиент, введённый человеком,** остаётся и здесь, и при `invalid_client`; раньше при `invalid_client` он стирался. Своего worfy узнаёт по
  своему redirect URI в `redirect_uris`. Sign out по-прежнему стирает всё.
- **Sign out при «Sign-in needed»** активен, если есть что стереть: поле `kept` в `integrations.status` и `integrations.machine`. Это и
  клиент, и отклонённый token.

Изменён `src/shared/ipc/integrations.ts` (поле `kept`, необязательное). Четыре прежних ожидания в `integrations-token-auth.test.ts`
получили `kept: true`: отклонённый token там хранится.

**Остаётся.** Metadata самого MCP-сервера (`oauth-protected-resource`) не ответила, а token endpoint жив — SDK ищет сервер
авторизации по запасному адресу, и это всё ещё может стать «Sign-in needed». Health check на любую ошибку OAuth советует войти заново.

22 mutant-а, все красные. gate fast не запускался: полный run делает CI. Настоящие сервисы не спрашивались.
