# Code story — mutation-2026-12-13-r12 09: Run, продолженный после restart, не висит в Asks остановленным

Kind: pr · Epic: mutation-2026-12-13-r12 · Ticket: 09 · PR: - · Language: ru

## 1. Что было не так

Asks hub (список того, что ждёт человека) держит последний Run Autopilot каждого Project-а и его остановку. Строка
journal `run-stopped` ставит остановку, и окно показывает Ask `run-failed`; строка `run-continued` (Run продолжен после
перезапуска worfy) должна её снять. Mutation testing показал: если на `run-continued` вернуть Run как есть, все test-ы
остаются зелёными, а Asks hub просит человека разобраться с Run-ом, который уже идёт. Существующий test источников
шлёт `run-started` и `run-stopped`, но не `run-continued`.

- Требование: [Что происходит](../issues/09-run-продолженный-после-restart-не-висит-в-asks-остановленным.md#что-происходит)

## 2. Где `run-continued` снимает остановку

Code: `src/main/asks/sources.ts:166-171` · key lines: 167

```ts
export function runAfter(run: AskSourceRun, line: JournalEvent): AskSourceRun {
  if (line.kind === 'run-continued') return { ...run, stop: null }
  if (line.kind !== 'run-stopped') return run
  const stop = STOP_REASONS.has(line.reason) ? { reason: line.reason as AutopilotStopReason, at: Date.parse(line.at), detail: line.message ?? null } : null
  return { ...run, stop }
}
```

- Что делает: применяет одну строку journal к Run-у; `run-continued` обнуляет `stop`, `run-stopped` ставит его. Код не
  менялся: новый test на нём зелёный.
- Почему здесь: Ticket называет `runAfter` и строку `:167` как место выжившего mutant-а S23-M4.
- Без него: после restart, продолжившего Run, окно продолжает показывать Ask `run-failed`.
- Требование: [Что происходит](../issues/09-run-продолженный-после-restart-не-висит-в-asks-остановленным.md#что-происходит)
- Риски и пробелы test-ов: новый test идёт через живые строки (`onLine`); чтение journal целиком (`runOf`) тот же
  `runAfter` использует, но отдельным test-ом с `run-continued` здесь не проверено.

## 3. Живая строка journal доходит до `runAfter`

Code: `src/main/asks/sources.ts:419-426` · key lines: 421, 424

```ts
      const onLine = (line: JournalEvent): void => {
        if (line.kind === 'run-started') runs.set(line.project, runOf([line]))
        else if (line.kind === 'run-stopped' || line.kind === 'run-continued') {
          const run = runs.get(line.project)
          // A line of a Run the hub does not hold: the journal is read again at the next build.
          if (run !== undefined && run !== null && run.id === line.run) runs.set(line.project, runAfter(run, line))
          else runs.delete(line.project)
        }
```

- Что делает: строку `run-continued` того Run-а, который hub держит, передаёт в `runAfter` и сохраняет результат.
- Почему здесь: Ticket называет `onLine` среди файлов и строк; новый test шлёт строки именно через него.
- Без него: если `onLine` пропускает `run-continued`, Run в памяти hub-а остаётся остановленным — второй mutant,
  тоже красный на новом test-е.
- Требование: [Что делаем](../issues/09-run-продолженный-после-restart-не-висит-в-asks-остановленным.md#что-делаем)
- Риски и пробелы test-ов: ветка `runs.delete` (строка чужого Run-а) этим test-ом не проверена.

## 4. Test: остановка, затем продолжение

Code: `test/contract/asks-hub.test.ts:661-675` · key lines: 668, 672, 674

```ts
  it("a Run continued after a restart takes its stop back: the window's run-failed Ask goes", async () => {
    const h = standIns()
    const { window } = await start(h)

    h.line({ kind: 'run-started', run: 'run-9', project: ALPHA, epic: 'worfy-memory', at: new Date(T0).toISOString() })
    h.line({ kind: 'run-stopped', run: 'run-9', project: ALPHA, epic: 'worfy-memory', at: new Date(T0).toISOString(), reason: 'main-red' })
    await pass(SECOND)
    expect(window.sent.at(-1)?.asks.map((ask) => ask.kind)).toEqual(['run-failed'])

    // worfy restarted and went on with the same Run: nothing waits for the human any more.
    await pass(SECOND)
    h.line({ kind: 'run-continued', run: 'run-9', project: ALPHA, epic: 'worfy-memory', at: new Date().toISOString(), after: 'update' })
    await pass(SECOND)
    expect(window.sent.at(-1)?.asks.map((ask) => ask.kind)).toEqual([])
  })
```

- Что делает: сначала требует, чтобы окно получило Ask `run-failed` после остановки, затем — пустой список после
  `run-continued` того же Run-а.
- Почему здесь: Ticket просит новый `it` в блоке «the hub's sources …» по образцу test-а источников (`:620`).
  Первая проверка нужна, чтобы пустой список в конце означал снятую остановку, а не Ask, который не появился вовсе.
- Без него: mutant S23-M4 выживает.
- Требование: [Готово, когда](../issues/09-run-продолженный-после-restart-не-висит-в-asks-остановленным.md#готово-когда)
- Риски и пробелы test-ов: проверен один `after` (`update`); другие причины продолжения идут той же веткой кода.

## 5. Как проверено

- Mutant S23-M4 «на `run-continued` `runAfter` возвращает `run`»: `node scripts/vitest-electron.mjs test/contract/asks-hub.test.ts`
  — exit 1, красный только новый test.
- Mutant «`onLine` применяет только `run-stopped`»: та же команда — exit 1, красный тот же test.
- Без mutant-а: та же команда — exit 0, 27 test-ов; `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Зачем test сначала проверяет, что Ask `run-failed` есть, если цель — что его нет?
   Ответ: без этой проверки пустой список в конце прошёл бы и у кода, где остановка вообще не доходит до окна.
   Строки: `test/contract/asks-hub.test.ts:668`, `test/contract/asks-hub.test.ts:674`
2. Почему mutant в `onLine` ловится тем же test-ом, что и mutant в `runAfter`?
   Ответ: test шлёт `run-continued` живой строкой, а она доходит до `runAfter` только через ветку `onLine` на `:421`.
   Строки: `src/main/asks/sources.ts:421-424`
