# 09: Страница Habit-ов: всё поведение по влитому коду

Type: task
Status: done 2026-12-22T05:45Z
PR: #3248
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
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0 · mac - · d7214b09728fbcb381fa664dfe7328aa3b314233

## Где в коде

- `docs/features/habits.md`, `docs/features/README.md`

## Итог

- `docs/features/habits.md` сверена с кодом и test-ами целиком. Добавлено: что Habit-ы не снимают; полный список тех, кто
  их не получает (Session в папке вне корня Project-а, Assistant); когда список получает Claude, а когда Codex; что
  выключенный Habit остаётся у прошлых сообщений Claude; отказ править включённый Habit, пока их больше 10; файл,
  исправленный руками или недоступный; карточка вопроса в Needs you; что бывает с черновиком, если chip-а Project-а уже
  нет; placeholder-ы Masking в черновике; ссылка на ADR-0126.
- Исправлено на странице: чтение для сообщения идёт через `sessionHabitsOf`, а не через `enabledFor` store-а; tooltip
  chip-а не называет число; источник `repeat` никто не пишет.
- `docs/features/README.md`: строка страницы.
- Дефекты кода, найденные при чтении, названы в отчёте и в PR; код не менялся.
