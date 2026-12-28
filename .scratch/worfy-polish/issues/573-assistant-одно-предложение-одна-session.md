# 573: Одно предложение Assistant-а начинает одну Session, и остатки одного экрана на двух Machine

Type: task
Status: open
Blocked by: None — can start immediately
Source: review worfy-assistant-home/03 (PR #3565), находки уровня low, 2026-12-28

Кто: агент. Глубина review — `medium`.

## Что делаем

1. Предложение, которое worfy сделала сама (`proposalId: null`), держится по пункту: Start на обеих Machine сразу даёт одну Session (`src/main/assistant/window/view.ts:1043`).
2. Пометка «началось» снимается после записи файла, переживает перезапуск и уходит, когда Assistant заменил текст (`view.ts:310`, `:1050-1051`).
3. Карточка настройки с правилом Demo Project-а не уходит на другую Machine (`view.ts:407`).
4. Summary закрыли, пока связи не было меньше 10 s: `home` перестаёт его писать (`src/main/assistant/home/forward.ts:260`).
5. Меню Snooze не открывается само, когда вернулся Full access (`src/renderer/assistant/parts.tsx:80`). Отказ при открытом Prepare называет Machine по имени (`home.ts:45`). Поле не теряет фокус при обрыве связи (`AssistantPanel.tsx:638`). Имя Machine в 50 символов не выталкивает Start (`PrepareDialog.tsx:77,118`).

## Готово, когда

- [ ] Пункты 1–5: test на каждый, красный без исправления.
- [ ] `docs/features/assistant.md` и русская страница верны. CI PR-а зелёный.

## Где в коде

- `src/main/assistant/window/view.ts`, `home/forward.ts`; `src/renderer/assistant/`
