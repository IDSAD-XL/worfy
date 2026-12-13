# 04 — Transcript index видит Run-ы второй папки Claude: test-ы на `answersOf` и `runFile`

Type: task
Status: done 2026-12-13T04:04Z
PR: #2917
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — HIGH», находки H4 и H5

Кто: агент. Глубина review — `low`.

## Что происходит

На базовом коммите `9bd6ece6f` transcript index (фоновый индекс файлов transcript-ов Claude Code, из которого usage и
ledger считают стоимость) читает все папки Claude Code машины, по одной на аккаунт:

- `src/main/usage/transcript-index/protocol.ts:122-130` — `answersOf`; `:126` — `const homes = transcripts?.homes ??
  [claudeHome()]`. Эти `homes` получают чтение Run-ов (`RunReads`, `:127`) и ledger (`:129`).
- `:87-90` — `runFile`: путь transcript-а Session Run-а в первой из папок, где файл есть (`:89`), иначе путь в первой.

Выжившие mutant-ы, test-ы с ними зелёные:

- H4: `homes` обрезан до первой папки (`:126`). Run-ы и ledger второго аккаунта Claude тихо пропадают.
- H5: `runFile` всегда возвращает путь в первой папке (`:89`). Transcript Run-а из второй папки не читается.

Человек со вторым аккаунтом Claude не видит его Run-ов и их стоимости, и ни одной ошибки нет. Ни один test transcript
index не использует две папки Claude.

## Что делаем

Добавить test-ы в `test/contract/transcript-index-failed-reads.test.ts` (файл уже импортирует `indexedAgentFs` из
`protocol.ts`):

1. `runFile([a, b], root, session)`, файл transcript-а есть только в `b`: возвращён путь в `b`.
2. `answersOf` над индексом с двумя папками, Run лежит во второй: ответ о Run-ах находит его.

Если `answersOf` проще позвать через worker, второй test ложится в `test/contract/transcript-index-worker.test.ts`, и
это записывается в «Итог». Если test-ы покажут, что код и сейчас неверен, код исправляется в том же PR, и это тоже
записывается в «Итог».

## Готово, когда

- [ ] Test 1: с mutant-ом H5 (`runFile` возвращает `paths[0]`, `src/main/usage/transcript-index/protocol.ts:89`) он
      красный, без mutant-а — зелёный. Test 2: с mutant-ом H4 (`homes` обрезан до первой папки, `:126`) он красный, без
      mutant-а — зелёный. Исполнитель ставит каждый mutant отдельно в своём worktree, запускает test
      (`node scripts/vitest-electron.mjs test/contract/transcript-index-failed-reads.test.ts`), снимает mutant
      (`git checkout`) и записывает оба exit code каждого как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/transcript-index-failed-reads.test.ts` exit 0; mutant H5 (runFile returns paths[0]) exit 1, both new tests red; mutant H4 (homes sliced to the first folder) exit 1, the answersOf test red · mac - · 600d517e9a71a918c5d3530f4a4d8ef21884b991
  - evidence: review pass · PR #2917 · - - · 4258578e1ec1aff1b391c03d6b427b681a9369d9
- [ ] Ни один существующий test не изменён; остальные test-ы файла и `test/contract/transcript-index-worker.test.ts`
      зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/transcript-index-failed-reads.test.ts test/contract/transcript-index-worker.test.ts` exit 0 · mac - · 600d517e9a71a918c5d3530f4a4d8ef21884b991
  - evidence: review pass · PR #2917 · - - · 4258578e1ec1aff1b391c03d6b427b681a9369d9
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/49058263178/job/150909628885 · ci - · 4258578e1ec1aff1b391c03d6b427b681a9369d9

## Тесты

- `test/contract/transcript-index-failed-reads.test.ts` — критерии 1 и 2 (extend)
- `test/contract/transcript-index-worker.test.ts` — критерий 2 (без изменений, если test 2 лёг в первый файл)

## Где в коде

- `src/main/usage/transcript-index/protocol.ts` — `runFile` (`:87`), `answersOf` (`:122`), `homes` (`:126`).
- `test/contract/transcript-index-failed-reads.test.ts` — импорт из `protocol.ts` (`:12`).

## Итог

- Оба test-а легли в `test/contract/transcript-index-failed-reads.test.ts`, раздел «a Run in the second Claude Code
  folder» (`:352`); `test/contract/transcript-index-worker.test.ts` не менялся. Существующие test-ы не тронуты.
- Test 1 (`:371`): `runFile([first, second], root, session)`, transcript лежит только во второй папке — возвращён путь
  во второй.
- Test 2 (`:375`): `answersOf` над `TranscriptIndex` с `homes: [first, second]`, вопрос `ledgerSessions` со scope
  `run`. Run (не live) читается через `RunReads` с `homes` индекса, затем путь Session-а берёт `runFile`. Ответ — Session
  Run-а с путём во второй папке. Worker не понадобился: `answersOf` вызывается прямо.
- Mutant H5 (`runFile` возвращает `paths[0]`, `protocol.ts:89`): exit 1, красные оба новых test-а. Mutant H4 (`homes`
  обрезан `.slice(0, 1)`, `protocol.ts:126`): exit 1, красный test 2. Без mutant-ов — exit 0.
- Код и сейчас верен: test-ы зелёные на базе, `src/` не менялся.
