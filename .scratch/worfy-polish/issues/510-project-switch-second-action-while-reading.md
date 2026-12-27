# 510 — Второе действие, пока Project читается: камера, надпись «Opening» и отменённое открытие

Type: task
Status: open
Blocked by: 506
Source: review 506, раунд 2, 2026-12-27; номера строк — head PR-а 506, `ac9158150`

Кто: агент. Глубина review — `medium`.

## Что происходит и что делаем

Всё показано probe-ами reviewer-ов. Первые три случая видны, только если второе действие попадает в чтение Epic-ов (около 0,6 s).

1. **Два запроса к камере** (`src/renderer/canvas/sources/epics.ts:812`, `src/renderer/find/CanvasFind.tsx:81`). Клик по Epic-у в sidebar, затем
   «Go to» или «Open Ticket» до ответа: камера остаётся на Epic-е. Запросы к Epic-у и к Ticket-у не знают друг о друге. Новый запрос
   закрывает прежний, кто бы его ни сделал.
2. **Запрос к Node-у, которого ещё нет на Canvas** (`src/renderer/find/CanvasFind.tsx:80`). Он теряется, если в эти кадры пришёл ответ чтения:
   effect начинается заново, а запрос уже отмечен выполненным.
3. **⌘= и ⌘− при открытом запросе** (`src/renderer/canvas/follow-request.ts:30`). Человек поменял масштаб, а свежий ответ снова центрирует
   Canvas и сбрасывает масштаб. Клавиши масштаба и сдвига считать тем же, что нажатие и прокрутка.
4. **Отменённое открытие** (`src/renderer/projects/switch-hold.ts:109`). Из беседы A щёлкнуть Pipeline Project-а B и, пока B открывается, вернуться
   в A: A переключается на Pipeline. Отменённый выбор ничего не открывает.
5. **«Opening …» мелькает** (`src/renderer/shell/ProjectSwitcher.tsx:66`), когда Project прочитан за несколько десятков миллисекунд. Показывать надпись и курсор
   ожидания после 150 мс; screen reader слышит её тогда же.
6. **Список моделей Session** (`src/renderer/session/composer/Pickers.tsx:74`). После смены account-а той же Session прежний список остаётся, если
   новое чтение не удалось; записи о закрытых Session-ах не убираются.

## Готово, когда

- [ ] Test на каждый пункт, красный без исправления.
- [ ] Прежние test-ы переключения Project-ов и камеры зелёные; `docs/features/projects.md` говорит то же, что код.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/renderer/canvas/sources/epics.ts`, `src/renderer/find/CanvasFind.tsx`, `src/renderer/canvas/follow-request.ts`, `src/renderer/projects/switch-hold.ts`, `src/renderer/shell/ProjectSwitcher.tsx`, `src/renderer/session/composer/Pickers.tsx`
