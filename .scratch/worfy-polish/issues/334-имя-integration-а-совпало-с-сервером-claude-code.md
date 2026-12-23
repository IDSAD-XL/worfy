# 334 — Имя Integration-а совпало с сервером самого Claude Code: разрешение ведёт к другому аккаунту

Type: task
Status: claimed 2026-12-23T16:23Z
Branch: worfy-polish/334
Blocked by: 329
Source: review PR #3322 (тикеты 329–331), 2026-12-23; воспроизведено probe-ом reviewer-а на stub-ах

Кто: агент. Глубина review — `medium`: разрешения на вызов tool-ов.

## Что происходит

worfy не даёт Integration-у имя, которое занял сервер самого Claude Code (`src/main/integrations/proxy.ts`,
`integrationServerNames`). Имена этих серверов она узнаёт из MCP inventory, а тот запускается после старта первой Session Project-а
(`src/main/vendors/claude/session.ts`). Поэтому в первой Session после запуска worfy Integration А получает имя `jira`, хотя у
Claude Code есть свой сервер `jira`. Человек нажимает «Always allow», потом Restart. Теперь имя известно: А зовётся `jira-<часть id>`,
а `mcp__jira__…` ведёт к серверу Claude Code, и вызов проходит без вопроса. Это другой аккаунт.

## Что делаем

- Сначала test на stub-ах: А под именем `jira`, «Always allow», Restart, вызов `mcp__jira__create_issue` спрашивает разрешение.
- Session, у которой после Restart имя ведёт к другому серверу, забывает «Always allow» для этого имени. Человек видит одну строку,
  почему worfy спрашивает снова.
- Правила в settings.json человека worfy не меняет. Проверить, можно ли узнать имена серверов до первой Session (последний ответ
  inventory, сохранённый на Machine): тогда имя не меняется вовсе. Если это дёшево, сделать так, а забывание оставить на случай, когда
  сервер добавлен позже.

- Имена прежнего списка (`namesInOrder`, `src/main/integrations/server-name.ts`): у Claude Code свой `jira`, в списке «Jira» и «Jira 2».
  Раньше `jira-2` могла получить «Jira», теперь это всегда «Jira 2», и правило `mcp__jira-2__*` ведёт к другому аккаунту. Сервер Claude
  Code в счёт прежних имён не входит. Решить: учитывать известные имена inventory или назвать предел в docs.

## Готово, когда

- [ ] Test-ы: совпадение известно до старта; узнано после старта; сервер Claude Code добавлен позже. Во всех трёх чужой аккаунт без вопроса не вызывается.
- [ ] Без совпадения «Always allow» переживает Restart, как раньше.
- [ ] `docs/features/integrations.md`, раздел Names, говорит то, что стало. Mutant-ы красные.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/integrations/proxy.ts` — `integrationServerNames`, `sessionIntegrationNames`
- `src/main/vendors/claude/session.ts` — запуск inventory, «Always allow» после Restart
- `src/main/integrations/server-name.ts`
