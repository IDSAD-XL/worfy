# Code story — worfy-agent-activity 10: Feature pages EN и RU (Sessions, Product Session, Epic frames), термины в глоссарии, статья Guide

Kind: pr · Epic: worfy-agent-activity · Ticket: 10 · PR: - · Language: ru

## 1. Что было не так

Ticket-ы 03–08 описали строку статуса, шаги Subagent-а и Context Map на английской странице Sessions, а строку на
карточке Ticket-а — на Workflow. Русские страницы этого не знали, у How it works Session не было пунктов о том, откуда
берутся строки и Context Map, в `CONTEXT.md` не было терминов Status line и Context Map, а тема Guide Sessions о них
молчала.

- Требование: [Что происходит](../issues/10-feature-pages-термин-и-guide.md#что-происходит)

## 2. How it works Session: откуда строка статуса и Context Map

Code: `docs/features/sessions.md:563-573` · key lines: 563, 566, 567, 568, 573

```markdown
- **A status line is worked out from the events, not asked for.** One module, `src/renderer/session/agent-status.ts`,
  takes each new event of a Session and moves the line of its main thread and of each of its Subagents one step
  (`statusTracker`); it does not walk the list of events again. The window has one clock for every line on screen
  (`src/renderer/session/window-clock.ts`): it ticks once a second while a line is shown and stops with the last one. No
  model is asked, so the lines cost no limits.
- **The Context Map reads the same answer as the meter.** After each answer and each compaction the Claude driver asks
  Claude Code for `getContextUsage({ detail: 'summary' })` (`src/main/vendors/claude/session.ts`), and
  `contextBreakdownOf` (`src/shared/vendors/claude/events.ts`) adds the parts of the window to the `context` event: each
  part by Claude Code's id for it, with its five largest items, and the free space. A colour belongs to a part, not to
  its place by size (`--context-messages` … `--context-custom-agents` in `src/renderer/theme/tokens.css`). Codex reports
  the total only, so its `context` event has no parts.
```

- Что делает: два пункта How it works Session с путями кода. Каждое утверждение сверено с кодом: `statusTracker`
  (`src/renderer/session/agent-status.ts:451`), один `setInterval` на 1000 ms, который останавливается с последним
  слушателем (`src/renderer/session/window-clock.ts:6`, `:17-26`), вызов `getContextUsage` после `result` и compaction
  (`src/main/vendors/claude/session.ts:8`, `:651`), пять элементов (`CONTEXT_ITEMS_LIMIT`,
  `src/shared/vendors/claude/events.ts:509`).
- Почему здесь: Ticket, пункт 6, требует путей кода в How it works; страница названа в «Где в коде».
- Без него: читатель страницы не узнал бы, что строки не тратят лимиты и что Codex не даёт частей.
- Требование: [Что строить](../issues/10-feature-pages-термин-и-guide.md#что-строить), пункты 1 и 6
- Риски и пробелы test-ов: `check-feature-docs.mjs` проверяет только, что пути существуют; смысл фраз проверяет ревью.
  Русский перевод тех же пунктов (`docs/features/ru/sessions.md`) test-ом на совпадение с английским не проверяется.

## 3. Карточка Ticket-а на Epic frames

Code: `docs/features/epic-frames.md:30-37` · key lines: 30, 32, 34, 35, 36

```markdown
**The agent's status line on a Ticket.** While an agent works on a Ticket, its card shows that agent's status line
under the title: what it does now and how long this step has taken, `Running pnpm test · 12 s`. The agent is the
Session or Subagent bound to the Ticket by a Binding, in any mode: an Autopilot run, a Wave run by hand, Ship ticket or a
Session bound by hand. With two agents at work, an implementer and a reviewer for example, the card shows the line whose
step began later and `+1`. With none, or with only a Session that worfy does not run, there is no line. The line is one
line cut to the card's width, with the whole text in its tooltip. Only a card with a line is taller, by 20 pixels, so the
frame lays out its cards again when a line appears or goes, not at each step. The rest is on
[Workflow](workflow.md#the-agents-line-on-the-card).
```

- Что делает: короткий абзац о строке на карточке и ссылка на раздел Workflow, где Ticket 06 описал её подробно; тот
  же абзац — в `docs/features/ru/epic-frames.md`. 20 пикселей — `AGENT_LINE = 16 + 4`
  (`src/renderer/canvas/ticket-card.ts:84`), `+N` и его tooltip — `src/renderer/canvas/nodes/TicketNode.tsx:128-133`.
- Почему здесь: Ticket называет `epic-frames.md` и его перевод в «Где в коде»; почему Ticket 06 писал на Workflow, не
  записано.
- Без него: русский читатель не нашёл бы строку на карточке нигде — `ru/workflow.md` этот раздел не переводит.
- Требование: [Что строить](../issues/10-feature-pages-термин-и-guide.md#что-строить), пункт 3
- Риски и пробелы test-ов: два описания одной функции (Epic frames и Workflow) могут разойтись при следующей правке.

## 4. Термины в глоссарии

Code: `CONTEXT.md:324-329` · key lines: 325, 329

```markdown
**Status line**:
Строка статуса — одна строка о том, что агент делает сейчас и сколько идёт этот шаг, например `Editing fold.ts · 12 s`. Шаг — один вызов tool, ответ модели или «Thinking…». Строка есть у Session, которую ведёт worfy (Claude Code или Codex), пока идёт её turn, и у каждого её работающего Subagent-а; карточка Ticket-а показывает строку агента, привязанного к нему Binding-ом. Строка выводится из событий Session, модель о ней не спрашивают (spec worfy-agent-activity, принят владельцем 2026-12-04).
_Avoid_: статус-сообщение, прогресс-бар, индикатор, Live summary (это строки Haiku под строкой статуса Product Session), chip состояния (это состояние Session: `busy`, `idle`…)

**Context Map**:
Popover у кольца context meter: из чего состоит контекстное окно Session — сообщения, system tools, memory files, MCP tools, system prompt, skills, custom agents — и сколько токенов занимает каждая часть, а также свободное место и порог autocompact. Числа — после последнего ответа или compaction. Агент, который сообщает только итог, как Codex, разбивки не даёт (spec worfy-agent-activity, вид — вариант A прототипа, решение владельца 2026-12-04).
```

- Что делает: два термина раздела Agents, после Live summary, с определениями из «Слова» spec-а и словами, которых
  избегать.
- Почему здесь: Ticket, пункт 4, называет `CONTEXT.md`; почему именно после Live summary — не записано.
- Без него: в тикетах и коде строку называли бы по-разному, а Live summary путали бы со строкой статуса.
- Требование: [Что строить](../issues/10-feature-pages-термин-и-guide.md#что-строить), пункт 4
- Риски и пробелы test-ов: глоссарий test-ом не проверяется.

## 5. Как проверено

- 14 файлов test-ов Guide и feature pages (`guide-*.test.tsx`, `guide.test.tsx`, `check-feature-docs.test.ts`,
  `feature-docs-lag.test.ts`, `feature-pages-line-ends.test.ts`, `feature-pages-in-build.test.ts`) — 262 test-а, exit 0.
- `pnpm lint` (в нём `check-feature-docs` и `check-cyrillic`), `pnpm typecheck` — exit 0; `feature-docs-lag.mjs` —
  exit 0.
- Пять mutant-ов, каждый красный: нет абзаца summary в `ru.json` и лишняя строка limits в `en.json`
  (`guide-content.test.tsx`); несуществующие пути в `sessions.md` и `epic-frames.md` (`check-feature-docs.mjs` exit 1);
  испорченная шапка перевода `ru/epic-frames.md` (`feature-docs-lag.mjs` exit 1).
- Нового test-а нет: Ticket меняет документы и тексты Guide, а файлы test-ов в этой Wave правит Ticket 09.

## Проверить себя

1. Почему строки статуса не тратят лимиты, хотя обновляются каждую секунду?
   - Ответ: строку выводит из уже пришедших событий модуль в renderer, по одному событию; раз в секунду тикает только
     общий таймер окна, модель не спрашивают.
   - Строки: `docs/features/sessions.md:563`, `docs/features/sessions.md:567`
2. Почему у Codex Session Context Map пишет «No breakdown», а не пустой список?
   - Ответ: Codex сообщает только итог, и в его событии `context` нет частей; разбивку добавляет только разбор ответа
     Claude Code.
   - Строки: `docs/features/sessions.md:570`, `docs/features/sessions.md:573`
3. Когда карточка Ticket-а меняет высоту?
   - Ответ: только когда строка появляется или уходит; новый шаг высоту не меняет, место в 20 пикселей есть лишь у
     карточки со строкой.
   - Строки: `docs/features/epic-frames.md:35`, `docs/features/epic-frames.md:36`
