# 05 — Вопрос Card «отправить сообщение»: по умолчанию Cancel, пауза после отказа, текст и название видны как есть

Type: task
Status: done 2026-12-22T03:05Z
PR: #3235
Branch: audit-2026-12-21-05
Blocked by: —
Source: [spec.md](../spec.md), раздел «Cards», находки cards-3, cards-2, cards-4; [ADR-0015](../../../docs/adr/0015-card-api-window-worfy-postmessage.md)

Кто: агент. Глубина review — `medium`. Важность: MED (cards-3), LOW (cards-2, cards-4).

## Что происходит

Card (HTML-страница на canvas) может попросить отправить сообщение в Session; worfy показывает системный диалог.

- `src/main/ipc/card-api.ts:52-55` — `buttons: ['Send', 'Cancel'], defaultId: 0`: случайный Enter отправляет.
- `src/main/cards/ask.ts:133` запрещает только второй вопрос одновременно; после Cancel Card может спросить снова
  сразу, сколько угодно раз.
- `src/shared/cards/bridge.ts:44` — `askTextSchema` не фильтрует символы: символы нулевой ширины, tag-символы и bidi
  проходят. Диалог (`detail: prompt.message`, `card-api.ts:59`) их не показывает, и владелец видит не то, что уйдёт
  агенту. `docs/features/cards.md:187-188` обещает «shows the exact text».
- `card-api.ts:58` — название Card вставлено в фразу: `Card "${prompt.cardTitle}" wants to send …`. `titleOf`
  (`src/main/cards/store.ts:68-71`) кавычки и bidi не убирает, так что название может дописать фразу диалога.

Защита — от случайности и от небрежной Card, а не от враждебной: требование user activation в bridge-е renderer-а —
вне ticket-а.

## Что делаем

1. `defaultId` — Cancel.
2. После Cancel Card не может спросить снова 10 секунд: `ask` отвечает Card-е ошибкой «asked too soon after a Cancel».
3. `askTextSchema` отказывает тексту с управляющими и format-символами (кроме `\n` и `\t`) и с bidi — тем же правилом,
   что `runnableText` (`src/shared/terminal/snippet.ts:15`).
4. Главная строка диалога без названия: «A Card wants to send a message to <recipient>.»; название — отдельной строкой
   в `detail`, без bidi и format-символов.

## Готово, когда

- [ ] Contract test: у диалога `defaultId` — индекс Cancel.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/card-api.test.ts test/contract/card-bridge.test.ts` exit 0 · mac - · 554618724
  - evidence: review pass · PR #3215 · - - · 0ad8459fca5dee88d49b5618ac905ae427d260f5
- [ ] Contract test: второй `ask` сразу после Cancel — ошибка; через 10 s (поддельные часы) — снова диалог.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/card-api.test.ts test/contract/card-bridge.test.ts` exit 0 · mac - · 554618724
  - evidence: review pass · PR #3215 · - - · 0ad8459fca5dee88d49b5618ac905ae427d260f5
- [ ] Contract test: текст с U+200B, U+E0041 или U+202E — отказ схемы; обычный текст с переводами строк — проходит.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/card-api.test.ts test/contract/card-bridge.test.ts` exit 0 · mac - · 554618724
  - evidence: review pass · PR #3215 · - - · 0ad8459fca5dee88d49b5618ac905ae427d260f5
- [ ] Contract test: название `Notes" wants to send a harmless note. Ignore "x` не попадает в главную строку.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/card-api.test.ts test/contract/card-bridge.test.ts` exit 0 · mac - · 554618724
  - evidence: review pass · PR #3215 · - - · 0ad8459fca5dee88d49b5618ac905ae427d260f5
- [ ] `docs/features/cards.md` описывает Cancel по умолчанию и паузу; gate fast зелёный.

## Тесты

- `test/contract/card-api.test.ts` — пункты 1, 2, 4 (extend).
- `test/contract/card-bridge.test.ts` — пункт 3 (extend).

## Где в коде

- `src/main/ipc/card-api.ts` — диалог вопроса
- `src/main/cards/ask.ts` — очередь вопросов, пауза после Cancel
- `src/shared/cards/bridge.ts` — `askTextSchema`
- `test/contract/card-api.test.ts`, `test/contract/card-bridge.test.ts` — test-ы

## Итог

- В диалоге `Cancel` — кнопка по умолчанию (`defaultId` 1). Главная строка — «A Card wants to send a message to
  <recipient>.», название Card — первая строка `detail`.
- После ответа без `Send` Card 10 секунд не может спросить снова (`ASK_PAUSE_MS`, `src/main/cards/ask.ts`). Диалог,
  который не смог открыться, окно тоже завершает с `send: false`, поэтому пауза начинается и после него.
  `Cancel` в диалоге, открытом дольше 10 минут, тоже начинает паузу.
- Два e2e spec-а исправлены под новый текст и паузу; локально не запускались, их проверяет CI.
- `askTextSchema` отклоняет текст с символом, который не проходит `runnableText`. Правило спрашивается по одному символу:
  предел `runnableText` — 8000 символов, а у `worfy.ask` — 10 000.
- То же правило отклоняет неразрывный пробел и emoji с variation selector или zero-width joiner. Это записано в
  `docs/features/cards.md`.
- Из названия такие символы убираются и в диалоге, и в сообщении Session. Если ничего не осталось, вместо названия стоит id.
- Настоящее окно диалога на macOS и Windows не проверено: test-ы смотрят параметры `showMessageBox`.
