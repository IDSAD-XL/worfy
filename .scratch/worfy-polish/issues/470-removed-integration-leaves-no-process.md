# 470 — Удалённая Integration не оставляет работающий сервер

Type: task
Status: done 2026-12-25T22:21Z
PR: #3482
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

- [x] Test-ы на каждый пункт, красные без исправления: сервер, который не слушает конец stdin, с ребёнком; удаление одной Integration из двух; сбой вызова при идущем вызове другой Session. После test-а процессов не остаётся. Windows-ветка проверяется в CI.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/contract/integrations-quit.test.ts test/unit/add-integration-dialog.test.tsx` exit 0 · mac - · 6588b469dac941ef86e6bb7dc2876de778b0adfb
- [x] Прежние test-ы Integrations зелёные, mutant-ы красные. `docs/features/integrations.md` говорит то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` on 31 files (Integrations and the source rules) exit 0; 11 mutants red · mac - · 6588b469dac941ef86e6bb7dc2876de778b0adfb
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3475 · - - · 107d5c6e28b7571157e68f3e491dc733311350c6

## Где в коде

- `src/main/integrations/proxy.ts`, `src/main/integrations/end-servers.ts`, `src/renderer/integrations/AddIntegrationDialog.tsx`
- `test/contract/integrations-quit.test.ts`, `test/contract/integrations-proxy.test.ts`

`src/main/ipc/integrations.ts` не менять: его комментарии правит 441.

## Итог

Все четыре пункта подтвердились красным test-ом на базовом коммите. В трёх первых сервер в конце концов завершал MCP SDK, а процесс, который сервер запустил, оставался.

- **Одно место.** `transport.close` stdio-сервера теперь ведёт в `endServer` (`src/main/integrations/proxy.ts`), а он в `endServers`. Поэтому одинаково заканчиваются Remove, замена соединения, сбой `initialize` и закрытие, которое делает сам MCP SDK. `endServers` не менялся, только его комментарий.
- **Чьи процессы.** Конец получает один процесс, тот, что запустило это соединение, и то, что `ps` показал под ним. Pid, который достался другому процессу, отличается временем старта. Серверы других Integration работают дальше.
- **Remove при идущем `initialize`.** Раньше сервер, который не отвечает, жил ещё до минуты, пока MCP SDK ждал ответа. Теперь он заканчивается сразу, а вызов отвечает «<label> is no longer on this Machine». Если процесс ещё не запущен, он и не запустится.
- **Выход во время такого закрытия** ждёт уже идущие концы и не убивает те же серверы второй раз.
- **Token gh.** Над полем token-а строка «The token of the gh account cannot be offered: <причина>». Token по-прежнему вводится руками. Причины отказа main в этом окне идут без имени channel-а (`integrationReason`), и у остальных вызовов окна тоже.

Что стоит знать:

- Процесс, который сервер запустил и оставил работать намеренно (общий daemon), тоже заканчивается вместе с соединением, если сервер был жив в начале закрытия.
- Процесс, чей сервер закончился сам до закрытия соединения (например, упал), не находится. На Windows не находится и тот, чей сервер закончился сам во время ожидания. Так же было на выходе.
- Sign out во время идущего `initialize` ждёт его, как раньше: Integration остаётся на Machine. Это держит test.
- Строка в `src/main/ipc/integrations.ts` не менялась: файл у 441.
- Изменены ещё `test/fixtures/integrations/stdio-service-stub.mjs` (отказ в `initialize`, вызов со сбоем соединения) и `test/unit/add-integration-dialog.test.tsx`.
