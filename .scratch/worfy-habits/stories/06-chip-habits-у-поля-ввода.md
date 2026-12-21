# Code story — worfy-habits 06: Chip «Habits · N» у поля ввода и команда «Add habit…»

Kind: pr · Epic: worfy-habits · Ticket: 06 · PR: - · Language: ru

## 1. Что было не так

Хранилище Habit-ов и каналы `habits.*` есть (Ticket 02), но UI нет: владелец не может ни завести Habit, ни увидеть,
сколько их включено. Решение владельца 3 — Habit-ы заводятся у поля ввода, не в настройках Project-а.

- Требование: [Что происходит](../issues/06-chip-habits-у-поля-ввода.md#что-происходит)

## 2. Chip стоит внутри pickers

Code: `src/renderer/session/composer/Pickers.tsx:446-458` · key lines: 458

```tsx
      <EffortPicker key={sessionId ?? ''} effort={effort} efforts={efforts} order={effortOrder} disabled={disabled} configure={configure} />
      <Select
        className={`w-pickers__select w-pickers__select--permissions${captions.permissions ? '' : ' w-pickers__select--bare'}`}
        aria-label="Permission mode"
        data-testid="picker-permissions"
        prefix="Permissions"
        title={readOnly ?? permissionLabel}
        disabled={disabled}
        value={permissionMode}
        options={presetOptions}
        onChange={(mode) => configure({ permissionMode: mode })}
      />
      <Habits projectId={projectId} />
```

- Что делает: pickers рисуют chip последним, после Permissions, внутри своего `<span>`. Панель поля ввода считает pickers
  как 420 px, где бы она ни делила строку (`.w-composer__item[data-item='Pickers']` в `session.css`), поэтому chip не
  отнимает места у Modes и Send. В узкой строке первым режется значение модели. Подпись chip-а «Habits ·» уходит вместе
  с подписью «Permissions» (`habits-chip.css`). В Product Session pickers не рисуются, значит и chip тоже.
- Почему здесь: Ticket называет `Pickers.tsx` в «Где в коде». Первый вариант был отдельным элементом панели
  (`composer/Habits.tsx`, `order = 11`). В CI на Windows это переносило Send на отдельную строку в окне 1280 px и сужало
  поле Product Session до 126 px и меньше (5 e2e: `session-controls`, `context-meter`, `auto-approve`, `layers-popover`,
  `product-session`).
- Без него: chip занимал бы свои ~90 px в строке и переносил Send.
- Требование: [Что делаем, п. 1](../issues/06-chip-habits-у-поля-ввода.md#что-делаем)
- Риски и пробелы test-ов: раскладку в jsdom проверить нельзя. Unit test закрепляет структуру: chip внутри `pickers`,
  после Permissions, и среди элементов панели нет отдельного `Habits`. Ширины проверяют e2e в CI; локально они не
  запускались. Скрытие подписи сделано в CSS, unit test его не ловит.

## 3. Chip только у Session с Project-ом и только на своей машине

Code: `src/renderer/session/HabitsChip.tsx:255-259` · key lines: 257, 258

```tsx

/** The chip of Project `projectId`; nothing without a Project, or in a window of a Linked machine. */
export function Habits({ projectId }: { projectId: string | null }) {
  if (projectId === null || windowMachine() !== null) return null
  return <HabitsChip key={projectId} projectId={projectId} />
```

- Что делает: без Project-а и в окне Linked machine chip не рисуется. Project приходит из pickers (`useSessionProject`).
  `key` пересоздаёт chip при смене Project-а, и список читается заново.
- Почему здесь: скрытие без Project-а — п. 1 «Что делаем». Окно Linked machine — из `docs/features/habits.md`: каналы
  `habits.*` объявлены `local`, и Linked machine их не достаёт.
- Без него: chip в окне Linked machine писал бы Habit-ы в хранилище этой машины под id чужого Project-а.
- Требование: [Что делаем, п. 1](../issues/06-chip-habits-у-поля-ввода.md#что-делаем)
- Риски и пробелы test-ов: окно Linked machine проверено через mock `windowMachine()`, а не в настоящем окне.

## 4. 120 знаков: 121-й не принимается

Code: `src/renderer/session/HabitsChip.tsx:35-38` · key lines: 36, 38

```tsx
/** Characters as the store counts them: Unicode code points, so most emoji count as one. */
const length = (text: string): number => Array.from(text).length
/** A change that would make a field longer than HABIT_TEXT_MAX is refused, not cut: the field keeps what it had. */
const fits = (text: string): boolean => length(text) <= HABIT_TEXT_MAX
```

- Что делает: поле нового Habit-а и поле текста в строке принимают изменение только если оно не длиннее 120 знаков;
  знаки считаются по code point-ам, как в `habitTextProblem` хранилища. Счётчик рядом с новым полем — `length(fresh)/120`.
- Почему здесь: п. 2 «Что делаем» — счётчик до 120; бриф: «поле отказывает 121-му». `maxLength` у `<input>` считает
  UTF-16 и резал бы эмодзи вдвое раньше.
- Без него: владелец набирал бы длинный текст и узнавал об отказе только от хранилища после Enter.
- Требование: [Что делаем, п. 2](../issues/06-chip-habits-у-поля-ввода.md#что-делаем)
- Риски и пробелы test-ов: вставка длиннее 120 знаков отклоняется целиком, а не обрезается. Минимум 3 знака и
  управляющие знаки проверяет только хранилище; его отказ показывается текстом (шаг 4).

## 5. Каждая запись — через IPC, одна за раз, отказ — текстом в popover

Code: `src/renderer/session/HabitsChip.tsx:149-177` · key lines: 154, 155, 159, 160, 172

```tsx
  /**
   * One write of the store, unless another one is on its way; a refusal is shown, and the list is read again either way.
   * Resolves to whether the store did it.
   */
  const write = async (call: () => Promise<{ ok: true } | { ok: false; error: string }>, channel: string): Promise<boolean> => {
    if (writing.current) return false
    writing.current = true
    try {
      setError(null)
      const result = await call()
      if (!result.ok) setError(failureReason(channel, result.error))
      await reload()
      return result.ok
    } finally {
      writing.current = false
    }
  }

  const add = async (): Promise<void> => {
    const text = fresh
    if (text.trim() === '') return
    const done = await write(() => invoke('habits.add', { projectId, text, scope: 'project', source: 'typed' }), 'habits.add')
    // What was typed while the write was on its way stays.
    if (done) setFresh((now) => (now === text ? '' : now))
  }

  const rowWrite =
    (habit: Habit): RowProps['write'] =>
    (channel, change) =>
```

- Что делает: добавление, переключатель, правка текста, область и удаление идут в `habits.add`, `habits.update` и
  `habits.remove`; после каждой записи список читается заново, и счётчик chip-а следует за хранилищем. Пока запись в
  пути, флаг `writing` не пускает вторую: второй Enter или второй клик по переключателю ничего не шлёт. Вызов IPC
  передаётся функцией, чтобы флаг проверялся до отправки. Отказ хранилища (лимит 10, плохой текст) становится текстом
  внизу popover-а. Поле нового Habit-а очищается только после успеха и только если в нём всё ещё отправленный текст.
- Почему здесь: п. 2 «Что делаем» — «Ошибка хранилища — текстом в popover»; ADR-0126 и Ticket 02 — писать Habit можно
  только из окна владельца через эти каналы. Флаг и условная очистка — находки 2 ревью PR #3187.
- Без него: отказ на 11-м включённом Habit-е пропал бы молча; двойной Enter заводил бы два одинаковых Habit-а, а текст,
  набранный во время записи, стирался бы.
- Требование: [Что делаем, п. 2 и 4](../issues/06-chip-habits-у-поля-ввода.md#что-делаем)
- Риски и пробелы test-ов: событий об изменении Habit-ов нет, поэтому chip читает список при монтировании, при открытии
  и после своих записей; Habit, заведённый в другом месте, виден в счётчике со следующего открытия. Действие, пришедшее
  во время записи, отбрасывается, а не ставится в очередь: владелец повторяет его после ответа.

## 6. Не больше 10: Habit-ы сверх лимита помечены

Code: `src/renderer/session/HabitsChip.tsx:180-184` · key lines: 182, 183

```tsx
  // The store gives a message the first maxEnabled enabled Habits in the order of the list (store.ts, enabledFor); a
  // Project added back may have more enabled, and those past the limit are marked.
  const sent = new Set((habits ?? []).filter((habit) => habit.enabled).slice(0, maxEnabled).map((habit) => habit.id))
  const enabled = sent.size
  const overNote = `not sent: over ${maxEnabled}`
```

- Что делает: считает, какие включённые Habit-ы получит сообщение — первые `maxEnabled` в порядке списка, как
  `enabledFor` хранилища. N chip-а и сводка «N/10 on» — их число; строки включённых сверх лимита приглушены и подписаны
  «not sent: over 10».
- Почему здесь: Code story Ticket-а 02, шаг 4 — Project, удалённый и добавленный снова, может вернуться с больше чем 10
  включёнными, и окно должно показать, какие не уходят; находка 1 ревью PR #3187.
- Без него: chip показывал бы «Habits · 12» и «12/10 on», хотя сообщение получает 10.
- Требование: [Что делаем, п. 1](../issues/06-chip-habits-у-поля-ввода.md#что-делаем)
- Риски и пробелы test-ов: порядок совпадает с хранилищем, пока `habits.list` отдаёт тот же порядок, что `enabledFor`;
  отдельного contract test-а на это нет.

## 7. «Add habit…»: тот же popover, фокус в поле

Code: `src/renderer/session/HabitsChip.tsx:138-148` · key lines: 141, 142, 145

```tsx
  const asks = useHabitAsks((state) => state.asks)
  const seen = useRef(asks)
  const openAsked = useEffectEvent(() => openChange(true))
  useEffect(() => {
    if (asks === seen.current) return
    seen.current = asks
    // A frame later: the palette closes in the same press and gives the focus back first; the popover takes it after.
    const frame = requestAnimationFrame(() => openAsked())
    return () => cancelAnimationFrame(frame)
  }, [asks])

```

- Что делает: команда palette (`openAddHabit()` в `habits-asks.ts`) увеличивает счётчик просьб; chip, который его видит,
  открывает popover кадром позже, и kit Popover ставит фокус в поле «+ New habit» (`initialFocus`). Просьба, сделанная
  до появления chip-а, им не выполняется: `seen` начинается с текущего значения.
- Почему здесь: п. 3 «Что делаем»; кадр задержки — Dialog palette при закрытии возвращает фокус туда, где он был, а
  Popover закрывается, когда фокус уходит наружу.
- Без него: команда не открывала бы popover; без кадра задержки фокус palette мог бы закрыть только что открытый popover.
- Требование: [Что делаем, п. 3](../issues/06-chip-habits-у-поля-ввода.md#что-делаем)
- Риски и пробелы test-ов: порядок фокуса между закрытием palette и открытием popover проверен только в jsdom, в
  Electron — нет (ручной пункт 4 открыт).

## 8. Команда palette и её отказ

Code: `src/renderer/palette/commands.ts:317-331` · key lines: 317, 325, 326

```ts
  if (windowMachine() === null) {
    commands.push({
      id: 'add-habit',
      group: 'Action',
      title: 'Add habit…',
      detail: 'A phrase worfy adds to each of your messages',
      keys: ['habit', 'habits', 'add habit', 'always do'],
      run: () => {
        if (!openAddHabit()) return Promise.resolve('Open a running Session of this Project first: its Habits are under the input field.')
        setView('session')
        return undefined
      },
    })
  }
  return commands
```

- Что делает: строка «Add habit…» в группе Action при открытом Project-е; показывает Session view и просит chip открыть
  popover. Нет chip-а (Session view без работающей Session Project-а) — palette показывает причину. В окне Linked
  machine команды нет.
- Почему здесь: Ticket называет `src/renderer/palette/commands.ts`. Session view всегда смонтирован (`AppShell.tsx`
  прячет его, а не снимает), поэтому chip можно найти и с Canvas.
- Без него: п. 3 «Что делаем» не выполнен.
- Требование: [Что делаем, п. 3](../issues/06-chip-habits-у-поля-ввода.md#что-делаем)
- Риски и пробелы test-ов: на экране только для чтения команда не помечена подсказкой: она пишет Habit этой машины, а не
  Project машины-хозяина (`test/unit/palette-commands.test.tsx` закрепляет список таких команд).

## 9. Что сознательно не меняли

Область нового Habit-а — всегда «этот Project»; «All Projects»
выбирается в его строке.

## 10. Как проверено

- `node scripts/vitest-electron.mjs test/unit/habits-chip.test.tsx` — exit 0, 22 test-а.
- palette, composer, effort, pickers test-ы (10 файлов) — exit 0, 191 test.
- Мутанты, каждый red: chip считает выключенные; без проверки 121-го; команда не зарегистрирована; без предела 10;
  без флага `writing`; очистка поля без условия; сравнение правки без trim; `text.length` вместо `Array.from`; без
  проверки `windowMachine()`; chip не рисуется в pickers.
- `gate fast` — exit 0, `[gate] green (fast)`.

## Проверить себя

### 1. Почему поле считает длину через `Array.from`, а не через `maxLength` у `<input>`?
Ответ: хранилище считает code point-ы; `maxLength` считает UTF-16, и эмодзи заняли бы два знака из 120.
Строки: `src/renderer/session/HabitsChip.tsx:35-38`

### 2. Что случится, если «Add habit…» вызвать, пока в Session view нет работающей Session?
Ответ: chip-а нет, `openAddHabit()` вернёт false, и palette покажет причину; вид не переключится.
Строки: `src/renderer/palette/commands.ts:325-326`

### 3. Почему поле нового Habit-а не очищается при отказе хранилища?
Ответ: поле очищается только когда `write` вернул успех и в поле всё ещё отправленный текст; при отказе текст
остаётся, причина видна в popover.
Строки: `src/renderer/session/HabitsChip.tsx:167-173`
