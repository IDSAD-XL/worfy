# 329 — Имя сервера Integration в одном разговоре всегда ведёт в один аккаунт

Type: task
Status: done 2026-12-23T12:52Z
PR: #3325
Branch: worfy-polish/329
Blocked by: None — can start immediately
Source: чтение Integrations на main `ffebe36ba` агентом Orchestrator-а, 2026-12-23; два test-а, которые это показывают, красные

Кто: агент. Глубина review — `medium`.

## Что происходит

Имя сервера — slug метки, до 24 латинских символов. «Jira — клиент А» и «Jira — клиент Б» дают один slug, и номер раздаётся по порядку
включённых: `jira` и `jira-2` (`src/main/integrations/proxy.ts`, `integrationServerNames`). Session работает с обоими, человек выключает А
в Project-е, Session делает Restart с тем же разговором — и `mcp__jira__…` теперь клиент Б. Модель помнит это имя как А. «Always allow»
хранится по имени tool-а и переживает Restart (`src/main/agent/permissions.ts`, `remembered`), поэтому запись в Jira клиента Б пройдёт без
вопроса (вывод из кода). Обратный случай: А включили, пока Б уже `jira`, — строки А с Restart нет (`src/main/integrations/rows.ts`,
`joinedIntegrationRows`, отсев по имени).

## Что делаем

- Имя даётся Integration-у один раз на Machine и хранится с ним: slug, если он свободен среди Integration-ов Machine, иначе slug с
  короткой частью id (в пределах `SERVER_NAME_MAX`). Имя удалённого Integration-а другому не достаётся.
- Прежний список без имён получает их при первом чтении в порядке списка; у единственного владельца slug-а имя прежнее.
- Rename метки меняет имя на новое свободное; прежнее тоже никому не достаётся.
- Совпадение с сервером Claude Code и с `worfy-` разрешается тоже частью id, а не номером. Предупреждение в строке остаётся.
- `rows.ts` решает по id, не по имени. Autopilot, вкладка Tools, `Accounts` и Codex Session берут имя из одного места.

## Готово, когда

