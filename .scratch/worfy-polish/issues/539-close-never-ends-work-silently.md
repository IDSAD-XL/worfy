# 539: Close и New Orchestrator Session не обрывают работу молча

Type: task
Status: open
Blocked by: None — can start immediately
Source: поиск ошибок 2026-12-28, чтение областей «session» и «orchestrators», head `17d054100`

Кто: агент. Глубина review — `high`: потерянная работа агентов. Номера строк — по этому head, пути от `src/main/agent/`.

## Что получает человек

Кнопка «New Orchestrator Session» не убивает агентов идущей Wave, Close не обрывает работающий ход. worfy говорит, что именно закончится, и ждёт решения человека.

## Что делаем

1. **[high] New Orchestrator Session при живых фоновых задачах** (`orchestrator.ts:441-452`; `src/renderer/session/CacheLine.tsx:22-35`; `src/renderer/canvas/nodes/OrchestratorNode.tsx:149`, `:190-202`): то же правило, что у Restart (`restartWouldEndTasks`). Строка «Not cached any more» не предлагает
   кнопку, пока задачи живы. Причина отказа видна.
2. **[med] Ход идёт рядом с вопросом фонового Subagent-а** (`resume.ts:72-74`, `session.ts:1823-1877`; `SessionNode.tsx:607`, `:741-751`): Close и New Orchestrator Session спрашивают признак «ход работает», а не state; Interrupt виден в обоих состояниях.
3. **[med] Close при фоновых задачах** (`node-sessions.ts:708`, `session.ts:1406-1421`): вопрос «N background tasks would end», второй ответ закрывает. Отказ без выхода не годится: зависшую задачу надо уметь закрыть. Одно правило на пункты 1–3.
4. **[med] Сообщение или Resume сразу после Close** (`node-sessions.ts:701-713`, `:764-778`, `:961`; `resume.ts:53-57`): новый процесс ждёт выхода прежнего (ADR-0064) и для Claude, и для Codex; нет ложного «Still running in terminal».
5. **[low] `/clear` и журнал состояний** (`session-states.ts:245-300`): файл прежнего разговора остаётся у него, итог стоимости процесса сохраняется.
6. **[low] Orchestrator после «Stop Sessions and change»** (`src/renderer/session/SessionView.tsx:103-116`, `:474`): отправка сначала открывает его.
7. **[low] «Run wave» в очереди за `/clear`** (`src/main/actions/launch.ts`, `sendWave`): Binding пишется тому разговору, в котором пошла Wave.
8. **Проверить:** возврат на прежний Vendor кнопкой (`orchestrator.ts:455-459`) и слова `docs/features/sessions.md:892-899`; picker «Plan only» после одобренного плана (`Pickers.tsx:465`).

## Готово, когда

- [ ] Пункты 1–7: test, красный без исправления, на поддельном агенте с фоновой задачей и с задержкой выхода.
- [ ] Autopilot, Schedules, Remove project и смена аккаунта закрывают Session как прежде.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/agent/orchestrator.ts`, `resume.ts`, `node-sessions.ts`, `session.ts`, `session-states.ts`, `src/renderer/canvas/nodes/SessionNode.tsx`, `OrchestratorNode.tsx`
