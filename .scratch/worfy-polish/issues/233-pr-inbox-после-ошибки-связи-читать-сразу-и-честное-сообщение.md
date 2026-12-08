# 233 — PR inbox после ошибки связи: читать снова при открытии, когда связь вернулась, и не писать «not in the inbox»

Type: bug
Status: open
Blocked by: None — can start immediately
Source: владелец 2026-12-08, скриншот вида Pull requests: «The last read failed: error connecting to api.github.com» и
«This pull request is not in the inbox: <repo>#<N>» у открытого PR, который поиск GitHub находит

Кто: агент. Глубина review — `medium`.

## Что происходит

- Чтение PR inbox Project-а упало с ошибкой связи (`gh` не достучался до api.github.com — сеть после сна Mac, Wi-Fi,
  VPN). Через минуты GitHub отвечает снова, но inbox не читает: после неудачного чтения интервал удваивается до 30 минут
  (`INBOX_MAX_INTERVAL_MS`, `src/main/github/inbox.ts:54`), и чтение при открытии вида его не обходит —
  `openReadDue` отказывает, пока идёт backoff (`src/main/github/inbox.ts:507-508`). Шапка пишет «Next search in N min».
- Вид открыли на одном PR (уведомление, digest, Needs you, badge на Ticket-е, ссылка Assistant-а — `openPrInboxOf`,
  `src/renderer/pr-inbox/open.ts`). PR-а нет среди строк последнего удачного чтения (после рестарта worfy строк нет
  совсем), и вид пишет «This pull request is not in the inbox: <repo>#<N>»
  (`src/renderer/pr-inbox/PrInboxView.tsx:853-855`, `missing` — `:1033`). Это неправда: PR в inbox есть, его просто
  не удалось прочитать.

## Что строить

1. **Ошибка связи — не backoff для чтения при открытии.** Если последнее чтение Project-а упало с ошибкой связи (нет
   соединения, DNS, timeout — не ответ GitHub: не 4xx/5xx, не отказ входа, не rate limit), открытие вида читает
   Project сразу, не дожидаясь `nextAt` (правило 30 секунд `INBOX_OPEN_READ_MS` остаётся). Удачное чтение возвращает
   интервал 5 минут, как сейчас. Rate limit и отказ входа по-прежнему не читают до своего срока.
2. **Сообщение честное.** Когда PR, на котором открыли вид, не найден, а последнее чтение упало (или удачного чтения ещё
   не было), вид пишет, что inbox не удалось прочитать и PR может там быть, — а не «not in the inbox». Текст —
   предложение агента, в «Итог». Когда PR найдётся после следующего чтения, вид выбирает его сам, как при открытии.
3. Различение «ошибка связи» и «ответ GitHub» — по тексту ошибки `gh` (`error connecting to`, `dial tcp`,
   `no such host`, `timeout`, `connection reset` …) в одной функции рядом с `isSignInFailure`; список и откуда взят —
   в «Итог».

## Где в коде

- `src/main/github/inbox.ts` — `readOnOpen`/`openReadDue` (`:490-511`), `failed` (`:695-700`), состояние Project-а
  (`:657`); функция «ошибка связи» рядом с `isSignInFailure`
- `src/shared/ipc/pr-inbox.ts` — если снимку нужен признак «последнее чтение — ошибка связи» или «удачного чтения не
  было»
- `src/renderer/pr-inbox/PrInboxView.tsx:853-855`, `:1033`; `src/renderer/pr-inbox/usePrInbox.ts:236`
- `test/unit/pr-inbox*.test.ts`, `test/contract/pr-inbox*.test.ts` — по имени (grep), новые случаи рядом с
  существующими test-ами backoff и `readOnOpen`
- `docs/features/` — страница PR inbox (абзац о темпе чтения и сообщениях) и её перевод в `docs/features/ru/`

## Готово, когда

- [ ] Test: чтение упало с ошибкой связи → открытие вида читает сразу, до `nextAt`; при rate limit и отказе входа — не
      читает до срока; правило 30 секунд держится. Красный до правки.
- [ ] Test: вид открыт на PR, которого нет в снимке, последнее чтение упало → сообщение о неудачном чтении, не
      «not in the inbox»; после удачного чтения PR выбран. Красный до правки.
- [ ] Страница PR inbox в `docs/features/` и перевод говорят о новом поведении.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
