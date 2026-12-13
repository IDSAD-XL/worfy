# Code story — mutation-2026-12-13 08: Agent turn: ожидание другого вызова и отметки тишины живого turn-а

Kind: pr · Epic: mutation-2026-12-13 · Ticket: 08 · PR: - · Language: ru

## 1. Что было не так

Код был верен, но два его условия ничем не держались. Mutation testing модели turn-а агента оставил двух выживших
mutant-ов: M5 снимает проверку `wait.toolUseId !== call.id` в `waitedIn` (`src/shared/agent-turn/time.ts:49`), и вызов
показывает «Waited for you» с ожиданием другого вызова; M6 снимает `!live` перед отметками тишины из пауз файла
(`src/shared/agent-turn/model.ts:431`), и живой turn получает отметки, которых живая разметка не ставила бы. С обоими
mutant-ами все test-ы были зелёные.

- Требование: [Что происходит](../issues/08-agent-turn-чужое-ожидание-и-тишина-живого-turn-а.md#что-происходит)

## 2. Test: ожидание другого вызова не вычитается

Code: `test/unit/agent-turn-time.test.ts:116-120` · key lines: 118, 119

```ts
  it('a wait that names another call takes nothing off this one, though it lies inside it', () => {
    const call = { id: 'c1', start: 10, end: 20 }
    expect(waitedIn(call, [{ start: 12, end: 18, toolUseId: 'c2' }])).toBe(0)
    expect(waitedIn({ id: 'c1', start: 10, end: null }, [{ start: 12, end: null, toolUseId: 'c2' }], 30)).toBe(0)
  })
```

- Что делает: кладёт ожидание с `toolUseId: 'c2'` целиком внутрь вызова `c1` и требует 0 — у законченного вызова и у
  вызова, который ещё идёт, с `now`.
- Почему здесь: Ticket называет этот файл и test-ы `waitedIn` в нём.
- Без него: проверку `toolUseId` можно снять, и вызов покажет чужое ожидание; ни один test этого не заметит — прежние
  test-ы брали ожидания только своего вызова.
- Требование: [Готово, когда, п. 1](../issues/08-agent-turn-чужое-ожидание-и-тишина-живого-turn-а.md#готово-когда)
- Риски и пробелы test-ов: ожидание с `toolUseId: null` внутри вызова (оно тоже не его) test не берёт; mutant M5 оно
  тоже убило бы, но отдельно не проверено.

## 3. Test: живой turn не берёт отметки тишины из пауз

Code: `test/unit/agent-turn-model.test.ts:344-364` · key lines: 348, 352, 357, 363

```ts
  it('a live turn takes no quiet marks from the pauses between its records, even with a journal and no event `quiet`', () => {
    const minute = 60_000
    const events: AgentEvent[] = [
      { type: 'prompt', text: 'Run the tests.', at: 0 },
      init(1),
      { type: 'tool_use', id: 'bash', name: 'Bash', input: { command: 'pnpm test' }, parentToolUseId: null, at: 10 },
      // 11 minutes with no record of the turn: a file would call it quiet; live, only an event `quiet` says so.
      { type: 'tool_result', toolUseId: 'bash', content: 'ok', isError: false, parentToolUseId: null, at: 10 + 11 * minute },
      resultAt(20 + 11 * minute),
    ]
    const journal = { since: -minute, waits: [], results: [], compacting: [] }
    const [turn] = agentTurns(events, { journal })
    expect(turn?.journal).toBe(true)
    expect(turn?.quiet).toEqual([])
    // The same pause read from a file, with the same journal, is quiet: the test above holds only because the turn is live.
    const [file] = agentTurns(
      events.filter((event) => event.type !== 'init' && event.type !== 'result'),
      { journal },
    )
    expect(file?.quiet).toEqual([{ start: 10, end: 10 + 11 * minute }])
  })
```

- Что делает: строит живой turn (`init` и `result`) с паузой 11 минут внутри вызова Bash и journal-ом без событий
  `quiet` и требует пустой список отметок тишины. Затем те же события без `init` и `result`, как из файла, с тем же
  journal-ом — и требует отметку на эту паузу.
- Почему здесь: Ticket называет этот файл; test стоит в разделе «a live Session», где уже живут живые события.
- Без него: условие `!live` можно снять, и живой turn получит отметки тишины из пауз, хотя живую тишину говорят только
  события `quiet`. Вторая половина test-а держит его от пустой победы: без неё пустой список могли бы дать и другая
  причина (нет journal-а, пауза меньше 10 минут).
- Требование: [Готово, когда, п. 1](../issues/08-agent-turn-чужое-ожидание-и-тишина-живого-turn-а.md#готово-когда)
- Риски и пробелы test-ов: живой turn с событиями `quiet` и паузой тут не взят — его ветку (`toldQuiet`) держат прежние
  test-ы `test/unit/agent-turn-time.test.ts`.

## 4. Что сознательно не меняли

Код `src/shared/agent-turn/time.ts` и `src/shared/agent-turn/model.ts` не тронут: без mutant-ов новые test-ы зелёные,
так что код и сейчас верен. Существующие test-ы не менялись.

## 5. Как проверено

- `node scripts/vitest-electron.mjs test/unit/agent-turn-time.test.ts test/unit/agent-turn-model.test.ts` — exit 0 без
  mutant-ов; exit 1 с M5 (снята строка `if (wait.toolUseId !== call.id) continue`), красный только test шага 2; exit 1 с
  M6 (`if (!live && !toldQuiet)` → `if (!toldQuiet)`), красный только test шага 3. Каждый mutant снят `git checkout`.
- Все test-ы, что импортируют `agent-turn/model` или `agent-turn/time`, и contract test `agent-turn-read` — 6 файлов,
  102 test-а, exit 0.
- `pnpm typecheck` — exit 0; `pnpm lint` (с `evidence-check --changed`) — exit 0.

## Проверить себя

1. Зачем test шага 3 строит те же события второй раз, без `init` и `result`?
   Ответ: чтобы показать, что пауза и journal сами дают отметку; тогда пустой список у живого turn-а объясняет только
   `live`, а не другое условие.
   Строки: `test/unit/agent-turn-model.test.ts:359-363`
2. Почему в test-е шага 2 второй вызов идёт с `now`, а не только законченный?
   Ответ: у вызова, который ещё идёт, конец берётся из `now`; без `now` открытое ожидание в открытом вызове не считается
   вовсе, и проверка `toolUseId` в этом случае ничего бы не решала.
   Строки: `test/unit/agent-turn-time.test.ts:119`

## 6. Что нашёл review и что осталось

> VERIFIED
>
> Ticket mutation-2026-12-13 08 (agent-turn: another call's wait and quiet marks of a live turn). Test-only: no file under src/ changed, no existing test changed (only new `it` blocks, imports and mocks). The new test asserts behaviour, mocks nothing under test, adds no sleep or timing bound, builds paths with `join`. The «Итог» line numbers match the tests; every evidence SHA is an ancestor of the branch.
>
> Mutants (`node scripts/vitest-electron.mjs <the PR's test file>`, each undone with git checkout): M5 without the `toolUseId` check → exit 1; M6 without `!live` → exit 1; clean → exit 0 (38/38).
> pnpm install --frozen-lockfile exit 0.
>
> Review depth: low — ticket mutation-2026-12-13 08 (one reviewer for six test-only PRs)
> Review tokens: 100449 for the six PRs together
>
> Rebased onto main after the epic docs PR merged: `git range-diff` shows both commits identical (`=`); reviewed head f20986e71, now 6a0845f9a.
