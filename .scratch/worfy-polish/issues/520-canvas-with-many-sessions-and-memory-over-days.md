# 520: Canvas не замирает при многих Session, память не растёт днями

Type: task
Status: done 2026-12-28T13:16Z
PR: #3610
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/subagent-tree-places.test.tsx --repeats 9` exit 0 · mac - · 067d62379de2a21a36d49890fd28b2b747fe38f2
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/subagent-tree-places.test.tsx --repeats 9` exit 0 · mac - · 42b5b97317376d4a703f3e68fdf24acac831d4db
  - evidence: review pass · PR #3593 · - - · 214914e8c7fbfedc6a7900a5d38de938c2ffbf01
- [ ] Test на пункты 2 и 3, красный без исправления; открытая снова Session показывает всё.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/session-store.test.tsx test/unit/session-view.test.tsx test/contract/subagents-tree-patch.test.ts -t "Sessions that ended|closed Session opened again|nobody asked" --repeats 9` exit 0 · mac - · 067d62379de2a21a36d49890fd28b2b747fe38f2
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/session-store.test.tsx test/unit/session-view.test.tsx test/contract/subagents-tree-patch.test.ts -t "Sessions that ended|closed Session opened again|nobody asked" --repeats 9` exit 0 · mac - · 42b5b97317376d4a703f3e68fdf24acac831d4db
  - evidence: review pass · PR #3593 · - - · 214914e8c7fbfedc6a7900a5d38de938c2ffbf01
- [ ] Каждое подозрение подтверждено и исправлено или записано в «Итог».
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/binding-signals-push.test.tsx test/unit/subagent-nodes.test.tsx test/unit/subagent-tree-places.test.tsx` exit 0 · mac - · 067d62379de2a21a36d49890fd28b2b747fe38f2
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/binding-signals-push.test.tsx test/unit/subagent-nodes.test.tsx test/unit/subagent-tree-places.test.tsx` exit 0 · mac - · 42b5b97317376d4a703f3e68fdf24acac831d4db
  - evidence: review pass · PR #3593 · - - · 214914e8c7fbfedc6a7900a5d38de938c2ffbf01
- [ ] CI PR-а зелёный, части бюджета кадров в e2e не стали медленнее.

## Где в коде

- `src/renderer/canvas/sources/`, `src/shared/layout/`, `src/renderer/session/store.ts`, `src/main/usage/transcript-index/`

## Итог

Canvas с десятками Session больше не ищет место каждому дереву Subagent-ов заново. Окно и main отпускают то, что о закрытых Session никто не читает.

### Числа (30 Session по 5 Subagent-ов, 90 Card-ов)

| Действие | Было расстояний | Стало |
| --- | --- | --- |
| Место всем деревьям с нуля | 1 980 030 | 1 326 |
| Далёкий Card сдвинут на 10 px | 1 980 158 | 30, без поиска; все Node те же объекты |
| В первой Session начался Subagent | 2 036 132 | 1 013 |
| То же при 270 Card-ах: сдвиг и старт | 7 582 972 и 7 504 586 | 30 и 2 338 |

Сравнений двух прямоугольников для всех деревьев: было 5 608 936, стало 6 515.

- **Окно, 300 закрытых Session:** было 300 log-ов и 60,0 млн знаков, стало 10 log-ов и 2,0 млн. Это без открытого Canvas: он читает log-и своих Session для деревьев Subagent-ов, поэтому log-и закрытых Session, чьи Node на нём стоят, остаются, пока он открыт.
- **Main, 60 дней работы:** было 300 деревьев, стало 0.

### Что сделано

1. **Места деревьев.** Поиск `rightDownShift` идёт от ближнего к дальнему без списка всех пар и проходит высокий Node за один шаг. Дерево, до которого изменение не дотягивается, остаётся на месте без поиска (`rightDownShiftHolds`). Прежнее место не берётся без поиска, если свободного сдвига не нашлось и дерево ушло правее всех Node (возможно только из-за округления). Места те же до последнего бита: 3000 случайных раскладок и 1500 случайных изменений сверены с прежним поиском, он остался только в test-е.
2. **Log-и закрытых Session.** Остаются у тех, кого читает view, и у 10 закончившихся последними (`KEEP_ENDED_LOGS`). Открытая снова Session показывает transcript. Log, в котором есть то, чего нет в transcript-е, не убирается: сообщения ждут в очереди, с последним сообщением не начался turn (агент новой Session не запустился) или есть только причина конца.
3. **Деревья в main.** Ответ, о котором 15 минут не спрашивали, убирается; вернувшийся вопрос получает дерево целиком. Рядом тем же способом хранились сигналы Binding-а, для них сделано то же.

### Подозрения

- **`seenAt` подтверждено, исправлено.** Общий Map рос с каждым вызовом tool. Он больше не нужен: store и так ставит событию время.
- **`made` подтверждено, исправлено.** Node хранятся вместе со своей Session и уходят вместе с ней.
- **Новый Map в `useSessionSignals` подтверждено, исправлено.** Пока сигналы своих Session те же, Map тот же.
- **Найдено рядом, исправлено.** Строки статуса (`linesBySession`, `mainTrackers`) держали события log-а, которого уже нет.
- **`signals` в `binding/store.ts` оставлено.** 300 Session без читателя занимают 52 501 знак, около 175 на Session, и нужны, чтобы Project открывался без мигания.
- **`cache` в `epics.ts` не подтверждено.** 500 моделей трёх Epic-ов дают 3 записи: растёт с числом Epic-ов, а не со временем.
- **`startedTurns` в `codex/items.ts` оставлено.** 1000 turn-ов дают 1000 id по 36 знаков и живут не дольше Session. Нужны, потому что расход turn-а может прийти поздно.
- **`ended` там же не подтверждено.** После 1000 обычных turn-ов пусто; запись остаётся только у turn-а с ошибкой.

### Файлы вне списка

`src/renderer/binding/store.ts`, `src/renderer/claude-home/subagents.ts` (из подозрений) и `src/renderer/canvas/ticket-agent-line.ts`.

### Не проверено

Бюджет кадров в e2e, окно приложения и Windows не запускались. Выигрыш доказан счётом работы, а не временем.
