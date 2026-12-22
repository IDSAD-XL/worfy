# 09: Страница Habit-ов: всё поведение по влитому коду

Type: task
Status: claimed 2026-12-22T05:28Z
Branch: worfy-habits/09
Blocked by: 03, 04, 06, 07, 11
Source: [spec.md](../spec.md), «Что делаем», 7

Кто: агент. Глубина review — `low` (документы).

## Что делаем

1. `docs/features/habits.md`: hook `UserPromptSubmit` (кто получает, кто нет; текст владельца не меняется; Codex и
   одобрение hook-а), chip и popover, «Больше не спрашивай такое», лимиты, что Habit-ы не снимают (hook-и,
   встроенные проверки), ссылки на ADR-0126 и код.
2. Строка страницы в `docs/features/README.md`.

## Готово, когда

- [ ] `node scripts/check-feature-docs.mjs` — exit 0; каждая ссылка на код ведёт в существующий файл main.

## Где в коде

- `docs/features/habits.md`, `docs/features/README.md`
