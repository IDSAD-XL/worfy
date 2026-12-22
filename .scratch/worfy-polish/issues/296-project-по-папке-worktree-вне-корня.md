# 296 — Project по папке: worktree вне корня находит свой Project везде

Type: task
Status: done 2026-12-22T18:20Z
PR: #3288
Branch: worfy-polish/296
Blocked by: 292
Source: review PR #3273 (worfy-polish/292), соседние места, 2026-12-22

Кто: агент. Глубина review — `medium`.

## Что происходит

После 292 Masking и Habits узнают Project и у git worktree, который лежит вне папки Project-а. Остальные места ищут
Project только по пути (`projectForCwd`), и Session в таком worktree для них без Project-а:

- `src/main/ipc/agent.ts:122`, `:167`;
- `src/main/agent/project-limits.ts:98`, `src/main/projects/accounts.ts:177`, `src/main/ipc/project-accounts.ts:35` —
  Limits и account Project-а;
- `src/main/agent/app-registry.ts:83`, `:90`, `:108`;
- `src/main/vendors/claude/query.ts:151`, `:303`;
- `src/main/vendors/codex/session.ts:1159`, `src/main/vendors/codex/mcp.ts:579`.

MCP-серверы canvas, mind map и browser уже спрашивают корень репозитория сами.

## Что делаем

Одна функция «Project этой папки» (из 292) вместо поиска по пути. Для каждого места решить, нужно ли ему это, и
записать в Итог те, что остались с поиском по пути, с причиной. Поиск не запускает git на каждый вызов.

Заодно: память о папке удалённого worktree, на месте которой потом сделали другой репозиторий, не отдаёт прежний Project.

## Готово, когда

- [ ] Test: Session в worktree вне корня берёт account и Limits своего Project-а.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/project-of-folder-places.test.ts --repeats 9` exit 0 · mac - · 0f67ef95ae29c302eeb6eafb7355ee7eb949be7e
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/project-of-folder-places.test.ts --repeats 9` exit 0 · mac - · 2c3124b5a9123887a397ca069348839dfe929066
- [ ] Test: на каждое изменённое место; mutant «поиск только по пути» красный.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/project-of-folder-places.test.ts test/contract/asks-hub.test.ts --repeats 9` exit 0 · mac - · 0f67ef95ae29c302eeb6eafb7355ee7eb949be7e
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/project-of-folder-places.test.ts test/contract/asks-hub.test.ts --repeats 9` exit 0 · mac - · 2c3124b5a9123887a397ca069348839dfe929066
- [ ] Test: папка удалённого worktree стала другим репозиторием — Project не прежний.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/project-of-folder.test.ts test/contract/asks-hub.test.ts --repeats 9` exit 0 · mac - · 0f67ef95ae29c302eeb6eafb7355ee7eb949be7e
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/project-of-folder.test.ts test/contract/asks-hub.test.ts --repeats 9` exit 0 · mac - · 2c3124b5a9123887a397ca069348839dfe929066
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3285 · - - · 6f641a6302467c37ce480a3a64835fe504ecc08d

## Где в коде

- `src/main/mcp/canvas-server.ts` — `projectForCwd`
- места из списка выше

## Итог

- Поиск Project-а по папке живёт в одном файле, `src/main/projects/project-of-folder.ts`: `projectOfFolder` (путь, потом
  git-файлы worktree, потом память об удалённом worktree) и `projectForCwd` (только путь; переехала из
  `src/main/mcp/canvas-server.ts`). Память одна на всё приложение, git не запускается. `projectOfFolder` читает диск
  дальше пути, только если папка не лежит ни в одном Project-е.
- Перешли на `projectOfFolder`:
  - Limits Session-а и plan Claude-аккаунта (`appClaudeAccountOfCwd`);
  - смена account-а Project-а: какие Session-ы она называет и останавливает, и как их зовёт;
  - папка вложений, Autopilot-команда из chat-а, очередь записей Allow для MCP-серверов (`allowQueueKey`; Ticket её не
    называл);
  - Integrations у Claude и у Codex, строка GitHub access в Health check, список «Product Session may also write here»;
  - `projectOfPath` (`src/main/assistant/core/sources.ts`; Ticket его не называл): items и правила Assistant-а и «Needs
    you». До этого вопрос Session-а из такого worktree в «Needs you» не попадал.
- Память об удалённом worktree кончается, когда в его папке появился другой репозиторий: свой `.git` или worktree чужого
  репозитория. Папка, созданная заново без git, Project сохраняет: в неё пишет ещё живая Session, и Masking не должен
  выключиться. Ссылку, которая теперь ведёт в другую папку, память тоже забывает. «Needs you»
  держит свой кеш по папке, перечитывает его на каждом `init` Session-а и говорит о смене прежнему и новому Project-у.
- Остались с поиском по пути:
  - MCP-серверы canvas, browser и mind map: сами спрашивают у git корень репозитория. Замена меняет поведение: worktree
    submodule-а у них без Project-а, а удалённый worktree нашёлся бы по памяти;
  - `projectOfFolder` в `src/main/github/github-health.ts`: получает корень репозитория Project-а, а не папку Session-а;
  - `src/main/link/caller.ts` (`localProjectOf`, `realInsideProjects`): граница доступа Linked machine, судит каждый путь
    вызова, а не только папку Session-а; менять её надо отдельно;
  - `src/main/projects/remove.ts` (`closeInside`): «Remove project» закрывает Session-ы по папке. Session в worktree вне
    корня остаётся открытой, уже без Project-а. Это закрытие чужой работы, решение не для этого Ticket-а.
- После рестарта worfy памяти нет. Session, чья папка осталась или создана заново без git, продолжить можно, но уже без
  Project-а и без Masking: Resume не менялся, на это отдельный Ticket.
- Session в submodule-е внутри worktree вне корня Project-а по-прежнему не получает.

gate fast не запускался: полный run делает CI. Собранное приложение локально не открывалось.
