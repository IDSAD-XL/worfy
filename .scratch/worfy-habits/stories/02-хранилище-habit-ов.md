# Code story — worfy-habits 02: Хранилище Habit-ов: Project и все Project-ы, только из UI владельца

Kind: pr · Epic: worfy-habits · Ticket: 02 · PR: - · Language: ru

## 1. Что было не так

Habit-ов в worfy не было: ни типа, ни файла, ни канала IPC. Ticket 03 (дописывание в `Session.send`) и Ticket 06 (chip
у поля ввода) не на чем строить.

- Требование: [Что происходит](../issues/02-хранилище-habit-ов.md#что-происходит)

## 2. Текст Habit-а: одна строка, 3–120 знаков

Code: `src/shared/habits.ts:42-50` · key lines: 44, 46, 47, 48

```ts
export function habitTextProblem(text: string): string | null {
  // Checked before trim: a line break at either end is refused too, not trimmed away.
  if (CONTROL.test(text)) return 'A Habit is one line of plain text: no line breaks, tabs or other control characters.'
  const trimmed = text.trim()
  const length = Array.from(trimmed).length
  if (length < HABIT_TEXT_MIN) return `A Habit needs at least ${HABIT_TEXT_MIN} characters.`
  if (length > HABIT_TEXT_MAX) return `A Habit is at most ${HABIT_TEXT_MAX} characters; this one has ${length}.`
  return null
}
```

- Что делает: отказывает тексту с управляющим знаком (перевод строки, tab, U+2028/2029) — проверка до trim, поэтому и
  перевод строки в конце — отказ; длина считается по code point-ам после trim. Отказ — текст причины, его видит владелец.
- Почему здесь: Ticket называет `src/shared/habits.ts` в «Где в коде»; правило — п. 1 «Что делаем». В `src/shared`, чтобы
  Ticket 06 проверил текст в окне той же функцией.
- Без него: Habit с переводом строки ломал бы формат дописывания Ticket-а 03 (по одному Habit-у на строку).
- Требование: [Что делаем, п. 1](../issues/02-хранилище-habit-ов.md#что-делаем)
- Риски и пробелы test-ов: длина в code point-ах, не в графемах: флаг-эмодзи считается за два знака. Test-а на это нет.

## 3. Лимит 10 включённых на Session

Code: `src/main/habits/store.ts:152-161` · key lines: 153, 154, 156, 157

```ts
  private checkLimit(projectId: string, habit: Habit): void {
    if (!habit.enabled) return
    const projects = habit.scope === 'all' ? [...new Set([projectId, ...this.places.projectIds()])] : [projectId]
    for (const project of projects) {
      const others = this.list(project).filter((item) => item.enabled && item.id !== habit.id)
      if (others.length + 1 > MAX_ENABLED) {
        throw new Error(`A Session takes at most ${MAX_ENABLED} enabled Habits (its Project's and those of every Project): turn one off or remove it first.`)
      }
    }
  }
```

- Что делает: перед записью считает включённые Habit-ы, которые получит Session; Habit «всех Project-ов» проверяется
  против каждого Project-а машины, Habit Project-а — только против своего. Сам Habit из счёта исключён, поэтому правка
  включённого Habit-а на пределе проходит.
- Почему здесь: Ticket называет `src/main/habits/store.ts`; лимит — п. 1 «Что делаем» и spec, «Что делаем», 1. Проверка
  по всем Project-ам — вывод из определения «на Session (Project + все)»: иначе Habit «всех», добавленный из одного
  Project-а, дал бы 11-й другому.
- Без него: 11-й включённый Habit сохранился бы, и сообщение росло бы без предела.
- Требование: [Что делаем, п. 1–2](../issues/02-хранилище-habit-ов.md#что-делаем)
- Риски и пробелы test-ов: проверяются только Project-ы, которые машина знает сейчас: Project, удалённый и добавленный
  снова, возвращается со своим `habits.json` и тем же id — этот случай закрывает шаг 4. Два окна, пишущие одновременно,
  не проверены: запись синхронная в одном main process.

## 4. Не больше 10 при чтении для сообщения

Code: `src/main/habits/store.ts:85-90` · key lines: 87, 88

```ts
  enabledFor(projectId: string): string[] {
    return this.list(projectId)
      .filter((habit) => habit.enabled)
      .slice(0, MAX_ENABLED)
      .map((habit) => habit.text)
  }
