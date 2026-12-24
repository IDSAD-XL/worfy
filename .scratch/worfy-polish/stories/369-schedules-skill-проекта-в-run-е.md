# Code story — worfy-polish 369: Schedules: run по расписанию получает skills Проекта, в том числе team reviewer

Kind: pr · Epic: worfy-polish · Ticket: 369 · PR: - · Language: ru

## 1. Что было не так

Владелец попросил каждый день готовить черновики review через `/human-review`, а run по расписанию такого skill не видел: ADR-0102 не
давал папку частных skills ни одной Session без человека. Дать папку мало: guard run-а ловил только `git push` и `gh pr create`, а
комментарий или review через `gh` ушли бы на GitHub сами.

- Требование: [Что происходит](../issues/369-schedules-skill-проекта-в-run-е.md#что-происходит)

## 2. Папка — только вместе с guard-ом run-а

Code: `src/main/vendors/claude/options.ts:1035-1035` · key lines: 1035

```ts
  if (input.privateSkills != null && (input.unattended !== true || input.pushGuard !== undefined)) directories.push(input.privateSkills)
```

- Что делает: Session с человеком получает папку как раньше, Session без человека — только если у неё есть `pushGuard`.
- Почему здесь: ticket называет `src/main/vendors/claude/options.ts`; Amendment к ADR-0102 связывает папку с guard-ом.
- Без него: папка либо не дошла бы до run-а, либо досталась бы и Autopilot-у.
- Требование: [Что делаем](../issues/369-schedules-skill-проекта-в-run-е.md#что-делаем)
- Риски и пробелы test-ов: настоящий Claude Code не запускался, test-ы смотрят на options, которые он получил бы.

## 3. Какая команда пишет на GitHub

Code: `src/main/agent/product-guard.ts:439-448` · key lines: 443, 444, 445

```ts
  if (program === 'gh') {
    const [group, sub] = subcommands(args, GH_VALUE_OPTIONS, 2)
    // `gh`, `gh --version`.
    if (group === undefined || GH_READ_GROUPS.has(group.name)) return null
    if (group.name === 'api') return ghApiWrites(args.slice(group.at + 1)) ? 'gh api' : null
    const known = sub !== undefined && (GH_READ_VERBS.has(sub.name) || GH_READS.has(`${group.name} ${sub.name}`))
    // `gh pr --help` and `gh pr comment --help` print help. After an option, `--help` may be the option's value.
    if (known || /^(-h|--help)$/.test(args[(sub ?? group).at + 1] ?? '')) return null
    return sub === undefined ? `gh ${group.name}` : `gh ${group.name} ${sub.name}`
  }
```

- Что делает: команда `gh` проходит без вопроса, только если известно, что она читает; незнакомая команда, alias и extension ждут Allow.
- Почему здесь: `githubWrite` стоит в том же разборе команд, который уже находил push run-а.
- Без него: `gh pr comment` и `gh pr review` из run-а ушли бы на GitHub без Allow.
- Требование: [Что делаем](../issues/369-schedules-skill-проекта-в-run-е.md#что-делаем)
- Риски и пробелы test-ов: guard читает текст команды; script, который сам зовёт `gh`, он не видит. Новая читающая команда `gh` будет ждать Allow, пока её нет в списке.

## 4. Пишущий gh api

Code: `src/main/agent/product-guard.ts:783-792` · key lines: 785, 789, 791

```ts
function ghApiWrites(args: readonly string[]): boolean {
  const call = ghApiCall(args)
  if (call === null) return true
  const { method, endpoint, fields, input } = call
  if (endpoint === 'graphql' && !input && (method === null || method.toUpperCase() === 'POST')) {
    const queries = fields.filter((field) => field.startsWith('query='))
    return queries.length === 0 || !queries.every((query) => /^query=\s*(query\b|\{)/.test(query) && !/\bmutation\b/.test(query))
  }
  return method === null ? input || fields.length > 0 : !READ_METHODS.has(method.toUpperCase())
}
```

- Что делает: считает записью пишущий метод, тело без метода, непонятные options и GraphQL, где есть что-то кроме чистого query.
- Почему здесь: skill review отправляет review именно через `gh api --method POST`.
- Без него: review из этого skill обошёл бы вопрос.
- Требование: [Готово, когда](../issues/369-schedules-skill-проекта-в-run-е.md#готово-когда)
- Риски и пробелы test-ов: функция общая с Product Session, поэтому и там непонятные options теперь считаются записью.

## 5. Сбой чтения не срывает run

Code: `src/main/schedules/skills.ts:26-39` · key lines: 30, 35, 36

```ts
export async function projectSkills(read: () => Promise<ProfileFolder>): Promise<ProjectSkills> {
  const none = (failed: string | null): ProjectSkills => ({ folder: null, names: [], failed: failed === null ? null : failed.slice(0, SCHEDULE_REASON_MAX) })
  try {
    const { dir, reason, failed } = await read()
    if (dir === null) return none(failed === true ? (reason ?? 'the Profile folder could not be read') : null)
    const folder = privateFolder(dir)
    if (!existsSync(reviewerSkill(folder))) return none(null)
    const skills = join(folder, '.claude', 'skills')
    const names = (await readdir(skills)).filter((name) => SKILL_NAME.test(name) && existsSync(join(skills, name, 'SKILL.md')))
    return { folder, names: names.sort(), failed: null }
  } catch (error) {
    return none(messageOf(error) || 'the Profile folder could not be read')
  }
}
```

- Что делает: читает папку и имена skills. Сбой возвращает причиной, а не исключением; Проект без Profile-а сбоем не считается.
- Почему здесь: одно чтение служит и run-у, и подсказке до Accept.
- Без него: упавший `bin/profile` сорвал бы run или прошёл бы молча.
- Требование: [Готово, когда](../issues/369-schedules-skill-проекта-в-run-е.md#готово-когда)
- Риски и пробелы test-ов: сборка приложения проверена с подменой чтения Profile-а; настоящий `bin/profile` через неё не запускался.

## 6. Codex говорит об этом до Accept

Code: `src/shared/schedules/acceptance.ts:67-73` · key lines: 67, 70, 72

```ts
export function codexSkillsLine({ vendor, prompt }: Pick<ScheduleFields, 'vendor' | 'prompt'>, place: SchedulePlace | null): string | null {
  if (vendor !== 'codex' || place?.ok !== true) return null
  // A name in a path (`skills/human-review/SKILL.md`) is no call.
  const called = new Set(prompt.match(/(?<![\w./-])\/[A-Za-z0-9][\w-]*(?![\w/-])/g))
  const missing = (place.skills ?? []).map((name) => `/${name}`).filter((name) => called.has(name))
  return missing.length === 0 ? null : `A run on Codex does not have ${missing.join(' and ')}: choose Claude Code to use the project's own skills.`
}
```

- Что делает: ищет в prompt-е вызов skill-а Проекта и для Codex возвращает строку о том, что его там нет. Путь к файлу вызовом не считается.
- Почему здесь: ticket называет `src/shared/schedules/acceptance.ts`; функцию берут editor, карточка и ответ Assistant-у.
- Без него: расписание на Codex приняли бы, а skill в run-е не нашёлся бы.
- Требование: [Что делаем](../issues/369-schedules-skill-проекта-в-run-е.md#что-делаем)
- Риски и пробелы test-ов: skills из `.claude/skills` самого репозитория здесь не названы, только частная папка.

## 7. Что сознательно не меняли

Harness guard у Codex прежний: из его run-а `gh pr comment` и `gh api` проходят, а частного skill там нет. Запись через MCP server guard не
видит ни у одного Vendor-а. Текст решения ADR-0102 не тронут, добавлен Amendment.

## 8. Как проверено

- `node scripts/vitest-electron.mjs --repeats 9` на 13 изменённых test-файлах: exit 0.
- Test-ы модулей, которые трогает изменение, и их пользователей, 258 и 107 файлов: exit 0.
- `pnpm typecheck`: exit 0. `pnpm lint`: exit 0. 30 mutant-ов, все красные.
- gate fast не запускался: полный run делает CI. Ручная проверка на Mac Stable остаётся.

## Проверить себя

### 1. Почему папка skills привязана к guard-у, а не к признаку «это расписание»?
Ответ: папка безопасна ровно тогда, когда запись на GitHub ждёт человека. Session без человека и без guard-а её не получит, даже если папку ей передали по ошибке.
Строки: `src/main/vendors/claude/options.ts:1035-1035`

### 2. Run вызывает команду `gh`, которой worfy не знает. Что произойдёт и почему так?
Ответ: она ждёт Allow. В списке только команды, про которые известно, что они читают, поэтому alias или новая команда не проходит молча.
Строки: `src/main/agent/product-guard.ts:439-448`

### 3. Чем Проект без Profile-а отличается от Проекта, чей Profile не прочитался?
Ответ: в обоих случаях run идёт без skills, но причина в History появляется только во втором: в первом сбоя не было.
Строки: `src/main/schedules/skills.ts:26-39`
