# 514 — Кнопка настроек Assistant-а в его разделе

Type: task
Status: open
Blocked by: —
Source: просьба владельца, 2026-12-28: «кнопку настройки ассистента размести где-то в табе самого ассистента»

Кто: агент. Глубина review — `low`.

## Что происходит и что делаем

Настройки Assistant-а стоят в Settings, раздел Assistant. Из раздела Assistant-а в sidebar туда ничего не ведёт: нужно открыть
Settings и найти раздел в списке.

В строке состояния под заголовком («Watching 3 Projects») справа появляется шестерёнка «Assistant settings». Она открывает Settings сразу
на разделе Assistant. Строка видна над всеми четырьмя вкладками и при выключенном Assistant-е: включают его тоже там.

## Готово, когда

- [ ] На каждой из четырёх вкладок и при выключенном Assistant-е кнопка «Assistant settings» открывает Settings на разделе Assistant; test красный
  без кнопки.
- [ ] Шестерёнка одна на rail и на раздел, без второго рисунка; кнопка не ломает строку состояния в узком sidebar в обеих темах (screenshot).
- [ ] `docs/features/assistant.md` говорит о кнопке; CI PR-а зелёный.
- [ ] (вручную) Владелец смотрит на кнопку в Stable: она там, где её ждёшь, и открывает настройки Assistant-а.
  - needs: mac stable

## Где в коде

- `src/renderer/assistant/AssistantPanel.tsx`, `src/renderer/assistant/assistant.css`, `src/renderer/theme/GearIcon.tsx`, `src/renderer/shell/Sidebar.tsx`

## Итог

Кнопка стоит в `Status` (`AssistantPanel.tsx`) и вызывает `openSettings('AssistantSection')`. Рисунок шестерёнки переехал из `Sidebar.tsx` в
`theme/GearIcon.tsx`, им пользуются оба места. В окне Linked machine раздел показывает только строку о том, что Assistant работает на своей
машине: кнопки там нет.
