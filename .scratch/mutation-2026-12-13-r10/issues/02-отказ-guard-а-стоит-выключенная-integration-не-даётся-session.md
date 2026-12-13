# 02 — Отказ guard-а стоит; выключенная Integration Session не даётся

Type: task
Status: done 2026-12-13T08:51Z
PR: #3027
Branch: mutation-2026-12-13-r10/02
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — HIGH», находка S12-H1; раздел «Выжившие — MED», находка S12-M2

Кто: агент. Глубина review — `medium`.

## Что происходит

На коммите `2f3568507` `sessionOptions` (`src/main/vendors/claude/options.ts:931`) собирает настройки Session Claude
Code. Две его части никакой test не держит.

1. Guard — проверка вызова инструмента в PreToolUse hook (до запуска инструмента). У Session их может быть несколько,
   и `eachGuard` (`:659`) зовёт их по очереди: первый отказ стоит, дальше не спрашивают —
   `if (!decision.allow) return decision` (`:665`). Порядок задан на `:963`–`:968`: memory guard первым (`:964`,
   отказывает в записи в Claude memory, пока у Session нет человека), push guard Session по расписанию последним
   (`:967`).

   Выживший mutant S12-H1: строка `:665` убрана, и решает ответ последнего guard-а. Запуск по расписанию идёт без
   человека: его запись в Claude memory memory guard отказывает, push guard потом разрешает (это не `git push`), и
   запись проходит. Test-ы видят один guard за раз (Product Session, `test/unit/agent-options.test.ts:602`; guard,
   который бросает, `:830`); двух guard-ов с отказом у первого нет нигде.

2. Integration — MCP server, который worfy даёт Session как SDK server. Человек может выключить его для одной Session
   (`mcpOff`, `off` на `:979`). Цикл `:1018` пропускает выключенные: `if (!off.includes(integration.name)) servers[…] = …`
   (`:1019`). Policy tier (список разрешённых MCP server-ов Profile-а) SDK server не режет — так и сказано в
   комментарии `:1016`, поэтому эта проверка — единственная.

   Выживший mutant S12-M2: `!off.includes(integration.name)` убрано. Test-ы `mcpOff` в этом файле (`:178`, `:407`)
   проверяют server-ы Profile-а и Harness plugin-а, не Integration-ы. С mutant-ом выключенная Integration (например,
   Slack) всё равно доступна агенту.

## Что делаем

Добавить test-ы в `test/unit/agent-options.test.ts` (хелпер `input`, `:43`; вызов PreToolUse hook — как в блоке
«sessionOptions of a Product Session», `:602`–`:612`).

1. S12-H1: `sessionOptions(input({ memoryGuard: { folders: ['/m'], home: null, attended: () => false }, pushGuard: async () => ({ allow: true }) }))`;
   первый PreToolUse hook на `{ hook_event_name: 'PreToolUse', tool_name: 'Write', tool_input: { file_path: '/m/x.md', content: '' }, cwd: '/w', tool_use_id: 't' }`
   → `hookSpecificOutput.permissionDecision` равно `'deny'` (с mutant-ом ответ `{}`: запись разрешена). Push guard в
   test-е считает свои вызовы: после отказа memory guard-а он не вызывался.
2. S12-M2: `sessionOptions(input({ integrations: [{ name: 'slack', server }], mcpOff: ['slack'] }))` →
   `options.mcpServers?.slack` равно `undefined`; тот же вызов без `mcpOff` даёт `slack` (контроль, что server
   вообще доходит). `server` — stub SDK server-а, как `canvasServer` (`:118`).

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Test S12-H1 в `test/unit/agent-options.test.ts`: с mutant-ом «строка `if (!decision.allow) return decision`
      удалена» (`src/main/vendors/claude/options.ts:665`) красный, без mutant-а — зелёный. Исполнитель ставит mutant
      в своём worktree, запускает test (`node scripts/vitest-electron.mjs test/unit/agent-options.test.ts`), снимает
      mutant (`git checkout -- src/main/vendors/claude/options.ts`) и записывает оба exit code как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/agent-options.test.ts` exit 1 with mutant S12-H1 (options.ts:665 removed), exit 0 without it · mac - · e3724ef2769ecb04409c1243d963651e0002c150
- [ ] Test S12-M2 там же: с mutant-ом «`if (!off.includes(integration.name)) servers[…]` → `servers[…]` без условия»
      (`options.ts:1019`) красный, без mutant-а — зелёный; оба exit code записаны так же.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/agent-options.test.ts` exit 1 with mutant S12-M2 (options.ts:1019 condition removed), exit 0 without it · mac - · e3724ef2769ecb04409c1243d963651e0002c150
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/agent-options.test.ts` exit 0, 95 passed; git diff touches no existing test · mac - · e3724ef2769ecb04409c1243d963651e0002c150
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/unit/agent-options.test.ts` — критерии 1 и 2 (extend: новый блок; `input`, `:43`; вызов hook-а как в `:605`–`:610`)

## Где в коде

- `src/main/vendors/claude/options.ts` — `eachGuard` (`:659`, отказ на `:665`), порядок guard-ов (`:963`–`:968`), `off` (`:979`), Integration-ы (`:1018`–`:1019`).
- `src/main/agent/memory-guard.ts` — `memoryToolDecision` (`:69`): отказ в записи в папку memory без человека.
- `test/unit/agent-options.test.ts` — `input` (`:43`), `canvasServer` (`:118`), блок Product Session (`:602`).

## Итог

- Новый блок «the guards and Integrations of a Session» в `test/unit/agent-options.test.ts:913`, два test-а.
- S12-H1 (`:914`): Session с memory guard-ом без человека (папка `/m`) и push guard-ом, который всё разрешает и считает
  свои вызовы. PreToolUse hook на `Write /m/x.md` отвечает `deny`, push guard не вызван ни разу.
- S12-M2 (`:927`): Integration `slack` с `mcpOff: ['slack']` не попадает в `mcpServers`; без `mcpOff` попадает.
- Код верен и сейчас: оба test-а без mutant-а зелёные (exit 0, 95 test-ов файла), код не менялся.
- Mutant «строка `if (!decision.allow) return decision` удалена» (`src/main/vendors/claude/options.ts:665`) — exit 1,
  красный только test S12-H1.
- Mutant «`if (!off.includes(integration.name))` убрано» (`options.ts:1019`) — exit 1, красный только test S12-M2.
- Существующие test-ы не менялись; `pnpm typecheck` и `pnpm lint` — exit 0.
