# Code story — mutation-2026-12-13-r7 04: Restart отказывает, пока Update выключен

Kind: pr · Epic: mutation-2026-12-13-r7 · Ticket: 04 · PR: - · Language: ru

## 1. Что было не так

Прогон mutation testing нашёл выжившего mutant-а M1 в `UpdateService.restart` (`src/main/ipc/update.ts:124`): из
условия `!this.options.enabled || restarts === undefined` убрана первая часть. Тогда копия worfy с выключенным Update,
у которой `Restarts` есть, передаёт запрос `update.restart` дальше и может уйти в перезапуск. Test-ы оставались
зелёными: единственный test выключенного сервиса строил его без `restarts`, и отказ давала вторая часть условия.
Ticket — только test; код верен, правки кода нет.

- Требование: [Что происходит](../issues/04-restart-отказывает-пока-update-выключен.md#что-происходит)

## 2. Выключенный сервис с `Restarts` под рукой отказывает и не зовёт их

Code: `test/contract/update-restart.test.ts:834-842` · key lines: 835, 836, 838, 840

```ts
  it('off with restarts at hand, still refuses a restart and a roll back and never reaches them', async () => {
    const restarts = { restart: vi.fn(), rollback: vi.fn(), pending: false } as unknown as Restarts
    const service = new UpdateService({ enabled: false, running: () => ({ commit: '', version: '' }), client, stateFile: () => stateFile, broadcast: () => undefined, restarts })
    const off = { outcome: 'refused', reason: 'Update is off in this copy of worfy' }
    expect(await service.restart('now')).toEqual(off)
    expect(await service.rollback(() => Promise.resolve(true))).toEqual(off)
    expect(restarts.restart).not.toHaveBeenCalled()
    expect(restarts.rollback).not.toHaveBeenCalled()
  })
```

- Что делает: строит `UpdateService` с `enabled: false` и stub-ом `Restarts` из `vi.fn()`, просит `restart('now')` и
  roll back, ждёт в обоих случаях отказ «Update is off in this copy of worfy» и что ни `restart`, ни `rollback` stub-а
  не вызваны.
- Почему здесь: Ticket называет этот файл и блок `The service`; stub вместо настоящих `Restarts` тоже задан в Ticket-е.
  Почему отказ проверяется и для roll back, хотя M1 его не задевает: Ticket просит зафиксировать обе проверки.
- Без него: mutant M1 выживает, и так же выживает тот же mutant в `rollback` (`src/main/ipc/update.ts:133`).
- Требование: [Что делаем](../issues/04-restart-отказывает-пока-update-выключен.md#что-делаем)
- Риски и пробелы test-ов: test проверяет только `UpdateService`; что handler `update.restart` в `appUpdate` отдаёт
  окну тот же отказ, он не проверяет. Проверен один вариант `restart('now')`, а `idle` и `cancel` — нет; они идут через
  ту же проверку.

## 3. Как проверено

`node scripts/vitest-electron.mjs test/contract/update-restart.test.ts`: с mutant-ом M1 (в `restart` убрано
`!this.options.enabled ||`) — exit 1, красный только новый test; с тем же mutant-ом в `rollback` — exit 1, красный
только новый test; без mutant-ов — exit 0, 53 passed, 1 skipped. `pnpm typecheck`, `pnpm lint` — exit 0.

## Проверить себя

1. Почему прежний test выключенного сервиса не ловил M1?
   Ответ: он строит сервис без `restarts`, и отказ даёт вторая часть условия, `restarts === undefined`; убранная первая
   часть на исход не влияет.
   Строки: `test/contract/update-restart.test.ts:826-830`
2. Зачем test ждёт, что stub-ы `restart` и `rollback` не вызваны, если он уже проверил ответ-отказ?
   Ответ: опасен сам вызов `Restarts` — он запускает перезапуск копии с выключенным Update. Проверка вызова ловит
   пропущенную проверку `enabled`, что бы ни вернул stub.
   Строки: `test/contract/update-restart.test.ts:840-841`
