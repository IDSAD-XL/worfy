# 04 — Строка статуса работающего Subagent-а: Subagent Node, Subagents rail, строка Subagent-а в transcript

Type: task
Status: done 2026-12-04T21:05Z
PR: #2616
Branch: worfy-agent-activity/04
Blocked by: 01, 02
Source: [spec.md](../spec.md), «Ticket-ы», 4; «Решение», пункт 2; «Решено советником» («Источник шагов», «Codex»,
«Linked machine»); «Решения по реализации» («Строка Subagent-а на Canvas»); «Решения по test-ам», Seam 3; истории 4,
5, 10, 12, 21; «Риски» (Codex, Linked machine); «Волны», Wave 2

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Subagent Node показывает задачу, статус и таймер (`src/renderer/canvas/nodes/SubagentNode.tsx`). Subagents rail и
  строка Subagent-а в transcript показывают спиннер `running`.
- Источник шагов каждого вида Subagent-а выбрал spike, Ticket 01 («Итог» Ticket-а 01). У Claude Code —
  `tool_use` и `tool_result` с `parentToolUseId` в потоке Session, и для foreground, и для background. У Codex —
  notification-ы app-server-а той же Session с `threadId` Subagent-а; thread находится по
  `subAgentActivity.agentThreadId`, и `items.follow` должен отдавать эти item-ы наружу. Для Session вне worfy —
  статус, как сейчас.
- Задача `task_type: local_bash` (вызов Bash Subagent-а длиной от ~3 с) сейчас становится событием `subagent`
  (`src/shared/vendors/claude/events.ts:267-284`). Дерево Subagent-ов её отбрасывает: у неё нет вызова Agent, файла и
  `subagentType` (`src/shared/transcript/subagents.ts:712-718`), так что Subagent Node и Subagents rail её не
  показывают. Лишняя строка есть только в transcript Session view (`src/renderer/session/fold.ts:223-234`, Ticket 05).
  Строка статуса Subagent-а её не считает.
- Linked machine получает Subagent-ов одним ответом, и он должен помещаться в одно сообщение Link
  (`docs/features/sessions.md`, раздел «On a Linked machine»).

## Что строить

1. Строка статуса работающего Subagent-а из модуля Ticket-а 02, по источнику из «Итог» Ticket-а 01:
   - на Subagent Node;
   - в Subagents rail;
   - на строке Subagent-а в transcript Session view.
2. Когда Subagent закончил, строки нет, и всё выглядит как сейчас.
3. **Linked machine:** строки статуса Subagent-ов идут в том же ответе про Subagent-ы. Строка короткая и обрезается,
   ответ помещается в одно сообщение Link.

## Где в коде

- `src/renderer/canvas/nodes/SubagentNode.tsx` — Subagent Node
- `src/renderer/canvas/sources/subagents.ts` и `src/renderer/claude-home/subagents.ts` — Subagent-ы на Canvas
- `src/renderer/session/rail/SubagentsRail.tsx` — Subagents rail
- `src/renderer/session/fold.ts` и `src/renderer/session/Transcript.tsx` — строка Subagent-а в transcript
- `src/main/vendors/codex/subagents.ts` — Subagent-ы Codex
- `src/main/vendors/codex/session.ts` (`notified`) и `src/main/vendors/codex/items.ts` (`items.follow`) — item-ы thread-а Subagent-а Codex
- `src/shared/vendors/claude/events.ts` — разбор `task_progress` (`last_tool_name`, `usage`)
- `src/main/ipc/linked.ts` и `src/shared/ipc/claude-home.ts` — ответ про Subagent-ов для Linked machine
- `test/unit/subagent-nodes.test.tsx`, `test/unit/subagent-trees.test.tsx` — component test-ы Subagent-ов

## Готово, когда

- [ ] Component test-ы: строка статуса работающего Subagent-а на Subagent Node, в Subagents rail и на строке в
      transcript; у закончившего Subagent-а строки нет.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/subagent-nodes.test.tsx` exit 0 (describe «the status line of a working Subagent»: Node, rail, transcript row; none once ended) · mac - · 824dde6eb76817c80d6824682fe115e727f49665
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/subagent-nodes.test.tsx test/unit/codex-items.test.ts` exit 0 (review r1: a done Codex Subagent has no rail line) · mac - · 41f638de0979ce7e31171d2a5ae807b3305d4dc2
  - evidence: review pass · PR #2616 · - - · 7a98141d4d2a26ead5db094a26e1fe43b09eee8b
