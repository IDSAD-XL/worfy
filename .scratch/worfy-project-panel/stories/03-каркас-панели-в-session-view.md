# Code story — worfy-project-panel 03: Каркас панели Project-а в Session view Orchestrator-а — вкладки, ширина, узкое окно, «← Orchestrator»

Kind: pr · Epic: worfy-project-panel · Ticket: 03 · PR: - · Language: ru

## 1. Что было не так

Справа от разговора любой Session стоял один и тот же rail (Binding, Subagents). Места для панели Project-а у
Orchestrator-а не было, ширину нельзя было менять, узкого окна rail не замечал, toast-ы и Getting started вставали у
края окна. Вернуться из другой Session к Orchestrator-у можно было только через палитру или Session picker.

- Требование: [Что происходит](../issues/03-каркас-панели-в-session-view.md#что-происходит)

## 2. Панель — по Layout, остальным Session — «← Orchestrator»

Code: `src/renderer/session/SessionView.tsx:233-238` · key lines: 237, 238

```tsx
  const product = orchestrator === undefined && (nodeSession?.kind ?? savedKind) === 'product'
  // The Project panel stands by the Layout, not by the Orchestrator's view (worfy-project-panel ticket 03): a Node
  // the Layout names the Orchestrator, so it never stands for a moment beside another Session. Any other Session —
  // by the Layout, or by its view while the Layout is not read — has «← Orchestrator» in its header.
  const orchestratorNode = savedNode?.kind === ORCHESTRATOR_KIND
  const otherSession = savedNode !== undefined ? !orchestratorNode : orchestrator === undefined && nodeSession !== undefined
```

- Что делает: панель встаёт, только когда Node в Layout-е помечен Orchestrator-ом; любая другая Session получает кнопку
  «← Orchestrator» в заголовке (`ToOrchestrator.tsx`, путь — `openOrchestrator`, как у палитры).
- Почему здесь: «Что строить», пункты 1 и 6; ADR-0119, пункт 2 — «появляется по Layout, чтобы на мгновение не встать у
  другой Session». Файл назван в «Где в коде».
- Без него: панель, решённая по view Orchestrator-а, могла бы мелькнуть у другой Session, пока view не пришёл.
- Требование: [Что строить](../issues/03-каркас-панели-в-session-view.md#что-строить)
- Риски и пробелы test-ов: пока Layout не прочитан, у Orchestrator-а стоит прежний rail — выбор этого Ticket-а. Mutant
  «панель по view» красный (test «no panel stands at a Session until the Layout names its Node the Orchestrator»).

## 3. Вкладка Session — прежний rail

Code: `src/renderer/session/SessionView.tsx:480-487` · key lines: 482, 483, 485

```tsx
        <div className="w-session__body">
          {chat}
          {orchestratorNode ? (
            <ProjectPanel blocks={blocks} workSections={workSections} projectId={projectId} nodeId={nodeId} sessionId={sessionId} />
          ) : (
            <SessionRail blocks={blocks} projectId={projectId} nodeId={nodeId} sessionId={sessionId} />
          )}
        </div>
```

- Что делает: Orchestrator получает `ProjectPanel` с теми же блоками rail-а, которые панель рисует во вкладке Session
  общим `SessionRail.tsx`; копия `SessionRail` внутри `SessionView.tsx` убрана.
- Почему здесь: «Что строить», пункт 2 — «нынешний rail без правок».
- Без него: Binding и Subagents Orchestrator-а пропали бы вместе с rail-ом.
- Требование: [Что строить](../issues/03-каркас-панели-в-session-view.md#что-строить)
- Риски и пробелы test-ов: test проверяет порядок блоков по заглушкам `BindingRail` и `SubagentsRail`, настоящие блоки
  с их каналами в этом test-е не рисуются.

## 4. Место панели против ширины тела Session view

Code: `src/renderer/project-panel/place.ts:23-28` · key lines: 24, 26, 27

```ts
export function panelPlace(room: number, width: number, collapsed: boolean): PanelPlace {
  if (collapsed) return { kind: 'strip' }
  const fits = Math.floor(room) - PROJECT_PANEL_CHAT_ROOM
  if (fits < PROJECT_PANEL_WIDTH_MIN) return { kind: 'strip' }
  return { kind: 'panel', width: Math.min(width, fits) }
}
```

- Что делает: разговору остаётся 360 px; панель сужается до того, что осталось, но не уже 320 px, иначе — полоса 40 px.
  `room` — ширина тела Session view, её меряет ResizeObserver, так что sidebar учитывается сам.
- Почему здесь: «Что строить», пункт 4; числа — spec, «Место». Почему меряется тело, а не окно, — not recorded в
  Ticket-е, это выбор реализации, он назван в «Итог».
- Без него: на окне 800 px разговор сжимался бы до 136 px.
- Требование: [Что строить](../issues/03-каркас-панели-в-session-view.md#что-строить)
- Риски и пробелы test-ов: «окно 800 px» в test-е — тело 536 px при sidebar-е 264 px; с убранным sidebar-ом то же окно
  покажет панель целиком (320 px, разговору остаётся 480 px). Настоящую разметку CSS jsdom не меряет. Mutant «полоса не
  складывается» красный (4 test-а).

## 5. Toast-ы и Getting started левее панели

Code: `src/renderer/project-panel/ProjectPanel.tsx:119-137` · key lines: 124, 125, 126, 128, 130

```tsx
  // What the panel takes at the window's right edge, for the toasts and Getting started: the panel, the strip, or the
  // strip and the panel opened over the conversation. Nothing while another view is shown: the shell keeps the
  // Session view mounted but hidden (shell/AppShell.tsx), and the toasts of the Canvas stand at the window's edge. Nor
  // while focus mode covers the views with its layer (focus/focus-state.ts). Never more than leaves a whole toast
  // inside the window (toast/placement.ts, fittingInset).
  const sessionShown = useNavigation((state) => state.view === 'session')
  const focusMode = useFocusState((state) => state.active)
  const shown = sessionShown && !focusMode
  const windowWidth = useSyncExternalStore(followResize, windowWidthNow)
  const inset = !shown ? 0 : fittingInset(place.kind === 'panel' ? place.width : PROJECT_PANEL_STRIP + (shownOver ? overWidth : 0), windowWidth)
  useLayoutEffect(() => {
    rightInset.setState({ inset })
  }, [inset])
  useLayoutEffect(
    () => () => {
      rightInset.setState({ inset: 0 })
    },
    [],
  )
```

- Что делает: панель пишет в store `rightInset` (`toast/placement.ts`), сколько px у правого края она занимает: себя,
  полосу или полосу с панелью, раскрытой поверх разговора. `ToastRegion.tsx` и `GettingStartedPanel.tsx` ставят `right`
  на столько левее. На другом виде, в focus mode и без панели — 0, снова у края окна. Сдвиг не больше, чем оставляет
  в окне целый toast (360 px) с отступами 16 px: `fittingInset`.
- Почему здесь: «Что строить», пункт 5; оба файла названы в «Где в коде». Условие вида — ревью r1: shell не
  размонтирует скрытый Session view (`AppShell.tsx`). Focus mode и предел по окну — ревью r2: слой focus mode
  закрывает виды, а вид остаётся `session`; на окне 800 px раскрытая панель уводила toast за левый край.
- Без него: toast вставал бы поверх вкладок панели; без условия вида — левее края окна на Canvas; без предела — за
  левым краем узкого окна (x = −16 при панели 400 px, −112 при 640 px).
- Требование: [Что строить](../issues/03-каркас-панели-в-session-view.md#что-строить)
- Риски и пробелы test-ов: в узком окне toast перекрывает раскрытую панель — целый toast в окне важнее. Ширина toast-а
  в `placement.ts` (`TOAST_WIDTH`) — копия числа из `toast.css`, не общий источник. Mutant-ы «сдвиг без вида», «без
  раскрытой панели», «без предела по окну», «сдвиг в focus mode», «toast без сдвига» и «Getting started без сдвига»
  красные.

## 6. Полоса и Esc

Code: `src/renderer/project-panel/ProjectPanel.tsx:156-169` · key lines: 159, 161, 162, 167, 168

```tsx
  // Esc closes the panel opened over the conversation, and the focus goes back to the strip. A control inside
  // that used Esc itself (a menu closing) prevented its default: the panel stays.
  const onOverKey = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Escape' || event.defaultPrevented) return
    event.preventDefault()
    event.stopPropagation()
    setOver(false)
    strip.current?.focus()
  }
  const onStrip = () => {
    // Folded by choice in a window with room for it: unfolded in place. Else opened over the conversation.
    if (kept.collapsed && (room === null || panelPlace(room, kept.width, false).kind === 'panel')) kept.fold(false)
    else setOver((open) => !open)
  }
```

- Что делает: щелчок по полосе раскрывает панель поверх разговора, Esc закрывает её и возвращает фокус на полосу, не
  доходя до Session (Interrupt не срабатывает). Панель, сложенная по выбору, в окне с местом раскладывается обратно.
- Почему здесь: «Что строить», пункт 4 — «щелчок раскрывает её поверх разговора до Esc»; сложенность на Machine —
  ADR-0119, пункт 5. Что делает щелчок по полосе при сложенной по выбору панели — not recorded, выбор этого Ticket-а.
- Без него: в узком окне панель нельзя было бы открыть, а сложенную — разложить.
- Требование: [Что строить](../issues/03-каркас-панели-в-session-view.md#что-строить)
- Риски и пробелы test-ов: щелчок мимо раскрытой панели её не закрывает — spec говорит только об Esc. Mutant-ы «Esc не
  закрывает», «Esc, взятый control-ом, закрывает» и «Esc идёт дальше панели» красные.

## 7. Ширина и сложенность на Machine

Code: `src/main/settings/store.ts:353-359` · key lines: 355, 356, 357

```ts
function projectPanelChoice(current: AppSettings['projectPanel'], patch?: AppSettingsPatch['projectPanel']): Pick<AppSettings, 'projectPanel'> {
  const patched = patch?.width
  const width = patched === undefined ? current?.width : patched === null ? undefined : clampProjectPanelWidth(patched)
  const collapsed = patch?.collapsed ?? current?.collapsed
  if (width === undefined && collapsed === undefined) return {}
  return { projectPanel: { ...(width === undefined ? {} : { width }), ...(collapsed === undefined ? {} : { collapsed }) } }
}
```

- Что делает: патч `projectPanel` меняет только названное поле; ширина зажимается в 320–640, `null`
  возвращает ширину по умолчанию, 320 px; пока ничего не выбрано, поля в файле нет.
- Почему здесь: ADR-0119, пункт 5, называет `src/main/settings/store.ts` местом настроек Machine; в «Где в коде» файла
  нет, только `app-settings.ts` — правка названа в «Итог».
- Без него: ширина после перезапуска возвращалась бы к 320 px по умолчанию.
- Требование: [Что строить](../issues/03-каркас-панели-в-session-view.md#что-строить)
- Риски и пробелы test-ов: mutant «ширина в патче теряет сложенность» красный (3 contract test-а). Чтение файла с
  неверными типами покрыто `it.each` в `test/contract/app-settings.test.ts`.

## 8. Что сознательно не меняли

- Разделы Needs you и In work (Ticket-ы 07 и 05) и число просьб на полосе (Ticket 07): вкладка Work — пустой каркас.
- Вкладка Context (Ticket 06), стартовый вид «Open worfy on» (Ticket 11).
- Перевод feature page в `docs/features/ru/` и полная страница о панели — Ticket 12.

## 9. Как проверено

- `node scripts/vitest-electron.mjs test/unit/project-panel.test.tsx` — до кода exit 1 (модулей нет), после — exit 0
  (21 test); после ревью r1 — 27, после r2 — 30, после красного CI — 31, после r4 — 35, после второго красного CI — 36.
- `node scripts/vitest-electron.mjs` по 64 test-файлам затронутых модулей — exit 0 (1523 test-а).
- Семь mutant-ов своего кода, после ревью r1 ещё семь, после r2 ещё два, после красного CI ещё два,
  после r4 ещё два, после второго красного CI ещё два — каждый красный.
- `pnpm typecheck`, `pnpm lint` — exit 0. Весь `pnpm test` и e2e — в CI.

## Проверить себя

1. Почему панель решается по Layout, а не по view Orchestrator-а?
   - Ответ: так панель не встанет на мгновение у другой Session; до чтения Layout-а у Orchestrator-а стоит rail.
   - Строки: `src/renderer/session/SessionView.tsx:237-238`
2. Что видит владелец на окне 800 px со стандартным sidebar-ом и почему?
   - Ответ: полосу 40 px: тело 536 px минус 360 px разговора даёт 176 px — меньше 320 px.
   - Строки: `src/renderer/project-panel/place.ts:25-26`
3. Почему Esc в раскрытой поверх разговора панели не прерывает ход Session?
   - Ответ: обработчик панели закрывает её и останавливает событие, а Interrupt по Esc слушает только поле ввода.
   - Строки: `src/renderer/project-panel/ProjectPanel.tsx:159-162`

## 10. Что нашёл review и что осталось

> VERIFIED
>
> Narrow re-check of worfy-project-panel 03 (the frame of the Project panel) after a red CI on d7f330091, head aa6f750a9, one lens, delta d7f330091..aa6f750a9.
>
> - Cause of the Windows e2e red (run 47418843769): auto-approve and layers-popover run in the launch window, 1280 px outside = 1264 px inside on Windows (test/e2e/helpers.ts:603); with the 336 px panel the conversation was 664 px < 672.
> - Fix: default panel width 320 px (the minimum of 320-640). Conversation at launch: 680 px on Windows, 696 px on macOS; Send on the pickers' line was already proven at 676 px on Windows (main, session-controls step 1240 next to the 300 px rail) and at 680 px (session-controls on d7f330091). The session-controls threshold is 1260 px (676 px conversation).
> - Deviation from worfy-retry 12 (Send on the pickers' line from 1236 px): now from ~1256-1260 px next to the Project panel, because the panel cannot be narrower than 320 px; the ADR-0119 Amendment gives the widths for both platforms and the red run. A saved wider width stays (a user at 400 px on a 1280 window gets Send under the pickers).
> - No e2e spec, src, docs/features or ADR still assumes 336/400 for the panel.
> - Mutant: default back to 336 -> 14 tests red, including the Windows case (project-panel.test.tsx:30).
> - Low (not blocking): the Amendment could name the 1256-1260 px window threshold in one sentence; helpers.ts:598 says 14 px, :603 says 16 px.
> - Ran: project-panel, app-settings, session-view, session-back unit/contract tests: exit 0, 231 passed. e2e: CI only.
>
> Review depth: medium — ticket «Кто:» line
> Review tokens: 178597

Code: `test/e2e/helpers.ts:603-603` · key lines: 603

```ts
    // started with (1280 × 800, 1264 px inside on Windows), whatever the display.
```
