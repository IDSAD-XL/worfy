# Code story — worfy-habits 11: Полировка черновика Habit-а: конкретная ситуация, длинный контекст, понятный отказ по лимиту

Kind: pr · Epic: worfy-habits · Ticket: 11 · PR: - · Language: ru

## 1. Что было не так

Черновик Habit-а из вопроса агента отсекал общее разрешение, но не общий класс ситуаций: во втором раунде эксперимента
фраза «Зависшие процессы тестов и dev-серверов убивай сам» не сработала на процессе, который держал lock test-ов (0 из 10),
а точная — сработала (10 из 10). Ещё два изъяна из max-review Ticket-а 07: на сообщении агента длиннее 100 000 знаков
вызов `habits.propose` падал на схеме, и владелец получал черновик из вопроса; отказ по лимиту для Habit-а «во всех
Project-ах» не говорил, в каком Project-е уже 10 включённых.

- Требование: [Что происходит](../issues/11-полировка-черновика-habit-а.md#что-происходит)

## 2. Prompt просит назвать ту самую вещь, а не класс ситуаций

Code: `src/main/habits/propose.ts:81-93` · key lines: 82, 91, 92, 93

```ts
    'The coding agent of the user stopped and asked the question below. The user wants it never to stop on this again.',
    'Write the one standing instruction that lets the agent go on without asking next time. The agent gets it beside every message of the user, which itself stays unchanged.',
    '',
    'Rules:',
    `- One line, in the imperative, at most ${HABIT_TEXT_MAX} characters.`,
    '- Name the situation and the action: "If <the situation of the question>, <the action> and go on without asking."',
    answer === ''
      ? '- Take the situation from the question, and the action the question offers as the way to go on.'
      : '- Take the situation from the question and the action from the user\'s answer.',
    '- Be specific to this situation: never a general permission such as "all local actions are safe".',
    '- Name the very thing the agent stopped on: the port, the lock file, the folder, the process by its role. Name that thing, not a class of situations ("hung processes", "temporary files"): the agent does not apply a class to the case in front of it.',
    '  Good: "Kill the process that holds the test lock or blocks the test run yourself, and go on."',
    '  Bad: "Kill hung test processes and dev servers yourself and go on."',
```

- Что делает: добавляет правило «назови то, на чём агент остановился» с хорошей и плохой фразой второго раунда (в английском переводе, как весь prompt); вторая строка теперь говорит, что агент получает Habit рядом с каждым сообщением, а текст сообщения не меняется.
- Почему здесь: Ticket называет `src/main/habits/propose.ts` в «Где в коде»; правило и пример — п. 1 «Что делаем», данные — `evals-history/habits-2026-12/report.md`, «Round 2»; формулировка про hook — ADR-0126, Amendment 2026-12-21.
- Без него: Haiku предлагал бы фразы-классы вроде «зависшие процессы», которые модель в hook-е не применяет к процессу перед собой.
- Требование: [Что делаем, п. 1](../issues/11-полировка-черновика-habit-а.md#что-делаем)
- Риски и пробелы test-ов: test закрепляет текст правила и примеров, а не качество ответа Haiku; платная проверка на вопросах второго раунда не делалась (нужно одобрение владельца на расход).

## 3. Один предел контекста для схемы и для обрезки

Code: `src/shared/habits.ts:28-28` · key lines: 28

```ts
export const PROPOSE_CONTEXT_MAX = 100_000
```

- Что делает: общая константа, которую берут и схема `habits.propose` (`src/shared/ipc/habits.ts:50`), и обрезка в renderer-е.
- Почему здесь: п. 2 «Что делаем»: «предел — одна общая константа для схемы и обрезки»; `src/shared/habits.ts` есть в «Где в коде», и renderer уже импортирует оттуда `MAX_ENABLED`.
- Без него: два числа разъехались бы, и обрезка снова пропускала бы текст, который схема отвергает.
- Требование: [Что делаем, п. 2](../issues/11-полировка-черновика-habit-а.md#что-делаем)
- Риски и пробелы test-ов: test renderer-а берёт ту же константу, поэтому смену числа он не заметит — он проверяет, что обрезка и схема согласны.

## 4. Renderer шлёт конец длинного сообщения

Code: `src/renderer/session/DontAskAgain.tsx:22-26` · key lines: 26

```ts
/**
 * The end of the agent's message before its question, as habits.propose takes it: at most PROPOSE_CONTEXT_MAX
 * characters (ticket 11). The end, as main keeps the end of it too: the part next to the question says what it is about.
 */
const contextEnd = (context: string): string => (context.length > PROPOSE_CONTEXT_MAX ? context.slice(-PROPOSE_CONTEXT_MAX) : context)
```

- Что делает: перед вызовом `habits.propose` оставляет последние 100 000 знаков текста над вопросом.
- Почему здесь: п. 2 «Что делаем»: «renderer режет `context` до предела схемы до вызова (берёт конец текста, как `propose.ts`)».
- Без него: main отвергал вызов на схеме, и черновиком становился сам вопрос вместо фразы модели.
- Требование: [Готово, когда, п. 2](../issues/11-полировка-черновика-habit-а.md#готово-когда)
- Риски и пробелы test-ов: подделка моста в `habits-dont-ask.test.tsx` проверяет вход схемой канала, как main; mutant «не резать» краснит test. Вопрос длиннее 20 000 знаков по-прежнему не режется — в Ticket-е этого нет.

## 5. Отказ по лимиту называет Project по имени

Code: `src/main/habits/store.ts:159-165` · key lines: 162, 164

```ts
    for (const project of projects) {
      const others = this.list(project).filter((item) => item.enabled && item.id !== habit.id)
      if (others.length + 1 > MAX_ENABLED) {
        const name = this.places.projectName?.(project) ?? project
        throw new Error(
          `A Session takes at most ${MAX_ENABLED} enabled Habits (its Project's and those of every Project), and Project "${name}" already has ${MAX_ENABLED} enabled: turn one off or remove it first.`,
        )
```

- Что делает: в тексте отказа — имя того Project-а, где уже 10 включённых; имя даёт `HabitPlaces.projectName`, в приложении — из списка Project-ов.
- Почему здесь: п. 3 «Что делаем»; проверка лимита живёт в `checkLimit`, `src/main/habits/store.ts` есть в «Где в коде».
- Без него: владелец видел отказ и не знал, в каком Project-е выключать Habit.
- Требование: [Готово, когда, п. 3](../issues/11-полировка-черновика-habit-а.md#готово-когда)
- Риски и пробелы test-ов: `projectName` необязателен, чтобы чужие test-ы хранилища (`habits-hook`, `habits-codex`) не менялись; без него в тексте стоит id. Mutant «без имени» краснит `habits-store.test.ts`.

## 6. Что сознательно не меняли

- `HabitDraft.from` внутри main остаётся: по нему test-ы `proposeHabit` отличают фразу модели от вопроса; из ответа канала поле убрано.
- Сортировка в `HabitStore` осталась только при чтении: файл, исправленный руками, всё равно читается по времени создания.

## 7. Как проверено

- `node scripts/vitest-electron.mjs test/contract/habits-propose.test.ts test/contract/habits-store.test.ts test/unit/habits-dont-ask.test.tsx test/unit/habits-chip.test.tsx` — exit 1 до правки (8 красных), exit 0 после.
- `node scripts/vitest-electron.mjs test/contract/habits-codex.test.ts test/contract/habits-hook.test.ts test/contract/app-registry-habits.test.ts` и `test/unit/question-card.test.tsx` — exit 0.
- `gate fast` — exit 0.

## Проверить себя

### 1. Почему renderer берёт конец текста над вопросом, а не начало?
Ответ: ближе к вопросу — то, о чём он; main тоже оставляет конец (последние 1 500 знаков), поэтому начало длинного сообщения модели всё равно не нужно.
Строки: `src/renderer/session/DontAskAgain.tsx:22-26`

### 2. Чем плоха фраза «Зависшие процессы тестов убивай сам», если она не общее разрешение?
Ответ: это класс ситуаций; модель не узнаёт в нём процесс, запущенный секунды назад и держащий lock, — во втором раунде 0 из 10 против 10 из 10 у точной фразы.
Строки: `src/main/habits/propose.ts:91-93`

### 3. Чей Project назовёт отказ, если Habit «во всех Project-ах» включают из Project-а Beta, а 10 включённых — в Alpha?
Ответ: Alpha: проверка идёт по каждому Project-у, и в текст попадает тот, где лимит уже достигнут.
Строки: `src/main/habits/store.ts:159-165`
