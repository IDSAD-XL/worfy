# 414 — Codex спрашивает о вызове MCP tool карточкой, а не получает отказ

Type: task
Status: done 2026-12-25T01:29Z
PR: #3424
Branch: worfy-polish/414
Blocked by: 408
Source: scan 2026-12-25 (картинки, Evidence, approvals Codex), дефект 1; прочитано в коде

Кто: агент. Глубина review — `high`: это ответ на запрос разрешения.

## Что происходит

В presets «Read only» и «Auto» Codex спрашивает разрешение на вызов MCP tool запросом `mcpServer/elicitation/request` с `_meta.codex_approval_kind: "mcp_tool_call"` (живая запись: `test/fixtures/codex-messages/mcp.jsonl:35`). `asked()` в `src/main/vendors/codex/session.ts` знает только команды и правки файлов и отвечает ошибкой. Карточки нет, вызов падает, а для агента это выглядит как отказ человека. Так не работают tools самого worfy (Canvas, Browser), Integrations и MCP servers человека. Full access не задет.

Red test: `worfy-orch/scans/pictures/zz-probe-pic-codex.test.ts`.

## Что делаем

- **Человек рядом.** Запрос с `codex_approval_kind: "mcp_tool_call"` открывает обычную карточку разрешения: имя server-а и tool-а, аргументы, причина, если есть. Ответы: Accept, Decline и «Accept for this Session», если `persist` содержит `session`. Ответ «always» не предлагаем: он пишет в config человека.
- **Subagent.** Карточка запроса из thread-а Subagent-а помечена им и живёт по правилам тикета 408: конец хода, Interrupt, закрытие, отзыв самим Codex.
- **Unattended.** Без Auto-approval — отказ с той же записью, что у команды. С Auto-approval — то, что policy уже говорит о MCP tools на Claude Code; если она о них ничего не говорит, отказ. Разрешений policy не расширяем. Правило тикета 373 (запись через Integration на Codex в запуске по расписанию отклоняется сразу) остаётся.
- **Одна карточка на вызов.** `profile_propose` по-прежнему без запроса Codex. Если worfy сам спрашивает о записи через Integration, второй карточки от Codex быть не должно; если они неизбежны, остановись и напиши почему.
- **Другие elicitation.** Форма или URL, которые просит сам MCP server, вне тикета: ответ `decline` вместо ошибки и строка в Session, что server просил ввод, которого worfy не показывает.
- Значения из аргументов в журналы не пишем больше, чем пишется для команд: Masking действует и здесь.

## Готово, когда

