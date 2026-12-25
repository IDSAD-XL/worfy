# 470 — Удалённая Integration не оставляет работающий сервер

Type: task
Status: claimed 2026-12-25T19:20Z
Branch: worfy-polish/470
Blocked by: None
Source: остатки ticket-ов 440 и 460, 2026-12-25, перечитаны в коде 053d5a4f8; не запускалось

Кто: агент. Глубина review — `medium`.

## Что происходит и что делаем

440 научил выход worfy дожидаться stdio-серверов и убирать их вместе с детьми (`src/main/integrations/end-servers.ts`). Остальные места, где worfy закрывает такой сервер, полагаются на `client.close()` MCP SDK: он закрывает stdin и через 2 с завершает один процесс, без детей.

Сначала покажи каждый пункт красным test-ом. Если пункт не подтвердился, исправления не делай и напиши почему.

1. **Remove.** `src/main/integrations/proxy.ts:662-677` (`close`): человек удалил Integration, а сервер, который не выходит по закрытию stdin, работает дальше со своим token-ом, портом или браузером. На Windows SDK завершает только `cmd.exe` shim-а `npx`, а сервер под ним остаётся. Заканчивать его так же, как на выходе (`endServers`), только для этой Integration. Процессы других Integration и чужие процессы не трогать.
2. **Замена соединения.** `retire` и `closeRetired` (`:519-536`): после сбоя вызова worfy открывает новое соединение и закрывает старое тем же `client.close()`. У упрямого сервера каждый сбой оставляет ещё один процесс. Старый заканчивать так же, но после его последнего вызова, как сейчас.
3. **Сервер, который не прошёл `initialize`** (`:600-604`): то же закрытие, тот же остаток.
4. **Предложение token-а gh.** `src/renderer/integrations/AddIntegrationDialog.tsx:413-418`: отказ `integrations.ghOffer` отброшен. Profile не прочитался, и вариант «The token of the gh account …» просто не появляется, без причины. Показать причину одной строкой у поля входа; ввести token руками по-прежнему можно.

Выход worfy во время такого закрытия ждёт те же серверы и не убивает их второй раз.

## Готово, когда

- [ ] Test-ы на каждый пункт, красные без исправления: сервер, который не слушает конец stdin, с ребёнком; удаление одной Integration из двух; сбой вызова при идущем вызове другой Session. После test-а процессов не остаётся. Windows-ветка проверяется в CI.
- [ ] Прежние test-ы Integrations зелёные, mutant-ы красные. `docs/features/integrations.md` говорит то же, что код.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/integrations/proxy.ts`, `src/main/integrations/end-servers.ts`, `src/renderer/integrations/AddIntegrationDialog.tsx`
- `test/contract/integrations-quit.test.ts`, `test/contract/integrations-proxy.test.ts`

`src/main/ipc/integrations.ts` не менять: его комментарии правит 441.