- [ ] Test: два Integration-а с одним slug-ом, один выключен, Restart — имя второго прежнее; красный до правки.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/integrations-claude-session.test.ts test/contract/integrations-store.test.ts test/unit/integration-server-name.test.ts --repeats 9` exit 0 · mac - · d75be3dce31643c20110809bcf44caec463d89c9
- [ ] Test: «Always allow», данный tool-у А, не действует на Б ни после выключения, ни после удаления А и нового Integration-а с той же меткой.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/integrations-claude-session.test.ts test/contract/integrations-store.test.ts test/unit/integration-server-name.test.ts --repeats 9` exit 0 · mac - · d75be3dce31643c20110809bcf44caec463d89c9
- [ ] Test: включённый во время Session Integration с тем же slug-ом виден в chip-е с Restart.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/integrations-claude-session.test.ts test/contract/integrations-store.test.ts test/unit/integration-server-name.test.ts --repeats 9` exit 0 · mac - · d75be3dce31643c20110809bcf44caec463d89c9
- [ ] Test: старый файл без имён читается, имена не меняются от чтения к чтению; повреждённый файл обрабатывается, как сейчас.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/integrations-claude-session.test.ts test/contract/integrations-store.test.ts test/unit/integration-server-name.test.ts --repeats 9` exit 0 · mac - · d75be3dce31643c20110809bcf44caec463d89c9
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/integrations-claude-session.test.ts test/contract/integrations-store.test.ts test/unit/integration-server-name.test.ts --repeats 9` exit 0 after the rework · mac - · 7ce043d447a1a3d41317c285f498e75aa59b019f
- [ ] `docs/features/integrations.md` («Names») обновлена. Mutant-ы красные.
  - evidence: test-run pass · `python3 mutants.py` 9 mutants, each run of the tests exit 1 · mac - · d75be3dce31643c20110809bcf44caec463d89c9
  - evidence: commit pass · worfy-polish/329: an Integration's server name is given once and is never another's · - - · a037f391d76e073964d3119b9924aa940bab21ec
  - evidence: test-run pass · `python3 mutants.py` 20 mutants after the rework, each run of the tests exit 1 · mac - · 7ce043d447a1a3d41317c285f498e75aa59b019f
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3322 · - - · 77b31097676f45155e7b1579a6c2e445718a1cf5

## Где в коде

- `src/main/integrations/proxy.ts`
- `src/main/integrations/rows.ts`
- `src/main/integrations/store.ts`
- `docs/features/integrations.md`

## Итог

Имя сервера даёт Machine, один раз, и хранит его в `integrations.json` (`serverName`). Что ещё включено в Project-е, на имя не влияет.

- **Правило.** Slug метки, если он свободен среди Integration-ов Machine, иначе slug и первые 6 символов id: `jira-3f9a1c`. То же для
  slug-а под `worfy-`. Правило в `src/main/integrations/server-name.ts`.
- **Имена, которые уже никому не достанутся** — `retiredNames` в том же файле: имя удалённого Integration-а и прежнее имя после Rename.
  Rename с тем же slug-ом имя не меняет.
- **Прежний список** получает имена при первом чтении, и они сразу записываются. Единственный владелец slug-а сохраняет прежнее имя. Общий
  slug не достаётся никому: раньше он шёл по порядку включённых в Project-е, и чьим был `jira`, по списку не узнать. Каждый получает slug с
  частью id, а `jira`, `jira-2` … `jira-N` уходят в `retiredNames`. То же для slug-а под `worfy-`: у него номер был и раньше.
- **«Jira 2» рядом с двумя «Jira»**: её slug мог быть номером одной из них, поэтому она тоже получает часть id. Тогда вторая «Jira» могла
  быть и `jira-3` (занятый номер пропускался), так что уходят на один номер больше: `jira-3` и `jira-2-2`.
- **Цена, принятая Orchestrator-ом**: разрешение, данное общему slug-у, worfy спросит ещё раз.
- **Повреждённый список** откладывается, как раньше. Новый список запоминает, что прежние имена неизвестны (`earlierNamesUnknown`): каждое
  новое имя с частью id, даже если отложенный файл удалили руками.
- **`rows.ts` решает по id.** Session, в которой чужой сервер занял имя, строку включённого позже Integration-а не теряет.

**Что происходит там, где Integration знают по имени, когда имя стало другим:**

- «Always allow» (`src/main/agent/permissions.ts`): ключ — имя tool-а, живёт в памяти Session. Новое имя worfy спросит заново, старый ключ
  ни к кому не подходит.
- Turn off for this Session (`mcpOff`, `src/main/agent/session.ts`): тоже по имени. После Rename и Restart выключенный сервер вернётся
  под новым именем. Файл у 332, здесь не изменён; так было и раньше.
- Autopilot: имена из той же функции (`sessionIntegrationNames`), одинаковые с человеком и без него.
- `Accounts` и «On in» (`session-set.ts`): по id, имени не знают.
- Codex: ключи `mcp_servers.<name>` из той же функции. Подтверждения Codex даёт на команды и файлы, не на MCP tools. Сервер из
  `config.toml` с тем же именем в этой Session заменён, строка chip-а об этом говорит, как и раньше.
- Вкладка Tools и usage показывают имена, которые назвал Claude Code: источник тот же.
- Списки серверов Profile-а (`mcp.allowed`, `src/main/workflow/profile.ts`): Integration-ов в них нет (ADR-0111, п. 10).
- Правила `permissions.allow: mcp__jira-2__*` в settings.json человека: у Integration-ов с общим slug-ом имя один раз
  меняется с `jira` или `jira-2` на имя с частью id, и такое правило надо переписать.

**Остаётся.** Сервер Claude Code с тем же именем — случай, в котором имя может привести в другое место; им займётся ticket 334. Если MCP inventory узнал о сервере Claude Code с именем Integration-а после первого старта, Integration уступает имя с Restart-а,
и прежнее имя ведёт к серверу Claude Code. Имя с частью id берётся только в этих Session и не хранится: иначе оно менялось бы и в других
Project-ах. Старая сборка worfy, записав список, имена сотрёт, и следующая новая даст их снова по правилу прежнего списка. Если
отложенный файл удалили раньше, чем записан новый список, о прежних именах worfy не узнает.

По одной строке изменены `src/main/vendors/claude/mcp.ts` и `src/main/vendors/codex/mcp.ts`: они зовут `joinedIntegrationRows`.

20 mutant-ов, все красные. gate fast не запускался: полный run делает CI. Настоящие сервисы, Claude Code и Codex не запускались.
