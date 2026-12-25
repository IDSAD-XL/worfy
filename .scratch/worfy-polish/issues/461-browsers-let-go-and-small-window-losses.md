# 461 — Browser отпускает прежний разговор, и мелкие потери в окнах

Type: task
Status: claimed 2026-12-25T06:41Z
Branch: worfy-polish/461
Blocked by: 428, 429, 439, 451
Source: остатки ticket-ов 428, 429, 439, 451 и 452, 2026-12-25; показано чтением кода, test-ов ещё нет

Кто: агент. Глубина review — `medium`.

## Что происходит и что делаем

Сначала покажи каждый пункт красным test-ом. Если пункт не подтвердился, исправления не делай и напиши почему.

1. **«New Orchestrator Session» не отпускает Browser-ы прежнего разговора** (`src/main/agent/orchestrator.ts:437-450`): Browser остаётся «Claude is driving» и отказывает другим Session, пока человек его не возьмёт. Отпускать, как при `/clear` (ticket 439).
2. **Browser из Trash или после undo** помнит прежний разговор (`docs/features/browser.md:200`): вернувшийся Browser не принадлежит разговору, которого нет.
3. **Прокрутка.** Browser, разбуженный на новом адресе, получает прокрутку прежней страницы (`src/main/browser/live.ts:833`). Прокрутку возвращать только той же странице.
4. **PR inbox.** На открытой панели PR набранное и стёртое, потом Session переписала черновик, потом blur: в файл уходит старый текст (`save` в `DraftThread.tsx`). Без правок человека blur ничего не пишет.
5. **Needs you.** Строка «May have been sent» теряется, если вопрос свернуть и открыть (`NeedsYou.tsx`, состояние `problem`): хранить её рядом с черновиком в `ask-drafts.ts`.
6. **Canvas.** Переход к Session из sidebar (`SessionNodes.tsx`) и «Go to» в Command palette (`CanvasFind.tsx`) берут размер Canvas у React Flow: после смены размера окна под открытым чатом Node может оказаться не в центре. Взять размер так, как в `epics.ts` после ticket-а 451.

Без native select, checkbox и radio. Вид окон не меняется.

## Готово, когда

- [ ] Test-ы на каждый пункт, красные без исправления.
- [ ] Прежние test-ы этих модулей зелёные, mutant-ы красные. Страницы `docs/features` говорят то же, что код.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/agent/orchestrator.ts`, `src/main/browser/`, `src/main/history/` или место Trash, `src/renderer/pr-inbox/DraftThread.tsx`, `src/renderer/project-panel/`, `src/renderer/canvas/`
