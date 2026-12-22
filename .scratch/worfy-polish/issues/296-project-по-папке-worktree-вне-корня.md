# 296 — Project по папке: worktree вне корня находит свой Project везде

Type: task
Status: claimed 2026-12-22T17:09Z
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
- [ ] Test: на каждое изменённое место; mutant «поиск только по пути» красный.
- [ ] Test: папка удалённого worktree стала другим репозиторием — Project не прежний.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/mcp/canvas-server.ts` — `projectForCwd`
- места из списка выше
