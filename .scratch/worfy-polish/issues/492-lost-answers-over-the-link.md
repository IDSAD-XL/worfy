# 492 — Потерянный ответ Linked machine: второй Pass в Acceptance и вопрос от Card

Type: task
Status: claimed 2026-12-26T14:27Z
Branch: worfy-polish/492
Blocked by: None — can start immediately
Source: scan окна Linked machine, 2026-12-26, `d6e58642a`, пункт 2 (красный test) и одна мелочь по коду

Кто: агент. Глубина review — `medium`.

## Что происходит и что делаем

1. **Pass с потерянным ответом читается как «Refused».** Orchestrator той Machine стартует дольше 30 секунд, ответ теряется; `sendDecision` в `src/renderer/acceptance/useAcceptance.ts:306` считает отказом любую ошибку, кнопки снова активны, второй Pass уходит вторым `/worfy:owner-check`. При `LINK_LOST_ANSWER` строка говорит, что решение могло уйти, теми же словами, что Needs you.
2. **main принимает второе решение по тому же пункту.** `checkDecision` в `src/main/acceptance/service.ts:201` не смотрит на свежую отметку Sent. Если решение по пункту уже ушло и отметка ещё в силе, main отвечает, что оно отправлено, и второе сообщение не шлёт. Повторная отправка, которую человек сейчас может сделать намеренно («Send again», если она есть для истёкшей отметки), остаётся.
3. **Вопрос от Card.** `askThroughDialog` в `src/renderer/canvas/overlays/CardBridge.tsx`: по коду диалог переживает перезагрузку окна после обрыва link-а, и Send ничего не отправляет и ничего не говорит. Сначала красный test; если не подтвердится, не менять.

## Готово, когда

- [ ] Test на каждый подтверждённый пункт, красный без исправления; для пунктов 1 и 2 — с двумя Machine, как в `scans/link2/`.
- [ ] Прежние test-ы Acceptance, Needs you и Card зелёные; `docs/features/acceptance.md` говорит то же, что код.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/renderer/acceptance/useAcceptance.ts`, `src/main/acceptance/service.ts`, `src/renderer/canvas/overlays/CardBridge.tsx`
