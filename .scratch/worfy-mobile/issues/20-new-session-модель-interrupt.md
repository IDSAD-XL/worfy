# 20: New Session, модель, Interrupt

Type: task
Status: open
Blocked by: 05
Source: [spec.md](../spec.md); порядок — [tickets.md](../tickets.md)

Кто: агент. Глубина review — `medium`. Размер — M. Номера строк — по commit-у `e7f48acec`, места искать по словам.

## Что получает человек

Начинает работу с телефона и меняет модель.

## Что строить

Канал `sessions.models` (`src/shared/ipc/sessions.ts`, `src/main/ipc/sessions.ts`), экран New Session, меню чата: Model и effort, Open Project, Interrupt.

## Готово, когда

- [ ] отказ на любом из трёх вызовов (создать, модель, сообщение) не теряет текст и не создаёт второй Session при повторе;
- [ ] Interrupt с фоновыми задачами говорит, сколько их, и шлёт `endTasks`;
- [ ] worfy без `sessions.models`: строки Model нет, остальное работает.
- [ ] Верно всё из раздела «Для каждого Ticket-а» в [tickets.md](../tickets.md).

## Итог (в работе, 2027-01-02)

Сделано:

- Канал `sessions.models`: тесты и типы зелёные (commit `35b7fd0d4`). Модели — из живого Session того же Vendor и account или последний список с запуска worfy; процесс ради списка не запускается.
- Данные телефона: `mobile/src/data/new-session.ts` (создать, модель, сообщение), `chat-menu.ts` (модель, effort, Interrupt с `endTasks`), план нового чата в `drafts.json`. Тесты — `mobile/test/new-session.test.ts`: в первом run 79 из 80 зелёные; красный был ошибкой самого теста (Session не слушали), он исправлен, но ещё не перезапущен.
- Экраны `mobile/src/screens/new-session.tsx`, `chat-menu.tsx`, `model-picks.tsx`, кнопки на страницах Project и чата, выдуманный компьютер (`mobile/src/demo/new-session.ts`, сцены `stumbles`, `maybe`, `plain`). Типы `mobile/` зелёные до последних правок demo и теста. На экране ещё никто не смотрел.

Дальше:

1. `mobile/test/new-session.test.ts` целиком, потом `--repeats 9`: повторный run шёл больше 19 минут почти без CPU — найти, какой тест ждёт. Типы `mobile/` и корня, тесты Pickers (`modelChange` ушёл в `src/shared/agent/settings.ts`).
2. Класс XCUITest и его `it` в `mobile/uitests/simulator.test.ts`, сборка, снимки в двух темах и с крупным текстом рядом с прототипом.
3. `docs/features/link.md` en и ru, `mobile/README.md`, Code story.
4. lint, gate, список сканирующих тестов, PR.

Ticket 26 правит те же `drafts.ts`, `chats.ts`, `chat.tsx`, `demo/`: второму из двух нужен rebase.
