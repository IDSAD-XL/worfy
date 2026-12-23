# 334 — Имя Integration-а совпало с сервером самого Claude Code: разрешение ведёт к другому аккаунту

Type: task
Status: done 2026-12-23T17:42Z
PR: #3334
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/integrations-claude-session.test.ts test/contract/integrations-store.test.ts test/unit/integration-server-name.test.ts test/unit/claude-project-mcp.test.ts --repeats 9` exit 0 · mac - · 20aaabbba2aab9c41b01833f1f9d71fe783f58df
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/integrations-claude-session.test.ts test/contract/integrations-store.test.ts test/unit/integration-server-name.test.ts test/unit/claude-project-mcp.test.ts --repeats 9` exit 0 after the review · mac - · c31899be09040c65f582d28861ae8c97d12e6c24
- [ ] Без совпадения «Always allow» переживает Restart, как раньше.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/integrations-claude-session.test.ts test/contract/integrations-store.test.ts test/unit/integration-server-name.test.ts test/unit/claude-project-mcp.test.ts --repeats 9` exit 0 · mac - · 20aaabbba2aab9c41b01833f1f9d71fe783f58df
- [ ] `docs/features/integrations.md`, раздел Names, говорит то, что стало. Mutant-ы красные.
  - evidence: test-run pass · `python3 mutants.py` 17 mutants, each run of the tests exit 1 · mac - · 20aaabbba2aab9c41b01833f1f9d71fe783f58df
  - evidence: test-run pass · `pnpm lint` exit 0 · mac - · 20aaabbba2aab9c41b01833f1f9d71fe783f58df
  - evidence: test-run pass · `python3 mutants3.py` 3 more mutants, each run of the tests exit 1 · mac - · c31899be09040c65f582d28861ae8c97d12e6c24
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3328 · - - · 29732502514afa727cc7a442324ee8999b540c86

## Где в коде

- `src/main/integrations/proxy.ts` — `integrationServerNames`, `sessionIntegrationNames`
- `src/main/vendors/claude/session.ts` — запуск inventory, «Always allow» после Restart
- `src/main/integrations/server-name.ts`

## Итог

Имя, которое занял сервер самого Claude Code, Integration не получает уже в первой Session. Если имя всё же перешло к другому серверу,
«Always allow» за ним не идёт.

- **Имена известны до старта.** Каждый старт Claude Session читает имена серверов из файлов Claude Code: `mcpServers` человека и записи
  Project-а в `.claude.json`, и каждый `.mcp.json` от папки Session вверх (`configuredServerNames`, `src/main/vendors/claude/project-mcp.ts`).
  К ним добавляются имена последнего ответа inventory. Сохранять ответ inventory на Machine, как предлагал ticket, не стали: он не помогает
  самой первой Session и не знает о сервере, добавленном только что, а файлы дают и то, и другое. Имена plugin-ов и connector-ов claude.ai в
  файлах не ищутся: в них есть `:` или пробел, с именем Integration-а они не совпадают. Сервер, выключенный через `/mcp`, имя тоже держит.
  Старт ждёт все файлы вместе не дольше двух секунд: что не ответило, имён не добавляет. Открывается только обычный файл, pipe под именем
  `.mcp.json` не читается. BOM в начале файла (PowerShell 5) не мешает.
- **«Always allow» помнит, чей был сервер.** `PermissionGate` хранит вместе с ответом id Integration-а или «сервер Claude Code» (`server`
  запроса). Имя ведёт к другому серверу — первый вызов, который прошёл бы молча, спрашивается, всё разрешённое под этим именем забыто, в чате
  одна строка: `worfy asks again about the tools of linear: that name now leads to a server of Claude Code…`. То же в обратную сторону: сервер
  убрали из Claude Code, и Integration получил своё имя назад.
- **Строка приходит с первым таким вызовом, а не сразу после Restart**: если имя больше не вызывают, говорить не о чем.
- **Прежний список, «Jira» и «Jira 2».** Список не говорит, в каких Project-ах у Claude Code был свой `jira`, поэтому `namesInOrder` считает, что
  он мог быть всегда. «Jira 2» рядом с одной «Jira» получает имя с частью id, «Jira» остаётся `jira`. Цена: правило `mcp__jira-2__*` в
  settings.json человека надо переписать один раз, даже если своего `jira` у Claude Code не было. Она шире одной «Jira 2»: из «Jira», «Jira 2» и
  «Jira 3» slug сохраняет только первая, а «Sentry 2», добавленная позже к одной «Sentry» такого списка, тоже получит часть id.

**Остаётся.**

- Правило `mcp__linear__*` в settings.json человека применяет сам Claude Code к тому серверу, который носит имя сейчас. worfy его не меняет.
- Список, который уже прочитала сборка с 329, имена сохранил: «Jira 2» в нём остаётся `jira-2`.
- У Claude Code было сразу `jira` и `jira-2`: тогда «Jira» была `jira-3`, а «Jira 3» без «Jira 2» в списке это имя сохраняет. Предел назван в docs.
- Два сервера самого Claude Code под одним именем (в `.claude.json` и позже в `.mcp.json`) для worfy один: «Always allow» после Restart
  переходит ко второму. Предел назван в docs.
- Turn off for this Session хранит имя: Integration, выключенный как `linear`, после смены имени вернётся включённым под новым. Вызовы его
  tool-ов спросят разрешение. Так было и раньше, здесь не менялось.
- Кто отвечает на имя, если сервер добавили в Claude Code посреди Session, а Integration с этим именем в ней уже есть, на настоящем Claude Code
  не проверено; как и раньше, считается, что Integration.

Кроме файлов из «Где в коде» изменены `src/main/agent/permissions.ts`, `src/main/vendors/session.ts`, `src/main/vendors/claude/mcp.ts`,
`query.ts` и `project-mcp.ts`: ответы хранит gate, а имена читает старт Session. 20 mutant-ов, все красные. gate fast не запускался: полный run
делает CI. Настоящие сервисы и Claude Code не запускались.