```

- Что делает: отдаёт для сообщения не больше 10 включённых текстов в порядке списка: сначала Habit-ы всех Project-ов,
  потом свои. Отказ при записи остаётся; это вторая линия.
- Почему здесь: review раунда 1 (вердикт REJECTED в PR) нашёл обход: удалённый Project хранит `habits.json`
  (`src/main/projects/store.ts`), при возврате получает тот же id, а проверка Habit-а всех Project-ов шла только по
  Project-ам, известным тогда; probe-test дал 16.
- Без него: Session такого Project-а получала бы больше 10 Habit-ов, вопреки п. 1 «Что делаем».
- Требование: [Что делаем, п. 1–2](../issues/02-хранилище-habit-ов.md#что-делаем)
- Риски и пробелы test-ов: список (`habits.list`) по-прежнему показывает все 16; окно (Ticket 06) должно само показать,
  какие не уходят.

## 5. Смена области: сначала новый файл

Code: `src/main/habits/store.ts:121-122` · key lines: 121, 122

```ts
    this.write(updated.scope, projectId, [...this.without(updated.scope, projectId, id), updated])
    this.drop(updated.scope === 'all' ? 'project' : 'all', projectId, id)
```

- Что делает: при смене области сначала пишет Habit в файл новой области, потом убирает его из старого. Если вторая
  запись упала, Habit лежит в обоих файлах; `list` показывает его один раз (как в файле всех Project-ов), а следующая
  правка или удаление убирает копию.
- Почему здесь: review раунда 1, находка 2: прежний порядок терял Habit при сбое второй записи.
- Без него: сбой записи посреди смены области удалял бы Habit владельца.
- Требование: [Что делаем, п. 2](../issues/02-хранилище-habit-ов.md#что-делаем)
- Риски и пробелы test-ов: сбой записи воспроизводится папкой только для чтения; на Windows этот test пропущен (режим
  папки там не действует).

## 6. Файлы, порядок и повреждённый файл

Code: `src/main/habits/store.ts:167-175` · key lines: 168, 170, 174

```ts
  private read(scope: HabitScope, projectId: string): Habit[] {
    const saved = readJsonFile(this.file(scope, projectId), fileSchema)
    // The file decides the scope: a record that says otherwise is read as the file says.
    return (saved?.habits ?? []).map((habit) => ({ ...habit, scope })).sort(byCreation)
  }

  private write(scope: HabitScope, projectId: string, habits: readonly Habit[]): void {
    writeJsonFile(this.file(scope, projectId), fileSchema, { version: 1, habits: [...habits].sort(byCreation) })
  }
