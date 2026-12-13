# 04 — Из двух копий transcript-а читается новая

Type: task
Status: done 2026-12-13T08:51Z
PR: #3027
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/work-track-transcripts.test.ts` exit 1 with the mutant > to < at src/main/work-track/transcripts.ts:696, exit 0 without it · mac - · 4fadcc24ba6d758fb521f6a180ff18363beb0826
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/work-track-transcripts.test.ts` exit 1 with the path-compare mutant each[index] < each[newest] at src/main/work-track/transcripts.ts:696, exit 1 with > to <, exit 0 without a mutant (review r1) · mac - · 82f74e2541f84f113727596801205bd410148978
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` over the 12 contract test files importing src/main/work-track/transcripts.ts exit 0 (229 passed, 1 skipped); git diff origin/main touches no existing test · mac - · 4fadcc24ba6d758fb521f6a180ff18363beb0826
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/contract/work-track-transcripts.test.ts` — критерии 1 и 2 (extend: новый блок; импорт с `:19`)

## Где в коде

- `src/main/work-track/transcripts.ts` — `olderCopies` (`:683`), выбор самой новой копии (`:696`), вызовы в `readClaude` (`:724`) и `sessionFiles` (`:802`).
- `src/main/usage/other-projects.ts` — второй пользователь `olderCopies` (`:144`).
- `test/contract/work-track-transcripts.test.ts` — импорт (`:19`), блок `the transcripts of every Session of a Project over a period` (`:86`).

## Итог

- Новый test `test/contract/work-track-transcripts.test.ts:203` («passes over the copy with the older modification time,
  whichever folder comes first»): `olderCopies` над двумя папками, в обеих — transcript Session-а A; stub `stat` даёт
  первой копии mtime 1, второй — mtime 2. В ответе ровно копия с mtime 1, в обоих порядках папок. Session B лежит в
  одной папке, а `notes.txt` — не transcript: ни то, ни другое в ответ не попадает.
- Код верен и сейчас: test без mutant-а зелёный (exit 0), код не менялся.
- Mutant «`>` → `<`» (`src/main/work-track/transcripts.ts:696`) — test красный, exit 1: в ответе новая копия.
- Mutant «`index !== newest` → `index === newest`» (`:697`) — красный, exit 1.
- Mutant «`each.length < 2` → `each.length < 3`» (`:693`) — красный, exit 1: ни одна копия не пропускается.
- Существующие test-ы не менялись: в импорт добавлены `olderCopies` и тип `Stamp`, новый блок `describe` стоит
  отдельно.

### Rework r1

- Review r1: в первом test-е старая копия всегда лежала в первой папке, и mutant, который выбирает копию по пути
  (`each[index]! < each[newest]!`, `src/main/work-track/transcripts.ts:696`), оставлял файл зелёным.
- Новый test `test/contract/work-track-transcripts.test.ts:210` («picks the newest copy by modification time, not by
  its folder»): mtime переставлены, старшая копия во второй папке; в ответе `join(second, ...)`, в обоих порядках папок.
- Mutant по пути — exit 1 (красный новый test); mutant «`>` → `<`» — exit 1 (красные оба test-а); без mutant-а — exit 0,
  12 test-ов.
