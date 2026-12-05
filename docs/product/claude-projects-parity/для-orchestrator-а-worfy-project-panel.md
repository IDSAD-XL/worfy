# Для Orchestrator-а: черновик `worfy-project-panel` — в Epic

Решение владельца 2026-12-03, тема `claude-projects-parity`, вопросы Q46–Q55: «все да». Критик разобрал первую редакцию
([разбор](../critic/worfy-project-panel-2026-12-03.md), вердикт Split), владелец принял все три возражения, правки
внесены в [черновик](drafts/worfy-project-panel.md).

## Что сделать

1. Перенести черновик в `.scratch/worfy-project-panel/spec.md` и нарезать 13 Ticket-ов `issues/01`–`issues/13`, как
   было с `worfy-memory` (2026-11-28). Номера, `Blocked by:` и волны — из разделов «Ticket-ы» и «Волны» черновика. В
   самом черновике — строка «Moved to» под заголовком.
2. **Место в очереди — слово владельца.** Решён только порядок внутри темы (Q46): сначала `worfy-project-panel`, сразу
   за ним `worfy-results` (черновик принят 2026-12-04, [просьба](для-orchestrator-а-worfy-results.md)), потом
   `worfy-conversation`. Когда начинать первый, спросить.
3. Номер ADR проверить при заведении: на `d29f0960c` последний занятый — 0118, черновик называет ADR-0119.
4. В `.scratch/worfy-acceptance/spec.md`, у решения Q6 (Pass и Fail во время Run-а), дописать датированную строку по
   смыслу:

   > 2026-12-03: ответ владельца на Ticket группы Waits for you — отдельный случай. Во время Run-а он сразу встаёт в
   > очередь Orchestrator-а (Q47 темы `claude-projects-parity`, Epic `worfy-project-panel`): такие Ticket-ы появляются
   > посреди Run-а. Для Pass и Fail остаётся вариант (а).

   Без неё два spec-а описывают решение владельца во время Run-а противоположными словами.

## Что учесть при нарезке

- **Старт ждёт Ticket 8.** Resume и Discard прерванного Run-а сейчас есть только на Canvas
  (`src/renderer/canvas/actions/AutopilotAction.tsx:525-536`). Если окно откроется на разговоре раньше, владелец их не
  увидит.
- **Ticket 11 начинается с проверки, а не с кода**: первый показ Canvas после старта на разговоре (React Flow, Terminal,
  Browser). Её никто не делал.
- **Ответ на Ticket во время Run-а и журнал.** Он пишется строкой `human-input`, как любое сообщение Orchestrator-у
  (`docs/features/autopilot.md:188-191`). В описании журнала такая строка названа defect-ом
  (`src/shared/autopilot/journal.ts:321`): для ответа из панели это больше не так, описание поправить в Ticket-е 7.
- **e2e.** 100 из 184 spec-ов ждут Canvas сразу после старта; они запускаются с Canvas настройкой «Open worfy on», а не
  переписываются.
- **Рядом** идут `worfy-schedules` 05, 06, 08, 09, 11 и 12 и правки Session view из `worfy-polish`: Ticket-ы 3 и 7
  брать, когда открытые PR в Session view влиты.
- Прототип — [prototype-панель-project-а.html](prototype-панель-project-а.html), вариант «Three sections»; «Simulate» →
  «No Results yet» показывает панель этого Epic-а, «Every kind of ask» — все виды просьб. Строка маршрута, карточка
  ответа и `@Session` в его разговоре — Epic `worfy-conversation`, их в этом Epic-е нет.
