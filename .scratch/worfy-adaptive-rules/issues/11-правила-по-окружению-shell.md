# 11: Правила по окружению — раздел про команды shell с подтверждением только для Claude Code

Type: task
Status: claimed 2026-12-18T13:27Z
Branch: worfy-adaptive-rules/11
Blocked by: 10
Source: [spec.md](../spec.md), «Таблица решений», B1 («особенности shell, unattended и провайдера подключать по
окружению»); «Claude Code и Codex»

Кто: агент. Глубина review — `medium`.

## Что происходит

Номера строк — по main `7d0ffa795`.

- Раздел `## Shell commands without a confirmation` (`harness/hooks/rules/common.md:78` — до конца, 1 804 знака)
  описывает, какие команды Claude Code показывает человеку даже в `bypassPermissions`, и что делать в Session без
  человека (`AskUserQuestion`). Это механизм Claude Code. Codex получает тот же текст через тот же `hooks.json` и
  платит за него на каждом вызове.
- `inject-rules.mjs` уже отличает ввод Codex (`isCodexInput`, `harness/hooks/codex-input.mjs`; так часть
  `compaction` молчит на Codex, `inject-rules.mjs:11-13`).
- После Ticket-а 10 части выбираются по получателю; этот Ticket добавляет выбор по Vendor-у.

## Что делаем

1. **Новая часть `harness/hooks/rules/shell-claude.md`** — раздел `:78` до конца слово в слово.
2. **`inject-rules.mjs common`** добавляет `shell-claude` после `common`, если ввод не от Codex. Ввод Codex — без
   неё. Получатели Ticket-а 10 не меняются: Implementer и Scout на Claude Code её получают (они и запускают shell).
3. `common.md` — одна строка на месте раздела не нужна: Codex-у раздел не о чём, Claude Code получает его целиком.
4. **Contract test** в `rules-hooks.test.sh`: раздел в новой части; ввод Claude Code — есть, ввод Codex — нет;
   прежние темы раздела в `COMMON_TOPICS` (`:747-749`) проверяются в новой части.

## Готово, когда

- [ ] Shell test `rules-hooks.test.sh`: ввод Claude Code (`SessionStart`, `SubagentStart` Implementer-а) — текст
      `shell-claude.md` в выводе.
- [ ] Shell test: ввод Codex — вывода `shell-claude.md` нет, `common` и `writing` по правилам Ticket-а 10 есть.
- [ ] Shell test: каждое предложение раздела с main `7d0ffa795` есть в `shell-claude.md`; в `common.md` его нет;
      проверка «ровно эти разделы» (`:906-912`) обновлена.
- [ ] Mutant: `isCodexInput` всегда `false` — test красный.
- [ ] Contract test `test/contract/codex-parity.test.ts` зелёный.
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `harness/hooks/tests/rules-hooks.test.sh` — критерии 1–4.
- Брифу — `harness/hooks/tests/rules-hooks.test.sh`, `harness/hooks/tests/session-hooks.test.sh`,
  `harness/hooks/tests/hook-cost.test.sh`, `test/contract/codex-parity.test.ts`, `test/contract/harness-hook-stdin.test.ts`.

## Где в коде

- `harness/hooks/rules/common.md` — раздел `## Shell commands without a confirmation` (`:78`)
- `harness/hooks/rules/shell-claude.md` (новый)
- `harness/hooks/inject-rules.mjs` — выбор части по Vendor-у
- `harness/hooks/tests/rules-hooks.test.sh`
