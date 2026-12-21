# 09: Страница Habit-ов: всё поведение по влитому коду

Type: task
Status: open
Blocked by: 03, 04, 05, 06, 07
Source: [spec.md](../spec.md), «Что делаем», 7

Кто: агент. Глубина review — `low` (документы).

## Что делаем

1. `docs/features/habits.md`: дописывание (кто получает, кто нет), вырез при чтении, chip и popover, «Больше не
   спрашивай такое», лимиты, что Habit-ы не снимают (hook-и, встроенные проверки), ссылки на
   ADR-0126 и код.
2. Строка страницы в `docs/features/README.md`.

## Готово, когда

- [ ] `node scripts/check-feature-docs.mjs` — exit 0; каждая ссылка на код ведёт в существующий файл main.

## Где в коде

- `docs/features/habits.md`, `docs/features/README.md`
