# 520: Canvas не замирает при многих Session, память не растёт днями

Type: task
Status: open
Blocked by: None — can start immediately
Source: поиск ошибок 2026-12-28, область «slow», head `17d054100`

Кто: агент. Глубина review — `medium`. Номера строк — по этому head.

## Что получает человек

С десятками Session и Card-ов движение Node и старт Subagent-а не останавливают окно. Память worfy не растёт от Session, которые давно закрыты.

## Что делаем

1. **[med] Места деревьев Subagent-ов** (`src/renderer/canvas/sources/subagents.ts:194-214`, `:298`, `:319`, `:340`). `clearShift` строит и сортирует все сдвиги, а потом ищет первый свободный; одно изменение
   пересчитывает деревья почти всех Session. При 30 Session и 90 Card-ах это около двух миллионов расстояний на один сдвинутый Node.
   Перебирать от ближнего к дальнему без полного списка, как `freeShift` (`src/shared/layout/free-place.ts`), правило «только вправо и вниз» остаётся. Не пересчитывать дерево, до
   которого изменение не дотягивается. **Места деревьев не должны измениться:** сверить новый и прежний ответ на тысячах случайных раскладок.
2. **[low] События закрытых Session в окне** (`src/renderer/session/store.ts:475`, `:416`, `:347`). На `closed` и `error` убирать log, если у Session нет читателя, иначе с уходом последнего. Несколько
   последних закрытых можно оставить. Открытая снова Session читает transcript, как после перезагрузки окна.
3. **[low] Деревья Subagent-ов в main** (`src/main/usage/transcript-index/agents.ts:641`, `:669`). Помнить время вопроса и убирать старое; вернувшийся вопрос получает дерево целиком.
4. **Подозрения, проверить счётчиком:** `src/renderer/claude-home/subagents.ts:59` (`seenAt`); `made` и `cache` в `src/renderer/canvas/sources/subagents.ts:333`, `epics.ts:625`, `:638`; `signals` в
   `src/renderer/binding/store.ts` и новый Map в `useSessionSignals`; `startedTurns` и `ended` в `src/main/vendors/codex/items.ts:347`, `:519`. Неподтверждённое — в «Итог» с причиной.

## Готово, когда

- [ ] Test на пункт 1: число посчитанных расстояний при 30 Session и 90 Card-ах меньше прежнего не меньше чем в 20 раз; места те же, что у прежнего способа, на случайных раскладках.
- [ ] Test на пункты 2 и 3, красный без исправления; открытая снова Session показывает всё.
- [ ] Каждое подозрение подтверждено и исправлено или записано в «Итог».
- [ ] CI PR-а зелёный, части бюджета кадров в e2e не стали медленнее.

## Где в коде

- `src/renderer/canvas/sources/`, `src/shared/layout/`, `src/renderer/session/store.ts`, `src/main/usage/transcript-index/`