- [x] Test-ы на fake app-server: Accept, Decline, Accept for this Session, отзыв запроса, Interrupt, Subagent, unattended Off, Shadow и On, форма от server-а. Красные без исправления.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 -t "MCP|have every shape"` over the 4 changed test files exit 0; the 13 contract tests on the former session.ts exit 1, all red · mac - · 40d8a0fd5009f0ecdce2481e2664ffb527b8a745
  - evidence: test-run pass · after the review: `node scripts/vitest-electron.mjs --repeats 9 -t "MCP|414|of a Codex request"` over 3 test files exit 0; the 11 new or changed tests red on the code before it · mac - · a237f5acf355967997ec316dfa0c15d0c0dcdc9f
- [x] Ответ worfy совпадает со схемой `McpServerElicitationRequestResponse` и с ответом в живой записи.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/codex-items.test.ts` exit 0 · mac - · 40d8a0fd5009f0ecdce2481e2664ffb527b8a745
- [x] Прежние test-ы Codex, permissions и Auto-approval зелёные, mutant-ы красные. `docs/features/vendors.md` и `auto-approval.md` говорят то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` over the 120 test files of Codex, permissions and Auto-approval exit 0; 27 mutants red; `pnpm lint` exit 0, the pages read against the code · mac - · 40d8a0fd5009f0ecdce2481e2664ffb527b8a745
  - evidence: test-run pass · after the review: `node scripts/vitest-electron.mjs` over 122 test files exit 0; 46 mutants red; `pnpm lint` exit 0 · mac - · a237f5acf355967997ec316dfa0c15d0c0dcdc9f
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3420 · - - · 710cf4cf1cbfa3bb5005262c278f0615d8800ac1

## Где в коде

- `src/main/vendors/codex/session.ts` — `asked`, `judged`, `answer`
- `src/main/vendors/codex/approvals.ts` — `approvalAsk`, `decisionOf`
- `src/main/vendors/codex/mcp.ts` — `approval_mode` у `profile_propose`
- `src/main/vendors/codex/protocol/ts/v2/McpServerElicitationRequest*.ts` — схема, не править

## Итог

В presets «Read only» и «Auto» Codex теперь спрашивает о вызове MCP tool обычной карточкой: tool `mcp__<server>__<tool>`, строка «Codex wants to call the tool … of the MCP server …», аргументы, Accept и Decline. «Accept this tool for this Session» есть, когда его предлагает Codex и имя tool-а известно.

**Как устроено.**
- Вопрос Codex — elicitation, и ответ на него своей формы: `{action, content, _meta}`. Accept совпадает с живой записью. «Accept this tool for this Session» — это accept с `_meta: {persist: "session"}`: значение взято из исходников Codex 0.166.0 (`mcp_approval_meta.rs`, `mcp_tool_call.rs`), в живой записи такого ответа нет.
- Ответ «на Session» помнит сам Codex, gate worfy его не запоминает. Поэтому после Restart, когда имя server-а может вести к другому, Codex спросит снова. Ответ действует на tool с любыми аргументами: так считает Codex, и так написано в docs.
- Запрос не называет вызов, а имя tool-а стоит только в тексте вопроса. Вызов ищется среди идущих в том же thread-е по server-у, tool-у и аргументам; два одинаковых — карточка без привязки к строке вызова. Если tool назвать нельзя, ответ на Session не предлагается, а карточка и уведомление называют server.
- «Decline and stop the turn» нет: на `cancel` Codex пропускает только сам вызов, ход идёт дальше.

**Без человека.**
- Off и Shadow отклоняют, как команду. On: policy не знает ни одного MCP tool и на Claude Code откладывает такой вызов для владельца (`unknown-tool`); на Codex теперь так же. Сама policy не менялась и ни одного вызова не разрешает.
- Запуск по расписанию: вызов tool-а Integration, о котором Codex спросил, отклоняется сразу и в On, с правилом `scheduled-write`. О tool-ах, помеченных «только чтение», Codex не спрашивает.
- **Сегодня этот отказ не срабатывает.** Запуск без человека всегда идёт в Full access с `approvalPolicy: never`: Codex выполняет вызов сам и ничего не спрашивает. Так было и до этого тикета. Integration не попадает в такой запуск, только если у неё выключен «Available to Autopilot» (`givenTo` в `src/main/integrations/session-set.ts`). Guard из тикета 373 видит только команды. Нужен ли более строгий запрет, решает владелец: права этот тикет не менял.
- В журнал идёт имя tool-а, без аргументов. Аргумент с именем `command` командой не считается.

**Одна карточка на вызов.** `profile_propose` Codex по-прежнему не спрашивает. О записи через Integration worfy сам не спрашивает нигде, второй карточки нет. `autopilot_start` на «Read only» и «Auto» даёт карточку Codex, а потом своё подтверждение запуска, как в Claude Code при «Ask before tools».

**Форма с полями или страница от самого MCP server-а** отклоняется ответом `decline`, а Session пишет: «The MCP server … asked for input, which worfy does not show here: the request was declined.»

Проверено на fake app-server. Настоящий Codex не запускался, e2e тоже.

### Review

Три reviewer-а, замечаний high и med нет. Одиннадцать мелких исправлены:
- Форма с полями не считается одобрением вызова, даже если MCP server поставил на неё метку Codex.
- Вопрос Codex на карточке показывает скрытые символы. Неназванный вызов в уведомлении читается «A tool of the MCP server …», без аргументов.
- Ответ на Session называется «Accept this tool for this Session»: он действует на tool с любыми аргументами.
- Вызов ищется только в thread-е запроса. Вызов, прерванный Interrupt-ом, забывается с концом своего хода, и следующий такой же находится.
- Test-ы: один ответ на запрос после Interrupt и закрытия, имя tool-а с кавычками, скрытые символы в имени tool-а и server-а. Отклонённый вызов в fixture заканчивается ошибкой, как у Codex.
- Docs и этот «Итог» прямо говорят, когда отказ в запуске по расписанию не действует.
