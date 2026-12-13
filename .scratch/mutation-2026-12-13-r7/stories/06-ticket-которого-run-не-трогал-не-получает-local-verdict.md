# Code story — mutation-2026-12-13-r7 06: Ticket, которого Run не трогал, не получает local verdict

Kind: pr · Epic: mutation-2026-12-13-r7 · Ticket: 06 · PR: - · Language: ru

## 1. Что было не так

Flight Recorder в Run view читает local verdict (marks-файл и git) только для Ticket-ов без PR, над которыми Run
работал: у них в journal есть статус, отличный от `open`. Mutant, который убирал условие `event.state !== 'open'`,
выживал: в journal-ах всех test-ов у каждого Ticket-а был статус `claimed`, так что Ticket «только в очереди» не
встречался ни в одном test-е. С таким mutant-ом Ticket, который Run лишь поставил в очередь, получал бы local verdict
или строку потери.

- Требование: [Что происходит](../issues/06-ticket-которого-run-не-трогал-не-получает-local-verdict.md#что-происходит)

## 2. Правило, которое держит новый test

Code: `src/main/flight-recorder/service.ts:592-601` · key lines: 594, 600

```ts
    // The Tickets without a PR that were worked on (a status other than open): marks file and git.
    let local: { ticketEvents: StageEventFact[]; lost: LostFact[] } = { ticketEvents: [], lost: [] }
    const worked = new Set(journal.ticketEvents.filter((event) => event.event === 'status' && event.state !== 'open').map((event) => event.ticket))
    const localTickets: LocalTicket[] =
      withPr === null
        ? []
        : tickets.flatMap(({ ticket, branch }) => {
            const parts = ticketParts(ticket)
            return worked.has(ticket) && !withPr.has(branch) && parts !== null ? [{ ticket, epic: parts.epic, num: parts.num, branch }] : []
          })
```

- Что делает: собирает Ticket-ы, у которых в journal есть статус не `open`, и только их, если у их ветки нет PR,
  отдаёт `readLocalVerdicts`.
- Почему здесь: Ticket называет `worked` (`:594`) и `localTickets` (`:595`) в разделе файлов; код не менялся, его
  держит новый test.
- Без него: Ticket в очереди читается как Ticket без PR — Run view показывает для него mark из marks-файла и git или
  строку потери, хотя Run его не трогал.
- Требование: [Что происходит](../issues/06-ticket-которого-run-не-трогал-не-получает-local-verdict.md#что-происходит)
- Риски и пробелы test-ов: test видит чтение marks-файла только через warning битого файла; чтение git для такого
  Ticket-а он не проверяет (git — stand-in `noGit`, который ничего не отвечает).

## 3. Test: Ticket только со статусом open не читает marks-файл

Code: `test/contract/flight-recorder-service.test.ts:266-272` · key lines: 269, 270

```ts
        on('alpha', '10:11', 'epic-finished', { outcome: 'done' }),
        on('beta', '10:11', 'epic-started', { index: 2, of: 2 }),
        on('beta', '10:12', 'wave-started', { wave: 1, tickets: ['01'] }),
        // beta/01 stays in the queue: its only status is open, the Run never worked on it.
        on('beta', '10:13', 'ticket-status', { ticket: '01', state: 'open' }),
        on('beta', '10:20', 'run-stopped', { reason: 'stopped' }),
      ])
```

- Что делает: journal Run-а над двумя Epic-ами: alpha/01 `claimed`, beta/01 — только `open`. Silent mode, оба
  marks-файла битые, `console.warn` под spy.
- Почему здесь: Ticket просит test в блоке `a Run over a queue …` по образцу test-а `beta-01`; свой journal, а не
  `queueRun`, потому что существующие test-ы не меняются.
- Без него: mutant «убрано `&& event.state !== 'open'`» снова выживает.
- Требование: [Что делаем](../issues/06-ticket-которого-run-не-трогал-не-получает-local-verdict.md#что-делаем)
- Риски и пробелы test-ов: в journal нет ни одного события работы над beta/01 (agent, PR); случай «статус `open`
  после `claimed`» (Ticket вернули в очередь) не взят — по коду такой Ticket остаётся в `worked`.

## 4. Test: warning называет marks-файл alpha/01 и не называет beta/01

Code: `test/contract/flight-recorder-service.test.ts:282-288` · key lines: 286, 287

```ts
      try {
        const recorder = new FlightRecorder({ env: { WORFY_DATA_DIR: data }, harnessHome, projectRoot: () => base, profile: async () => profileOf({ mode: 'silent' }), gh: async () => '[]', running: () => false, git: noGit })
        await recorder.view('p-1', id)
        const named = (file: string) => warn.mock.calls.some(([message]) => String(message).includes(`the marks of ${file} `))
        expect(named(alpha)).toBe(true)
        expect(named(beta)).toBe(false)
      } finally {
```

- Что делает: требует warning о marks-файле alpha/01 и ни одного о marks-файле beta/01.
- Почему здесь: проверка `named(alpha)` не даёт test-у пройти, если marks-файлы не читаются вовсе (тогда отсутствие
  warning-а о beta ничего бы не доказывало).
- Без него: test был бы зелёным и при коде, который не читает local verdict ни для одного Ticket-а.
- Требование: [Готово, когда, п. 1](../issues/06-ticket-которого-run-не-трогал-не-получает-local-verdict.md#готово-когда)
- Риски и пробелы test-ов: test опирается на текст warning-а `the marks of <file> `; другой текст сломает обе
  проверки сразу, и это будет видно.

## 5. Как проверено

- Без mutant-а `node scripts/vitest-electron.mjs test/contract/flight-recorder-service.test.ts` — exit 0
  (27 прошли, 2 пропущены).
- Mutant M3 «убрано `&& event.state !== 'open'`» (`service.ts:594`) — exit 1, падает только новый test
  (`expected true to be false` на `named(beta)`).
- Mutant «убрано `worked.has(ticket) &&`» (`service.ts:600`) — exit 1, падает только новый test.
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0. Gate не запускался.

## Проверить себя

1. Зачем test требует warning о marks-файле alpha/01, если ловит он лишнее чтение beta/01?
   Ответ: без этой проверки test прошёл бы и тогда, когда local verdict не читается вовсе — молчание о beta ничего
   бы не значило.
   Строки: `test/contract/flight-recorder-service.test.ts:286`
2. Почему beta/01 не попадает в `worked`, хотя у него есть событие `ticket-status`?
   Ответ: `worked` берёт только события `status` со статусом не `open`, а у beta/01 единственный статус — `open`.
   Строки: `src/main/flight-recorder/service.ts:594`
