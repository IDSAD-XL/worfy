# 06: Chip «Habits · N» у поля ввода и команда «Add habit…»

Type: task
Status: done 2026-12-20T18:14Z
PR: #3187
Branch: worfy-habits/06
Blocked by: 02
Source: [spec.md](../spec.md), «Что делаем», 4; «Решения владельца», 3

Кто: агент. Глубина review — `medium`.

## Что происходит

У поля ввода есть pickers модели, effort и режима (`src/renderer/session/composer/Pickers.tsx`). Command palette —
`src/renderer/palette/commands.ts`. UI Habit-ов нет; владельцу неудобно лезть в настройки Project-а.

## Что делаем

1. Chip рядом с pickers: «Habits · N» (N — включённые для Project-а этой Session); без Project-а — скрыт.
2. Popover по клику: список Habit-ов (переключатель, текст с правкой в одну строку, область «этот Project / все»,
   удалить), поле «+ новый Habit» с проверкой длины (счётчик знаков до 120). Ошибка хранилища — текстом в popover.
3. Command palette: «Add habit…» открывает тот же popover с фокусом в поле.
4. Клавиатура: Esc закрывает, Enter сохраняет строку.

## Готово, когда

- [ ] Unit test `habits-chip.test.tsx`: chip показывает число включённых; добавление, выключение, правка, удаление
      вызывают IPC с нужными аргументами; 121-й знак не принимается.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/habits-chip.test.tsx` exit 0 · mac - · 388913cd11a418d50546ddc939288f165494f1e4
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/habits-chip.test.tsx` exit 0 · mac - · 344d3681f2d1adab284d932f55a7be0ccdce9981
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/habits-chip.test.tsx` exit 0 · mac - · a00e65cde6f0e43345db1b89ca3c3e8c59f36451
- [ ] Test: команда palette открывает popover.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/habits-chip.test.tsx` exit 0 · mac - · 388913cd11a418d50546ddc939288f165494f1e4
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/habits-chip.test.tsx` exit 0 · mac - · 344d3681f2d1adab284d932f55a7be0ccdce9981
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/habits-chip.test.tsx` exit 0 · mac - · a00e65cde6f0e43345db1b89ca3c3e8c59f36451
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0.
  - evidence: gate pass · `gate fast` exit 0 · mac - · 388913cd11a418d50546ddc939288f165494f1e4
  - evidence: gate pass · `gate fast` exit 0 · mac - · 344d3681f2d1adab284d932f55a7be0ccdce9981
  - evidence: gate pass · `gate fast` exit 0 · mac - · a00e65cde6f0e43345db1b89ca3c3e8c59f36451
- [ ] (вручную) Снимок экрана: chip и открытый popover в светлой и тёмной теме.
  - needs: mac dev

## Test-ы

- `test/unit/habits-chip.test.tsx` (new)

## Где в коде

- `src/renderer/session/composer/Habits.tsx` (new), `src/renderer/session/composer/Pickers.tsx`
- `src/renderer/palette/commands.ts`
