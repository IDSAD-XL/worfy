# 06 — Строка статуса на карточке Ticket-а через Binding, в любом режиме: Autopilot run, ручная волна, Session, привязанная вручную

Type: task
Status: done 2026-12-05T02:53Z
PR: #2642
Branch: worfy-agent-activity/06
Blocked by: 03, 04
Source: [spec.md](../spec.md), «Ticket-ы», 6; «Решение», пункт 5; «Решения владельца», 2026-12-04, ответ на вопрос 1
(«статус всегда должен быть вне зависимости от того автопилот это или нет»); «Решено советником» («Карточка Ticket-а»);
«Решения по реализации» («Строка на карточке Ticket-а»); «Решения по test-ам», Seam 3 и Seam 4; истории 23, 24;
«Риски» («Binding может не появиться»); «Волны», Wave 3

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Карточка Ticket-а весь ход стоит на Implementing; что делает агент, на ней не видно.
- Binding связывает Session или Subagent с Ticket-ом (`docs/features/concepts.md`, Binding). Он выводится из признаков
  в работе агента или ставится человеком вручную. У Ticket-а их может быть несколько: реализация, review, rework.
- Высоту карточки считает `src/renderer/canvas/ticket-card.ts`.

## Что строить

1. Карточка Ticket-а показывает строку статуса агента, который работает над этим Ticket-ом сейчас. Агент берётся из
   Binding в любом режиме: Autopilot run, ручная волна, Session, привязанная вручную. Нового источника связи нет.
2. Строка — из модуля Ticket-а 02, та же, что у Session (Ticket 03) или Subagent-а (Ticket 04).
3. Работают двое — строка того, чей шаг новее, и «+1».
4. Работающего агента нет — строки нет, карточка выглядит как сейчас.
5. Высота карточки учитывает строку.

## Где в коде

- `src/renderer/canvas/nodes/TicketNode.tsx` — карточка Ticket-а
- `src/renderer/canvas/ticket-card.ts` — высота карточки
- `src/renderer/binding/store.ts` и `src/renderer/canvas/sources/workflow-bindings.ts` — Binding в renderer
- `src/main/claude-home/binding-signals.ts` — признаки, из которых выводится Binding
- `test/unit/ticket-card.test.tsx` — component test-ы карточки
- `test/fixtures/agent-scripts/` — сценарии fake agent для e2e

## Готово, когда

- [ ] Component test-ы карточки: один работающий агент — его строка; двое — строка того, чей шаг новее, и «+1»; ни
      одного — карточка как до Ticket-а.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/ticket-card.test.tsx` exit 0 · mac - · 2c2aedeaa3827d481e399b3770b416a78c7177e2
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/ticket-card.test.tsx` exit 0 · mac - · 92807b585402f183a39fdcbeb8bb970d3589a5a0
  - evidence: review pass · PR #2642 · - - · c242697b04f534a442912a2072f5e6adac6a9e57
- [ ] Test высоты: карточка со строкой не обрезает строку и не налезает на соседей.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/ticket-card.test.tsx` exit 0 · mac - · 2c2aedeaa3827d481e399b3770b416a78c7177e2
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/ticket-card.test.tsx` exit 0 · mac - · 92807b585402f183a39fdcbeb8bb970d3589a5a0
  - evidence: review pass · PR #2642 · - - · c242697b04f534a442912a2072f5e6adac6a9e57
- [ ] e2e на fake agent: в ручной волне, без Autopilot, карточка Ticket-а показывает строку его Session; Session,
      привязанная вручную, тоже даёт строку.
  - evidence: review pass · PR #2642 · - - · c242697b04f534a442912a2072f5e6adac6a9e57
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47460911497/job/145495970081 · ci - · c242697b04f534a442912a2072f5e6adac6a9e57

## Итог

Карточка Ticket-а показывает строку статуса агента, который работает над ним сейчас: что он делает и сколько идёт
шаг — `Running pnpm test · 12 s`. Строка стоит под заголовком. Режим не важен: Autopilot run, ручная волна, Ship
ticket, Session, привязанная вручную.

Откуда агент. Нового источника связи нет. `sources/workflow-bindings.ts` уже разрешает Binding-и агентов Canvas-а для
своих линий. Теперь он же отдаёт по каждому Ticket-у список привязанных агентов (`ticketAgentsOf` → `setTicketAgents`):
каждую Session, привязанную к Ticket-у, и каждый работающий Subagent с Node-ом на Canvas. Агент, привязанный к Epic-у
(Orchestrator с `/epic-wave`), строки ни одному Ticket-у не даёт.

Откуда строка — новый модуль `src/renderer/canvas/ticket-agent-line.ts`:

- **Session** работает, пока main говорит `busy` или `needs_permission` (тот же признак, что у Session Node, Ticket
  03). Строка — главный поток модуля Ticket-а 02 (`advisorLine`). У каждой Session свой `statusTracker`, он берёт
  только новые события. Окно, открытое во время ожидания, пишет `Waiting for your permission`, как Session Node.
- **Subagent** — его строка из `subagentLinesOf` (Ticket 04), по `toolUseId` вызова Agent или по id thread-а Codex.
- **Двое** — строка того, чей шаг начался позже; шаг с неизвестным началом считается самым старым. Справа `+1`,
  tooltip «1 more agent works on this Ticket». Трое и больше — `+2` и так далее.
- **Ни одного** — строки нет, карточка как до Ticket-а. Session вне worfy событий не шлёт и строки не даёт.

