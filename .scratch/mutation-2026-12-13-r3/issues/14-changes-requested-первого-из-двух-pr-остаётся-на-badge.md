# 14 — Changes requested на первом из двух PR Ticket-а остаётся на badge

Type: task
Status: done 2026-12-13T08:51Z
PR: #3027
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находка M4

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `76a5016f1` badge review на карточке Ticket-а и Pipeline board берут сводку PR-ов Ticket-а из
`reviewsByTicket` (`src/renderer/canvas/badges/review-threads.ts:40`). У Ticket-а может быть несколько PR (например, по
одному на репозиторий); сводка складывает их: `:61` — `changesRequested` Ticket-а истинно, если changes requested хотя
бы на одном PR (`reviews.changesRequested || pull.changesRequested`).

Выживший mutant: `reviews.changesRequested || pull.changesRequested` → `pull.changesRequested`. Test-ы остаются
зелёными: test-ы badge (`test/unit/review-threads-badge.test.tsx:147`) берут по одному PR на Ticket. С таким кодом
сводка помнит только последний PR: changes requested на первом пропадает с badge и с Pipeline board, и человек не видит,
что reviewer ждёт правок.

## Что делаем

Добавить test в `test/unit/review-threads-badge.test.tsx`, в блок `ReviewThreads on a Ticket` (`:147`): у одного
Ticket-а два PR, первый с `reviewDecision: 'CHANGES_REQUESTED'`, второй без. `reviewsByTicket` → у Ticket-а
`changesRequested: true`, и оба PR в `pulls`.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/unit/review-threads-badge.test.tsx`: с mutant-ом «`reviews.changesRequested ||
      pull.changesRequested` → `pull.changesRequested`» (`src/renderer/canvas/badges/review-threads.ts:61`) он
      красный, без mutant-а — зелёный. Исполнитель ставит mutant в своём worktree, запускает test
      (`node scripts/vitest-electron.mjs test/unit/review-threads-badge.test.tsx`), снимает mutant (`git checkout`) и
      записывает оба exit code как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/review-threads-badge.test.tsx` exit 1 with the mutant (review-threads.ts:61 `pull.changesRequested`), exit 0 without it · mac - · d8c4dcfd2a5a6f4c8ebdab2f2099c98a3e169646
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/review-threads-badge.test.tsx` exit 0 (22 passed; the diff only adds a test) · mac - · d8c4dcfd2a5a6f4c8ebdab2f2099c98a3e169646
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/unit/review-threads-badge.test.tsx` — критерии 1 и 2 (extend: блок `ReviewThreads on a Ticket`, `:147`)

## Где в коде

- `src/renderer/canvas/badges/review-threads.ts` — `reviewsByTicket` (`:40`), сводка двух PR (`:61`).
- `test/unit/review-threads-badge.test.tsx` — блок `ReviewThreads on a Ticket` (`:147`).

## Итог

- Новый test «a Ticket with two PRs, changes requested only on the first: the Ticket still waits for changes, and both
  PRs are its» (`test/unit/review-threads-badge.test.tsx:233`): у Ticket-а 12 два PR — `web#41` с `CHANGES_REQUESTED`
  в группе `needs-fix` и `api#7` без решения в группе `waiting`. `reviewsByTicket` отдаёт оба PR в `pulls` по порядку
  групп и `changesRequested: true`; badge показывает «changes requested».
- Код верен и сейчас: правки в `src/renderer/canvas/badges/review-threads.ts` нет. Существующие test-ы не тронуты.
- Mutant-ы в своём worktree (`node scripts/vitest-electron.mjs test/unit/review-threads-badge.test.tsx`):
  `reviews.changesRequested || pull.changesRequested` → `pull.changesRequested` — exit 1, красный только новый test;
  `||` → `&&` — exit 1, красный только новый test; `[...reviews.pulls, pull]` → `[pull]` — exit 1, красны новый test и
  два прежних. Без mutant-а — exit 0, 22 test-а.
