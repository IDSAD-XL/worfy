# 05 — Шаги работающего Subagent-а в Session view: строка открывается, шаги идут live, свой короткий список

Type: task
Status: done 2026-12-04T21:05Z
PR: #2624
Branch: worfy-agent-activity/05
Blocked by: 04
Source: [spec.md](../spec.md), «Ticket-ы», 5; «Решение», пункт 3; «Решено советником» («Шаги Subagent-ов не
вытесняют главный поток», «Источник шагов»); «Решения по реализации» («Store Session»); «Решения по test-ам», Seam 3;
истории 6, 7, 8, 21; «Риски» (вытеснение главного потока); «Волны», Wave 3

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Fold рисует только главный поток Session (`src/renderer/session/fold.ts`). Чтобы увидеть шаги Subagent-а, нужно
  открыть его transcript из rail; он перечитывается раз в 2 с.
- Окно держит 5000 событий на Session (`KEEP_EVENTS`, `src/renderer/session/store.ts`), и это общий предел.

## Что строить

1. Строку работающего Subagent-а в transcript можно открыть щелчком и клавишей. Внутри live идут его последние шаги:
   у каждого время и итог (готово или ошибка).
2. Когда Subagent закончил, строка снова закрыта и выглядит как сейчас.
3. **Store Session** держит для каждого Subagent-а свой короткий список последних шагов. Он не делит предел
   `KEEP_EVENTS` с главным потоком: шаги Subagent-ов не вытесняют события главного потока.
4. Источник шагов — тот, что выбрал Ticket 01: `tool_use` и `tool_result` с `parentToolUseId` в потоке Session, для
   foreground и background Subagent-ов; хвост файла — только для Session, которую worfy не держит.
5. Задача `task_type: local_bash` (вызов Bash Subagent-а длиной от ~3 с) — не Subagent. Сейчас разбор делает из неё
   событие `subagent` (`src/shared/vendors/claude/events.ts:267-284`), и `fold.ts` заводит на неё отдельную строку
   Subagent-а (`src/renderer/session/fold.ts:212-234`). Строка и шаги Subagent-а её не считают, и отдельной строки
   Subagent-а она не даёт.

## Где в коде

- `src/renderer/session/store.ts` — store Session, `KEEP_EVENTS`
- `src/renderer/session/fold.ts` — что рисуется в transcript
- `src/renderer/session/Transcript.tsx` — строка Subagent-а в transcript
- `src/renderer/session/agent-tails.ts` — хвост файла transcript-а, для Session, которую worfy не держит
- `src/shared/vendors/claude/events.ts` — разбор `task_started` и `task_progress`
- `src/shared/transcript/subagents.ts` — дерево Subagent-ов, сигнал `started`
- `test/e2e/session-view.spec.ts` — e2e Session view

## Готово, когда

- [ ] Component test: строка работающего Subagent-а открывается щелчком и клавишей; внутри шаги со временем и итогом;
      новый шаг появляется без перезагрузки.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/subagent-steps.test.tsx` exit 0 · mac - · b7d1f927d6b98ffc2eb0ec8332cbb4b04355c8de
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/subagent-steps.test.tsx` exit 0 · mac - · 1867bb2689048502ba3079b0965b69b9c48fc3a5
  - evidence: review pass · PR #2624 · - - · 662e370ab1abbf96e51687ae54a9c0d6c06aa339
- [ ] Component test: после конца Subagent-а строка закрыта и выглядит как до Ticket-а.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/subagent-steps.test.tsx test/unit/subagent-nodes.test.tsx` exit 0 · mac - · b7d1f927d6b98ffc2eb0ec8332cbb4b04355c8de
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/subagent-steps.test.tsx test/unit/subagent-nodes.test.tsx` exit 0 · mac - · 1867bb2689048502ba3079b0965b69b9c48fc3a5
  - evidence: review pass · PR #2624 · - - · 662e370ab1abbf96e51687ae54a9c0d6c06aa339
- [ ] Unit test store: шаги многих Subagent-ов не вытесняют события главного потока из окна в 5000 событий; список
      шагов одного Subagent-а ограничен.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/session-store.test.tsx` exit 0 · mac - · b7d1f927d6b98ffc2eb0ec8332cbb4b04355c8de
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/session-store.test.tsx test/unit/subagent-nodes.test.tsx` exit 0 · mac - · 1867bb2689048502ba3079b0965b69b9c48fc3a5
  - evidence: review pass · PR #2624 · - - · 662e370ab1abbf96e51687ae54a9c0d6c06aa339
