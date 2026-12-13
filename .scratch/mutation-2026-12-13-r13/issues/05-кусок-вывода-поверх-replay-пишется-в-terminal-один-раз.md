# 05 — кусок вывода, который перекрывает replay, пишется в Terminal один раз

Type: task
Status: done 2026-12-13T13:03Z
PR: #3086
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находка S22-M4

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `cbfce7c84` Terminal Node, открываясь, сначала рисует сохранённый вывод shell-а (replay), потом пишет живые
куски `terminal.output`. Main нумерует каждый кусок длиной всего вывода до его конца (`end`), а view помнит, сколько
уже написано (`written`). `write` (`src/renderer/canvas/nodes/TerminalNode.tsx:318`) пропускает кусок, который replay
уже содержит целиком (`:319`), а у куска, который перекрывает написанное, пишет только новую часть:
`terminal.write(start < written ? chunk.slice(written - start) : chunk)` (`:321`).

Выживший mutant S22-M4: `start < written ? chunk.slice(written - start) : chunk` → `chunk`. Кусок, который начинается
внутри уже показанного replay, пишется целиком, и человек видит часть вывода shell-а дважды. Test-ы
`test/unit/terminal-replies.test.tsx` идут через настоящий `TerminalRegistry`, а он не шлёт перекрывающих кусков
(`pty.print` нумерует их сам).

## Что делаем

Добавить test в `test/unit/terminal-replies.test.tsx`, блок «output after the shell exited on its own» (`:528`) или
новый блок рядом. Проверка — через текст на экране Terminal-а (`firstLine`, `:625`).

1. Helper `terminal()` (`:183`) держит `sink` (`:202`) у себя. Вернуть из него ещё и `sink` — новое поле в объекте
   ответа (`:245`); существующие test-ы его не берут и не меняются.
2. `const { pty, sink } = await terminal()`; `pty.print('abc')` — это replay (конец 3); `const { xterm } = await mount()`
   (`:249`).
3. `act(() => sink.output('bcd', 4))`, дождаться разбора (`parsed(xterm)`, `:259`) → `firstLine(xterm)` — `abcd`.

С mutant-ом на экране `abcbcd`.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/unit/terminal-replies.test.tsx`: с mutant-ом «`start < written ? chunk.slice(written - start) : chunk`
      → `chunk`» (`src/renderer/canvas/nodes/TerminalNode.tsx:321`) красный, без mutant-а — зелёный. Исполнитель ставит
      mutant в своём worktree, запускает test (`node scripts/vitest-electron.mjs test/unit/terminal-replies.test.tsx`),
      снимает mutant (`git checkout -- src/renderer/canvas/nodes/TerminalNode.tsx`) и записывает оба exit code как
      evidence.
  - evidence: test-run pass · with mutant S22-M4 (`chunk` written whole) `node scripts/vitest-electron.mjs test/unit/terminal-replies.test.tsx` exit 1 (abcbcd), without it exit 0 · mac - · cedc003c3d157acaab47010fd30d91a44215eba8
- [ ] Ни один существующий test не изменён (helper `terminal()` только отдаёт ещё одно поле); остальные test-ы файла
      зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/terminal-replies.test.tsx` exit 0, 22 tests · mac - · cedc003c3d157acaab47010fd30d91a44215eba8
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: test-run pass · `pnpm lint` exit 0, `pnpm typecheck` exit 0 · mac - · cedc003c3d157acaab47010fd30d91a44215eba8

## Тесты

- `test/unit/terminal-replies.test.tsx` — критерий 1 (extend: `terminal`, `:183`; блок «output after the shell exited on its own», `:528`)

## Где в коде

- `src/renderer/canvas/nodes/TerminalNode.tsx` — `written` (`:316`), `write` (`:318`, пропуск на `:319`, срез на `:321`), подписка на `terminal.output` (`:325`).
- `test/unit/terminal-replies.test.tsx` — `terminal` (`:183`, `sink` на `:202`, ответ на `:245`), `mount` (`:249`), `parsed` (`:259`), `firstLine` (`:625`).

## Итог

- Новый блок «a chunk that overlaps the kept output» (`test/unit/terminal-replies.test.tsx:603`): replay `abc`
  (конец 3), затем кусок `bcd` с концом 4 прямо через `sink.output`; на экране Terminal-а первая строка `abcd`.
- Helper `terminal()` отдаёт ещё поле `sink` (`:245`); существующие test-ы не изменены.
- Mutant S22-M4 (`chunk` целиком) — exit 1, на экране `abcbcd`; второй mutant (`chunk.slice(start)` вместо
  `chunk.slice(written - start)`) — exit 1, `abccd`; без mutant-а — exit 0, 22 test-а.
- Код верен и сейчас: правки в `src/renderer/canvas/nodes/TerminalNode.tsx` нет.
