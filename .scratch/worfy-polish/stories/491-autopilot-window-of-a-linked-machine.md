# Code story — worfy-polish 491: Окно Linked machine: Autopilot берёт Run mode, Limits и меню Modes этого компьютера

Kind: pr · Epic: worfy-polish · Ticket: 491 · PR: - · Language: ru

## 1. Что было не так

Окно показывает Project-ы Linked machine, и Run идёт там. Но Settings и Limits окно читает у этого компьютера. Пока факты
той Machine не пришли, Start уходил с режимом отсюда: Run шёл в Fastest, хотя там стоит Budget-aware. Tooltip кнопки
показывал здешние Mode и «Used now». Ссылка «change in Modes» в просьбе агента этой Machine открывала Session view той.

- Требование: [Что происходит и что делаем](../issues/491-autopilot-window-of-a-linked-machine.md#что-происходит-и-что-делаем)

## 2. Режим, которого никто не выбирал

Code: `src/renderer/autopilot/StartAutopilotModal.tsx:367-374` · key lines: 368, 371

```tsx
  // The app settings are this computer's: they stand in for facts not read only when the run goes here.
  const goesHere = open.from === 'agent' || windowMachine() === null
  /** Where the run goes, in the words of "Start anyway". */
  const runsOn = goesHere ? 'here' : 'on the Linked machine'
  const defaultMode = answer?.mode ?? (goesHere ? settingsMode : null)
  const [picked, setPicked] = useState<RunMode | null>(null)
  // Null: nobody chose a mode, and the default of the Linked machine is not known; the start then names none.
  const mode = picked ?? defaultMode
```

- Что делает: здешний режим заменяет факты, только когда Run пойдёт здесь. Иначе режима нет, и `autopilot.start` уходит без `mode`.
- Почему здесь: ticket называет эту строку. Просьба агента всегда о Run на этой Machine, поэтому её режим берётся отсюда и в окне Linked machine.
- Без него: Run на той Machine идёт в режиме из Settings этого компьютера с пометкой «(default)».
- Требование: [Что происходит и что делаем](../issues/491-autopilot-window-of-a-linked-machine.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: test-ы идут с подставным preload; два настоящих worfy не запускались.

## 3. «Start anyway» после такого Start

Code: `src/renderer/autopilot/StartAutopilotModal.tsx:388-390` · key lines: 389

```tsx
  // "Start anyway" stands for the queue and mode refused only; a start without a mode stands until the person picks one.
  const sameMode = refusedElsewhere !== null && (refusedElsewhere.mode === null ? picked === null : refusedElsewhere.mode === mode)
  const elsewhere = sameMode && refusedElsewhere.epics.join('\n') === ticked.join('\n') ? refusedElsewhere : null
```

- Что делает: отказ в Start без режима остаётся на экране, пока человек сам не выберет режим.
- Почему здесь: кнопка сравнивает режим отказа с режимом окна, а он теперь может появиться позже, вместе с фактами.
- Без него: факты приходят после отказа, и причина с кнопкой пропадает, хотя человек ничего не менял.
- Требование: [Что происходит и что делаем](../issues/491-autopilot-window-of-a-linked-machine.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: не найдено.

## 4. Tooltip кнопки

Code: `src/renderer/canvas/actions/AutopilotAction.tsx:628-632` · key lines: 629, 631

```tsx
function linkedHint(answer: AutopilotEstimateAnswer | null, forecast: EpicForecast | null, now: number): string[] {
  if (answer === null || forecast === null) return []
  const vendor = answer.vendor === undefined ? undefined : vendorLimitsOf(answer.vendor, null)
  return [forecastLine({ forecast, limits: emptyLimits(), now, week: weekNow(answer.sevenDay, now), ...(vendor === undefined ? {} : { vendor }) })]
}
```

- Что делает: в окне Linked machine строит одну строку прогноза по samples и неделе из ответа той Machine. Строк про Mode, reserve и окно часов нет.
- Почему здесь: ticket называет эту подсказку и просит не заводить нового канала; `autopilot.estimate` неделю уже несёт.
- Без него: в tooltip стоит «Used now» и рекомендация по Limits этого компьютера.
- Требование: [Что происходит и что делаем](../issues/491-autopilot-window-of-a-linked-machine.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: ответ приходит при появлении кнопки и смене состояния Run. Число старше 30 минут не показывается.

## 5. Просьба агента этой Machine

Code: `src/renderer/autopilot/StartAutopilotModal.tsx:415-416` · key lines: 416

```tsx
  // An agent's ask is about this Machine; in a window on a Linked machine every Session view is that Machine's.
  const modesShownHere = open.from !== 'agent' || windowMachine() === null
```

- Что делает: решает, есть ли в окне ссылка «change in Modes».
- Почему здесь: ticket просит убрать ссылку для такой просьбы. Кнопка Autopilot в том же окне говорит о той Machine, и её ссылка верна.
- Без него: при одинаковых id Project-а открывается чужой Orchestrator, при разных просьба отменяется и не открывается ничего.
- Требование: [Что происходит и что делаем](../issues/491-autopilot-window-of-a-linked-machine.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: не найдено.

## 6. Слова «on this machine»

Code: `src/renderer/shell/ProjectSettings.tsx:88-92` · key lines: 89, 92

```tsx
/** Whether the Project's Machine (ProjectSettingsProps.machine) is a Linked machine. */
const isRemote = (machine: string | null | undefined): boolean => (machine === undefined ? windowMachine() : machine) !== null

/** That Machine in the words of a hint (worfy-polish ticket 491). */
const machineWords = (machine: string | null | undefined): string => (isRemote(machine) ? 'the Linked machine' : 'this machine')
```

- Что делает: называет Machine Project-а в подсказке Team reviewer и у оболочки, которой нет.
- Почему здесь: файл назван в ticket-е. Настройки открываются и из sidebar для Project-а другой Machine, поэтому смотреть на одно окно мало.
- Без него: о папке и оболочке Linked machine сказано «on this machine».
- Требование: [Что происходит и что делаем](../issues/491-autopilot-window-of-a-linked-machine.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: не найдено.

## 7. Что сознательно не меняли

- Когда факты прочитаны, режим той Machine посылается: окно показало его человеку как «(default)».
- Подсказка «Own words» по-прежнему говорит «this machine»: у Project-а Linked machine этого поля нет.

## 8. Как проверено

- После review: ещё 5 test-ов красные без исправления («Start anyway» и подсказки Integrations называют нужную Machine), и один держит ссылку «change in Modes» у кнопки: без условия `from` он красный.
- Против кода `aff3e52b1` красных test-ов 15. Три изменённых test-файла с `--repeats 9`: exit 0.
- 73 test-файла изменённых модулей и тех, кто их вызывает, `pnpm typecheck`, eslint, `check-feature-docs`, `check-personal`: exit 0.
- 14 mutant-ов новых условий, все красные.
- Не запускались весь набор, gate fast, e2e, окно приложения, две настоящие Machine, Windows.

## Проверить себя

### 1. Почему в окне Linked machine режим просьбы агента всё же берётся из Settings этого компьютера?
Ответ: просьба приходит от Session этой Machine, и Run пойдёт здесь. Какую Machine показывает окно, для неё неважно.
Строки: `src/renderer/autopilot/StartAutopilotModal.tsx:367-374`

### 2. Почему неделя для tooltip берётся из ответа на прогноз, а не из живых Limits?
Ответ: живые Limits окна принадлежат этому компьютеру. Неделю той Machine несёт только её ответ `autopilot.estimate`.
Строки: `src/renderer/canvas/actions/AutopilotAction.tsx:628-632`
