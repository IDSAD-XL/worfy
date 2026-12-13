# 01 — ответ 408 на Submit review оставляет отметку «не подтверждено»: второй Submit не публикует копию

Type: task
Status: done 2026-12-13T13:03Z
PR: #3086
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находка S21-M1

Кто: агент. Глубина review — `medium`.

## Что происходит

На коммите `cbfce7c84` Submit review (публикация черновика review на GitHub) делает один POST
`repos/<repo>/pulls/<n>/reviews` (`src/main/github/pr-review-submit.ts:242`). Если POST упал, `refusedByGithub`
(`:433`) решает, отказал ли GitHub: статус 4xx — отказ, ничего не создано, но 408 (timeout) — не отказ:
`if (status === undefined || !status.startsWith('4') || status === '408') return null` (`:435`). Не отказ — значит,
review мог дойти: черновик возвращается в `draft` с причиной `UNCONFIRMED` и сохраняет отметку `submittingAt`
(`:246`–`:251`; при отказе она удаляется на `:252`). Следующий Submit с такой отметкой сначала ищет review на GitHub
(`:171`–`:186`) и, пока GitHub его не показал, отказывает с `NOT_LISTED_YET` (`:186`).

Выживший mutant S21-M1: `|| status === '408'` удалено. Ответ 408 на POST считается отказом GitHub, `submittingAt`
удаляется, и следующий Submit публикует review ещё раз — на PR две копии одного review. Test-ы файла проверяют 500,
502 и 422, а 408 — нет.

## Что делаем

Добавить test в `test/contract/pr-review-submit.test.ts`, блок «Submit review» (`:189`), рядом с test-ом про GitHub 500
(`:285`, его форма — образец). Stand-in `gh` (`test/fixtures/gh/gh-stub.mjs`, `postReview` — `:499`) уже умеет
отвечать любым статусом: `reviews: { status: 408 }` даёт «(HTTP 408)».

1. `const s = await setup(draftOf([{ comment: comments[0]!, by: 'person' }]), { reviews: { status: 408 } })`
   (`setup` — `:131`, `draftOf` — `:117`); `input = shown({ event: 'COMMENT', body: 'Body.', comments })`.
2. `s.submitter.submit(s.root, API, PR, input)` → `outcome: 'failed'`, `reason` содержит `UNCONFIRMED`;
   `s.onDisk()` — `state: 'draft'` и `submittingAt` есть.
3. Второй Submit сразу → `outcome: 'refused'`, `reason` содержит `NOT_LISTED_YET`; `s.writes()` — один POST.

С mutant-ом на шаге 2 `submittingAt` нет, а на шаге 3 уходит второй POST.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/contract/pr-review-submit.test.ts`: с mutant-ом «`|| status === '408'` удалено»
      (`src/main/github/pr-review-submit.ts:435`) красный, без mutant-а — зелёный. Исполнитель ставит mutant в своём
      worktree, запускает test (`node scripts/vitest-electron.mjs test/contract/pr-review-submit.test.ts`), снимает
      mutant (`git checkout -- src/main/github/pr-review-submit.ts`) и записывает оба exit code как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/pr-review-submit.test.ts` exit 0 without the mutant; exit 1 with `|| status === '408'` removed (src/main/github/pr-review-submit.ts:435) · mac - · 0ad7eda7ca8ce5ad8170feb52dd7d16b58ac5b80
- [ ] Ни один существующий test не изменён (и `gh-stub.mjs` тоже); остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/pr-review-submit.test.ts` exit 0, 25 passed; diff adds one test, changes no existing test and no gh-stub.mjs · mac - · 0ad7eda7ca8ce5ad8170feb52dd7d16b58ac5b80
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/contract/pr-review-submit.test.ts` — критерий 1 (extend: блок «Submit review», `:189`; образец — test GitHub 500, `:285`)

## Где в коде

- `src/main/github/pr-review-submit.ts` — проверка сначала на GitHub (`:171`–`:186`), POST (`:242`), откат черновика (`:246`–`:252`), `refusedByGithub` (`:433`, 408 на `:435`).
- `test/contract/pr-review-submit.test.ts` — `draftOf` (`:117`), `setup` (`:131`), блок «Submit review» (`:189`), test GitHub 500 (`:285`).
- `test/fixtures/gh/gh-stub.mjs` — `postReview` (`:499`).

## Итог

- Новый test в `test/contract/pr-review-submit.test.ts` (`:317`), блок «Submit review», сразу после test-а GitHub 500:
  POST отвечает 408 → Submit `failed` с `UNCONFIRMED`, черновик на диске — `draft` с `submittingAt`; второй Submit
  сразу → `refused` с `NOT_LISTED_YET`, POST за оба Submit-а один.
- Код верен и сейчас: правки в `src/main/github/pr-review-submit.ts` нет. Существующие test-ы и `gh-stub.mjs` не
  тронуты; файл — 25 passed, exit 0.
- Mutant S21-M1 (`|| status === '408'` удалено, `pr-review-submit.ts:435`) — exit 1, красный только новый test.
  Ещё один mutant сверх Ticket-а: `'408'` → `'409'` на той же строке — тоже exit 1, красный только новый test.
- `pnpm typecheck` и `pnpm lint` — exit 0. `ci-ok` на head PR — ждёт Orchestrator.
