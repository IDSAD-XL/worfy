# Для Orchestrator-а: черновик `worfy-agent-activity` — в Epic

Решение владельца 2026-12-04, тема `affectui`: «Принимаю». Владелец ответил на три вопроса черновика, ответы внесены в
[черновик](drafts/worfy-agent-activity.md). Критику черновик не отдавался: владелец принял его как есть.

## Что сделать

1. Перенести черновик в `.scratch/worfy-agent-activity/spec.md` и нарезать 11 Ticket-ов `issues/01`–`issues/11`.
   Номера, `Blocked by:` и волны взять из разделов «Ticket-ы» и «Волны» черновика. В самом черновике поставить строку
   «Moved to» под заголовком.
2. **Место в очереди решает владелец.** Решён только порядок внутри темы: этот Epic первый, за ним «отладка»,
   «время», Prompt Library. Automations пойдут отдельной темой Product Session. Когда начинать, спросить владельца.
3. Отдельного ADR черновик не заводит. Если итог spike-а (Ticket 1) расходится с записанным решением о потоке событий
   Session, оформить это при нарезке по правилам Amendment.

## Что учесть при нарезке

- **Spike, Ticket 1.** На нём стоит половина плана. Вопрос: приходят ли шаги background Subagent-ов в поток Session с
  `parentToolUseId`. Запасной путь — хвост файла transcript-а раз в 5 с, как у Product Session
  (`src/renderer/session/agent-tails.ts:12-14`). Subagent-ы Codex worfy читает из threads Codex
  (`docs/features/sessions.md:634-637`).
- **Строку статуса уже строит Product Session:** `src/renderer/session/advisor-status.ts`, функции `toolStatus` и
  `advisorStatus`. Обе понимают tool-ы Claude Code и Codex. Ticket 2 обобщает модуль без видимых изменений в Product
  Session. Test — `test/unit/advisor-status.test.tsx`.
- **Разбивка контекста.** `contextUsageOf` берёт из ответа пять чисел (`src/shared/vendors/claude/events.ts:475-499`).
  Запрос `getContextUsage` идёт с `detail: 'summary'` (`src/main/vendors/claude/session.ts:622-636`). Этот режим не
  обращается к token-count API.
- **Предел событий.** Окно держит 5000 событий на Session (`src/renderer/session/store.ts:63`). Шаги Subagent-ов не
  должны вытеснять главный поток.
- **Карточка Ticket-а** берёт агента из Binding (`docs/features/concepts.md:90-92`) в любом режиме. Это решение
  владельца: «статус всегда должен быть вне зависимости от того автопилот это или нет».
- **Бюджеты.** `test:perf` и `test:frames` (`test/e2e/frame-budget.spec.ts:18-26`). На Windows `test:frames`
  пропускается.
- **Вид.** Вариант A [прототипа](prototype-agent-activity.html), его выбрал владелец. Палитра из семи цветов
  (`--s1`…`--s7`, светлая и тёмная тема) прошла проверку различимости на фоне popover-а worfy. В светлой теме у четырёх
  цветов контраст с фоном ниже 3:1, поэтому имена и цифры в списке обязательны.
