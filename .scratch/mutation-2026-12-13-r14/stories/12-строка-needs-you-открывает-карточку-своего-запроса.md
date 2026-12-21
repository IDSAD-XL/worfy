# Code story — mutation-2026-12-13-r14 12: Строка Needs you открывает карточку своего запроса, а не первого запроса Session

Kind: pr · Epic: mutation-2026-12-13-r14 · Ticket: 12 · PR: - · Language: ru

## 1. Что было не так

Раздел Needs you в панели Project-а показывает то, что ждёт ответа человека. Открытый запрос Session — вопрос или
разрешение — он рисует карточкой Session: ищет событие запроса в журнале Session по его `requestId`. Mutation testing
нашёл выживший mutant S25-M8: из условия поиска убрано `&& event.requestId === requestId`, и строка про запрос r2
рисует карточку первого запроса журнала (r1). Человек отвечает не на тот запрос. Test-ы файла держали в Session
только один запрос, поэтому разницы не видели.

- Требование: [Что происходит](../issues/12-строка-needs-you-открывает-карточку-своего-запроса.md#что-происходит)

## 2. Поиск запроса, который охраняет новый test

Code: `src/renderer/project-panel/NeedsYou.tsx:78-84` · key lines: 82

```tsx
function SessionRequest({ projectId, sessionId, requestId, text }: { projectId: string; sessionId: string; requestId: string; text: string }) {
  useEffect(ensureAgentEvents, [])
  const { events } = useSessionLog(sessionId)
  const request = useMemo(() => {
    for (const event of events) if ((event.type === 'question_request' || event.type === 'permission_request') && event.requestId === requestId) return event
    return null
  }, [events, requestId])
```

- Что делает: из журнала событий Session берёт первое событие вопроса или разрешения с тем же `requestId`, что у строки
  Needs you. Код не менялся: новый test на нём зелёный.
- Почему здесь: Ticket называет строку 82 местом выжившего mutant-а S25-M8.
- Без него: у Session с двумя открытыми запросами каждая строка Needs you рисует карточку первого из них; кнопка Allow
  отвечает на чужой запрос.
- Требование: [Что происходит](../issues/12-строка-needs-you-открывает-карточку-своего-запроса.md#что-происходит)
- Риски и пробелы test-ов: два открытых вопроса (`question_request`) в одной Session отдельного test-а не имеют; ветка
  поиска для них та же.

## 3. Новый test: два запроса в одной Session

Code: `test/unit/project-panel-needs-you.test.tsx:388-400` · key lines: 391, 392, 395, 397, 399

```tsx
  it('a Session with two open requests: the line of the second draws the second one\'s card, and Allow answers that request', async () => {
    answers['agent.requests'] = () => ({
      requests: [
        { ...permissionRequest('r1'), input: { command: 'ls' } },
        { ...permissionRequest('r2'), input: { command: 'rm -rf build' } },
      ],
    })
    await mount([permission('s-2', 'r2')])
    const card = within(section()!).getByTestId('permission-card')
    expect(within(card).getByTestId('permission-input').textContent).toBe('rm -rf build')
    await click(within(card).getByTestId('permission-allow'))
    expect(sent('agent.permission')).toEqual([{ sessionId: 's-2', requestId: 'r2', decision: 'allow' }])
  })
```

- Что делает: main отдаёт два открытых запроса разрешения одной Session — r1 с командой `ls` и r2 с `rm -rf build`.
  Needs you держит строку только про r2. Test требует, чтобы карточка показала команду r2, а Allow ушёл в
  `agent.permission` с `requestId` r2.
- Почему здесь: Ticket просит test в блоке «Answer and Allow: the Session's own card, by its own channels», по образцу
  test-а разрешения. Запрос r1 стоит в журнале первым, чтобы без проверки `requestId` поиск нашёл именно его.
- Без него: mutant S25-M8 выживает — все прежние test-ы держат в Session один запрос.
- Требование: [Готово, когда](../issues/12-строка-needs-you-открывает-карточку-своего-запроса.md#готово-когда)
- Риски и пробелы test-ов: test идёт через подгрузку запросов из main (`agent.requests`); случай, когда события пришли
  в журнал окна раньше, отдельно не проверен.

## 4. Как проверено

- Без mutant-а: `node scripts/vitest-electron.mjs test/unit/project-panel-needs-you.test.tsx` — exit 0, 35 passed.
- Mutant S25-M8 (`&& event.requestId === requestId` убрано): та же команда — exit 1, красный только новый test
  (в карточке `ls` вместо `rm -rf build`).
- Mutant `event.requestId !== requestId`: та же команда — exit 1, красные новый test и ещё пять test-ов файла.
- `node scripts/vitest-electron.mjs test/unit/project-panel-needs-you.test.tsx test/unit/project-panel-resume.test.tsx`
  — exit 0; `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Почему в test-е запрос r1 стоит перед r2, а не после?
   Ответ: поиск возвращает первое подходящее событие; без проверки `requestId` первым окажется r1, и карточка покажет
   его команду — так mutant становится виден.
   Строки: `src/renderer/project-panel/NeedsYou.tsx:82`, `test/unit/project-panel-needs-you.test.tsx:391-392`
2. Что кроме текста карточки проверяет test, и какой вред это ловит?
   Ответ: что Allow уходит с `requestId` r2; иначе человек разрешил бы команду, которую не видел в строке.
   Строки: `test/unit/project-panel-needs-you.test.tsx:398-399`
