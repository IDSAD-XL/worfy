# 07: «Больше не спрашивай такое»: Habit из вопроса агента

Type: task
Status: claimed 2026-12-20T18:15Z
Branch: worfy-habits/07
Blocked by: 02, 06
Source: [spec.md](../spec.md), «Что делаем», 5

Кто: агент. Глубина review — `medium`.

## Что происходит

Вопрос агента приходит карточкой (`src/renderer/session/QuestionCard.tsx`, AskUserQuestion) или текстом в конце хода
(`src/renderer/session/Transcript.tsx`). Именно здесь владелец видит «тупую» остановку. One-shot вызов модели есть
(`src/main/vendors/claude/one-shot.ts`).

## Что делаем

1. На карточке вопроса — действие «Больше не спрашивай такое»; на последнем сообщении агента, если ход закончился
   вопросом (последний абзац кончается «?») и Session ждёт владельца, — то же действие.
2. `src/main/habits/propose.ts`: one-shot вызов (самая дешёвая модель) с вопросом и ответом владельца → одна фраза
   до 120 знаков в повелительном наклонении; ответ длиннее или многострочный — обрезка не делается, предлагается
   текст вопроса как черновик.
3. Черновик открывается в редакторе popover-а Ticket-а 06 с областью «этот Project»; сохраняет только владелец.
   Источник — `question`.

## Готово, когда

- [ ] Contract test `habits-propose.test.ts`: поддельный one-shot возвращает фразу → черновик; длинный ответ →
      черновик из вопроса; ошибка вызова → черновик из вопроса, без падения.
- [ ] Test (renderer): действие есть на карточке вопроса и на последнем сообщении с вопросом; нет на сообщении без
      вопроса и не в последнем.
- [ ] Test: черновик не сохраняется без нажатия владельца.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0.

## Test-ы

- `test/contract/habits-propose.test.ts` (new); renderer test рядом с QuestionCard

## Где в коде

- `src/renderer/session/QuestionCard.tsx`, `src/renderer/session/Transcript.tsx`
- `src/main/habits/propose.ts` (new), `src/main/vendors/claude/one-shot.ts` (только вызов)
