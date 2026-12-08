# 233 — PR inbox после ошибки связи: читать снова при открытии, когда связь вернулась, и не писать «not in the inbox»

Type: bug
Status: done 2026-12-08T11:45Z
PR: #2787
Branch: worfy-polish/233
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/pr-inbox.test.ts test/unit/github-health.test.ts` exit 0 · mac - · 47d0611e805cd4476e1ede70787acbe5ba3d3dcf
  - evidence: review pass · PR #2787 · - - · 27081904d85989761bd39aad6c9480d88d5e5b74
- [ ] Test: вид открыт на PR, которого нет в снимке, последнее чтение упало → сообщение о неудачном чтении, не
      «not in the inbox»; после удачного чтения PR выбран. Красный до правки.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/pr-inbox-view.test.tsx` exit 0 · mac - · 47d0611e805cd4476e1ede70787acbe5ba3d3dcf
  - evidence: review pass · PR #2787 · - - · 27081904d85989761bd39aad6c9480d88d5e5b74
- [ ] Страница PR inbox в `docs/features/` и перевод говорят о новом поведении.
  - evidence: commit pass · worfy-polish/233: PR inbox reads on open after a connection error; honest message for a PR it could not read · - - · 47d0611e805cd4476e1ede70787acbe5ba3d3dcf
  - evidence: review pass · PR #2787 · - - · 27081904d85989761bd39aad6c9480d88d5e5b74
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/48037736124/job/147390233975 · ci - · 27081904d85989761bd39aad6c9480d88d5e5b74

## Итог

Код — ветка `worfy-polish/233`.

**Что изменилось.**
- **Ошибка связи.** `isConnectionFailure(reason)` в `src/main/github/github-health.ts`, рядом с `isSignInFailure`:
  `true`, когда GitHub не ответил вовсе. Не ошибка связи — всё, что `isSignInFailure` считает отказом входа, и любой
  текст со статусом `HTTP 1xx–5xx` (ответ GitHub: 4xx, 5xx, rate limit `(HTTP 403)`). Список текстов и откуда они:
  - `error connecting to` — собственная причина `gh` (`gh api`), когда запрос не ушёл; за ней строка «check your
    internet connection or https://githubstatus.com».
  - `dial tcp`, `no such host`, `connection refused`, `network is unreachable`, `no route to host` — ошибки пакета
    `net` Go: соединение не установлено или имя не разрешилось; `gh` печатает их как есть (`Post "https://…": dial tcp:
    lookup api.github.com: no such host`).
  - `connection reset by peer`, `i/o timeout` — `net` Go: соединение оборвалось или молчало.
  - `TLS handshake timeout`, `Client.Timeout exceeded` — `net/http` Go: TLS или заголовки ответа не пришли вовремя.
  Голое слово `timeout` в список не вошло: его несёт и ответ GitHub на 504 («This may be the result of a timeout»).
  Timeout самого runner-а worfy (`execFile`, 30 секунд) даёт текст «Command failed: gh …» без слов из списка — он
  по-прежнему ждёт backoff.
- **Чтение при открытии.** `ProjectState.offline` в `src/main/github/inbox.ts` = `isConnectionFailure` последней
  ошибки (`failed`), сбрасывается удачным чтением и паузой rate limit. `openReadDue` пропускает проверку backoff, когда
  `offline`; правило 30 секунд (`INBOX_OPEN_READ_MS`) и пауза rate limit аккаунта остаются. Backoff таймера (5 → 10 →
  20 → 30 минут) не тронут; удачное чтение возвращает 5 минут, как раньше.
- **Сообщение.** `missingText` в `src/renderer/pr-inbox/usePrInbox.ts`: «not in the inbox» — только когда последнее
  чтение удачное (`error === null`, `readAt !== null`) или inbox выключен. Иначе:
  «The inbox could not be read, so owner/repo#N may be in it: it is selected once a read finds it.» (последнее чтение
  упало, `error` не `null`) и «The inbox has not been read yet, so owner/repo#N may be in it: it is selected once a read
  finds it.» (удачного чтения ещё не было, `readAt === null`). Полей в снимок добавлять не пришлось: `error` и `readAt`
  уже говорят это, `src/shared/ipc/pr-inbox.ts` не тронут.
- **Выбор позже.** `PullRequestsView` (`src/renderer/pr-inbox/PrInboxView.tsx`) помнит просьбу входа, чей PR снимок не
  держал (`late`); первый снимок, где PR есть, выбирает его, прокручивает к строке и помечает увиденным, как открытие.
  Один раз на просьбу.
- **Документы.** `docs/features/pr-inbox.md` и `docs/features/ru/pr-inbox.md` — абзацы «Reading on opening» и
  «Opening on one PR». Строка перевода оставлена на `e035cd09`: английская страница ушла дальше этого commit-а и до
  Ticket-а, `same-pr` спрятал бы отставание.

**Вне trail-а и почему.** `src/main/github/github-health.ts` и `test/unit/github-health.test.ts` — тикет требует
функцию «рядом с `isSignInFailure`», а она живёт там.

**Test-ы (красные до правки).** `test/unit/github-health.test.ts` — `isConnectionFailure`: 9 текстов связи, 10 ответов
GitHub и прочих. `test/contract/pr-inbox.test.ts` — «after a read that could not reach GitHub an open reads at once…»
(stand-in `gh` с файлом `offline`) и три случая «after … an open still waits for the backoff» (401, rate limit 403,
500; эти три — страховка прежнего поведения, зелёные и до правки). `test/unit/pr-inbox-view.test.tsx` — сообщение
после упавшего чтения и выбор PR после удачного, сообщение до первого чтения.

**Раунд 2** (review r1 REJECTED). Просьба входа, чей PR нашёлся позже, больше не забирает выбор: `select` (щелчок и
клавиши) сбрасывает `late`, а поздний выбор и пометка увиденным идут только пока вид Pull requests показан — скрытый
вид делает это, когда его покажут снова. В `isConnectionFailure` добавлен `operation timed out` (ETIMEDOUT на macOS:
`read tcp …: read: operation timed out`). Новые test-ы, красные до правки: выбор пользователя держится, скрытый вид
ничего не помечает (`test/unit/pr-inbox-view.test.tsx`); ошибка связи, потом HTTP 500 → открытие снова ждёт backoff
(`test/contract/pr-inbox.test.ts`, убивает mutant «флаг `offline` залипает»); случай `operation timed out`
(`test/unit/github-health.test.ts`).
