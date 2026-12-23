# 351 — Send ответа и Submit review: настоящая причина, когда GitHub-аккаунт Project-а не прочитался

Type: task
Status: claimed 2026-12-23T22:42Z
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

- [ ] Test: Profile не прочитался: Send и Submit не отправляют и называют причину, Health check тоже; пустое поле — прежний текст.
- [ ] Mutant-ы красные.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/ipc/pr-inbox.ts`, `src/main/github/pr-reply-send.ts`, `src/main/github/pr-review-submit.ts`, `src/main/ipc/pr-review.ts`
