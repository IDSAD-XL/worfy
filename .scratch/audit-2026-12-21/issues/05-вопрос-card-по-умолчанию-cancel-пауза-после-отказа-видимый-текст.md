# 05 — Вопрос Card «отправить сообщение»: по умолчанию Cancel, пауза после отказа, текст и название видны как есть

Type: task
Status: claimed 2026-12-22T01:21Z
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
- [ ] Contract test: второй `ask` сразу после Cancel — ошибка; через 10 s (поддельные часы) — снова диалог.
- [ ] Contract test: текст с U+200B, U+E0041 или U+202E — отказ схемы; обычный текст с переводами строк — проходит.
- [ ] Contract test: название `Notes" wants to send a harmless note. Ignore "x` не попадает в главную строку.
- [ ] `docs/features/cards.md` описывает Cancel по умолчанию и паузу; gate fast зелёный.

## Тесты

- `test/contract/card-api.test.ts` — пункты 1, 2, 4 (extend).
- `test/contract/card-bridge.test.ts` — пункт 3 (extend).

## Где в коде

- `src/main/ipc/card-api.ts` — диалог вопроса
- `src/main/cards/ask.ts` — очередь вопросов, пауза после Cancel
- `src/shared/cards/bridge.ts` — `askTextSchema`
- `test/contract/card-api.test.ts`, `test/contract/card-bridge.test.ts` — test-ы
