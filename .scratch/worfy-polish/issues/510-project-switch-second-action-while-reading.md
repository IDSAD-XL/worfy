# 510 — Второе действие, пока Project читается: камера, надпись «Opening» и отменённое открытие

Type: task
Status: done 2026-12-27T19:01Z
PR: #3542
Branch: worfy-polish/510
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/canvas.test.tsx test/unit/switch-hold.test.tsx test/unit/session-view.test.tsx test/unit/show-family-toolbar.test.tsx test/unit/use-projects.test.tsx test/unit/sidebar-all-projects.test.tsx test/unit/epics-section-scope.test.tsx` exit 0 (371 passed); with src of the base exit 1 (50 failed) · mac - · 1ef2ea09bee3f663ee45981abc83f20fe9d983e1
  - evidence: review pass · PR #3536 · - - · 604594b388312ea7b17ab4b429080539ef549a68
- [ ] Прежние test-ы переключения Project-ов и камеры зелёные; `docs/features/projects.md` говорит то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` with the 332 test files of the touched modules (8753 passed), `node scripts/check-feature-docs.mjs` exit 0 · mac - · 1ef2ea09bee3f663ee45981abc83f20fe9d983e1
  - evidence: review pass · PR #3536 · - - · 604594b388312ea7b17ab4b429080539ef549a68
- [ ] CI PR-а зелёный.

## Где в коде

- `src/renderer/canvas/sources/epics.ts`, `src/renderer/find/CanvasFind.tsx`, `src/renderer/canvas/follow-request.ts`, `src/renderer/projects/switch-hold.ts`, `src/renderer/shell/ProjectSwitcher.tsx`, `src/renderer/session/composer/Pickers.tsx`

## Итог

Все шесть случаев воспроизведены test-ами, красными на `36b57a05c`, и исправлены.

1. **У камеры один открытый запрос** (`src/renderer/canvas/follow-request.ts`). Его открывают `focusEpic`, `focusCanvasNode` и
   `focusSessionNode`; новый запрос закрывает прежний, кто бы его ни сделал. Отдельных отметок «уже выполнен» у каждого из трёх
   мест больше нет. Session из sidebar входит в правило: до этого свежий ответ уводил камеру с неё обратно на Epic.
2. **Запрос к Node-у, которого ещё нет на Canvas,** остаётся открытым, пока Node не появится или не пройдут 60 кадров, и ответ чтения
   его не обрывает. По той же причине выполняется запрос, сделанный до того, как Canvas нарисован; раньше `CanvasFind.tsx` его
   пропускал. Повторно запрос не выполняется: Canvas, нарисованный заново, больше не возвращается к последней Session. Запрос к
   Epic-у на скрытом Canvas тоже закрывается через 60 кадров, а не ждёт следующего показа.
3. **Камера становится человека** после нажатия и прокрутки на Canvas, ⌘= и ⌘−, Tab (React Flow сам показывает Node, получивший фокус),
   перехода по находкам в ⌘F и «Show family». Отдельных клавиш сдвига у Canvas нет.
4. **Отменённое открытие ничего не открывает** (`switch-hold.ts`, `useProjects.ts`). `openProject` отвечает `null`, если вместо
   этого Project-а выбран другой; вызывающие тогда ничего не открывают и ничего не говорят. Это касается Pipeline, Pull requests, Ticket-а, Epic-а,
   Session, ADR, «N need you», палитры и Getting started. Ответ `null` даёт и окно Linked machine. Выбор
   считается с момента клика, а не с ответа main; отказ main выбором не считается. Для этого изменены места вызова вне списка
   файлов ticket-а.
5. **«Opening …» после 150 мс** (`SIGN_MS`): надпись, курсор ожидания, `aria-busy` и текст для screen reader-а. Ввод удерживается с первого
   момента. Если надпись уже видна и выбран третий Project, она сразу меняет имя, а не гаснет.
6. **Список моделей** уходит, если прочитать его заново не удалось, а записи о закрытых Session-ах убираются при следующем
   ответе `agent.models`.

Что стоит знать:

- Чтение моделей не удаётся и тогда, когда нет связи с Linked machine: список на это время сводится к «Default model» и
  выбранной модели, следующее открытие списка читает его снова.
- `useCapabilities.ts` хранит записи о закрытых Session-ах по-прежнему: ticket называет только список моделей.
- Курсор ожидания и надпись проверены в jsdom; e2e и окно Electron локально не запускались.
