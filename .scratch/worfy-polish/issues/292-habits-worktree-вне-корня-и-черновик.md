# 292 — Habits: Session в worktree вне корня Project-а их не получает; черновик пропадает и стирает набранное

Type: task
Status: done 2026-12-22T15:56Z
PR: #3280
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/app-registry-habits.test.ts test/contract/habits-hook.test.ts test/contract/habits-codex.test.ts --repeats 9` exit 0 · mac - · 89d59e9cbebed526f3636d6d1d4ff750b6354125
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/app-registry-habits.test.ts --repeats 9` exit 0 · mac - · b637c0e390646e97e97f79012b382b5edcc57f00
- [ ] Test: черновик, которому некуда открыться, сообщает об этом и не пропадает.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/habits-dont-ask.test.tsx --repeats 9` exit 0 · mac - · 89d59e9cbebed526f3636d6d1d4ff750b6354125
- [ ] Test: набранный текст не заменяется без действия владельца.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/habits-dont-ask.test.tsx --repeats 9` exit 0 · mac - · 89d59e9cbebed526f3636d6d1d4ff750b6354125
- [ ] Test: правка текста включённого Habit-а при 12 включённых принимается; двенадцатый так и не уходит в сообщение.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/habits-store.test.ts --repeats 9` exit 0 · mac - · 89d59e9cbebed526f3636d6d1d4ff750b6354125
- [ ] Test: число на chip-е равно числу Habit-ов, которые получит сообщение.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/habits-chip.test.tsx test/contract/habits-hook.test.ts --repeats 9` exit 0 · mac - · 89d59e9cbebed526f3636d6d1d4ff750b6354125
- [ ] Test: черновик с именем Masking не сохраняется, пока имя в нём стоит; причина видна.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/habits-store.test.ts test/unit/habits-dont-ask.test.tsx --repeats 9` exit 0 · mac - · 89d59e9cbebed526f3636d6d1d4ff750b6354125
- [ ] `docs/features/habits.md` описывает новое поведение; устаревшие комментарии об `enabledFor` исправлены; CI зелёный.
  - evidence: review pass · PR #3273 · - - · e6c03d7c7db88e1bfa44df7328fe97c155cee6ad

## Где в коде

- `src/main/agent/app-registry.ts` — `sessionHabitsOf`
- `src/main/habits/store.ts`, `src/main/habits/propose.ts`
- `src/renderer/session/HabitsChip.tsx`, `src/renderer/session/DontAskAgain.tsx`

## Итог

- Project у Session в git worktree вне корня ищется по общей папке git: `projectOfFolder` в
  `src/main/agent/app-registry.ts` читает её из файлов самого worktree (`claudeConfigKey`), без запуска git. Claude и
  Codex получают Habit-ы по одному и тому же пути. Отдельный clone репозитория Project-ом не считается.
- Worktree удалили посреди Session: Project, найденный для этой папки раньше, помнится, пока он в списке, поэтому Masking
  и Habit-ы не выключаются. Запоминается он при старте Session. После рестарта worfy памяти нет, но и продолжить Session
  в удалённой папке нельзя: Resume отказывает.
- Тот же поиск теперь у Masking (`appSessionMasking`). Иначе Habit, который раньше в такой worktree не доходил, ушёл бы
  модели без маски. Вместе с ним в такой Session маскируются и сообщения: раньше они уходили как есть.
- Черновик ждёт, пока его не возьмёт поле или не отбросит владелец. Нет chip-а его Project-а — остаётся toast с текстом
  черновика и «Discard draft»; popover откроется с ним, когда в Session view появится Session этого Project-а.
- Поле с текстом черновик не трогает: он стоит под полем с «Use draft» и «Discard».
- Предел 10 отказывает только в ещё одном включённом Habit-е; правка текста при 12 включённых принимается. Смена scope
  включённого тоже, если в Project-ах, куда он попадает, есть место.
- Что получит сообщение, решает одна функция `messageHabits` (`src/shared/habits.ts`), её спрашивают и main, и chip.
  Негодный текст помечен в popover-е: «not sent: bad text»; его можно укоротить в поле.
- Текст с именем Masking store не сохраняет и называет это имя в причине: и новый Habit, и правку, набранные руками
  тоже. Habit, сохранённый с таким именем раньше, по-прежнему уходит в сообщение.

gate fast не запускался: полный run делает CI. Собранное приложение локально не открывалось.
