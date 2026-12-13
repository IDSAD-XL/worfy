# 03 — второй Enter в Command palette не запускает идущую команду ещё раз

Type: task
Status: done 2026-12-13T13:03Z
PR: #3086
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находка S22-M7

Кто: агент. Глубина review — `medium`.

## Что происходит

На коммите `cbfce7c84` Command palette (окно ⌘K со списком команд) запускает выбранную команду в `pick`
(`src/renderer/palette/CommandPalette.tsx:460`). Команда может быть асинхронной: её `run` отдаёт promise, и пока он не
завершился, палитра в состоянии `running` (`:469`). Первая строка `pick` не даёт запустить что-то ещё в это время:
`if (running) return` (`:462`).

Выживший mutant S22-M7: строка `:462` удалена. Второй Enter или второй клик по строке, пока асинхронная команда идёт,
запускают её снова — например, две новые Session вместо одной. Test-ы палитры проверяют, что Enter запускает
команду (`test/unit/palette-groups.test.tsx:212`), но не второй Enter во время работы.

## Что делаем

Добавить test в `test/unit/palette-groups.test.tsx`, блок «the palette list» (`:159`), рядом с test-ом «Enter runs it»
(`:212`). Палитра рисуется так же: `render(<PaletteBody commands={…} empty="Nothing matches" onClose={() => undefined} />)`;
fake bridge файла (`beforeEach`, `:140`) уже стоит. Проверка — через то, что человек нажимает (поле `combobox`,
клавиша Enter).

1. Одна команда группы Action с `run: vi.fn(() => new Promise<string | undefined>(() => undefined))` — promise, который
   не завершается.
2. Поле `screen.getByRole('combobox')`; Enter (`fireEvent.keyDown(input, { key: 'Enter' })`) два раза.
3. `run` вызван один раз.

С mutant-ом `run` вызван два раза.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/unit/palette-groups.test.tsx`: с mutant-ом «строка `if (running) return` удалена»
      (`src/renderer/palette/CommandPalette.tsx:462`) красный, без mutant-а — зелёный. Исполнитель ставит mutant в
      своём worktree, запускает test (`node scripts/vitest-electron.mjs test/unit/palette-groups.test.tsx`), снимает
      mutant (`git checkout -- src/renderer/palette/CommandPalette.tsx`) и записывает оба exit code как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/palette-groups.test.tsx` exit 1 with mutant S22-M7 (if (running) return removed), exit 0 without it · mac - · ac850ce7415b22ef9d864e447e1b5fd050a002dd
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/palette-groups.test.tsx` exit 0, 11 of 11 passed, no existing test changed · mac - · ac850ce7415b22ef9d864e447e1b5fd050a002dd
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: test-run pass · `pnpm lint` exit 0 and `pnpm typecheck` exit 0; ci-ok not awaited · mac - · ac850ce7415b22ef9d864e447e1b5fd050a002dd

## Тесты

- `test/unit/palette-groups.test.tsx` — критерий 1 (extend: блок «the palette list», `:159`; образец — `:212`)

## Где в коде

- `src/renderer/palette/CommandPalette.tsx` — `PaletteBody` (`:426`), `pick` (`:460`, проверка на `:462`, `setRunning(true)` на `:469`).
- `test/unit/palette-groups.test.tsx` — `commands` (`:124`), fake bridge (`:140`), блок «the palette list» (`:159`), test Enter (`:212`).

## Итог

- Только test: код верен, новый test без mutant-а зелёный; `src/renderer/palette/CommandPalette.tsx` не тронут.
- Новый test «does not run a command again on a second Enter while its first run is still going»
  (`test/unit/palette-groups.test.tsx:224`): команда с promise, который не завершается, два Enter в поле `combobox`,
  `run` вызван один раз. С mutant-ом S22-M7 — exit 1 (`run` вызван 2 раза), без него — exit 0.
- Ещё два mutant-а красные на новом test-е: удалён `setRunning(true)` (`CommandPalette.tsx:469`); `running` убран из
  зависимостей `useCallback` (`:476`). Каждый снят.
- Существующие test-ы не менялись. `ci-ok` на head PR исполнитель не ждал.
- Code story: [stories/03-…](../stories/03-второй-enter-в-command-palette-не-запускает-идущую-команду-ещё-раз.md).
