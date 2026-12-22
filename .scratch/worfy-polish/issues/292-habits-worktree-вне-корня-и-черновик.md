# 292 — Habits: Session в worktree вне корня Project-а их не получает; черновик пропадает и стирает набранное

Type: task
Status: claimed 2026-12-22T13:35Z
Branch: worfy-polish/292
Blocked by: —
Source: отчёт PR #3264 (worfy-habits/09), дефекты кода, найденные при описании, 2026-12-22

Кто: агент. Глубина review — `medium`.

## Что происходит

1. Session, продолженная в git worktree рядом с корнем Project-а, Habit-ов не получает: `projectForCwd` сравнивает папку
   только с корнем. Chip при этом показывает «Habits · 3», потому что берёт Project у Node.
2. «Don't ask this again»: пока готовится черновик (до 60 с), владелец открыл Session другого Project-а — черновик
   пропадает без сообщения.
3. Черновик молча заменяет текст, уже набранный в «+ New habit».
4. Пока включено больше 10 Habit-ов (Project убран и добавлен обратно), store отказывает и в правке текста включённого.
5. Chip считает и Habit с негодным текстом, вписанный в файл руками, хотя в сообщение он не попадёт.
6. Запрос черновика идёт мимо Masking: имя вида `‹EMAIL_1›` из вопроса агента может попасть в сохранённый Habit, где в
   другой Session оно ничего не значит.

## Готово, когда

- [ ] Test: Session в worktree вне корня получает Habit-ы своего Project-а, на Claude и на Codex.
- [ ] Test: черновик, которому некуда открыться, сообщает об этом и не пропадает.
- [ ] Test: набранный текст не заменяется без действия владельца.
- [ ] Test: правка текста включённого Habit-а при 12 включённых принимается; двенадцатый так и не уходит в сообщение.
- [ ] Test: число на chip-е равно числу Habit-ов, которые получит сообщение.
- [ ] Test: черновик с именем Masking не сохраняется, пока имя в нём стоит; причина видна.
- [ ] `docs/features/habits.md` описывает новое поведение; устаревшие комментарии об `enabledFor` исправлены; CI зелёный.

## Где в коде

- `src/main/agent/app-registry.ts` — `sessionHabitsOf`
- `src/main/habits/store.ts`, `src/main/habits/propose.ts`
- `src/renderer/session/HabitsChip.tsx`, `src/renderer/session/DontAskAgain.tsx`
