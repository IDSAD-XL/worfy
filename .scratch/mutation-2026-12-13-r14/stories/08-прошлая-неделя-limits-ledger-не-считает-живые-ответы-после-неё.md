# Code story — mutation-2026-12-13-r14 08: прошлая неделя в Limits ledger не считает живые ответы, пришедшие после её конца

Kind: pr · Epic: mutation-2026-12-13-r14 · Ticket: 08 · PR: - · Language: ru

## 1. Что было не так

Limits ledger (учёт токенов и стоимости по Run-у, Session или периоду) для периода берёт ответы из transcript-ов и
живые ответы Codex, увиденные с тех пор. Mutation testing нашёл выживший mutant S24-M2: у отбора живых ответов снята
верхняя граница периода. Test-ы модуля спрашивали только текущую неделю, где все живые ответы внутри, и не проверяли,
что прошлая неделя не считает ответ, пришедший после её конца.

- Требование: [Что происходит](../issues/08-прошлая-неделя-limits-ledger-не-считает-живые-ответы-после-неё.md#что-происходит)

## 2. Отбор живых ответов по границам периода

Code: `src/main/usage/ledger-view.ts:209-212` · key lines: 211

```ts
  const bounds = periodBounds(scope.period)
  const read = await projectRead(question, scope.period, transcripts, question.codex)
  const inBounds = (record: UsageRecord): boolean => record.ts >= bounds.start && record.ts < bounds.end
  let responses = [...read.usage, ...live.filter(inBounds)]
```

- Что делает: из живых ответов оставляет только те, чьё время внутри периода, и складывает их с ответами из
  transcript-ов. Код не менялся.
- Почему здесь: Ticket называет строку 211 местом mutant-а S24-M2.
- Без него: сам по себе — ничего видимого: ответы дальше режет `buildLedger` (шаг 3). Mutant S24-M2 эквивалентен.
- Требование: [Готово, когда](../issues/08-прошлая-неделя-limits-ledger-не-считает-живые-ответы-после-неё.md#готово-когда)
- Риски и пробелы test-ов: потери cache `ledgerView` тоже режет по тем же границам (`ledger-view.ts:296`), так что и
  там лишний ответ после конца периода не виден.

## 3. Второй отбор того же периода в самом ledger

Code: `src/shared/usage/ledger.ts:477-479` · key lines: 479

```ts
export function buildLedger(input: LedgerInput): Ledger {
  const { start, end } = input.period
  const inPeriod = (ts: number): boolean => ts >= start && ts < end
```

- Что делает: `buildLedger` пропускает каждый ответ вне периода, прежде чем добавить его в total и срезы.
- Почему здесь: не записано; файл не в следе Ticket-а, он объясняет, почему mutant S24-M2 выжил.
- Без него: живые ответы по-прежнему режет строка 211 из шага 2; две границы держат одно поведение вдвоём.
- Требование: [Что происходит](../issues/08-прошлая-неделя-limits-ledger-не-считает-живые-ответы-после-неё.md#что-происходит)
- Риски и пробелы test-ов: новый test краснеет, только когда сняты обе верхние границы; одну любую из них он не
  ловит, потому что другая её прикрывает.

## 4. Новый test

Code: `test/contract/ledger-live-run.test.ts:455-470` · key lines: 466, 468

```ts
  it('a period counts the live responses within it, and a week that ended before them counts none of them', async () => {
    const { files } = toldIndex()
    const port = inThread(files)
    const question = await asked(source(1))
    // A live Codex response of S1, seen now: inside WEEK, after the end of the week before it.
    const record: UsageRecord = {
      session: S1, subagent: null, id: 'resp_live_after_last_week', ts: NOW, model: 'gpt-5-codex', fast: false,
      input: 1200, output: 300, cacheRead: 0, write5m: 0, write1h: 0, compacted: false, limitsRefused: false,
    }
    const responses = async (period: Period, live: UsageRecord[]): Promise<number> =>
      (await port.ledgerView({ ...question, scope: { kind: 'period', period }, runs: [], live })).ledger.total.responses
    expect(await responses(WEEK, [record])).toBe((await responses(WEEK, [])) + 1)
    const lastWeek: Period = { kind: 'week', start: new Date(2026, 1, 23).toISOString() }
    expect(await responses(lastWeek, [record])).toBe(await responses(lastWeek, []))
    files.close()
  })
```

- Что делает: задаёт через порт вопрос периода, как его шлёт сервис, с одним живым ответом Session `S1` во время
  `NOW`. Неделя `WEEK` считает его (+1 к числу ответов), неделя до неё — нет (то же число, что без живого ответа).
- Почему здесь: Ticket просит test в блоке «the questions of a Run through the port», с helper-ом `asked` и портом
  `inThread`, как в соседнем test-е.
- Без него: снятие обеих верхних границ или потеря живых ответов периода проходят незамеченными.
- Требование: [Что делаем](../issues/08-прошлая-неделя-limits-ledger-не-считает-живые-ответы-после-неё.md#что-делаем)
- Риски и пробелы test-ов: проверен только total числа ответов, не токены и не стоимость; Session-scope и Ticket-scope
  с живыми ответами этот test не спрашивает.

## 5. Как проверено

- Без mutant-ов: `node scripts/vitest-electron.mjs test/contract/ledger-live-run.test.ts` — exit 0, 15 passed.
- Mutant S24-M2 (`ledger-view.ts:211` без `record.ts < bounds.end`): та же команда — exit 0, mutant эквивалентен.
- Обе верхние границы сняты (`ledger-view.ts:211` и `ledger.ts:479`): exit 1, красный только новый test.
- Только `ledger.ts:479` без `ts < end`: exit 0.
- Первый живой ответ периода отброшен (`live.filter(inBounds).slice(1)`): exit 1, красный только новый test.
- Три файла модуля (`ledger-live-run`, `transcript-index-worker`, `usage-service`): exit 0, 61 passed, 1 skipped.
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Почему снятие верхней границы в отборе живых ответов не завышает прошлую неделю?
   Ответ: `buildLedger` ещё раз пропускает каждый ответ вне периода, прежде чем считать total.
   Строки: `src/shared/usage/ledger.ts:479`, `src/main/usage/ledger-view.ts:211`
2. Какое время у живого ответа в test-е и почему оно выбрано?
   Ответ: `NOW` — внутри `WEEK` и после конца недели до неё, так что один и тот же ответ должен войти в одну неделю и
   не войти в другую.
   Строки: `test/contract/ledger-live-run.test.ts:460-463`, `test/contract/ledger-live-run.test.ts:466-468`