```

- Что делает: читает и пишет `habits.json` в папке данных Project-а или в папке данных worfy через общий
  `src/main/storage/json-file.ts` — тот же, что у `app-settings.json` и `settings.json` Project-а: запись во временный
  файл и rename, повреждённый файл переименован в `habits.json.unreadable-<время>`, строка в log, список пустой.
- Почему здесь: п. 2 «Что делаем» — атомарная запись и повреждённый файл без падения; «Что происходит» называет
  хранилища настроек Project-а и приложения.
- Без него: повреждённый файл ронял бы чтение в `Session.send` (Ticket 03), а оборванная запись теряла бы все Habit-ы.
- Требование: [Что делаем, п. 2](../issues/02-хранилище-habit-ов.md#что-делаем)
- Риски и пробелы test-ов: свой файл, а не поле в `settings.json` Project-а: схема настроек (`src/shared/projects/action-templates.ts`)
  не в следе Ticket-а. Каждый вызов читает файлы заново (комментарий `shortcut:` в начале модуля).

## 7. Пути записи — только IPC окна владельца

Code: `test/contract/habits-store.test.ts:340-354` · key lines: 342, 344, 347, 351

```ts
  it('the store writes are called only by the IPC handlers of this domain', () => {
    const writers = sources('src')
      .filter(({ text }) => /\b(addHabit|updateHabit|removeHabit)\s*\(/.test(text))
      .map(({ path }) => path)
    expect(writers.sort()).toEqual(['src/main/habits/store.ts', 'src/main/ipc/habits.ts'])
    // The agent side never imports the store: the canvas and the Card runtime, the MCP servers, the Vendors' drivers.
    const agentSide = [...sources('src/main/mcp'), ...sources('src/main/vendors'), ...sources('src/main/cards'), ...sources('src/card-runtime')]
    expect(agentSide.filter(({ text }) => /habits\/store|ipc\/habits/.test(text)).map(({ path }) => path)).toEqual([])
    // Nor does any module reach the files past the store: their name and the helper that builds their path stay in it.
    expect(
      sources('src')
        .filter(({ path, text }) => path !== 'src/main/habits/store.ts' && /habits\.json|\bhabitsFile\b/.test(text))
        .map(({ path }) => path),
    ).toEqual([])
  })
```

- Что делает: закрепляет, что методы записи вызывают только сам store и обработчики `src/main/ipc/habits.ts`, а имя
  `habits.json` и `habitsFile` нигде в `src` вне store не встречаются (находка 3 review раунда 1); соседний
  test требует, чтобы из всех каналов `src/shared/ipc` Habit называли только четыре канала этого домена, а в `CARD_OPS` и
  `CANVAS_TOOL_NAMES` его не было. Все четыре канала — `local`: Linked machine их не получает.
- Почему здесь: п. 3 «Готово, когда» — grep-test по каналам; spec, «Риски»: текст из чужого репозитория не должен стать
  «согласием».
- Без него: будущий инструмент агента или операция Card API могли бы завести Habit, и модель получала бы его как слова
  владельца.
- Требование: [Готово, когда, п. 3](../issues/02-хранилище-habit-ов.md#готово-когда)
- Риски и пробелы test-ов: grep-test ищет имена; путь, собранный по частям (`'habits' + '.json'`), он не поймает.
  Выбор `local` вместо `project` — решение этого PR, в spec не записано.

## 8. Что сознательно не меняли

Русский перевод `docs/features/habits.md` не добавлен: spec велит перевод пачкой (ADR-0088), строку в
`docs/features/README.md` добавляет Ticket 09. Окно (chip, Command palette) — Ticket 06; дописывание — Ticket 03.

## 9. Как проверено

`pnpm test test/contract/habits-store.test.ts` — exit 0 (30 test-ов); `pnpm lint` — exit 0; `pnpm typecheck` — exit 0;
`gate fast` — exit 0. Mutant-ы раунда 1 (убрать проверку длины, убрать лимит, `enabledFor` с выключенными) и раунда 2
(`enabledFor` без предела 10, прямая запись `habits.json` из `src/main/vendors`, прежний порядок смены области, `list`
без снятия дублей) — каждый роняет test.

## Проверить себя

### 1. Почему Habit «всех Project-ов», добавленный из Project-а B, может получить отказ, хотя у B всего один включённый Habit?

Ответ: он попадёт в каждую Session машины, и лимит проверяется против каждого Project-а; если у Project-а A уже 10
включённых, A получил бы 11-й.

Строки: `src/main/habits/store.ts:154-157`

### 2. Почему текст «Kill the port and go on.» с переводом строки в конце отклоняется, хотя после trim он короткий и однострочный?

Ответ: управляющие знаки проверяются до trim, чтобы перевод строки нигде в тексте не прошёл молча.

Строки: `src/shared/habits.ts:43-45`

### 3. Что увидит владелец, если `habits.json` Project-а повреждён?

Ответ: пустой список Habit-ов этого Project-а; файл отложен как `habits.json.unreadable-<время>`, в log — строка, а
следующая запись начинает файл заново.

Строки: `src/main/habits/store.ts:167-170`
