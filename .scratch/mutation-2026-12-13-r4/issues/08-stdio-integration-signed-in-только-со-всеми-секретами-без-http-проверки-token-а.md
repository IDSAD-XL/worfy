# 08 — stdio Integration: signed-in только со всеми секретами, без HTTP проверки token-а

Type: task
Status: done 2026-12-13T08:51Z
PR: #3027
Branch: mutation-2026-12-13-r4/08
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находки M1 и M2

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `7e9837745` Integration (MCP server Project-а) может требовать token (`auth: 'bearer'` и другие) и, если
это stdio server, секретные переменные окружения (`secretEnv`). `neededSecrets` (`src/main/ipc/integrations.ts:305`)
перечисляет их все; `statusOf` (`:312`) показывает `needs-sign-in`, пока не задан хоть один: `:313` —
`neededSecrets(integration).every((part) => store.hasSecret(integration.id, part))`. Handler `integrationsSetSecret`
(`:512`) проверяет token у сервиса через HTTP (`verifyTokenSignIn`) только для HTTP server-а: `:517` —
`if (part !== 'access' || !checksToken(integration)) return { status: statusOf(…) }`; `checksToken`
(`src/main/integrations/auth/tokens.ts:285`) истинно только для `transport.kind === 'http'`.

Два выживших mutant-а, test-ы остаются зелёными: блок `the secret variables of a stdio server`
(`test/contract/integrations-token-auth.test.ts:479`) берёт stdio Integration с `auth: 'none'`.

- M1 — `every` → `some` (`:313`): stdio Integration с token-ом и секретной переменной показана signed-in, когда задан
  только один из двух секретов; Session запускает server без второго, и он падает при первом вызове.
- M2 — `||` → `&&` (`:517`): для stdio Integration с token-ом запускается HTTP проверка входа, которой у stdio server-а
  нет; верный token не даёт signed-in.

## Что делаем

Добавить test-ы в `test/contract/integrations-token-auth.test.ts`, в блок `the secret variables of a stdio server`
(`:479`), через `bench()` (`:87`) и `b.call('integrations.add', …)` с `auth: 'bearer'` и
`transport: { kind: 'stdio', …, secretEnv: ['A'] }`:

1. Задан только `access` (`integrations.setSecret`) → статус `needs-sign-in`, и `integrations.status` говорит то же.
2. Заданы `env:A`, потом `access` → статус `signed-in`; HTTP stub (`stub.log`) не получил ни одного запроса.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новые test-ы в `test/contract/integrations-token-auth.test.ts` убивают каждый свой mutant: «`every` → `some`»
      (`src/main/ipc/integrations.ts:313`) и «`||` → `&&`» (`:517`). Исполнитель ставит каждый mutant отдельно в своём
      worktree, запускает test (`node scripts/vitest-electron.mjs test/contract/integrations-token-auth.test.ts`),
      снимает mutant (`git checkout -- src/main/ipc/integrations.ts`) и записывает exit code каждого из двух прогонов с
      mutant-ом (не 0) и прогона без mutant-а (0) как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/integrations-token-auth.test.ts` with every→some at integrations.ts:313 exit 1, with ||→&& at :517 exit 1, without a mutant exit 0 · mac - · 46f7c55b5faec2d4bab98025baad5bd77a372182
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/integrations-token-auth.test.ts` exit 0, 36 of 36; the diff only adds two tests and a helper inside the stdio block · mac - · 46f7c55b5faec2d4bab98025baad5bd77a372182
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/contract/integrations-token-auth.test.ts` — критерии 1 и 2 (extend: блок `the secret variables of a stdio server`, `:479`)

## Где в коде

- `src/main/ipc/integrations.ts` — `neededSecrets` (`:305`), `statusOf` (`:312`), все секреты (`:313`), `integrationsSetSecret` (`:512`), выбор проверки (`:517`).
- `src/main/integrations/auth/tokens.ts` — `checksToken` (`:285`).
- `test/contract/integrations-token-auth.test.ts` — `bench()` (`:87`), `setSecret` (`:114`), блок stdio (`:479`).

## Итог

- В блок `the secret variables of a stdio server` добавлены helper `addStdioWithToken`
  (`test/contract/integrations-token-auth.test.ts:514`: stdio Integration с `auth: 'bearer'` и `secretEnv: ['A']`,
  server не запускается) и два test-а.
- `:525` — задан только token (`access`): ответ `setSecret` и `integrations.status` — `needs-sign-in`.
- `:532` — сначала `env:A` (ответ `needs-sign-in`), потом token: `signed-in`, `stub.log` пуст, `integrations.status`
  говорит `signed-in`.
- Код верен и сейчас: без mutant-а файл зелёный, 36 из 36, exit 0; код не менялся.
- Mutant «`every` → `some`» (`src/main/ipc/integrations.ts:313`) — exit 1, красные оба новых test-а: Integration
  с одним из двух секретов показана `signed-in`.
- Mutant «`||` → `&&`» (`src/main/ipc/integrations.ts:517`) — exit 1, красные оба новых test-а: `verifyTokenSignIn`
  бросает «does not sign in with a token over http».
- `pnpm typecheck` и `pnpm lint` — exit 0. `ci-ok` на head PR не проверен: его ждёт orchestrator.
