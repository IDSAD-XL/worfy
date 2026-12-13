# 03 — новый вход OAuth без refresh token не оставляет refresh token прошлого входа

Type: task
Status: done 2026-12-13T09:41Z
PR: #3039
Branch: mutation-2026-12-13-r11/03
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находка S18-M3

Кто: агент. Глубина review — `medium`.

## Что происходит

На коммите `7aa0b65d9` token-ы Integration-а с входом через OAuth хранит provider, которого строит `providerOf`
(`src/main/integrations/auth/oauth.ts:303`). Его `saveTokens` (`:339`) сначала оставляет из секретов Integration-а
только client — `keepOnly(store, id, ['client'])` (`:342`, сам `keepOnly` — `:276`), — потом пишет новый access token
(`:343`) и refresh token, если сервис его дал (`:344`). Так refresh token прошлого входа не переживает новый вход.

Выживший mutant S18-M3: строка `:342` удалена. После нового входа, ответ которого без `refresh_token`, остаётся refresh
token прошлого входа. Когда новый access token истекает, proxy обновляет его этим старым token-ом — это может вернуть
прежний аккаунт (вход был ради другого) или кончиться отказом. Test-ы `test/contract/integrations-oauth.test.ts` идут
через OAuth stub, который на `authorization_code` всегда отдаёт `refresh_token`
(`test/fixtures/integrations/oauth-stub.ts:154`), поэтому новый refresh token затирает старый и с mutant-ом.

Отчёт прогона предлагал звать `providerOf(...).saveTokens` прямо; `providerOf` не экспортирован, поэтому test идёт
через `IntegrationOAuth.signIn` (`:654`).

## Что делаем

1. В fixture `test/fixtures/integrations/oauth-stub.ts` добавить в `OAuthStubOptions` (`:22`) опцию, при которой ответ
   на grant `authorization_code` идёт без `refresh_token` (например, `codeRefresh?: boolean`, по умолчанию `true` —
   поведение прежнее). Ответ на grant `refresh_token` опция не трогает (там уже есть `rotate`, `:36`).
2. Добавить test в `test/contract/integrations-oauth.test.ts`, блок «sign-in with OAuth» (`:180`): stub с новой опцией
   (как `startOAuthStub({ rotate: false })` на `:333`), Integration — `addOAuth('Acme — client A')` (`:150`); до входа
   в store Integration-а кладётся `refresh` = `rt-old-fake` (`store.setSecret(id, 'refresh', 'rt-old-fake')`);
   `await oauth.signIn(id)` → в `secrets()` (`:155`) есть ключ `<id>:access`, а ключа `<id>:refresh` нет. С mutant-ом
   там `rt-old-fake`.

Значения token-ов в test-е — явно выдуманные. Если test покажет, что код и сейчас неверен, код исправляется в том же
PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/contract/integrations-oauth.test.ts`: с mutant-ом «строка `keepOnly(store, id, ['client'])`
      удалена» (`src/main/integrations/auth/oauth.ts:342`) красный, без mutant-а — зелёный. Исполнитель ставит mutant в
      своём worktree, запускает test (`node scripts/vitest-electron.mjs test/contract/integrations-oauth.test.ts`),
      снимает mutant (`git checkout -- src/main/integrations/auth/oauth.ts`) и записывает оба exit code как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/integrations-oauth.test.ts` exit 1 with mutant S18-M3 (keepOnly line removed), exit 0 without it · mac - · 4f452b853524c0a017f064f212417c1ed86b99ca
- [ ] Ни один существующий test не изменён; fixture только дополнен (без новой опции stub отвечает как раньше);
      остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/integrations-oauth.test.ts test/contract/integrations-linked-machine.test.ts test/contract/integrations-autopilot.test.ts` exit 0 (40 tests) · mac - · 4f452b853524c0a017f064f212417c1ed86b99ca
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/contract/integrations-oauth.test.ts` — критерий 1 (extend: блок «sign-in with OAuth», `:180`; `addOAuth`, `:150`; `secrets`, `:155`)

## Где в коде

- `src/main/integrations/auth/oauth.ts` — `keepOnly` (`:276`), `providerOf` (`:303`), `saveTokens` (`:339`, очистка на `:342`), `signIn` (`:654`).
- `test/contract/integrations-oauth.test.ts` — `addOAuth` (`:150`), `secrets` (`:155`), блок «sign-in with OAuth» (`:180`).
- `test/fixtures/integrations/oauth-stub.ts` — `OAuthStubOptions` (`:22`), `issue` (`:148`, `refresh_token` на `:154`).

## Итог

- Fixture `test/fixtures/integrations/oauth-stub.ts`: новая опция `codeRefresh` (`:43`, по умолчанию `true`). При
  `codeRefresh: false` ответ на grant `authorization_code` идёт без `refresh_token`, и выданный stub-ом refresh token
  сразу снимается с учёта (`:226-230`), как в ветке `rotate: false`. Без опции stub отвечает как раньше.
- Новый test в `test/contract/integrations-oauth.test.ts:212`, блок «sign-in with OAuth»: в store Integration-а лежит
  `refresh` = `rt-old-fake`, вход через `oauth.signIn(id)` → в `secrets()` есть `<id>:access`, который stub принимает,
  а ключа `<id>:refresh` нет.
- Mutant-ы: S18-M3 (строка `keepOnly(store, id, ['client'])` в `saveTokens` удалена) — test красный, exit 1;
  `keepOnly(store, id, ['client', 'refresh'])` — test красный, exit 1; без mutant-ов — exit 0, 31 из 31.
- Код верен и сейчас: правки в `src/main/integrations/auth/oauth.ts` нет. Существующие test-ы не тронуты;
  `integrations-linked-machine` и `integrations-autopilot`, которые тоже берут этот stub, зелёные (40 test-ов на три
  файла). `pnpm typecheck`, `pnpm lint` — exit 0.
