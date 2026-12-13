# Code story — mutation-2026-12-13-r12 07: На полосе Run-ов Work track только ожидания `restart`

Kind: pr · Epic: mutation-2026-12-13-r12 · Ticket: 07 · PR: - · Language: ru

## 1. Что было не так

`journalRunFacts` кладёт на полосу Run-ов Work track только законченные ожидания `restart`. Прежний test брал Run
только с ожиданием `restart`, и mutant S16-M6 «`wait.cause !== 'restart' ||` убрано» оставался зелёным, хотя с ним
каждое законченное ожидание Run-а (Limits, фоновые задачи) выглядит как перезапуск, которого не было.

- Требование: [Что происходит](../issues/07-на-полосе-run-ов-только-ожидания-restart.md#что-происходит)

## 2. Фильтр ожиданий, который test держит

Code: `src/main/work-track/service.ts:708-712` · key lines: 709

```ts
  for (const wait of journal.waits) {
    if (wait.cause !== 'restart' || wait.end === null) continue
    const title = wait.detail === undefined ? 'restart' : `restart (${wait.detail})`
    facts.push({ id: `wait:${run}:${wait.id}`, kind: 'wait', start: wait.start, end: wait.end, outcome: 'ok', session: null, parent: runId, epic, source: 'journal', title })
  }
```

- Что делает: из ожиданий Run-а берёт только законченные ожидания с причиной `restart` и даёт каждому факт `wait` с
  заголовком `restart` или `restart (<detail>)`.
- Почему здесь: Ticket называет эту строку (`:709`); почему другие ожидания не идут на полосу Run-ов, не записано.
- Без него: строка не менялась, PR её только проверяет; без проверки причины ожидание Limits получает заголовок
  `restart (five_hour, until …)`.
- Требование: [Что происходит](../issues/07-на-полосе-run-ов-только-ожидания-restart.md#что-происходит)
- Риски и пробелы test-ов: ожидания `api-retry` и фоновых задач отдельно не проверены; их отсекает та же проверка
  причины.

## 3. Test: Run с ожиданием Limits и ожиданием `restart`

Code: `test/contract/work-track-service.test.ts:266-287` · key lines: 272, 273, 274, 283, 284, 285, 286

```ts
  it('puts only the Waits `restart` of a Run on the lane of Runs, not its finished Wait for the Limits', async () => {
    const run = makeRunId(new Date('2026-03-05T14:00:00.000Z'), 'cccccc')
    const head = { run, project: PROJECT, epic: 'e' }
    const events = [
      { ...head, at: '2026-03-05T14:00:00.000Z', kind: 'run-started' },
      { ...head, at: '2026-03-05T14:00:01.000Z', kind: 'wave-started', wave: 1, tickets: ['07'] },
      { ...head, at: '2026-03-05T14:10:00.000Z', kind: 'limits-hit', window: 'five_hour', resetsAt: '2026-03-05T14:20:00.000Z' },
      { ...head, at: '2026-03-05T14:10:00.000Z', kind: 'waiting-until', until: '2026-03-05T14:20:00.000Z' },
      { ...head, at: '2026-03-05T14:20:00.000Z', kind: 'resumed' },
      { ...head, at: '2026-03-05T14:30:00.000Z', kind: 'run-suspended', cause: 'update', wave: 1, tickets: ['07'], wait: null },
      { ...head, at: '2026-03-05T14:33:00.000Z', kind: 'run-continued', after: 'update' },
      { ...head, at: '2026-03-05T15:00:00.000Z', kind: 'wave-finished', wave: 1, tickets: ['07'] },
      { ...head, at: '2026-03-05T15:00:01.000Z', kind: 'run-stopped', reason: 'tickets-done' },
    ]
    await writeFile(join(data, 'autopilot', `${run}.jsonl`), events.map((event) => formatJournalLine(event as JournalEvent)).join(''))
    const view = await service().read(PROJECT, WEEK, { wait: true })
    expect(() => workTrackViewSchema.parse(view)).not.toThrow()
    expect(brief(view).filter((fact) => fact[0] === 'wait')).toEqual([
      ['wait', 'journal', 'restart (update)', '2026-03-05T14:30:00.000Z', '2026-03-05T14:33:00.000Z', null, 'e', `run:${run}`],
    ])
    expect(view.facts.some((fact) => fact.kind === 'wait' && fact.start === '2026-03-05T14:10:00.000Z')).toBe(false)
  })
```

- Что делает: пишет journal Run-а в папку данных, читает Work track Project-а через настоящий `WorkTrackService` и
  требует ровно один факт `wait` — `restart (update)`, без факта на время ожидания Limits.
- Почему здесь: Ticket называет этот файл, блок «the Work track of a Project» и образец — test ожидания `restart`.
- Без него: mutant S16-M6 и mutant «`||` → `&&`» в той же строке остаются зелёными.
- Требование: [Готово, когда](../issues/07-на-полосе-run-ов-только-ожидания-restart.md#готово-когда)
- Риски и пробелы test-ов: полосы (`lanesBySession`) test не проверяет; их для ожидания `restart` проверяет прежний
  test того же файла.

## 4. Как проверено

- `node scripts/vitest-electron.mjs test/contract/work-track-service.test.ts` — exit 0 без mutant-а (27 test-ов).
- Mutant S16-M6 «`wait.cause !== 'restart' ||` убрано» (`service.ts:709`) — exit 1, красный только новый test.
- Mutant «`||` → `&&`» (`service.ts:709`) — exit 1, красный только новый test.
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Почему в journal test-а есть и ожидание `restart`, а не только ожидание Limits?
   Ответ: с одним ожиданием Limits test проверял бы только отсутствие факта, и его прошёл бы код, который не кладёт на
   полосу ни одного ожидания; с `restart` test ещё держит, что настоящий перезапуск остаётся там ровно один раз.
   Строки: `test/contract/work-track-service.test.ts:283-285`
2. Откуда берётся ожидание Limits, которое test отсекает?
   Ответ: из строк `limits-hit`, `waiting-until`, `resumed` journal-а; их разбирает в ожидание `limits` общий разбор
   journal, а `journalRunFacts` отсекает его по причине.
   Строки: `test/contract/work-track-service.test.ts:272-274`
