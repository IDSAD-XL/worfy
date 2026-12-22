# Code story — worfy-polish 261: Одна таблица shell- и файловых инструментов вместо трёх копий

Kind: pr · Epic: worfy-polish · Ticket: 261 · PR: - · Language: ru

## 1. Что было не так

Какой инструмент пишет файл и какой запускает shell, было записано отдельно в "Always allow", в Product guard и в guard-е
памяти, а набор shell-инструментов — ещё и в push guard. Новый инструмент надо было не забыть внести везде; забытое место
молча его пропускало.

- Требование: [Что происходит](../issues/261-одна-таблица-shell-и-файловых-инструментов.md#что-происходит)

## 2. Одна строка на инструмент, с ответом для guards

Code: `src/main/agent/tool-targets.ts:31-38` · key lines: 34, 35, 37

```ts
const SHELL_FIELDS = ['command', 'description', 'dangerouslyDisableSandbox', 'allowed_domains']
/** The tools that run a shell command from the field `command`. */
const SHELL_TOOLS: ReadonlyMap<string, ShellTool> = new Map<string, ShellTool>([
  ['Bash', { fields: new Set([...SHELL_FIELDS, 'timeout', 'run_in_background']), guardedAs: 'bash' }],
  ['PowerShell', { fields: new Set([...SHELL_FIELDS, 'timeout', 'run_in_background']), guardedAs: 'powershell' }],
  // "Always allow" knows Monitor (worfy-polish ticket 256); the guards do not judge it yet.
  ['Monitor', { fields: new Set([...SHELL_FIELDS, 'timeout_ms']), guardedAs: null }],
])
```

- Что делает: у каждого shell-инструмента — поля, которые знает "Always allow", и `guardedAs`: как guards читают
  `command`. `null` у Monitor значит, что guards его не судят.
- Почему здесь: ticket просит держать различие про Monitor явно; отдельный набор для guards он приводит как пример, поле в
  той же строке не даёт добавить инструмент, не ответив за guards.
- Без него: Monitor в общем наборе начал бы судиться guards, а это смена поведения и другой ticket.
- Требование: [Что делаем, пункт 2](../issues/261-одна-таблица-shell-и-файловых-инструментов.md#что-делаем)
- Риски и пробелы test-ов: test модуля держит `null` у Monitor; отдельного test-а «guard пропускает Monitor» нет.

## 3. Поиск, который не видит prototype

Code: `src/main/agent/tool-targets.ts:41-47` · key lines: 41, 44, 47

```ts
export const fileToolField = (tool: string): string | undefined => (Object.hasOwn(FILE_TOOLS, tool) ? FILE_TOOLS[tool] : undefined)

/** The input fields worfy knows of the shell tool `tool`; undefined when it is none. */
export const shellToolFields = (tool: string): ReadonlySet<string> | undefined => SHELL_TOOLS.get(tool)?.fields

/** How a guard reads the `command` of `tool`; undefined when the guards do not judge it as a shell tool. */
export const guardedShell = (tool: string): Shell | undefined => SHELL_TOOLS.get(tool)?.guardedAs ?? undefined
```

- Что делает: три функции вместо таблиц. Файловая смотрит через `Object.hasOwn`, shell-овые — в `Map`; чужое имя и имя из
  prototype дают `undefined`.
- Почему здесь: ticket просит функции поиска в общем модуле и test на `constructor` и `toString`.
- Без него: `FILE_TOOLS['constructor']` вернул бы функцию, и вызов считался бы записью файла.
- Требование: [Что делаем, пункт 1](../issues/261-одна-таблица-shell-и-файловых-инструментов.md#что-делаем)
- Риски и пробелы test-ов: нет.

## 4. Guards спрашивают модуль

Code: `src/main/agent/product-guard.ts:157-161` · key lines: 157, 159, 160

```ts
  try {
    const field = fileToolField(tool)
    if (field !== undefined) return fileDecision(fieldOf(input, field), place, platform, fsys)
    const shell = guardedShell(tool)
    if (shell !== undefined) return shellDecision(fieldOf(input, 'command'), shell)
```

- Что делает: файловый инструмент судится по пути, shell-инструмент — по команде, остальные проходят. Чтение PowerShell
  вместо Bash теперь приходит из таблицы, а не из сравнения имени.
- Почему здесь: файл назван в «Где в коде». Guard памяти и "Always allow" переведены так же.
- Без него: таблица осталась бы ещё одной копией.
- Требование: [Что делаем, пункт 1](../issues/261-одна-таблица-shell-и-файловых-инструментов.md#что-делаем)
- Риски и пробелы test-ов: нет.

## 5. Push guard — четвёртая копия

Code: `src/main/vendors/claude/push-guard.ts:52-55` · key lines: 52

```ts
    const shell = guardedShell(tool)
    if (shell === undefined || !push.active()) return { allow: true }
    const command = typeof input === 'object' && input !== null ? (input as Record<string, unknown>).command : undefined
    if (typeof command !== 'string' || pushCommand(command, shell) === null) return { allow: true }
```

- Что делает: берёт вид shell-а из той же функции; Monitor, как и раньше, проходит.
- Почему здесь: ticket этот файл не называет; перенос — указание оркестратора, если поведение не меняется.
- Без него: audit-2026-12-21/25 вносил бы Monitor в два места.
- Требование: [Что делаем, пункт 1](../issues/261-одна-таблица-shell-и-файловых-инструментов.md#что-делаем)
- Риски и пробелы test-ов: старый поиск на имени `constructor` давал функцию; инструмента с таким именем нет.

## 6. Что сознательно не меняли

- Guards не судят Monitor.
- `FILE_TOOLS` в `src/main/agent/auto-approve/policy.ts`: другой набор, с `fileChange` от Codex, ticket его не называет.
  Поэтому `grep` из ticket-а находит и его.

## 7. Как проверено

- Test-ы модуля, обоих guard-ов, push guard, "Always allow" и границ модулей, 14 файлов — exit 0, ожидания не правились.
- 60 файлов, которые импортируют driver Claude или server Mind map, — exit 0. Новый test с `--repeats 9` — exit 0.
- 7 мутантов — каждый красный.
- `pnpm lint`, `pnpm typecheck` — exit 0. Gate fast локально не запускался: полный набор — CI.

## Проверить себя

1. Почему Monitor стоит в таблице, если guards его не судят?
   - Строки: `src/main/agent/tool-targets.ts:31-38`
   - Ответ: его поля нужны "Always allow"; `guardedAs: null` говорит, что guards пропускают его намеренно.
2. Что изменится, если у Monitor поставить `guardedAs: 'bash'`?
   - Строки: `src/main/agent/tool-targets.ts:41-47`
   - Ответ: его `command` начнут судить все, кто зовёт `guardedShell`: Product guard, guard памяти и push guard.
     "Always allow" не изменится: он читает `fields`.
