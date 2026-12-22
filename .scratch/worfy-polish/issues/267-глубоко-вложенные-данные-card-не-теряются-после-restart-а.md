# 267 — Глубоко вложенные данные Card не теряются после restart-а

Type: task
Status: done 2026-12-22T05:45Z
PR: #3248
Branch: worfy-polish/267
Blocked by: —
Source: review PR #3218 (audit-2026-12-21/04); дефект старше этого PR.

Кто: агент. Глубина review — `medium`.

## Что происходит

- `cardDataSchema` (`src/shared/cards/bridge.ts:39`) проверяет значение рекурсивно (`z.json()`), и сколько уровней она
  выдержит, зависит от того, прогрет ли код. Замер contract test-ом на Mac: в процессе после 3000 записей значения
  глубиной 1300–2600 уровней записываются; в новом процессе чтение того же файла падает с RangeError уже на 1300–1600.
- Чтение с ошибкой схемы откладывает файл в сторону (`src/main/storage/json-file.ts`), и Card начинает с пустых данных.
  То есть `worfy.data.set` ответил успехом, а после restart-а worfy данных нет.
- Глубже примерно 3000 уровней `set` отвечает «Maximum call stack size exceeded», а не понятным отказом.

## Что делаем

1. Явный предел глубины данных Card, с большим запасом от предела стека (например 200 уровней), и проверка глубины без
   рекурсии, до `z.json()`. Значение глубже — понятный отказ с числом, до записи.
2. Предел назван там же, где 1 MB: в `docs/features/cards.md` и в тексте, по которому агенты пишут Card-ы.
3. Файл, который уже записан глубже предела, при чтении не откладывается молча: решить и записать в «Итог», читается ли
   он (проверка без рекурсии это позволяет) — данные владельца терять нельзя.

## Готово, когда

- [x] Test: значение на пределе глубины записывается и читается новым процессом (холодное чтение); на уровень глубже —
      отказ, который называет предел, прежние данные целы.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/card-data.test.ts test/contract/card-bridge.test.ts` exit 0 · mac - · a306ece9a805ab2fb7bae512330d76996ba6ed4d
- [x] Test: файл глубиной 1500 уровней от старой версии читается, в сторону не уходит.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/card-data.test.ts` exit 0 · mac - · a306ece9a805ab2fb7bae512330d76996ba6ed4d
- [x] `docs/features/cards.md` и текст для агентов называют предел.
  - evidence: commit pass · worfy-polish/267: Card data deeper than 200 levels is refused before the write, a deeper file is still read · - - · a306ece9a805ab2fb7bae512330d76996ba6ed4d
- [ ] gate fast зелёный; CI PR-а зелёный.

## Где в коде

- `src/shared/cards/bridge.ts` — `cardDataSchema`
- `src/main/cards/data.ts` — `CardDataStore`
- `src/main/mcp/agent-instructions.md`, `docs/features/cards.md`
- `test/contract/card-data.test.ts`

## Итог

Предел — 200 уровней массивов и объектов друг в друге (`CARD_DATA_LIMIT_LEVELS`). Глубину считает `levelsOf` без
рекурсии, до `z.json()`. Более глубокое значение отклоняется до записи: «Card data is limited to 200 levels of nesting,
this value has 201»; прежние данные остаются. Значение, которое содержит само себя (`postMessage` такое передаёт),
отклоняется отдельным сообщением. На предел проверяют и окно (`parseCardRequest`), и `CardDataStore.set`.

**Файл глубже предела читается и в сторону не уходит.** Схема чтения `cardDataSchema` не запускает `z.json()` на
значении глубже предела: оно пришло из `JSON.parse`, то есть уже JSON. Ту же схему использует ответ `cardApi.dataGet`.
Предел касается только следующего `set`.

Замеры в холодном процессе (Node из Electron 44.10.2, Mac), вложенные массивы:

| Что | 1500 уровней | 5000 уровней |
|---|---|---|
| `JSON.parse`, `JSON.stringify` | работает (и 100 000 тоже) | работает |
| `z.json()` | RangeError (1200 проходит, 1300 нет) | RangeError |
| `structuredClone`, `postMessage` в `MessagePort` | работает (3500 тоже) | RangeError (4000 тоже) |

Что из этого следует для запущенного приложения. Окно Electron при этом не запускалось: предел `contextBridge` взят из
текста ошибки в бинарнике Electron («Nested objects deeper than 1000 are not supported»).

- **Чтение.** Ответ main идёт в окно через `contextBridge`, а он не пропускает больше 1000 уровней. Файл в 1500 уровней
  store читает и отдаёт в канал, но до Card он не дойдёт: `worfy.data.get()` получит отказ, файл останется на месте.
  Запись шла через тот же `contextBridge`, поэтому из Card такой глубокий файл появиться не мог.
- **Запись.** Значение глубже примерно 3500 уровней не выходит со страницы Card: `postMessage` в
  `src/card-runtime/worfy-card.ts` сам бросает «Maximum call stack size exceeded». Данные целы, но отказ там без числа.
  Файла нет в «Где в коде», он не менялся: решение за Orchestrator-ом.
