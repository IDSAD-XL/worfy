# 329 — Имя сервера Integration в одном разговоре всегда ведёт в один аккаунт

Type: task
Status: claimed 2026-12-23T05:51Z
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
- [ ] Test: «Always allow», данный tool-у А, не действует на Б ни после выключения, ни после удаления А и нового Integration-а с той же меткой.
- [ ] Test: включённый во время Session Integration с тем же slug-ом виден в chip-е с Restart.
- [ ] Test: старый файл без имён читается, имена не меняются от чтения к чтению; повреждённый файл обрабатывается, как сейчас.
- [ ] `docs/features/integrations.md` («Names») обновлена. Mutant-ы красные.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/integrations/proxy.ts`
- `src/main/integrations/rows.ts`
- `src/main/integrations/store.ts`
- `docs/features/integrations.md`
