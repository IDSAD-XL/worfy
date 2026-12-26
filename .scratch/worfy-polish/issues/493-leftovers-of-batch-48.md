# 493 — Остатки review batch-а 48: недостающие test-ы, текст файла в ошибке review-history, PR глав Epic-а

Type: task
Status: claimed 2026-12-26T14:26Z
Branch: worfy-polish/493
Blocked by: None — can start immediately
Source: review PR-ов 3501, 3502 и 3503, 2026-12-26

Кто: агент. Глубина review — `medium`.

## Что происходит и что делаем

1. **review-history повторяет кусок файла.** `harness/bin/review-history:271` и `:1053` печатают слова `JSON.parse`, а в них кусок текста. Место называет `harness/lib/json-place.cjs`, как в `pr-reply-draft`.
2. **PR глав Epic-а.** `prepareEpic` в `src/main/stories/by-button.ts` читает PR каждой главы из первого репозитория Project-а. Репозиторий берётся из строки `PR:` Ticket-а, как в story по PR (ticket 485).
3. **«Move to line» для комментария, удалённого в другом окне**, кончается отказом (`src/renderer/pr-review/review-comments.tsx`). Перенос прекращается с тем же toast-ом, что закрытие Edit.
4. **Stop во время чтения красного main** (`src/main/autopilot/run.ts:3538` на `a9f43046e`) заканчивает Run с `main-red`, а не `user-stop`. Сначала красный test; если причина остановки ничего не меняет для человека, не менять.
5. **Недостающие test-ы.** `boundaryWaits` с другим Project-ом в `waveBoundary.projects`; Wave, который хранится, пока Update ждёт (`src/main/agent/continuity.ts:994`); передача `changed` и настоящий `clones` в приложении (`src/main/ipc/pr-review.ts`, `src/main/ipc/stories.ts`).

## Готово, когда

- [ ] Test на каждый подтверждённый пункт, красный без исправления или без сторожимой строки.
- [ ] Прежние test-ы тронутых модулей зелёные; страницы `docs/features/` говорят то же, что код.
- [ ] CI PR-а зелёный.

## Где в коде

- `harness/bin/review-history`, `src/main/stories/by-button.ts`, `src/renderer/pr-review/review-comments.tsx`, `src/main/autopilot/run.ts`, `src/main/update/wave-boundary.ts`, `src/main/agent/continuity.ts`
