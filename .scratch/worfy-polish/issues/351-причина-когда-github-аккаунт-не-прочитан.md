# 351 — Send ответа и Submit review: настоящая причина, когда GitHub-аккаунт Project-а не прочитался

Type: task
Status: done 2026-12-23T23:45Z
PR: #3350
Branch: worfy-polish/351
Blocked by: None — can start immediately
Source: чтение `src/main/github/` и `src/main/ipc/pr-inbox.ts` на main `2fa900806`, 2026-12-24; красный test

Кто: агент. Глубина review — `low`.

## Что происходит

`bin/profile` упал или не ответил вовремя (нет `node` в PATH). Send ответа на PR говорит, что Profile Project-а не называет GitHub-аккаунт, и
советует задать `github.account`, который уже задан; тот же текст уходит в Health check. `accountOncePerProject` (`src/main/ipc/pr-inbox.ts`)
отдаёт аккаунт без причины, а `src/main/github/pr-reply-send.ts` считает любой null пустым полем. То же у Submit review
(`src/main/github/pr-review-submit.ts`). Ничего не отправляется, это верно и остаётся.

## Что делаем

- Send и Submit получают вместе с аккаунтом причину, по которой его нет, и показывают её; Health check тоже. Пустое поле `github.account`
  даёт прежний текст.
- Чтение PR inbox не меняется.

## Готово, когда

- [x] Test: Profile не прочитался: Send и Submit не отправляют и называют причину, Health check тоже; пустое поле — прежний текст.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/pr-inbox-send.test.ts test/contract/pr-review-submit.test.ts --repeats 9` exit 0 · mac - · b1e82ad84ad08cfa894e1761c70aee709652c11c
- [x] Mutant-ы красные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/pr-inbox-send.test.ts test/contract/pr-review-submit.test.ts` exit 1 on each of 11 mutants (Health check row: `test/contract/health-github-access.test.ts`) · mac - · b1e82ad84ad08cfa894e1761c70aee709652c11c
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3342 · - - · cfc0cc9231df639bf965bde3206b1a3d740a242f

## Где в коде

- `src/main/ipc/pr-inbox.ts`, `src/main/github/pr-reply-send.ts`, `src/main/github/pr-review-submit.ts`, `src/main/ipc/pr-review.ts`

## Итог

Send ответа и Submit review получают причину вместе с аккаунтом и показывают её: «Not sent: the Project's GitHub account could not be
read from its Profile: <причина>. worfy never posts as the gh login of the machine», у Submit — «Not submitted: …». Тот же текст уходит
в Health check. Token-ы из причины убираются. Поля нет, оно `null` или пустое — прежний текст. Значение, которое не похоже на login,
считается непрочитанным аккаунтом: поле задано, и причина называет его значение.

PR inbox читает как раньше. Причину при Send он больше не пишет в log, её показывает сам отказ.

Кроме файлов из «Где в коде» изменены `src/main/workflow/profile.ts` и `src/main/first-run/checks.ts`: правило «поле пустое или Profile
не прочитан» было только в Health check, теперь оно общее. Оно смотрит на начало причины, поэтому ошибка `bin/profile`, которая сама
упоминает поле, пустым полем не считается. Страницы — `docs/features/pr-inbox.md` и `docs/features/gate-and-github.md`.

Test-ы: `test/contract/pr-inbox-send.test.ts`, `test/contract/pr-review-submit.test.ts`; 11 mutant-ов, все красные. gate fast не
запускался: полный run делает CI. Windows здесь не проверялась.
