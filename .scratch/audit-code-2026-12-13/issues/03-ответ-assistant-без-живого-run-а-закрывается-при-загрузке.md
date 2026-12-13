# 03 — Ответ Assistant, который ждал до выхода worfy, после перезапуска закрывается как «не ответил»

Type: task
Status: claimed 2026-12-13T00:17Z
Branch: audit-code-2026-12-13/03
Blocked by: —
Source: [spec.md](../spec.md), раздел «Находки», «Assistant», находка correctness-services-1; [ADR-0114](../../../docs/adr/0114-assistant-app-session.md)

Кто: агент. Глубина review — `medium`.

## Что делаем

На коммите аудита `47411d7e9` ответ Assistant (помощник worfy в боковой панели, раздел Chat) может навсегда остаться в
состоянии ожидания:

- `src/main/assistant/window/view.ts:738` — `send()` сохраняет в `window.json` (`<WORFY_DATA_DIR>/assistant/window.json`)
  пустой ответ с `state: 'pending'`. Закрывает его только `settle` в promise run-а в памяти (`:740-748`), через
  `answer()` (`:752`).
- Если worfy выходит или падает, пока Session Assistant ещё отвечает, promise пропадает вместе с процессом, а в файле
  остаётся `pending`. Других мест, где `pending` пишется или снимается, нет: `grep -rn "'pending'" src/main/assistant
  src/shared/assistant` находит только `view.ts:738` и схему `src/shared/assistant/window.ts:141`.
- `src/renderer/assistant/AssistantPanel.tsx:385` показывает для `pending` три точки набора («Assistant is writing») —
  после перезапуска они не исчезают никогда.

Что меняется: при первой загрузке состояния окна (`load()`, `view.ts:237-240`, первое чтение `this.deps.store.read()`)
каждое сообщение `pending` становится `failed` с текстом `NO_ANSWER.stopped` («I was turned off before I answered.»,
`view.ts:192`). Живого run-а в этот момент быть не может: `AssistantWindow` создаётся один раз при старте, и первая
загрузка идёт раньше любого `send()`. Перезаписать ли `window.json` сразу или при следующей записи — выбор
исполнителя, записать в PR.

Границы: `send()`, `answer()`, схема `window.json` и renderer не меняются. Сообщение `pending` текущего запуска (run ещё
идёт) остаётся `pending`, как сейчас.

## Готово, когда

- [ ] Unit test в `test/unit/assistant-window.test.ts`, раздел «the conversation» (`:605`): store
      (`memoryWindowState` с начальным состоянием) держит сообщение пользователя и ответ `pending`; новый
      `AssistantWindow` над этим store в `view().conversation` показывает ответ в `failed` с текстом «I was turned off
      before I answered.». До исправления test красный (exit 1, записано в PR).
- [ ] Существующие test-ы раздела «the conversation» зелёные: ответ, который ещё идёт в этом запуске, по-прежнему
      `pending` (`:613-627`).
- [ ] `docs/features/assistant.md`, абзац **Chat** (`:170-172`): одно предложение — ответ, который не пришёл до выхода
      worfy, после перезапуска показан как «I was turned off before I answered.».
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/unit/assistant-window.test.ts` — критерии 1 (extend), 2

## Где в коде

- `src/main/assistant/window/view.ts` — `load()` (`:237`), `send()` (`:733`), `answer()` (`:752`), `NO_ANSWER` (`:188`).
- `src/main/assistant/window/store.ts` — `memoryWindowState(initial)` (`:75`), store для test-а.
- `test/unit/assistant-window.test.ts` — `world()` и раздел «the conversation» (`:605`).
- `docs/features/assistant.md` — абзац **Chat** (`:170`).
