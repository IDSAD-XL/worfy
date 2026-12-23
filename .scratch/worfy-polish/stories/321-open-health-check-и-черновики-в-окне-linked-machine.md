# Code story — worfy-polish 321: Окно на Linked machine: «Open Health check» и черновики комментариев не начатой Session

Kind: pr · Epic: worfy-polish · Ticket: 321 · PR: - · Language: ru

## 1. Что было не так

В окне на Linked machine отказ GitHub приходит от `gh` той Machine. Кнопка «Open Health check» рядом с ним открывала Health этой Machine,
где вход может быть исправен. Второе подозрение: комментарии ещё не начатой Session одной Machine видны на другой.

- Требование: [Что происходит](../issues/321-open-health-check-и-черновики-в-окне-linked-machine.md#что-происходит)

## 2. Одно правило на три места

Code: `src/renderer/settings/OpenHealthCheck.tsx:16-25` · key lines: 17, 19, 22

```ts
export function OpenHealthCheck({ testId, onOpen }: { testId?: string; onOpen?: () => void }) {
  const machine = windowMachine()
  const name = useMachineName(machine)
  if (machine !== null) {
    return (
      <span style={elsewhere} data-testid="health-elsewhere">
        Check the gh sign-in on {name ?? 'the Linked machine'}, in its Health check
      </span>
    )
  }
```

- Что делает: в окне на Linked machine рисует строку с именем той Machine; ниже, для окна на этой, остаётся прежняя кнопка.
- Почему здесь: Ticket просит одно правило на все места; почему отдельный файл, а не `settings-window.ts` из Ticket-а — не записано.
- Без него: человек идёт в Health своей Machine, видит исправный вход и не знает, где чинить.
- Требование: [Что делаем](../issues/321-open-health-check-и-черновики-в-окне-linked-machine.md#что-делаем)
- Риски и пробелы test-ов: вид строки на экране не проверен; кнопки под notice-ом в `src/renderer/session/Transcript.tsx` остались прежними.

## 3. Место с карточкой

Code: `src/renderer/canvas/badges/ChecksBadges.tsx:96-99` · key lines: 99

```ts
      <p className="w-checks-sign-in__reason" data-testid="checks-sign-in-reason">
        {reason}
      </p>
      <OpenHealthCheck testId="checks-health" onOpen={() => setOpen(false)} />
```

- Что делает: ставит общее правило в карточку chip-а «GitHub sign-in»; карточка закрывается перед открытием Health, как раньше.
- Почему здесь: файл назван в Ticket-е; так же заменены кнопки в `PrInboxView.tsx` и `SearchResults.tsx`.
- Без него: chip на Ticket-е вёл бы в Health не той Machine.
- Требование: [Готово, когда](../issues/321-open-health-check-и-черновики-в-окне-linked-machine.md#готово-когда)
- Риски и пробелы test-ов: в окне на Linked machine в карточке нет ни одной кнопки, только текст.

## 4. Ключ черновика не бывает общим

Code: `test/contract/changes-targets.test.ts:167-175` · key lines: 171, 174

```ts
  it('the Orchestrator of each has a Node id of its own, so their comments have two keys', async () => {
    const [here, there] = [await openedOn('here'), await openedOn('there')]
    const [mine] = (await call({ nodes: here, stored: [], lastAt: {} })).targets
    const [theirs] = (await call({ nodes: there, stored: [], lastAt: {} })).targets
    expect([mine?.sessionId, theirs?.sessionId]).toEqual([null, null])
    expect(mine?.nodeId).toMatch(/^[0-9a-f-]{36}$/u)
    expect(theirs?.nodeId).toMatch(/^[0-9a-f-]{36}$/u)
    expect(mine?.nodeId).not.toBe(theirs?.nodeId)
  })
```

- Что делает: открывает Orchestrator одного Project-а в двух папках данных и сравнивает id его Node-ов: они разные.
- Почему здесь: Ticket просит сначала test; без id Session в списке «To» бывает только Orchestrator.
- Без него: постоянный id Node-а сделал бы ключ общим, и этого никто бы не заметил.
- Требование: [Что делаем](../issues/321-open-health-check-и-черновики-в-окне-linked-machine.md#что-делаем)
- Риски и пробелы test-ов: папка данных, скопированная руками на другую Machine, даёт одинаковые id.

## 5. Что сознательно не меняли

`quoteKey` и `line-comments.tsx` прежние: ключ уже разный. `openHealthCheck` тоже прежний: боковая панель и Command palette открывают
Health этой Machine намеренно.

## 6. Как проверено

- `node scripts/vitest-electron.mjs <четыре изменённых файла test-ов> --repeats 9` — exit 0.
- Test-ы пользователей этих модулей и проверок исходников, 18 файлов — exit 0.
- `pnpm lint`, `pnpm typecheck` — exit 0.
- 11 mutant-ов — каждый exit 1.
- gate fast не запускался: полный run делает CI.

## Проверить себя

### 1. Почему в окне на Linked machine нет кнопки, а есть только строка?
Ответ: Settings → Health показывает эту Machine, а отказал `gh` другой; открыть её Health отсюда нельзя, поэтому строка называет, куда идти.
Строки: `src/renderer/settings/OpenHealthCheck.tsx:19-25`

### 2. Id Project-а на двух Machine одинаков. Почему комментарии не начатой Session всё же не смешиваются?
Ответ: в ключ входит id Node-а Orchestrator-а, а его каждая Machine создаёт сама, случайным.
Строки: `test/contract/changes-targets.test.ts:167-175`
