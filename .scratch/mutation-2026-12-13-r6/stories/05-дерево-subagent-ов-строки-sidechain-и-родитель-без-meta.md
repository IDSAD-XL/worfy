# Code story — mutation-2026-12-13-r6 05: Дерево Subagent-ов: строки sidechain и родитель без meta

Kind: pr · Epic: mutation-2026-12-13-r6 · Ticket: 05 · PR: - · Language: ru

## 1. Что было не так

Прогон mutation testing нашёл двух выживших mutant-ов в сборке дерева Subagent-ов
(`src/shared/transcript/subagents.ts`). M5 убирает фильтр строк `isSidechain` в `subagentSignalsOfLines`: вызов
Agent, который старый Claude Code записал за Subagent в файл Session-а, становится Subagent-ом верхнего уровня. M6
убирает поиск родителя по `callThread` в `parentOf`: вложенный Subagent без `meta.parentAgentId` встаёт в корень
дерева. Test-ы оставались зелёными: вложенные Subagent-ы в них всегда имели `parentAgentId` в meta, и ни один test
не подавал строку sidechain с вызовом Agent. Ticket — только test-ы; код верен, правки кода нет.

- Требование: [Что происходит](../issues/05-дерево-subagent-ов-строки-sidechain-и-родитель-без-meta.md#что-происходит)

## 2. Строка sidechain не даёт вызова Agent

Code: `test/unit/subagents.test.ts:383-393` · key lines: 387, 391, 392

```ts
  it('skips an Agent call on a sidechain line of the Session transcript', () => {
    const agentCall = (sidechain: boolean) =>
      JSON.stringify({
        type: 'assistant',
        ...(sidechain ? { isSidechain: true } : {}),
        timestamp: '2026-09-10T00:00:00.000Z',
        message: { model: 'm', content: [{ type: 'tool_use', id: 'toolu_side', name: 'Agent', input: { subagent_type: 'scout' } }], stop_reason: 'tool_use' },
      })
    expect(subagentSignalsOfLines([agentCall(true)]).filter((signal) => signal.kind === 'call')).toEqual([])
    expect(subagentSignalsOfLines([agentCall(false)]).filter((signal) => signal.kind === 'call')).toMatchObject([{ kind: 'call', toolUseId: 'toolu_side' }])
  })
```

- Что делает: подаёт в `subagentSignalsOfLines` одну и ту же строку assistant с вызовом Agent — с флагом
  `isSidechain` и без него. С флагом ждёт ноль сигналов `call`, без флага — один, с `toolUseId: 'toolu_side'`.
- Почему здесь: Ticket называет этот файл и блок `summaryLine and the meta file`; почему старый Claude Code писал
  строки Subagent-а в файл Session-а — записано только в комментарии `subagentSignalsOfLines`.
- Без него: mutant M5 и mutant «флаг `sidechain` всегда `false`» (`parse.ts:86`) выживают. Вторая половина test-а
  нужна, чтобы пустой ответ не объяснялся тем, что строка вообще не разобрана.
- Требование: [Что делаем, п. 1](../issues/05-дерево-subagent-ов-строки-sidechain-и-родитель-без-meta.md#что-делаем)
- Риски и пробелы test-ов: проверены только сигналы, не дерево; строка sidechain с результатом вызова или с
  task-notification не проверена.

## 3. Родитель по файлу, где лежит вызов

Code: `test/unit/subagents.test.ts:397-406` · key lines: 399, 403, 405

```ts
  it('puts a nested Subagent without meta.parentAgentId under the agent whose file made the call', () => {
    const signals = live([[1000, call('toolu_p', { subagent_type: 'implementer' })]])
    const parent = subagentFile('p1', { toolUseId: 'toolu_p', agentType: 'implementer' }, [
      JSON.stringify({ type: 'assistant', timestamp: '2026-09-10T00:00:00.000Z', message: { model: 'm', content: [{ type: 'tool_use', id: 'toolu_c', name: 'Agent', input: { subagent_type: 'scout', run_in_background: true } }], stop_reason: 'tool_use' } }),
      JSON.stringify({ type: 'user', timestamp: '2026-09-10T00:00:01.000Z', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_c', content: 'Async agent launched successfully.' }] }, toolUseResult: { status: 'async_launched', agentId: 'c1' } }),
    ])
    const child = subagentFile('c1', { toolUseId: 'toolu_c', agentType: 'scout' }, [])
    const tree = buildSubagentTree({ signals, files: [parent, child] })
    expect(tree.map((info) => [info.agentId, info.children.map((each) => [each.agentId, each.parentAgentId, each.depth])])).toEqual([['p1', [['c1', 'p1', 2]]]])
  })
```

- Что делает: файл агента `p1` содержит вызов Agent `toolu_c` и ответ с `agentId: 'c1'`; meta ребёнка `c1` не
  называет родителя. Test ждёт `c1` под `p1` с `depth: 2`.
- Почему здесь: Ticket, п. 2; строки вызова повторяют helper `launched`, который объявлен в другом блоке `describe`
  и здесь не виден.
- Без него: с M6 `parentOf` не находит родителя, и `c1` встаёт в корень рядом с `p1`, а test-ы зелёные.
- Требование: [Что делаем, п. 2](../issues/05-дерево-subagent-ов-строки-sidechain-и-родитель-без-meta.md#что-делаем)
- Риски и пробелы test-ов: глубина больше двух без meta не проверена; случай, когда meta и файл называют разных
  родителей, не проверен.

## 4. Как проверено

`node scripts/vitest-electron.mjs test/unit/subagents.test.ts`: с mutant-ом M5 — exit 1, красный test шага 2; с
mutant-ом M6 — exit 1, красный test шага 3; с mutant-ом `sidechain: false` в `parse.ts` — exit 1, красный test шага
2; без mutant-ов — exit 0, 48 из 48. `pnpm typecheck`, `pnpm lint` — exit 0.

## Проверить себя

1. Зачем в первом test-е вторая проверка, строка без `isSidechain`?
   Ответ: без неё пустой список сигналов прошёл бы и тогда, когда строка не разобрана вовсе; вторая проверка
   показывает, что пустоту даёт именно флаг.
   Строки: `test/unit/subagents.test.ts:383-393`
2. Откуда дерево узнаёт, что `c1` — ребёнок `p1`, если meta ребёнка не называет родителя?
   Ответ: вызов Agent `toolu_c` лежит в файле `p1`, поэтому запись вызова помнит поток `p1`, а meta ребёнка
   связывает его с тем же `toolUseId`.
   Строки: `test/unit/subagents.test.ts:397-406`