- [ ] Unit test: `task_started` и `task_notification` с `task_type: local_bash` не дают строки Subagent-а и не входят
      в его шаги; шаг этого вызова Bash начинается с `tool_use` и кончается `tool_result`.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/subagent-steps.test.tsx` exit 0 · mac - · b7d1f927d6b98ffc2eb0ec8332cbb4b04355c8de
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/subagent-steps.test.tsx` exit 0 · mac - · 1867bb2689048502ba3079b0965b69b9c48fc3a5
  - evidence: review pass · PR #2624 · - - · 662e370ab1abbf96e51687ae54a9c0d6c06aa339
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47420997867/job/145361176659 · ci - · 662e370ab1abbf96e51687ae54a9c0d6c06aa339

## Итог

Строку работающего Subagent-а в transcript live Session теперь можно открыть щелчком, Enter или Space (это обычный
`<button>`). Внутри идут его последние шаги, до 10: время начала вызова с секундами (`10:00:03`), текст шага теми же
словами, что строка статуса (`stepText` модуля Ticket-а 02), и итог — спиннер, галочка или крестик, у каждого своё
`aria-label` (`running`, `done`, `error`). Без шагов строка пишет «No steps yet». Новый шаг появляется сразу, из store.
Когда Subagent кончился, строка закрыта и открывается как раньше. Transcript из файла (Session вне worfy) шагов не
открывает и выглядит как раньше.

**Store Session** (`src/renderer/session/store.ts`). Событие с `parentToolUseId` (вызов, ответ, текст, delta
Subagent-а) в главный список больше не идёт. У каждого Subagent-а свой список `steps[id]` — последние
`KEEP_SUBAGENT_EVENTS` = 100 событий. Ключ — id из `parentToolUseId`: вызов Agent у Claude Code, thread у Codex. Список
уходит по `task_notification` его задачи, когда дерево Subagent-ов говорит, что он кончился (`dropSubagentSteps` из
`useSubagentTrees`: live Session Codex не шлёт события о конце Subagent-а), и весь — при `state: closed` или `error`.
Списков не больше `KEEP_SUBAGENT_LISTS` = 20: первым уходит Subagent, который шагал давнее всех. Так шаги Subagent-ов не
вытесняют главный поток из 5000 событий и не копятся без предела. Delta главного потока после шага Subagent-а начинает свой блок (`afterStep`), как и
раньше, когда между ними стояло событие Subagent-а.

**Строка статуса** — тот же модуль Ticket-а 02, без второго источника. `agentStatusLines(status, steps)` берёт поток
Subagent-а из его списка в store (`threadOfSteps`, один проход по списку на каждый новый список). Начало («Thinking…»
от вызова Agent), конец и ожидание permission request по-прежнему из главного потока. Новое поле `AgentStatus.ended` —
Subagent-ы, чья строка кончилась (ответ вызова, конец задачи, конец хода, конец Session): их оставшиеся шаги строки не
дают. `subagentLinesOf` и `Transcript.tsx` передают `steps`.

**`local_bash`** (`src/renderer/session/fold.ts`). Задача Bash внутри Subagent-а (вызова нет в главном потоке) не даёт
строки Subagent-а ни при старте, ни при конце; её события `subagent` в главном потоке, а не в шагах. Шаг этого вызова
Bash — `tool_use` и `tool_result` в списке Subagent-а.

Test-ы: `test/unit/subagent-steps.test.tsx` (новый), блок «the steps of Subagents» в `test/unit/session-store.test.tsx`.
До правки красные 12 из 13 (7 из 8 в `subagent-steps`, 5 в `session-store`, среди них переписанный test блоков
delta); зелёный восьмой — transcript из файла, он держит прежний вид. Потом в `subagent-steps` добавлены ещё 2: шаги,
что остались после конца строки, строки не дают; строка Codex переживает конец хода родителя. В `test/unit/subagent-nodes.test.tsx` test Ticket-а 04 ждал отдельную строку `local_bash`
— теперь он ждёт одну строку. Восемь mutant-ов своего кода, каждый роняет test: шаги идут и в главный список; у списка
нет предела; список не уходит по концу задачи; конец задачи `local_bash` даёт строку; строка Agent открыта и после
конца; ошибка шага показана как `done`; `ended` не проверяется; delta главного потока склеивается через шаг Subagent-а.

