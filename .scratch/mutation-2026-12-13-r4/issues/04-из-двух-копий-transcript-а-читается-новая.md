# 04 — Из двух копий transcript-а читается новая

Type: task
Status: claimed 2026-12-13T05:09Z
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — HIGH», находка H4

Кто: агент. Глубина review — `medium`.

## Что происходит

На коммите `7e9837745` transcript одной Session может лежать в двух папках Claude Code (одну папку скопировали в
другую, worfy-polish ticket 234). `olderCopies` (`src/main/work-track/transcripts.ts:683`) возвращает копии, которые
читать не надо: у каждой Session остаётся одна, самая новая по mtime. `:696` выбирает её:
`(stamp?.mtimeMs ?? -Infinity) > (stamps[newest]?.mtimeMs ?? -Infinity)`. Этой функцией пользуются Work track
(`readClaude`, `:703`, вызов на `:724`; `sessionFiles`, `:791`, вызов на `:802`) и Limits ledger (`src/main/usage/other-projects.ts:144`).

Выживший mutant: `>` → `<`. Test-ы остаются зелёными: ни один test не кладёт две копии одного transcript-а с разным
mtime. С таким кодом читается старая копия: Work track и Limits ledger молча показывают устаревшие числа (turn-ы и
расход после копирования не видны). Происходит только у Session, transcript которой лежит в двух папках.

## Что делаем

Добавить test в `test/contract/work-track-transcripts.test.ts`: `olderCopies` (импорт из
`src/main/work-track/transcripts.ts`) над двумя папками с одним файлом Session (`<id>.jsonl`) и stub-ом `stat`, который
даёт первой копии mtime 1, второй — mtime 2 → в ответе ровно копия с mtime 1. И в обратном порядке папок — тот же
ответ.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/contract/work-track-transcripts.test.ts`: с mutant-ом «`>` → `<`»
      (`src/main/work-track/transcripts.ts:696`) он красный, без mutant-а — зелёный. Исполнитель ставит mutant в своём
      worktree, запускает test (`node scripts/vitest-electron.mjs test/contract/work-track-transcripts.test.ts`),
      снимает mutant (`git checkout -- src/main/work-track/transcripts.ts`) и записывает оба exit code как evidence.
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/contract/work-track-transcripts.test.ts` — критерии 1 и 2 (extend: новый блок; импорт с `:19`)

## Где в коде

- `src/main/work-track/transcripts.ts` — `olderCopies` (`:683`), выбор самой новой копии (`:696`), вызовы в `readClaude` (`:724`) и `sessionFiles` (`:802`).
- `src/main/usage/other-projects.ts` — второй пользователь `olderCopies` (`:144`).
- `test/contract/work-track-transcripts.test.ts` — импорт (`:19`), блок `the transcripts of every Session of a Project over a period` (`:86`).
