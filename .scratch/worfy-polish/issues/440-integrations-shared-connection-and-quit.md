# 440 — Integrations: ошибка одного вызова не обрывает чужие, stdio-сервер не остаётся после выхода; Fix не стирает набранное

Type: task
Status: claimed 2026-12-25T05:12Z
Branch: worfy-polish/440
Blocked by: —
Source: глубокий review терминала, MCP и Browser, 2026-12-25 (Opus, Fable); показано чтением кода на ee1f15a52, test-ов ещё нет

Кто: агент. Глубина review — `medium`.

## Что происходит и что делаем

Сначала покажи каждый пункт красным test-ом. Если пункт не подтвердился, исправления не делай и напиши почему.

1. Соединение Integration-а одно на все Session. Ответ 429, 403 или 500 на один вызов закрывает его (`src/main/integrations/proxy.ts:454`, `:603-607`, `:615-626`), и чужой идущий вызов падает с «Connection closed», хотя сервис мог его выполнить: агент повторит, и в Jira будут две задачи. HTTP-ошибка одного запроса отклоняет только его. Соединение, которое на самом деле сломано, по-прежнему открывается заново; идущие вызовы при замене дожидаются ответа, как в `forget`/`retire`.
2. stdio-сервер, который не выходит по закрытию stdin, остаётся сиротой после Quit и «Restart now»: `src/main/ipc/integrations.ts:342-345`, `:727` никого не ждёт. При выходе worfy ждёт конца с границей, как у терминалов (`src/main/ipc/terminal.ts:224`, `:265`), и добивает только свои процессы вместе с их детьми. Windows тоже.
3. Fix упавшей команды приходит до 30 секунд и заменяет строку, которую человек уже набирает (`src/main/terminal-ai/fix.ts:98-103`, `src/main/terminal/zsh/rc.d/10-assist.zsh:314-320`). Ответ Fix на изменённую строку не вставляется, и человек видит, что он отменён. Для `# …` такая защита есть в `40-command-request.zsh:15-19`: возьми её.

## Готово, когда

- [ ] Test-ы на каждый пункт, красные без исправления: для 1 на stub-сервисе с двумя вызовами, для 2 с настоящим дочерним процессом, для 3 в настоящем zsh.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/integrations-proxy.test.ts test/contract/integrations-quit.test.ts test/contract/terminal-ai-fix.test.ts` exit 0 · mac - · f32699969b45b92ac66ad658fb597d5144ad235d
- [ ] Прежние test-ы Integrations, выхода и терминала зелёные, mutant-ы красные. `docs/features/integrations.md`, `terminal.md` говорят то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` на 30 файлах test-ов Integrations, терминала и Terminal AI, exit 0; 18 mutant-ов красные · mac - · f32699969b45b92ac66ad658fb597d5144ad235d
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/integrations/proxy.ts`, `src/main/ipc/integrations.ts`, `src/main/terminal-ai/fix.ts`, `src/main/terminal/zsh/rc.d/`
- `src/main/integrations/end-servers.ts` (новый)
- `src/main/terminal-ai/protocol.ts`, `src/main/terminal-ai/shell-link.ts`, `src/main/ipc/terminal-ai-fix.ts` (разрешил Orchestrator 2026-12-25)

## Итог

Все три пункта подтвердились красным test-ом на базовом коммите.

- **Ошибка одного вызова.** Любой сбой вызова теперь только забывает соединение (`forget` в `src/main/integrations/proxy.ts`), прежний `drop`, который закрывал его сразу, убран. Идущие вызовы других Session получают свои ответы, старое соединение закрывается после последнего из них, следующий вызов открывает новое. Оставлять соединение открытым после HTTP-ошибки нельзя: сервис, потерявший session, может отвечать 400 на каждый запрос.
- **Повторов нет.** worfy повторяет вызов сам только после 404: сервис ответил, что session не знает, значит вызов не выполнял. Это было и раньше.
- **Выход.** `will-quit` держится, пока stdio-серверы не закончатся (`endIntegrationsOnQuit` в `src/main/ipc/integrations.ts`, `src/main/integrations/end-servers.ts`). После закрытия stdin у сервера 2,5 секунды, на Windows 1,5. Кто остался, получает SIGKILL вместе со своими детьми, на Windows через `taskkill /T`. Дети берутся из списка `ps`, снятого до закрытия, и убиваются, только если время старта то же.
- **Почему на Windows раньше.** MCP SDK через 2 секунды завершает только `cmd.exe` shim-а `npx`, и сервер под ним остался бы без родителя.
- **Fix.** Строку видит только zsh. main говорит ему `fix <id>` при нажатии, zsh отвечает `cancel <id>`, как только строка изменилась: без текста, только номер. Запрос к модели обрывается, toast говорит «Cancelled», кнопка остаётся. Скрипт: `src/main/terminal/zsh/rc.d/50-fix.zsh`.
- **Ответ, который разминулся с отменой.** Перед `insert` идёт `fixed <id>`. Если строка уже другая, zsh ответ не берёт и показывает серым «Fix cancelled: the line changed».
- **Старый zsh и новый main** и наоборот: незнакомое сообщение отбрасывается молча, Fix работает как раньше.

Что стоит знать:

- Строка, набранная до нажатия Fix и с тех пор не тронутая, по-прежнему заменяется ответом.
- В крайнем случае с `fixed` кнопка Fix уходит: main уже счёл ответ вставленным.
- На Windows не ищется процесс, который сервер оставил, завершившись сам.
- Remove Integration-а процессы не добивает: там работает закрытие MCP SDK. На Windows сервер за shim-ом `npx`, который не выходит по закрытию stdin, может остаться. Это вне ticket-а.
