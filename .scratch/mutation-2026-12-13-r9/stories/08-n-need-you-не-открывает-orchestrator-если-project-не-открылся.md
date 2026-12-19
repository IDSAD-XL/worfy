# Code story — mutation-2026-12-13-r9 08: «N need you» не открывает Orchestrator, если Project не открылся

Kind: pr · Epic: mutation-2026-12-13-r9 · Ticket: 08 · PR: - · Language: ru

## 1. Что было не так

Прогон mutation testing нашёл выжившего mutant-а M6 в `openNeedYou` раздела Projects боковой панели
(`src/renderer/shell/sidebar/ProjectsSection.tsx`): `return fail(failure)` → `fail(failure)`. С ним клик по «N need you»
на карточке Project-а, который не открылся, всё равно переводит панель Project-а на Work, окно — на Session view и шлёт
`orchestrator.open`. Test «N need you» брал только удачное открытие, поэтому оставался зелёным. Ticket — только test;
код верен, правки кода нет.

- Требование: [Что происходит](../issues/08-n-need-you-не-открывает-orchestrator-если-project-не-открылся.md#что-происходит)

## 2. Отказ открытия останавливает «N need you»

Code: `test/unit/sidebar-all-projects.test.tsx:346-362` · key lines: 347, 357, 359, 360, 361

```tsx
  it('a click on «N need you» of a Project that could not be opened says why and opens no Orchestrator', async () => {
    selectRefusal = 'the Project folder is gone'
    const tab = await import('../../src/renderer/project-panel/tab')
    const navigation = await import('../../src/renderer/session/navigation')
    tab.chooseTab(BETA.id, 'context')
    navigation.useNavigation.setState({ view: 'canvas', opened: {} })
    await mountSection('ProjectsSection')
    await waitFor(() => expect(lineOf(BETA.id)).toBe('1 busy·1 need you'))
    await act(async () => {
      fireEvent.click(partOf(BETA.id, 'need-you'))
    })
    expect((await screen.findByRole('alert')).textContent).toContain('the Project folder is gone')
    expect(asked.filter((call) => call.channel === 'projects.select').map((call) => call.input)).toEqual([{ id: BETA.id }])
    expect(asked.filter((call) => call.channel === 'orchestrator.open')).toEqual([])
    expect(navigation.useNavigation.getState().view).toBe('canvas')
    expect(tab.shownTabs.getState().byProject[BETA.id]).not.toBe('work')
  })
```

- Что делает: stub отвечает отказом на `projects.select`; на виде Canvas, с панелью beta на вкладке Context, test кликает
  часть «need you» карточки beta. Ждёт alert с причиной отказа, ровно один `projects.select`, ни одного
  `orchestrator.open`; вид остаётся `canvas`, вкладка панели beta не становится `work`.
- Почему здесь: Ticket называет этот файл и блок «Project cards», рядом с test-ом удачного «N need you»; отказ
  `selectRefusal` уже использует test отказа открытия в блоке Sessions.
- Без него: с M6 окно уходит на Session view и стартует Orchestrator Project-а, который человек открыть не смог, и ни
  один test этого не видит.
- Требование: [Что делаем](../issues/08-n-need-you-не-открывает-orchestrator-если-project-не-открылся.md#что-делаем)
- Риски и пробелы test-ов: отказ открытия Project-а на Linked machine (другая ветка `openProject`) здесь не проверен;
  проверен только отказ `projects.select` этой Machine.

## 3. Как проверено

`node scripts/vitest-electron.mjs test/unit/sidebar-all-projects.test.tsx`: без mutant-а — exit 0, 17 из 17; с M6
(`return fail(failure)` → `fail(failure)`) — exit 1, красный только новый test (`orchestrator.open` отправлен); со вторым
mutant-ом (`return fail(failure)` → `return`, причина не показана) — exit 1, alert не найден. `pnpm typecheck`,
`pnpm lint` — exit 0.

## Проверить себя

1. Почему test ждёт alert, прежде чем проверять, что `orchestrator.open` не ушёл?
   Ответ: alert появляется после ответа `projects.select`; с mutant-ом `openOrchestrator` вызывается в том же ходе после
   `fail`, так что к моменту alert-а вызов уже записан, и пустой список значит, что его действительно не было.
   Строки: `test/unit/sidebar-all-projects.test.tsx:357-359`
2. Зачем test ставит вкладку Context перед кликом?
   Ответ: удачный «N need you» переводит панель на Work; начальная вкладка не Work нужна, чтобы проверка `not.toBe('work')`
   отличала остановку от перехода.
   Строки: `test/unit/sidebar-all-projects.test.tsx:350-361`