- [ ] Источник строки для foreground и background Subagent-а Claude Code и для Subagent-а Codex — тот, что выбрал
      Ticket 01; test на каждый источник.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/subagent-nodes.test.tsx test/unit/codex-items.test.ts test/contract/codex-session.test.ts` exit 0 (Claude Code foreground, background, Codex thread items) · mac - · 824dde6eb76817c80d6824682fe115e727f49665
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/subagent-nodes.test.tsx test/unit/codex-items.test.ts test/contract/codex-session.test.ts` exit 0 (review r1: Codex history row by thread, mcpToolCall step) · mac - · 41f638de0979ce7e31171d2a5ae807b3305d4dc2
  - evidence: review pass · PR #2616 · - - · 7a98141d4d2a26ead5db094a26e1fe43b09eee8b
- [ ] Test: ответ про Subagent-ов для Linked machine со строками статуса помещается в одно сообщение Link; длинная
      строка обрезается.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/subagent-nodes.test.tsx test/contract/claude-home-subagents-link.test.ts` exit 0 (lines from agent.event on a Linked machine, cut to 48; the answer unchanged, see Итог) · mac - · 824dde6eb76817c80d6824682fe115e727f49665
  - evidence: review pass · PR #2616 · - - · 7a98141d4d2a26ead5db094a26e1fe43b09eee8b
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47409737837/job/145323333852 · ci - · 7a98141d4d2a26ead5db094a26e1fe43b09eee8b

## Итог

Работающий Subagent Session-а, которую держит worfy, показывает строку статуса: что он делает сейчас и сколько идёт
шаг — `Reading notes.md · 12 s`, потом `· 6 min`. Строку даёт модуль Ticket-а 02 (`agent-status.ts`), время — общий
таймер окна. Строка стоит в трёх местах:

- **Subagent Node** — последняя строка Node-а, вместо того, что Subagent-у поручили (`SubagentNode.tsx`); метка
  `quiet N min` остаётся перед ней;
- **Subagents rail** — своя строка под именем, как у метки `quiet` (`SubagentsRail.tsx`);
- **строка Subagent-а в transcript** — на месте `running`, и у вызова Agent, и у отдельной строки `subagent`
  (`Transcript.tsx`).

Общий компонент — `src/renderer/session/SubagentStatusLine.tsx` (нового файла в «Где в коде» не было: один
компонент на три места). Строки Session-а считает `subagentLinesOf` в `src/renderer/claude-home/subagents.ts`: у
каждой Session свой `statusTracker`, он берёт только новые события. Строка, которая не изменилась, остаётся тем же
объектом, поэтому Node перерисовывается только от своей строки. Строка видна, пока дерево говорит `running`. Subagent
кончился — строки нет, Node, rail и transcript выглядят как до Ticket-а.

Источник — как решил spike, Ticket 01:

- **Claude Code**, foreground и background: `tool_use` и `tool_result` с `parentToolUseId` = id вызова Agent. Строку
  находят по `toolUseId` дерева. Background Subagent переживает ответ вызова и конец хода, как уже умеет модуль Ticket-а
  02.
- **Codex**: `CodexItems.follow` теперь отдаёт `commandExecution`, `fileChange` и `mcpToolCall` thread-а Subagent-а
  как `tool_use` и `tool_result` с `parentToolUseId` = id thread-а; `CodexSession.notified` шлёт их дальше. Строку
  находят по `agentId` дерева — это id thread-а. Остальное из thread-а Subagent-а (текст, ход) по-прежнему не выходит.
  Contract test `codex-session.test.ts` проверял, что ничего из thread-а Subagent-а не выходит; теперь он проверяет,
  что выходят только шаги Subagent-а и только под его thread-ом.
- **Session вне worfy** (терминал, Claude desktop): событий нет — строки нет, как раньше.

Задача `local_bash` строки не получает: её `toolUseId` — вызов Bash внутри Subagent-а, а не thread шагов. Её
отдельная строка в transcript остаётся до Ticket-а 05.

Test-ы. `test/unit/subagent-nodes.test.tsx`, блок «the status line of a working Subagent»: Node foreground-Subagent-а
(строка, время идёт, «Thinking…» после ответа, после конца строки нет), background (после ответа вызова и `result`
хода; команда обрезана до 48 знаков), Codex (по `agentId`; после конца по дереву строки нет), Session вне worfy,
rail (строка из событий без файлов — как на Linked machine), две строки transcript-а (у вызова Agent и у строки
`subagent`; у `local_bash` и у transcript-а из файла строки нет). `test/unit/codex-items.test.ts` — шаги thread-а
Subagent-а из `follow` и запись живого Codex `subagent.jsonl`. До правки красные: 6 из 7 новых в `subagent-nodes`
(седьмой, Session вне worfy, держит прежний вид и зелёный), 2 в `codex-items`, 1 в `codex-session`. Test записи
`subagent.jsonl` потом переписан: `tsconfig.test.node.json` не пускает в test main-а модуль renderer-а, и строку по
этим шагам рисует test Codex Node-а; переписанный вариант против старого кода не гонялся. Семь mutant-ов своего кода, каждый роняет test: строка без
проверки `running`; строки и у transcript-а из файла; ключ только `toolUseId` (без `agentId` Codex); в rail нет
переноса строки; `collabAgentToolCall` — шаг Subagent-а; `tool_result` Codex без thread-а; таймер не начинается
заново с новым шагом.

Review r1 (`REJECTED`, одна находка medium): в rail mutant без проверки `running` (`SubagentsRail.tsx:151`) выживал.
Test был только для Claude Code, где строку снимает и событие `subagent finished`, а у Codex в live такого события нет.
Добавлен test rail-а: Subagent-ы Codex `done` и `running` в дереве, у обоих live-шаг thread-а; строка только у
`running`. По находкам low: test строки `subagent` из истории Codex (поиск по `run.taskId`, id thread-а); test шага
`mcpToolCall` Subagent-а Codex; `subagentLinesOf` отпускает tracker Session-а, чьё последнее событие — `state:
closed`, а после resume заводит новый (test). Четыре mutant-а, каждый роняет свой test: в rail нет проверки
`running`; нет поиска по `run.taskId`; `mcpToolCall` не шаг; закрытая Session держит tracker. Отклонения (Linked
machine, счётчики `task_progress`) Orchestrator принял.

Решено по ходу, где Ticket молчит или где он расходится с кодом:

- **Linked machine.** Строк в ответе `claudeHome.subagents` нет, и ответ не менялся. Linked machine получает события
  Session-а по `agent.event`, как окно этой машины (`project`-клиент link-а, `src/main/link/ipc-adapter.ts`), и рисует
  те же строки сама. Чтобы класть строки в ответ, main должен был бы вести свой разбор событий каждой Session:
  `agent-status.ts` живёт в renderer, а main событий не хранит. Цена этого пути: Linked machine, подключившаяся
  посреди шага, видит строку со следующего шага. Test пункта 3 — rail из одних событий при ответе без файлов и обрезка
  до 48 знаков; `claude-home-subagents-link.test.ts` (ответ помещается в сообщение Link) зелёный без изменений.
  `src/main/ipc/linked.ts` и `src/shared/ipc/claude-home.ts` не тронуты.
- **Счётчики `task_progress`** (`last_tool_name`, `usage`) не разбираются: строка целиком строится из `tool_use` и
  `tool_result` с `parentToolUseId`. `task_activity` не уходит в окно, и отдельное событие на каждый шаг удвоило бы
  события Subagent-ов в окне из 5000. `src/shared/vendors/claude/events.ts` не тронут.
- **Шаги Codex** — только `commandExecution`, `fileChange`, `mcpToolCall`, как в «Итог» Ticket-а 01;
  `collabAgentToolCall` Subagent-а (о его собственных Subagent-ах) шагом не считается.
- **Конец строки Codex.** Отдельного события «Subagent Codex кончил» в live нет; строку снимает статус дерева, которое
  main перечитывает раз в 5 с, пока Subagent работает. Если ход родителя кончился, а Subagent Codex ещё работает,
  строка пропадает до его следующего шага.
- **В transcript** строка Subagent-а Codex есть только у строк `subagent` из истории; у live-вызова
  `collabAgentToolCall` строки нет — к нему не привязан thread Subagent-а при старте.
- **Feature pages:** `docs/features/sessions.md` (раздел Subagent: «Status line», Linked machine, How it works,
  Implementation) и `docs/features/vendors.md` (события Codex). Русский перевод не правился (ADR-0088).

Не проверено: `pnpm test` целиком и `ci-ok` (пункт 4) — по брифу полный набор гонит CI; gate fast не запускался
(Mac занят eval-ом). Как строка выглядит в приложении, не смотрелось: приложение не запускалось.