Высота. `ticket-card.ts`: `AGENT_LINE` = 16 px строки и 4 px зазора карточки. Место получает только карточка, у которой
строка есть сейчас: `useTicketsWithAgentLine` отдаёт их как строку JSON в `CardContext.agentLines` (`epic-layout.ts`,
`sources/epics.ts`). Новый шаг высоту не меняет, появление и уход строки — меняют, и кадр раскладывается заново.

Test-ы. `test/unit/ticket-card.test.tsx`, блоки «the status line of the agent working on the Ticket», «the room of the
agent status line», «which agents a Ticket card reads»: один агент (текст, время, новый шаг, конец хода), ожидание
ответа и Session вне worfy, двое (новее — Subagent другой Session, потом снова Session, потом один без `+1`), ни одного
(высота как без строки), список карточек для раскладки, высота `cardHeight` и раскладка (вторая карточка колонки ниже
всей первой), `ticketAgentsOf`. До правки карточки и раскладки красные 4 из 8 новых: три component test-а и test
раскладки. Остальные четыре (карточка без агента, список для раскладки, `cardHeight`, `ticketAgentsOf`) были
зелёными сразу: модуль `ticket-agent-line.ts`, `ticketAgentsOf` и `cardHeight` написаны до первого запуска. Test-ы списка,
`cardHeight` и `ticketAgentsOf` роняют mutant-ы ниже. e2e `test/e2e/ticket-agent-line.spec.ts` на fake agent
`test/fixtures/agent-scripts/ticket-agent-line.jsonl`: Ship ticket на 07 — строка `Running pnpm test` на карточке 07,
карточка выросла, строка внутри неё, 07 не налезает на 09; та же Session привязана вручную к 09 — строка на 09, у 07
нет; Interrupt — строк нет. Локально e2e не запускался (так велел бриф): его проверяет CI.

Шесть mutant-ов своего кода, каждый роняет test: выбор старшего шага вместо новейшего; Subagent без проверки
`running`; Session работает в любом состоянии, кроме `closed`; раскладка не передаёт `agentLines`; нет строки ожидания
без события запроса; `cardHeight` без `AGENT_LINE`.

Review r1 (`REJECTED`, две находки medium):

- Окно, где лога Session нет (открыто или перезагружено во время ожидания или одного долгого шага), не давало строки:
  `mainStatus` отдавал null раньше проверки `needs_permission`. Теперь пустой лог читается как Session без событий,
  как на Session Node: `Waiting for your permission` или `Thinking…`. Test ожидания идёт без событий Session и
  проверяет и `busy`; до правки красный.
- Путь Subagent-а от Node-а до карточки не был проверен: mutant `toolUseId: null` в `presentSubagents` выживал. Новый
  test: implementer Orchestrator-а из живых событий → `buildSubagentNodes` → `presentSubagents` →
  `parsePresentSubagents` (вынесен из `useBindingAnchors`) → `ticketAgentsOf` → строка на карточке. На mutant-е красный.
- Находка low: test повторной раскладки того же Project-а без строки, со строкой и снова без — красный, если ключ кэша
  кадра (`cardsKey` в `sources/epics.ts`) не учитывает `agentLines`.

Красный CI на land (windows-e2e): `test/e2e/ship-ticket.spec.ts` «Ship ticket puts the Session right of the Epic
frames' column…» ждал кадр Epic-а той же высоты после Ship ticket, а карточка 07 теперь получает строку статуса
Session — кадр выше ровно на `AGENT_LINE` (20 px). Смысл test-а — колонка не сдвинулась (ADR-0032): x, y и ширина
сравниваются как раньше, высота — как прежняя плюс `AGENT_LINE`, не «любая». Другие e2e, где кадр или карточка
меряются после старта Session, не нашлись.

Решено по ходу, где Ticket молчит или где он расходится с кодом:

- **Файлы вне «Где в коде».** Новый модуль `src/renderer/canvas/ticket-agent-line.ts`; высоту карточки на Canvas
  считает раскладка, поэтому правлены `src/renderer/canvas/epic-layout.ts` (`CardContext.agentLines`) и
  `src/renderer/canvas/sources/epics.ts` (передаёт его). `src/renderer/binding/store.ts` и
  `src/main/claude-home/binding-signals.ts` не тронуты: Binding берётся готовым из `workflow-bindings.ts`.
- **Строка обрезается.** Всё остальное на карточке не обрезается (worfy-canvas 18), а строка статуса — одна строка с
  `…` и полным текстом в tooltip, как на Session Node. Иначе высота карточки менялась бы с каждым шагом.
- **Место строки** — сразу под заголовком, над меткой «unknown side effects» и строкой блокеров.
- **Subagent-ы — только с Node-ом на Canvas.** Признак `running` и id для строки берутся из Node-ов Subagent-ов, как у
  линий Binding-а. Subagent, которого Canvas не показывает (скрыт, Session не на плоскости), строки не даёт.
- **Главный поток Orchestrator-а** строки не даёт: у Orchestrator-а нет вида Session Node, и обычно он привязан к
  Epic-у. Его Subagent-ы (исполнители и ревьюеры Autopilot run-а) строку дают.
- **Список Session-ов** — те, что на плоскости Canvas, как у линий Binding-а (`agentNodes`).
- **Страница** — только английская `docs/features/workflow.md` (раздел «The agent's line on the card»), по правилу
  `rules.md`; русский перевод не правлен.
