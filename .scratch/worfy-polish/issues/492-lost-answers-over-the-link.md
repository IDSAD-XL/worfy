# 492 — Потерянный ответ Linked machine: второй Pass в Acceptance и вопрос от Card

Type: task
Status: done 2026-12-26T18:29Z
PR: #3514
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/acceptance-linked.test.ts test/contract/actions-owner-check.test.ts test/contract/card-api.test.ts test/unit/acceptance-view.test.tsx` exit 0 · mac - · 3848d9e02670ff04f19f89f8c98d84a8ff0a347a
  - evidence: review pass · PR #3506 · - - · 702a7b82944f80dc6bf6b0b93ad413ff8efa87e4
- [ ] Прежние test-ы Acceptance, Needs you и Card зелёные; `docs/features/acceptance.md` говорит то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` over 42 test files of Acceptance, Needs you, Cards and their callers exit 0, `node scripts/check-feature-docs.mjs` exit 0 · mac - · 3848d9e02670ff04f19f89f8c98d84a8ff0a347a
  - evidence: review pass · PR #3506 · - - · 702a7b82944f80dc6bf6b0b93ad413ff8efa87e4
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3506 · - - · 702a7b82944f80dc6bf6b0b93ad413ff8efa87e4

## Где в коде

- `src/renderer/acceptance/useAcceptance.ts`, `src/main/acceptance/service.ts`, `src/renderer/canvas/overlays/CardBridge.tsx`

## Итог

Все три пункта подтвердились красными test-ами на прежнем коде.

1. При потерянном ответе строка и панель говорят «May have been sent: check the transcript before sending again», в списке — «May have been sent» вместо «Refused»; слова остаются в поле. Pass и Fail остаются активными, как поле в Needs you: решение могло и не уйти. Если отметка Sent пришла раньше, чем ответ потерялся, решение считается ушедшим. Слова об отказе или потере уходят, когда отметка main по этому пункту приходит или снимается.
2. `checkDecision` отвечает «The decision on item N of … is already sent (pass): it waits for its line in the Ticket», пока отметка читается Sent. «Send again» после 24 часов и решение по сдвинувшемуся пункту идут, как раньше. Одной проверки мало: первое решение ставит отметку только после отправки, и два нажатия, которые ждут один старт Orchestrator-а, обе проверки проходили. Поэтому в `src/main/actions/launch.ts` (файла не было в «Где в коде») проверка, отправка и отметка идут по одному решению за раз.
3. Диалог `cardApi.confirm` — системное окно main, страница его не держит: после перезагрузки окна Send отвечал странице, которой нет. Из `CardBridge.tsx` это не исправить, его код уходит вместе со страницей; исправлено в `src/main/ipc/card-api.ts`: диалог закрывается вместе со страницей, как вопрос Autopilot (ticket 421). В настоящем Electron не смотрели, message box в test-е поддельный.

После review: ушедший с решением комментарий убирается из поля, когда пришла отметка с тем же вердиктом и текст не меняли; изменённый текст и комментарий решения с другим вердиктом остаются. Вопрос от Card в `src/main/cards/ask.ts` кончается вместе со страницей, и новая страница спрашивает сразу. Не закрыто: вопрос к Linked machine при перезагрузке окна с живым соединением ждёт там до 10 минут.

Worfy на той Machine без этого исправления второе решение по-прежнему примет: остаётся только предупреждение в строке.
