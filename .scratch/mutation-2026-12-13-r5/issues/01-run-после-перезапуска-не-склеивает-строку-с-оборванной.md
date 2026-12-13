# 01 — Run после перезапуска не склеивает свою строку с оборванной

Type: task
Status: done 2026-12-13T08:51Z
PR: #3027
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — HIGH», находка H1

Кто: агент. Глубина review — `medium`.

## Что происходит

На коммите `33e8393fb` Run Autopilot-а, который перезапуск app оборвал, продолжается в своём же файле journal-а:
`reopenRun` (`src/main/autopilot/journal.ts:197`) открывает файл, handler Autopilot-а зовёт его через `reopenJournal`
(`src/main/ipc/autopilot.ts:252`). Если app убили посреди записи, последняя строка файла оборвана и не кончается `\n`.
`:203` дописывает перевод строки: `if (text !== '' && !text.endsWith('\n')) await appendFile(file, '\n')`, и первая новая
строка Run-а стоит отдельно. `parseJournal` (`src/shared/autopilot/journal.ts:995`) читает файл по строкам и
нечитаемую пропускает.

Выживший mutant: условие на `:203` → `if (false)`. Test-ы остаются зелёными: ни один test не вызывает `reopenRun` над
файлом с оборванной последней строкой (`test/contract/autopilot-journal.test.ts` его даже не импортирует, `:8`). С
таким кодом первая новая строка приклеивается к оборванной: обе нечитаемы, и состояние Run-а после перезапуска молча
неверное (например, пропадает `run-continued`).

## Что делаем

Добавить test в `test/contract/autopilot-journal.test.ts`, в блок `openRun and append` (`:104`): `openRun` с
`WORFY_DATA_DIR` во временной папке, одна строка через `append`, потом в конец файла дописать оборванную строку
`{"at":"2026-12-13T10:00:00.000Z","kind":` без `\n` (`appendFileSync`, уже импортирован, `:4`). Затем `reopenRun` (добавить
в импорт, `:8`) того же run id и `append` события `run-continued` → `readRun` того же run id находит событие
`run-continued`; оборванная строка — единственная пропущенная.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/contract/autopilot-journal.test.ts`: с mutant-ом «условие на `:203` → `if (false)`»
      (`src/main/autopilot/journal.ts:203`) он красный, без mutant-а — зелёный. Исполнитель ставит mutant в своём
      worktree, запускает test (`node scripts/vitest-electron.mjs test/contract/autopilot-journal.test.ts`), снимает
      mutant (`git checkout -- src/main/autopilot/journal.ts`) и записывает оба exit code как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/autopilot-journal.test.ts` exit 1 with the mutant (if (false) for the newline guard, src/main/autopilot/journal.ts:203), exit 0 without it · mac - · 64f516c32b833e2372cb34107e5b22d46b00f133
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/autopilot-journal.test.ts` exit 0, 27 tests; git diff shows only an added test and its import · mac - · 64f516c32b833e2372cb34107e5b22d46b00f133
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: test-run pass · `pnpm lint` exit 0, `pnpm typecheck` exit 0 · mac - · 64f516c32b833e2372cb34107e5b22d46b00f133

## Тесты

- `test/contract/autopilot-journal.test.ts` — критерии 1 и 2 (extend: блок `openRun and append`, `:104`; импорт `:8`)

## Где в коде

- `src/main/autopilot/journal.ts` — `reopenRun` (`:197`), перевод строки после оборванной (`:203`).
- `src/main/ipc/autopilot.ts` — вызов `reopenRun` при продолжении Run-а (`:252`).
- `src/shared/autopilot/journal.ts` — `parseJournal` (`:995`).
- `test/contract/autopilot-journal.test.ts` — импорт (`:8`), блок `openRun and append` (`:104`).

## Итог

- Добавлен test `a reopened run ends a torn last line first…` в `test/contract/autopilot-journal.test.ts:242`, в блок
  `openRun and append`; `reopenRun` добавлен в импорт (`:8`). Test открывает Run, пишет строку `resumed`, дописывает
  оборванную строку `{"at":"2026-12-13T10:00:00.000Z","kind":` без `\n`, вызывает `reopenRun` того же run id и
  дописывает `run-continued`. `readRun` должен найти `run-started`, `resumed`, `run-continued` и пропустить ровно одну
  строку.
- Код верен и сейчас: без mutant-а test зелёный (exit 0, 27 test-ов файла). Код не менялся.
- Названный mutant (условие на `src/main/autopilot/journal.ts:203` → `if (false)`) — test красный, exit 1: новая строка
  приклеивалась к оборванной, `run-continued` пропадал.
- Ещё один mutant, тоже красный (exit 1): `appendFile(file, '')` вместо `appendFile(file, '\n')` на той же строке.
- Существующие test-ы не тронуты. Gate не запускался (по брифу: на этом Mac он зависает); `pnpm lint` и
  `pnpm typecheck` — exit 0.