Review r1 (`REJECTED`). Находка high: списки Subagent-ов Codex не уходили до закрытия Session, а их число не было
ограничено. Добавлены конец списка по дереву и предел числа списков. Их test-ы до правки красные: 3 (два в
`session-store`, один — в test-е rail-а Codex в `subagent-nodes`). Три находки medium — test-ы на выжившие mutant-ы:
вложенный Workflow в store; конец хода (`result` и `idle`) без ответа и `task_notification` — строки нет; задача
`local_bash` Bash-а главного потока держит на его строке `running`, потом `completed`. По находкам low: строка такого
Bash открывается в ввод, а не в шаги; Session с ошибкой отпускает все списки; в `docs/features/sessions.md` исправлены
опечатка и фраза про конец списка Codex. Девять mutant-ов раунда, каждый красный: нет `WORKFLOW_TOOL`; нет `error`;
нет `!call`; нет `AGENT_TOOLS.has`; `result` не кладёт в `ended`; `idle` не кладёт в `ended`; нет предела списков;
список того, кто шагнул, не встаёт в конец; нет сброса по дереву.

**`agent-tails.ts`** (вопрос review r1). Файл не тронут, и шагов в transcript Session, которую worfy не держит, он не
даёт. Его читают только список агентов Product Session и её панели (`ProductAgentsList.tsx`, `ProductRailPanels.tsx`).
У Session, которую worfy не держит, transcript читается из файла, и строка Subagent-а в нём шагов не открывает. Шаги
такого Subagent-а показывает его собственный transcript, открытый из rail (перечитывается раз в 2 с), как и до
Ticket-а. Открыть шаги прямо в строке такой Session — не сделано: для этого строке нужен хвост файла Subagent-а, а
Ticket (пункт 4) отдаёт хвост файла только этой Session и не требует строки.

Решено по ходу, где Ticket молчит или расходится с кодом:

- **Вне «Где в коде»:** `src/renderer/session/agent-status.ts` и `src/renderer/claude-home/subagents.ts`. Строка
  статуса Ticket-а 04 читала шаги Subagent-ов из главного списка store; когда пункт 3 вынес их в свой список, строка
  без этой правки показывала бы только «Thinking…». `src/shared/transcript/subagents.ts` — только `export` у
  `WORKFLOW_TOOL`.
- **Дерево Subagent-ов.** Свой вызов Agent или Workflow у Subagent-а и ответ на него идут и в главный список, и в
  шаги: дерево (`subagentSignals`) строит вложенных Subagent-ов из главного списка.
- **Строка Codex.** Список шагов Subagent-а Codex живёт, пока его не снимет дерево, предел списков или закрытие
  Session; строку по-прежнему снимает статус дерева. Раньше конец хода родителя убирал её до следующего шага; теперь
  она остаётся. Дерево строится, только пока его показывают rail или Canvas; без них списки ограничивает предел.
- **Bash в фоне главного потока.** Задача `local_bash`, чей вызов Bash есть в главном потоке, по-прежнему стоит на
  строке этого вызова (`running`, потом `completed`), как до Ticket-а. Шагов у такой строки нет: в шаги открывается только
  строка вызова Agent (`AGENT_TOOLS`).
- **Строка вызова Agent**, пока Subagent работает, открывается в шаги, а под ними — ввод вызова, как раньше. Своё
  состояние «открыто» у шагов отдельное, поэтому после конца строка закрыта.
- **Сколько хранить и показывать:** 100 событий на Subagent-а, списки 20 Subagent-ов и 10 шагов в строке. Ticket
  чисел не называет. Больше 20 Subagent-ов, работающих сразу, теряют шаги того, кто шагал давнее всех.
- **e2e** `test/e2e/session-view.spec.ts` не правился: пункты «Готово, когда» — component и unit test-ы.
- **Feature page:** `docs/features/sessions.md` — абзац «Steps», поток данных store, строка Implementation. Русский
  перевод не правился (ADR-0088).

Не проверено: `pnpm test` целиком и `ci-ok` (пункт 5) — по брифу полный набор гонит CI; gate fast не запускался (Mac
занят eval-ом). Как строка выглядит в приложении, не смотрелось: приложение не запускалось.
