# 572: Acceptance говорит, что последнее чтение не удалось, и мелочи 543

Type: task
Status: open
Blocked by: 543
Source: review worfy-polish/543 (PR #3585), находки уровня low, 2026-12-28

Кто: агент. Глубина review — `low`.

## Что делаем

1. Папку Project-а перенесли или отключили диск: сохранённые проверки остаются, и рядом стоит строка, что последнее чтение не удалось, с причиной (`src/main/acceptance/service.ts:279-285`).
2. Причина неудачного чтения стирается для каждого Project-а не из списка (`service.ts:266`), и это держит test.
3. Обводка карточки Schedule уходит вместе с фокусом и не возвращается от щелчка (`src/renderer/schedules/open.ts:18`).

## Готово, когда

- [ ] Пункты 1–3: test на каждый, красный без исправления.
- [ ] `docs/features/acceptance.md` и русская страница говорят про строку. CI PR-а зелёный.

## Где в коде

- `src/main/acceptance/service.ts`, `src/renderer/acceptance/AcceptanceView.tsx`, `src/renderer/schedules/open.ts`
