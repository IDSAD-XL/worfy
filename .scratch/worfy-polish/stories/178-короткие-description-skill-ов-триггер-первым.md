# Code story — worfy-polish 178: Короткие `description` skill-ов Harness, триггер первым: список skill-ов в пределе 8 000 знаков

Kind: pr · Epic: worfy-polish · Ticket: 178 · PR: - · Language: ru

## 1. Что было не так

У 35 skill-ов Harness было 9 684 знака description, а список skill-ов вмещает 8 000, когда окно модели неизвестно. Claude Code
укорачивал description, Codex ещё и убирал их, потом выбрасывал skill-ы. У семи своих skill-ов в description стояли плейсхолдеры
`<…>`, которые читаются как XML-теги.

- Требование: [Что происходит](../issues/178-короткие-description-skill-ов-триггер-первым.md#что-происходит)

## 2. Предел и скобки держит test

Code: `test/contract/harness-plugin.test.ts:137-159` · key lines: 137, 139, 142, 144, 148, 154, 158

```ts
  const section = /^## Copied skills\r?\n([\s\S]*?)^## /m.exec(readFileSync(join(SKILLS, 'THIRD_PARTY.md'), 'utf8'))?.[1] ?? ''
  const named = new Set([...section.matchAll(/`([a-z-]+)`/g)].map((match) => match[1] ?? ''))
  const own = skills.filter((name) => !named.has(name))
  // The value without its quotes; a value folded over indented lines counts whole.
  const description = (name: string): string => {
    const front = /^---\r?\n([\s\S]*?)\r?\n---\r?(?:\n|$)/.exec(readFileSync(join(SKILLS, name, 'SKILL.md'), 'utf8'))?.[1] ?? ''
    const value = (/^description:[ \t]*(.*(?:\r?\n[ \t]+.*)*)/m.exec(front)?.[1] ?? '').trim()
    return /^(["'])([\s\S]*)\1$/.exec(value)?.[2] ?? value
  }

  it('reads the skills: 20 copied, a description in each', () => {
    expect(skills.length - own.length).toBe(20)
    expect(own.length).toBeGreaterThan(10)
    expect(skills.filter((name) => description(name) === '')).toEqual([])
  })

  it('has at most 6 000 characters of description in all skills together', () => {
    expect(skills.reduce((sum, name) => sum + description(name).length, 0)).toBeLessThanOrEqual(6000)
  })

  it('has no angle bracket in the description of a skill of its own', () => {
    expect(own.filter((name) => /[<>]/.test(description(name)))).toEqual([])
  })
```

- Что делает: берёт description каждого `SKILL.md` из frontmatter, складывает длины и ищет `<` и `>` у своих skill-ов. Какие
  skill-ы скопированы, читает из раздела `THIRD_PARTY.md`.
- Почему здесь: Ticket называет этот файл; библиотеки YAML в зависимостях нет, как и у соседнего test-а 176.
- Без него: следующий длинный description снова вывел бы список за предел, и заметил бы это только ручной `harness-check`.
- Требование: [Что строить](../issues/178-короткие-description-skill-ов-триггер-первым.md#что-строить)
- Риски и пробелы test-ов: сумма уже 5 993, запас 7 знаков. Что description начинается с триггера, test не проверяет.

## 3. Description: сначала триггер

Code: `harness/skills/ship-ticket/SKILL.md:3-3` · key lines: 3

```md
description: 'Use when shipping, starting or resuming a ticket, running a wave of them, or reviewing a PR another session or person wrote ("review #237 — low"). Carries one ticket from claim to the finish its profile declares.'
```

- Что делает: первым называет, когда skill нужен, потом одной фразой — что он делает. Так же написаны остальные 14 своих.
- Почему здесь: файл и форма description названы в Ticket-е. Одинарные кавычки — потому что « #» в YAML без кавычек начинает
  комментарий: прежний description в списке обрывался на «("review».
- Без него: список длиннее предела, а фраза «review #237 — low» до модели не доходит.
- Требование: [Что строить](../issues/178-короткие-description-skill-ов-триггер-первым.md#что-строить)
- Риски и пробелы test-ов: срабатывание по новым description не измерено, платного run-а eval не было. Что значение не обрывается на
  « #», test не проверяет.

## 4. Что сознательно не меняли

Тело всех `SKILL.md`, `argument-hint` у `owner-check` (в нём остались `<…>`) и 20 скопированных skill-ов: сокращать ли их, решает
владелец.

## 5. Как проверено

`node scripts/vitest-electron.mjs test/contract/harness-plugin.test.ts` — до правки exit 1 (2 failed), после exit 0; 14 файлов test-ов
и 15 shell test-ов, которые читают `SKILL.md`, — exit 0; `harness-check` по 35 skill-ам — без `CC-LIST-BUDGET` и `CX-LIST-BUDGET`, на
`origin/main` обе причины у всех 35; `pnpm eval:harness -- --changed origin/main --dry-run`, `pnpm typecheck`, `pnpm lint` — exit 0;
8 мутантов красные.

## Проверить себя

1. Почему предел — сумма 6 000 по всем skill-ам, а не длина одного description?
   - Ответ: предел у хостов общий на весь список, 8 000 знаков; запас нужен skill-ам других plugin-ов той же сессии.
   - Строки: `test/contract/harness-plugin.test.ts:153-155`
2. Что случится, если скопированный skill пропадёт из `THIRD_PARTY.md`?
   - Ответ: test посчитает его своим и упадёт на числе 20, а не пропустит молча.
   - Строки: `test/contract/harness-plugin.test.ts:137-139`, `test/contract/harness-plugin.test.ts:147-149`
