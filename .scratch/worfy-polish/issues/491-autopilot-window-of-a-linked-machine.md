# 491 — Окно Linked machine: Autopilot берёт Run mode, Limits и меню Modes этого компьютера

Type: task
Status: claimed 2026-12-26T14:27Z
Branch: worfy-polish/491
Blocked by: None — can start immediately
Source: scan окна Linked machine, 2026-12-26, `d6e58642a`, пункты 1, 3 и 4; каждый показан красным test-ом

Кто: агент. Глубина review — `medium`.

## Что происходит и что делаем

1. **Start в чужом Run mode.** `src/renderer/autopilot/StartAutopilotModal.tsx:356`: пока факты той Machine не пришли или не прочитались, `defaultMode` — это режим из Settings этого компьютера, он помечен «(default)» и уходит в `autopilot.start`. Run на той Machine идёт в Fastest, хотя там стоит Budget-aware. В окне Linked machine режим, которого человек не выбирал, не посылается и «(default)» не пишется: решает та Machine. Проверить оба случая: факты ещё идут и факты не пришли; то же для окна часов (`windowFrom`, `windowTo`).
2. **Tooltip кнопки Autopilot.** `src/renderer/canvas/actions/AutopilotAction.tsx:687-702`: Mode, reserve, окно часов, «Used now» и рекомендация считаются по Settings и Limits этого компьютера. В окне Linked machine этих строк нет, если та Machine их не прислала; нового канала ради них не заводить.
3. **«change in Modes» в просьбе агента этого компьютера.** `StartAutopilotModal.tsx:399` и `openOrchestratorModes` в `src/renderer/autopilot/start-modal.ts:219`: окно показывает Linked machine, а просьба пришла с этой Machine; ссылка открывает Session view той Machine или, при разных id, отменяет просьбу и не открывает ничего. Для такой просьбы ссылки нет.
4. **«on this machine».** `src/renderer/shell/views.tsx:286` и `:294`, `src/renderer/shell/ProjectSettings.tsx:698` и `:931`: в окне Linked machine речь о той Machine. Если место в таком окне не видно, оставить и сказать это.

## Готово, когда

- [ ] Test на каждый подтверждённый пункт, красный без исправления.
- [ ] В окне этой Machine ничего не меняется: прежние test-ы зелёные; страницы `docs/features/` говорят то же, что код.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/renderer/autopilot/`, `src/renderer/canvas/actions/AutopilotAction.tsx`, `src/renderer/shell/`
