# 565: Needs you показывает и вопрос, и ручную проверку

Type: task
Status: open
Blocked by: None — can start immediately
Source: ответ владельца 2026-12-28 на вопрос 7 («да»)

Кто: агент. Глубина review — `medium`. Номера строк — по main `26bbada51`.

## Что делаем

Ticket ждёт ответа владельца (`waits: owner`, `Question:`) и у него же есть невыполненная ручная проверка. Тогда `waitsForYou` отвечает «нет» (`src/shared/acceptance/queue.ts:64`), и вопроса нет ни в Needs you, ни в Acceptance. Человек видит только «N checks are ready», а Ticket стоит.

1. Такой Ticket даёт обе строки: вопрос с кнопкой Answer в Needs you и свои проверки в общей строке Acceptance. В view Acceptance у него есть строка вопроса и строки проверок.
2. Счётчики Project panel, sidebar и header считают обе, каждую один раз.
3. Main принимает ответ на такой вопрос (`src/main/asks/hub.ts:157` сейчас отказывает) и помечает его отправленным. Проверки от этого не меняются.
4. Отметка Pass или Fail на проверке не снимает вопрос, ответ не снимает проверку. Когда Ticket перестал ждать владельца, вопрос уходит, а проверки остаются.
5. Уведомление и Assistant уже считают по Ticket-у; второго уведомления о том же вопросе после Update быть не должно.

## Готово, когда

- [ ] Ticket с вопросом и ждущей проверкой: обе строки в Needs you и в Acceptance; test, красный до правки.
- [ ] Только вопрос, только проверка — как раньше; test.
- [ ] Ответ отправлен: вопрос ушёл, проверка осталась; и наоборот; test.
- [ ] Счётчики в трёх местах; Linked machine видит то же; test.
- [ ] Первый запуск после Update не шлёт второго уведомления; test.
- [ ] `docs/features/project-panel.md`, `acceptance.md`, русские страницы. CI PR-а зелёный.

## Где в коде

- `src/shared/acceptance/queue.ts:64,101-117`, `src/shared/asks/asks.ts:437-496`, `src/main/asks/hub.ts:157,286,325`
- `src/renderer/**/project-panel/NeedsYou.tsx`, `ProjectPanel.tsx:152`, `shell/sidebar/ProjectsSection.tsx:410`, `src/main/workflow/waits-notify.ts:45`
- test-ы: `test/unit/asks.test.ts`, `acceptance-queue.test.ts`, `project-panel-needs-you.test.tsx`, `test/contract/asks-hub.test.ts`
