# 568: Новая Orchestrator Session не теряет сообщения очереди, и остатки 539

Type: task
Status: open
Blocked by: 539
Source: review worfy-polish/539 (PR #3581), находки уровня low вне ticket-а, 2026-12-28

Кто: агент. Глубина review — `high`: пропадает текст человека.

## Что делаем

1. «New Orchestrator Session» и Close молча теряют сообщения, которые ждут в очереди (`src/main/agent/orchestrator.ts:451`). Вопрос 539 называет и их число. «New Orchestrator Session» переносит их в новую Session в том же порядке, а Close возвращает текст в поле ввода.
2. Привязка «Run wave» к разговору, которая ждёт своей очереди, пропадает при перезапуске (`src/main/actions/launch.ts`, `bind`): после него тот же Wave привязан снова.
3. Вид Session в состоянии `error` показывает причину и после попытки начать заново (`src/renderer/session/SessionView.tsx:371`).
4. `/clear` первым сообщением после Resume не записывает всю прежнюю стоимость второй раз (`src/main/agent/session-states.ts:256`).
5. Вопрос о закрытии помещается на Node 240×140 (`src/renderer/canvas/nodes/SessionNode.tsx:858`), «Close anyway» не нажимается второй раз, пока закрытие идёт.

## Готово, когда

- [ ] Пункты 1–5: test на каждый, красный без исправления.
- [ ] `docs/features/sessions.md`, `workflow.md` и русские страницы говорят новое поведение.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/agent/orchestrator.ts`, `session-states.ts`; `src/main/actions/launch.ts`, `sent-waves.ts:89-93` (без test-а)
- `src/renderer/session/SessionView.tsx`, Node Session
