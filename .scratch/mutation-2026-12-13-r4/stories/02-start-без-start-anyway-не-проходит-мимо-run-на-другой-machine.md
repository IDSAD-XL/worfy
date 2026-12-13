# Code story — mutation-2026-12-13-r4 02: Start без «Start anyway» не проходит мимо Run на другой Machine

Kind: pr · Epic: mutation-2026-12-13-r4 · Ticket: 02 · PR: - · Language: ru

## 1. Что было не так

Код был верен, но его условие ничем не держалось. Handler канала `autopilot.start` передаёт в `Autopilot.start`
`override: override === true`; поле `override` в схеме канала необязательное, и `true` в нём значит «Start anyway».
Mutation testing оставил выжившего mutant-а H2: `override === true` → `override !== false`. С ним обычный Start, в котором
поле не передано, идёт как «Start anyway», и два Run-а одного Epic-а на двух Machine работают одновременно. Test-ы были
зелёные: stub `start` в блоке `the autopilot channels` не записывал `override`.

- Требование: [Что происходит](../issues/02-start-без-start-anyway-не-проходит-мимо-run-на-другой-machine.md#что-происходит)

## 2. Test: Start без override получает отказ RunningElsewhere

Code: `test/contract/autopilot.test.ts:1204-1223` · key lines: 1208, 1210, 1219, 1222

```ts
  it('autopilot.start without override is not «Start anyway»: the run gets override false and its refusal for a Run on another Machine comes back as runningElsewhere (mutation-2026-12-13-r4 ticket 02)', async () => {
    const overrides: unknown[] = []
    const autopilot = {
      start: (_projectId: string, epic: string, options?: { override?: boolean }) => {
        overrides.push(options?.override)
        // Autopilot.start refuses a run the same Epic has on another Machine unless the start is «Start anyway».
        if (options?.override !== true) return Promise.reject(new RunningElsewhere(epic, 'Studio'))
        return Promise.resolve(state())
      },
      stop: () => Promise.resolve(state()),
      forceStop: () => Promise.resolve(state()),
      state: () => state(),
    }
    const invoke = await ipcOver({ './autopilot.ts': async () => autopilotHandlers(() => autopilot as never) })
    const refused = { ok: true, value: { runningElsewhere: { epic: 'e', machine: 'Studio', message: runningElsewhere('e', 'Studio') } } }
    expect(await invoke('autopilot.start', { projectId: 'p', epic: 'e' })).toEqual(refused)
    expect(await invoke('autopilot.start', { projectId: 'p', epic: 'e', override: false })).toEqual(refused)
    expect(await invoke('autopilot.start', { projectId: 'p', epic: 'e', override: true })).toEqual({ ok: true, value: state() })
    expect(overrides).toEqual([false, false, true])
  })
```

- Что делает: ставит свой stub `start`, который записывает `options.override` и отказывает `RunningElsewhere`, если
  запуск не «Start anyway». Три вызова канала: без поля, с `false`, с `true`. Первые два должны вернуть ответ
  `runningElsewhere` с Epic-ом, Machine и текстом отказа; третий — состояние Run-а. Stub должен получить
  `false, false, true`.
- Почему здесь: Ticket называет блок `the autopilot channels` и просит свой stub, не трогая `register()`.
- Без него: mutant `override !== false` (и mutant `override: true`) превращает обычный Start в «Start anyway», и ни один
  test этого не видит.
- Требование: [Готово, когда, п. 1](../issues/02-start-без-start-anyway-не-проходит-мимо-run-на-другой-machine.md#готово-когда)
- Риски и пробелы test-ов: stub лишь повторяет правило `Autopilot.start`; что сам `Autopilot.start` отказывает без
  `override`, держат другие test-ы (`test/contract/autopilot-wait.test.ts`, `test/contract/autopilot-queue.test.ts`).
  Окно, которое показывает отказ, этот test не проверяет.

## 3. Что сознательно не меняли

Код `src/main/ipc/autopilot.ts` не тронут: без mutant-ов новый test зелёный, так что код и сейчас верен. `register()` и
остальные test-ы не менялись.

## 4. Как проверено

- `node scripts/vitest-electron.mjs test/contract/autopilot.test.ts` — exit 0 без mutant-ов (60 из 60); exit 1 с mutant-ом
  `override === true` → `override !== false`, красный только новый test; exit 1 с mutant-ом `override: true`, красный
  только новый test. Каждый mutant снят `git checkout -- src/main/ipc/autopilot.ts`.
- `pnpm typecheck` — exit 0; `pnpm lint` (с `evidence-check`) — exit 0.

## Проверить себя

1. Зачем test вызывает канал отдельно без поля `override` и с `override: false`, если оба должны дать отказ?
   Ответ: схема делает поле необязательным; mutant `override !== false` ломает только вызов без поля, а `false` оставляет
   отказом — потому нужен именно вызов без поля.
   Строки: `test/contract/autopilot.test.ts:1219-1220`
2. Почему stub отказывает `RunningElsewhere`, а не просто записывает опции?
   Ответ: так test проверяет и то, что handler превращает этот отказ в ответ `runningElsewhere`, который показывает окно,
   а не в ошибку канала.
   Строки: `test/contract/autopilot.test.ts:1210-1218`
