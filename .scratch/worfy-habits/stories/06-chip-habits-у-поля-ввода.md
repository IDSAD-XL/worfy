# Code story — worfy-habits 06: Chip «Habits · N» у поля ввода и команда «Add habit…»

Kind: pr · Epic: worfy-habits · Ticket: 06 · PR: - · Language: ru

## 1. Что было не так

Хранилище Habit-ов и каналы `habits.*` есть (Ticket 02), но UI нет: владелец не может ни завести Habit, ни увидеть,
сколько их включено. Решение владельца 3 — Habit-ы заводятся у поля ввода, не в настройках Project-а.

- Требование: [Что происходит](../issues/06-chip-habits-у-поля-ввода.md#что-происходит)

## 2. Chip только у Session с Project-ом и только на своей машине

Code: `src/renderer/session/composer/Habits.tsx:221-225` · key lines: 223, 224

```tsx
export default function Habits({ sessionId }: ComposerItemProps) {
  const { projectId } = useSessionProject(sessionId)
  if (projectId === null || windowMachine() !== null) return null
  return <HabitsChip key={projectId} projectId={projectId} />
}
```

- Что делает: chip — отдельный элемент панели поля ввода (`order = 11`: сразу после pickers с `order = 10`, до Modes с
  15). Project берётся так же, как у pickers (`useSessionProject`). Без Project-а и в окне Linked machine chip не
  рисуется; `key` пересоздаёт chip при смене Project-а, и список читается заново.
- Почему здесь: Ticket называет `src/renderer/session/composer/Habits.tsx` в «Где в коде»; скрытие без Project-а —
  п. 1 «Что делаем». Окно Linked machine — из `docs/features/habits.md` (каналы `habits.*` объявлены `local`, Linked
  machine их не достаёт).
- Без него: chip в окне Linked machine писал бы Habit-ы в хранилище этой машины под id чужого Project-а.
- Требование: [Что делаем, п. 1](../issues/06-chip-habits-у-поля-ввода.md#что-делаем)
- Риски и пробелы test-ов: случай окна Linked machine test не проходит (jsdom без параметра `machine`). `Pickers.tsx` из
  «Где в коде» не менялся: элементы панели находятся сами (`import.meta.glob` в `composer/index.ts`).

## 3. 120 знаков: 121-й не принимается

Code: `src/renderer/session/composer/Habits.tsx:32-35` · key lines: 33, 35

```tsx
/** Characters as the store counts them: code points, so an emoji is one. */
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

## 4. Каждая запись — через IPC, отказ — текстом в popover

Code: `src/renderer/session/composer/Habits.tsx:129-146` · key lines: 133, 134, 135, 140, 146

```tsx
  /** One write of the store; a refusal is shown, and the list is read again either way. Resolves to whether it was done. */
  const write = async (call: Promise<{ ok: true } | { ok: false; error: string }>, channel: string): Promise<boolean> => {
    setError(null)
    const result = await call
    if (!result.ok) setError(failureReason(channel, result.error))
    await reload()
    return result.ok
  }

  const add = async (): Promise<void> => {
    if (fresh.trim() === '') return
    if (await write(invoke('habits.add', { projectId, text: fresh, scope: 'project', source: 'typed' }), 'habits.add')) setFresh('')
  }

  const rowWrite =
    (habit: Habit): RowProps['write'] =>
    (channel, change) => {
      void write(channel === 'habits.remove' ? invoke('habits.remove', { projectId, id: habit.id }) : invoke('habits.update', { projectId, id: habit.id, ...change }), channel)
```

- Что делает: добавление, переключатель, правка текста, область и удаление идут в `habits.add`, `habits.update` и
  `habits.remove`; после каждой записи список читается заново, и счётчик chip-а следует за хранилищем. Отказ хранилища
  (лимит 10, плохой текст) становится текстом внизу popover-а; поле нового Habit-а очищается только после успеха.
- Почему здесь: п. 2 «Что делаем» — «Ошибка хранилища — текстом в popover»; ADR-0126 и Ticket 02 — писать Habit можно
  только из окна владельца через эти каналы.
- Без него: отказ на 11-м включённом Habit-е пропал бы молча, а набранный текст стёрся бы.
- Требование: [Что делаем, п. 2](../issues/06-chip-habits-у-поля-ввода.md#что-делаем)
- Риски и пробелы test-ов: событий об изменении Habit-ов нет, поэтому chip читает список при монтировании, при открытии
  и после своих записей; Habit, заведённый в другом месте, виден в счётчике со следующего открытия.

## 5. «Add habit…»: тот же popover, фокус в поле

Code: `src/renderer/session/composer/Habits.tsx:118-128` · key lines: 121, 122, 125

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

## 6. Команда palette и её отказ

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

## 7. Что сознательно не меняли

`Pickers.tsx` не правился: chip — свой элемент панели. Область нового Habit-а — всегда «этот Project»; «All Projects»
выбирается в его строке. Habit-ы сверх 10 включённых (Project удалён и добавлен снова, шаг 4 Code story Ticket-а 02)
показываются все, без пометки, какие не уйдут в сообщение.

## 8. Как проверено

- `node scripts/vitest-electron.mjs test/unit/habits-chip.test.tsx` — exit 0, 16 test-ов.
- palette, composer, effort, pickers test-ы (10 файлов) — exit 0, 191 test.
- Мутанты: chip считает выключенные — 4 test-а красные; без проверки 121-го — 1 красный; команда не зарегистрирована —
  2 красных.
- `gate fast` — exit 0, `[gate] green (fast)`.

## Проверить себя

### 1. Почему поле считает длину через `Array.from`, а не через `maxLength` у `<input>`?
Ответ: хранилище считает code point-ы; `maxLength` считает UTF-16, и эмодзи заняли бы два знака из 120.
Строки: `src/renderer/session/composer/Habits.tsx:32-35`

### 2. Что случится, если «Add habit…» вызвать, пока в Session view нет работающей Session?
Ответ: chip-а нет, `openAddHabit()` вернёт false, и palette покажет причину; вид не переключится.
Строки: `src/renderer/palette/commands.ts:325-326`

### 3. Почему поле нового Habit-а не очищается при отказе хранилища?
Ответ: `setFresh('')` вызывается только когда `write` вернул успех; при отказе текст остаётся, причина видна в popover.
Строки: `src/renderer/session/composer/Habits.tsx:138-141`
