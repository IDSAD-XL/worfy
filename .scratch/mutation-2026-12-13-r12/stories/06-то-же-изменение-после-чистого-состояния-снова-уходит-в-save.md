# Code story — mutation-2026-12-13-r12 06: То же изменение после чистого состояния снова уходит в Save

Kind: pr · Epic: mutation-2026-12-13-r12 · Ticket: 06 · PR: - · Language: ru

## 1. Что было не так

Сигнал Save Product Session помнит fingerprint последних отправленных файлов, чтобы два сигнала подряд без новых
правок не слали два сообщения Orchestrator-у. Когда изменений нет, память сбрасывается. Прогон mutation testing
убрал этот сброс (mutant S16-M3), и все test-ы остались зелёными: test двух сигналов после первой правки делает
вторую, другую, и чистого состояния между ними нет. С таким кодом та же правка после чистого состояния получает
ответ `already`, и Save ничего не шлёт.

- Требование: [Что происходит](../issues/06-то-же-изменение-после-чистого-состояния-снова-уходит-в-save.md#что-происходит)

## 2. Код, который test держит

Code: `src/main/product/save-signal.ts:477-483` · key lines: 478, 482

```ts
      if (files.length === 0 && older.length === 0) {
        this.sent.delete(projectId)
        return { kind: 'nothing' }
      }
      const print = `${await this.fingerprint(root, files)} ${await this.fingerprint(root, older)}`
      if (this.sent.get(projectId) === print) return { kind: 'already', files }
      if (await this.deps.unattended(projectId)) return { kind: 'autopilot' }
```

- Что делает: ответ `nothing` забывает fingerprint последнего сообщения Project-а; поэтому `already` бывает только
  у правки, которую уже отправили и с тех пор не снимали.
- Почему здесь: Ticket называет `once` (`:467`), сброс памяти при `nothing` (`:478`) и ответ `already` (`:482`); код
  не менялся.
- Без него: правку сохранили или сняли, человек сделал её снова и нажал Save — сообщения нет, изменение не уходит.
- Требование: [Что происходит](../issues/06-то-же-изменение-после-чистого-состояния-снова-уходит-в-save.md#что-происходит)
- Риски и пробелы test-ов: сброс под другим Project-ом (два Project-а, у одного `nothing`) этот test не проверяет.

## 3. Test: правка, чистое состояние, та же правка

Code: `test/contract/product-save-signal.test.ts:159-173` · key lines: 166, 167, 169, 170, 171

```ts
  it('the same edit made again after a clean state is sent again: "nothing" forgets the last message', async () => {
    const { save, queue, gitCalls } = signal()
    const map = join(repo, 'docs', 'product', 'roadmap', 'map.md')
    writeFileSync(map, '# Roadmap, edit C\n')
    expect((await save.signal(PROJECT)).kind).toBe('sent')
    expect(queue.size).toBe(1)
    // The edit is undone: the file is back at the committed version, nothing to save.
    git('checkout', '--', 'docs/product/roadmap/map.md')
    expect(await save.signal(PROJECT)).toEqual({ kind: 'nothing' })
    // The very same edit again is a new change to save, not the one already sent.
    writeFileSync(map, '# Roadmap, edit C\n')
    expect((await save.signal(PROJECT)).kind).toBe('sent')
    expect(queue.size).toBe(2)
    onlyReads(gitCalls)
  })
```

- Что делает: в настоящем git-репозитории test-а делает правку C, отправляет её, возвращает файл к версии commit-а
  (`nothing`), делает ту же правку C и требует второе сообщение в очереди Orchestrator-а; git сигнал только читает.
- Почему здесь: Ticket просит test в блоке «the save signal» рядом с test-ом двух сигналов и по образцу `signal`.
- Без него: mutant «сброс памяти удалён» выживает, как в прогоне.
- Требование: [Готово, когда, п. 1](../issues/06-то-же-изменение-после-чистого-состояния-снова-уходит-в-save.md#готово-когда)
- Риски и пробелы test-ов: `git checkout --` вызывает сам test, а не сигнал; `onlyReads` смотрит только вызовы
  сигнала, поэтому эта запись в рабочее дерево его не задевает.

## 4. Как проверено

- `node scripts/vitest-electron.mjs test/contract/product-save-signal.test.ts` без mutant-ов — exit 0, 60 test-ов.
- Mutant S16-M3 (`this.sent.delete(projectId)` удалено, `save-signal.ts:478`) — exit 1, новый test:
  `expected 'already' to be 'sent'`.
- Mutant «память сбрасывается под чужим ключом» (`` this.sent.delete(`${projectId}-mutant`) ``) — exit 1, тот же отказ.
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Почему test двух сигналов подряд не ловил удалённый сброс памяти?
   Ответ: вторая правка в нём другая, её fingerprint не совпадает с запомненным, и `already` не случается даже без
   сброса; совпасть может только та же правка после ответа `nothing`.
   Строки: `src/main/product/save-signal.ts:478-482`
2. Какой ответ сигнала test требует между двумя одинаковыми правками и зачем?
   Ответ: `nothing` после `git checkout --`: только эта ветка сбрасывает память, и без неё третий сигнал вернул бы
   `already`.
   Строки: `test/contract/product-save-signal.test.ts:166-170`
