# Code story — mutation-2026-12-13-r13 07: Limits ledger читает изменённый Journal заново; старый Run без `run-stopped` не живой

Kind: pr · Epic: mutation-2026-12-13-r13 · Ticket: 07 · PR: - · Language: ru

## 1. Что было не так

Limits ledger (счёт расхода лимитов по Run-ам, Ticket-ам и периодам) держит прочитанный Journal Run-а Autopilot в
памяти сервиса. Два правила этой памяти не держал ни один test. Mutation testing нашёл два выживших mutant-а: S21-M4
отдаёт Run из памяти, даже когда файл Journal-а вырос, и конец Run-а с `run-stopped.actual` не доходит до ledger до
перезапуска worfy; S21-M5 убирает условие «живой — только самый новый Run», и старый Run, упавший без `run-stopped`,
считается идущим до «сейчас». Test-ы файла каждый раз строили новый сервис и держали `running` равным `false`, поэтому
оба mutant-а проходили незамеченными.

- Требование: [Что происходит](../issues/07-limits-ledger-читает-изменённый-journal-старый-run-не-живой.md#что-происходит)

## 2. Правила, которые охраняют test-ы

Code: `src/main/usage/service.ts:404-415` · key lines: 408, 414

```ts
  private async journalOf(projectId: string, summary: RunSummary, newest: string | undefined, now: number): Promise<KeptRun | null> {
    const info = await stat(summary.file).catch(() => null)
    if (info === null) return null
    const kept = this.runs.get(summary.file)
    if (kept !== undefined && kept.size === info.size && kept.mtimeMs === info.mtimeMs) return kept
    const text = await readFile(summary.file, 'utf8').catch(() => null)
    if (text === null) return null
    const lines = text.split('\n').filter((line) => line.trim() !== '')
    const journal = journalFacts({ run: summary.run, lines })
    if (journal === null) return null
    const live = journal.run.stoppedAt === null && newest === summary.run && journal.epics.some((epic) => this.options.running(projectId, epic))
    const stoppedAt = journal.run.stoppedAt ?? (live ? null : (journal.run.lastSeenAt ?? null))
```

- Что делает: строка 408 отдаёт Run из памяти, только пока размер и время изменения файла те же; строка 414 называет
  Run живым, только если в нём нет `run-stopped`, он самый новый Run Project-а и его Epic сейчас идёт. Не живой Run без
  `run-stopped` кончается своим последним событием (`lastSeenAt`), живой — «сейчас». Код не менялся: новые test-ы на нём
  зелёные.
- Почему здесь: Ticket называет эти строки местами выживших mutant-ов S21-M4 и S21-M5; почему ключ памяти — именно
  размер и время изменения, — not recorded.
- Без него: ledger показывает Run без его `actual` и без конца до перезапуска; упавший старый Run попадает в период
  «сегодня», и его transcript-ы читаются до сейчас.
- Требование: [Что происходит](../issues/07-limits-ledger-читает-изменённый-journal-старый-run-не-живой.md#что-происходит)
- Риски и пробелы test-ов: случай «тот же размер, другое время изменения» отдельного test-а не имеет; Ticket его не просит.

## 3. Test памяти: тот же сервис читает выросший Journal заново

Code: `test/contract/usage-service.test.ts:304-322` · key lines: 305, 317, 318, 319

```ts
  it('a Run read once is read again when its Journal grows: the second read has the actual and the end of run-stopped', async () => {
    const s = service()
    const begun = [
      { at: '2026-03-03T09:00:00.000Z', kind: 'run-started' },
      { at: '2026-03-03T09:00:00.000Z', kind: 'wave-started', wave: 1, tickets: ['05'], session: S1 },
    ]
    await journal(RUN, begun)
    const first = ledgerViewSchema.parse(await s.read(PROJECT, { kind: 'run', run: RUN }))
    expect(first.run!.actual).toBeNull()
    // The same Run goes on: its Wave finishes and it stops with the share it took; the file is longer.
    await journal(RUN, [
      ...begun,
      { at: '2026-03-03T10:00:00.000Z', kind: 'wave-finished', wave: 1, tickets: ['05'] },
      { at: '2026-03-03T10:00:00.000Z', kind: 'run-stopped', reason: 'tickets-done', actual: ACTUAL },
    ])
    const second = ledgerViewSchema.parse(await s.read(PROJECT, { kind: 'run', run: RUN }))
    expect(second.run!.actual).toEqual(ACTUAL)
    expect(second.period.end).toBe(Date.parse('2026-03-03T10:00:00.000Z') + 1)
  })
```

- Что делает: один сервис читает Run дважды; между чтениями Journal дописан до `run-stopped` с `actual`. Второе чтение
  должно дать `actual` и конец периода по `run-stopped` + 1, как в соседнем test-е Run-а.
- Почему здесь: Ticket просит этот test в блоке «the ledger of a Run, a Ticket and a Session»; сервис один на оба
  чтения, иначе память не участвует.
- Без него: mutant S21-M4 (`if (kept !== undefined) return kept`) выживает — второе чтение отдаёт первое.
- Требование: [Что делаем](../issues/07-limits-ledger-читает-изменённый-journal-старый-run-не-живой.md#что-делаем)
- Риски и пробелы test-ов: файл растёт; Journal, который переписан той же длины, этот test не ловит.

## 4. Test живого Run-а: старый Run без `run-stopped` не читается в чужой день

Code: `test/contract/usage-service.test.ts:659-675` · key lines: 671, 673, 674

```ts
  it('reads no transcript of an older Run with no run-stopped while a newer Run of its Epic goes on', async () => {
    // Run A broke off on March 5th without run-stopped; Run B of the same Epic began on March 6th and is the one going on.
    const a = makeRunId(new Date('2026-03-05T12:00:00.000Z'), 'eeeeee')
    const b = makeRunId(new Date('2026-03-06T09:00:00.000Z'), 'ffffff')
    await journal(a, [
      { at: '2026-03-05T12:00:00.000Z', kind: 'run-started' },
      { at: '2026-03-05T12:00:00.000Z', kind: 'wave-started', wave: 1, tickets: ['02'], session: S5 },
    ])
    await journal(b, [
      { at: '2026-03-06T09:00:00.000Z', kind: 'run-started' },
      { at: '2026-03-06T09:00:00.000Z', kind: 'wave-started', wave: 1, tickets: ['03'], session: S1 },
    ])
    await read({ kind: 'period', period: { kind: 'day', start: midnight(6) } }, undefined, { running: () => true })
    const started = vi.mocked(readRunTranscripts).mock.calls.map(([input]) => input.startedAt)
    expect(started).toContain('2026-03-06T09:00:00.000Z')
    expect(started).not.toContain('2026-03-05T12:00:00.000Z')
  })
```

- Что делает: два Run-а одного Epic-а без `run-stopped`, Epic идёт (`running` — `true`); период — 6 марта. Новый Run B
  читается, старый A (5 марта) — нет: он не живой и кончился 5 марта.
- Почему здесь: Ticket просит этот test в блоке «what a period reads», рядом с test-ом Run-а вне периода, и тем же
  способом — по вызовам `readRunTranscripts`. Проверка, что B читается, держит test от пустого прохода, когда ни один
  Run не прочитан.
- Без него: mutant S21-M5 (`live` без `newest === summary.run &&`) выживает — A живой до `NOW` и попадает в 6 марта.
- Требование: [Что делаем](../issues/07-limits-ledger-читает-изменённый-journal-старый-run-не-живой.md#что-делаем)
- Риски и пробелы test-ов: Run-ы разных Epic-ов, из которых идёт только один, этот test не покрывает.

## 5. Как проверено

- Без mutant-а: `node scripts/vitest-electron.mjs test/contract/usage-service.test.ts` — exit 0, 39 passed.
- Mutant S21-M4 (`if (kept !== undefined) return kept` на `:408`): та же команда — exit 1, красный только test памяти.
- Mutant S21-M5 (`newest === summary.run &&` убрано на `:414`): та же команда — exit 1, красный только test живого Run-а.
- `node scripts/vitest-electron.mjs test/contract/usage-service.test.ts test/contract/ledger-live-run.test.ts` — exit 0,
  53 passed; `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Почему test памяти строит сервис один раз, а не зовёт helper `read`?
   Ответ: `read` каждый раз строит новый сервис с пустой памятью, и Journal читается с диска всегда; mutant памяти виден
   только при втором чтении тем же сервисом.
   Строки: `test/contract/usage-service.test.ts:305`, `src/main/usage/service.ts:408`
2. Почему старый Run A без `running: () => true` не проверил бы mutant S21-M5?
   Ответ: живым Run делает и идущий Epic; при `running` равном `false` A не живой и с mutant-ом, и кончается 5 марта.
   Строки: `src/main/usage/service.ts:414`, `test/contract/usage-service.test.ts:671`
