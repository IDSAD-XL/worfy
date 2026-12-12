# Code story — worfy-polish 233: PR inbox после ошибки связи: читать снова при открытии, когда связь вернулась, и не писать «not in the inbox»

Kind: pr · Epic: worfy-polish · Ticket: 233 · PR: - · Language: ru

## 1. Что было не так

Чтение PR inbox упало, потому что `gh` не достучался до api.github.com (сеть после сна Mac). Упавшее чтение удваивает
интервал до 30 минут, и чтение при открытии вида ждало этот backoff так же, как после ответа GitHub. Вид, открытый на
одном PR, писал «This pull request is not in the inbox», хотя PR там был — его просто не удалось прочитать.

- Требование: [Что происходит](../issues/233-pr-inbox-после-ошибки-связи-читать-сразу-и-честное-сообщение.md#что-происходит)

## 2. Ошибка связи — по тексту `gh`

Code: `src/main/github/github-health.ts:66-73` · key lines: 67, 71, 72

```ts
/** An HTTP status in gh's reason: GitHub answered, whatever words follow. */
const HTTP_STATUS = /\bHTTP [1-5]\d\d\b/u

/** Whether gh's reason says GitHub gave no answer — not a status GitHub answered, a refused sign-in or a rate limit. */
export function isConnectionFailure(reason: string | null | undefined): boolean {
  if (reason == null || reason === '' || isSignInFailure(reason) || HTTP_STATUS.test(reason)) return false
  return CONNECTION_FAILURE.some((pattern) => pattern.test(reason))
}
```

- Что делает: `true`, когда причина `gh` — один из текстов `CONNECTION_FAILURE` (собственное «error connecting to» `gh`
  и ошибки `net`/`net/http` Go: `dial tcp`, `no such host`, `i/o timeout`, `operation timed out`, `connection reset by
  peer`, `TLS handshake timeout` …), и в ней нет ни статуса HTTP, ни признака отказа входа.
- Почему здесь: тикет просит функцию «в одной функции рядом с `isSignInFailure`»; та живёт в этом файле.
- Без него: inbox не отличает «GitHub не ответил» от «GitHub ответил ошибкой», и открытие вида не может решить, ждать ли
  backoff.
- Требование: [Что строить, пункт 3](../issues/233-pr-inbox-после-ошибки-связи-читать-сразу-и-честное-сообщение.md#что-строить)
- Риски и пробелы test-ов: список текстов собран по исходникам `gh` и Go, а не по живым ошибкам; новая формулировка
  `gh` пройдёт мимо и вернёт прежнее поведение (ждать backoff). Timeout runner-а worfy («Command failed: gh …») не
  распознаётся как ошибка связи.

## 3. Открытие вида не ждёт backoff после ошибки связи

Code: `src/main/github/inbox.ts:510-515` · key lines: 511, 514, 515

```ts
    const now = this.now()
    if (now - state.startedAt < INBOX_OPEN_READ_MS) return false
    // The backoff after a failed read: the interval was doubled, and GitHub is not asked again before its time — unless
    // GitHub gave no answer at all (worfy-polish 233): the network is often back long before the doubled interval.
    if (state.intervalMs > this.base && now < state.nextAt && !state.offline) return false
    return this.accountPause(state.account) === null
```

- Что делает: проверка backoff пропускается, когда последнее чтение Project-а упало с ошибкой связи (`state.offline`
  ставит `failed` через `isConnectionFailure`, сбрасывают удачное чтение и пауза rate limit). Правило 30 секунд и пауза
  rate limit аккаунта стоят до и после неё и не тронуты.
- Почему здесь: тикет называет `readOnOpen`/`openReadDue` в `src/main/github/inbox.ts`; правила чтения при открытии
  собраны в этой функции.
- Без него: после сна Mac вид показывает старые строки до 30 минут, хотя сеть вернулась через минуту.
- Требование: [Что строить, пункт 1](../issues/233-pr-inbox-после-ошибки-связи-читать-сразу-и-честное-сообщение.md#что-строить)
- Риски и пробелы test-ов: каждое открытие без сети раз в 30 секунд — ещё одно упавшее чтение, и оно снова удваивает
  интервал таймера (до тех же 30 минут); тикет backoff таймера не меняет.

## 4. Честное сообщение

Code: `src/renderer/pr-inbox/usePrInbox.ts:245-250` · key lines: 247, 248

```ts
export function missingText(missing: PullRef, snapshot: PrInboxSnapshot): string {
  const pr = `${missing.repo}#${missing.number}`
  if (!snapshot.enabled || (snapshot.error === null && snapshot.readAt !== null)) return `This pull request is not in the inbox: ${pr}`
  const why = snapshot.error !== null ? 'The inbox could not be read' : 'The inbox has not been read yet'
  return `${why}, so ${pr} may be in it: it is selected once a read finds it.`
}
```

- Что делает: «not in the inbox» — только после удачного последнего чтения (или для выключенного inbox). После упавшего
  чтения — «The inbox could not be read, so owner/repo#N may be in it…», до первого удачного — «The inbox has not been
  read yet, …».
- Почему здесь: тикет называет `PrInboxView.tsx:853-855` (текст) и `usePrInbox.ts`; чистые функции текста вида
  (`statusLines`, `nextSearchText`) живут в `usePrInbox.ts`.
- Без него: пользователь читает «PR нет в inbox» и ищет его в GitHub вручную, хотя PR там есть.
- Требование: [Что строить, пункт 2](../issues/233-pr-inbox-после-ошибки-связи-читать-сразу-и-честное-сообщение.md#что-строить)
- Риски и пробелы test-ов: `error` снимка не `null` и во время паузы rate limit после удачного поиска — тогда вид тоже
  скажет «could not be read»; это правда для PR, детали которых пауза не дала прочитать.

## 5. PR, найденный позже, выбирается сам

Code: `src/renderer/pr-inbox/PrInboxView.tsx:1030-1039` · key lines: 1030, 1031, 1036, 1037

```tsx
    setLate(focus.pr !== null && found === null ? { seq: focus.seq, found: false } : null)
  } else if (shown && late !== null && !late.found && late.seq === taken?.seq && taken.pr !== null && snapshot !== undefined) {
    // The asked PR the snapshot lacked, found by a later read (worfy-polish 233): selected as on opening — only while
    // the view is shown, so a hidden view marks nothing seen, and only until the user chooses a PR (select clears it).
    const found = findRow(snapshot, taken.pr)
    if (found !== null) {
      pick = rowKey(found.row)
      setLate({ seq: late.seq, found: true })
    }
  }
```

- Что делает: просьба входа, чей PR снимок не держал, запоминается в `late`; первый снимок, где PR есть, выбирает его
  (`pick`), а effect по `foundLate` помечает его увиденным и прокручивает к строке — как при открытии. Один раз на
  просьбу, только пока вид показан (`shown`), и только пока пользователь сам не выбрал PR: `select` (щелчок и клавиши)
  сбрасывает `late` (раунд 2 review).
- Почему здесь: здесь же вид принимает просьбу входа (`focus`) и выбирает её PR; тикет называет `PrInboxView.tsx`.
- Без него: сообщение обещает выбрать PR, а после удачного чтения вид остаётся на своём выборе.
- Требование: [Что строить, пункт 2](../issues/233-pr-inbox-после-ошибки-связи-читать-сразу-и-честное-сообщение.md#что-строить)
- Риски и пробелы test-ов: выбор результата поиска (Search) `late` не сбрасывает; пока показан поиск, панели inbox
  скрыты, и поздний выбор виден только после закрытия поиска.

## 6. Что сознательно не меняли

- Backoff таймера (5 → 10 → 20 → 30 минут) и правило 30 секунд `INBOX_OPEN_READ_MS`.
- Тип снимка `src/shared/ipc/pr-inbox.ts`: `error` и `readAt` уже говорят, упало ли последнее чтение и было ли удачное.
- Строка перевода `docs/features/ru/pr-inbox.md` осталась на `e035cd09`: английская страница ушла дальше него ещё до
  тикета.

## 7. Как проверено

- `node scripts/vitest-electron.mjs` по 22 test-файлам затронутых модулей (все pr-inbox, github-health, pr-search,
  review-offer, gate-queue, flight-recorder-github и другие, что импортируют изменённые файлы) — exit 0, 541 test
  (раунд 2).
- Новые test-ы красные до правки: `isConnectionFailure` (20 случаев), чтение при открытии после ошибки связи,
  сообщение и выбор в виде (2 случая).
- Mutant-ы, все красные: без `!state.offline` в `openReadDue`; без проверки `isSignInFailure` в `isConnectionFailure`;
  без `pick` для найденного позже PR. Раунд 2: `offline ||=` (флаг залипает); без `setLate(null)` в `select`; без
  `shown` в условии позднего выбора.
- `pnpm typecheck` — exit 0, `pnpm lint` — exit 0.

## Проверить себя

1. Почему после ответа `HTTP 401` открытие вида по-прежнему ждёт backoff, а после «error connecting to» — нет?
   Ответ: 401 — отказ входа и статус HTTP, `isConnectionFailure` даёт `false`, `offline` остаётся `false`, и проверка
   backoff в `openReadDue` срабатывает.
   Строки: `src/main/github/inbox.ts:514-514`
2. Что не даст открытию вида без сети звать `gh` на каждое переключение вкладок?
   Ответ: правило 30 секунд от начала последнего чтения стоит раньше проверки backoff и не зависит от `offline`.
   Строки: `src/main/github/inbox.ts:511-511`
3. Когда вид всё же пишет «not in the inbox»?
   Ответ: когда последнее чтение удачное (`error` — `null`, `readAt` есть) или inbox выключен.
   Строки: `src/renderer/pr-inbox/usePrInbox.ts:247-247`

## 8. Что нашёл review и что осталось

> VERIFIED
>
> worfy-polish/233 — PR inbox after a connection error. Head 27081904d, round 2, narrow delta against r1 head fba6f664f, checked by the orchestrator.
>
> - r1 med fixed: select (the user's click and the ↑/↓ keys, PrInboxView.tsx:1199) clears the late ask, so a later read that finds the asked PR no longer takes the pane off the user's PR; the late pick and its mark-seen run only while the Pull requests view is shown. Component tests «the user's choice holds» and «a hidden view marks nothing seen», red before the fix.
> - r1 lows fixed: contract test «connection error, then HTTP 500 → the open read waits the backoff again» (kills the sticky-flag mutant); `operation timed out` added to isConnectionFailure with a unit case.
> - docs/features/pr-inbox.md and ru «Opening on one PR» updated; «Итог» round 2; story fragments moved.
> - Implementer: 22 test files by name (541 tests) exit 0; pnpm typecheck, pnpm lint, story-check, evidence-check --changed exit 0. The merge waits for ci-ok on this head.
>
> Noted: choosing a search result does not clear the late ask; while search is shown the inbox panes are hidden, so a late pick shows only after search closes (written in the Code story).
>
> Review depth: medium — ticket 233 header; round 2 narrow delta checked by the orchestrator
> Review tokens: not measured
