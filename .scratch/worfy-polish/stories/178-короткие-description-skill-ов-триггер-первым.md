# Code story — worfy-polish 178: Короткие `description` skill-ов Harness, триггер первым: список skill-ов в пределе 8 000 знаков

Kind: pr · Epic: worfy-polish · Ticket: 178 · PR: - · Language: ru

## 1. Что было не так

У 35 skill-ов Harness было 9 684 знака description, а список skill-ов вмещает 8 000, когда окно модели неизвестно. Claude Code
укорачивал description, Codex ещё и убирал их, потом выбрасывал skill-ы. У семи своих skill-ов в description стояли плейсхолдеры
`<…>`, которые читаются как XML-теги.

- Требование: [Что происходит](../issues/178-короткие-description-skill-ов-триггер-первым.md#что-происходит)

## 2. Description: сначала триггер

Code: `harness/skills/ship-ticket/SKILL.md:3-3` · key lines: 3

```md
description: 'Use to ship a project ticket, start or resume work on it, run a wave of them, or when reviewing a PR another session or person wrote ("review #237 — low"). Carries the work from claim to the finish its profile declares.'
```

- Что делает: первым называет, когда skill нужен, потом одной фразой — что он делает. Так же написаны остальные 14 своих.
- Почему здесь: файл и форма description названы в Ticket-е. Одинарные кавычки — потому что « #» в YAML без кавычек начинает
  комментарий: прежний description в списке обрывался на «("review».
- Без него: список длиннее предела, а фраза «review #237 — low» до модели не доходит.
- Требование: [Что строить](../issues/178-короткие-description-skill-ов-триггер-первым.md#что-строить)
- Риски и пробелы test-ов: слова description выбирают срабатывание, а меряет его только платный eval; матрица шла по текстам до
  раунда 2, повтор — по текстам раунда 2.

## 3. Как test читает description

Code: `test/contract/harness-plugin.test.ts:146-162` · key lines: 152, 155, 156, 158, 159, 160

```ts
  const readDescription = (front: string): { value: string; problem: string | null } => {
    const lines = front.split(/\r?\n/)
    const at = lines.findIndex((line) => /^description:/.test(line))
    if (at < 0) return { value: '', problem: 'no description' }
    const raw = (lines[at] ?? '').slice('description:'.length).trim()
    const after = lines[at + 1]
    const quoted = /^"((?:[^"\\]|\\(?:["\\/ abefnrtv0NLP_]|x[\dA-Fa-f]{2}|u[\dA-Fa-f]{4}|U[\dA-Fa-f]{8}))*)"$/.exec(raw) ?? /^'((?:[^']|'')*)'$/.exec(raw)
    const value = quoted?.[1] ?? raw
    if (value === '') return { value, problem: 'the description is empty' }
    if (/^[>|]/.test(raw)) return { value, problem: 'a block scalar: write the description on one line' }
    if (after !== undefined && !/^[A-Za-z][\w-]*:/.test(after)) return { value, problem: 'the line after the description is not the next field: write the description on one line' }
    if (quoted) return { value, problem: null }
    if (/^["']/.test(raw)) return { value, problem: 'the quote does not close at the end of the line, or a backslash is no YAML escape' }
    if (/\s#/.test(raw)) return { value, problem: 'YAML ends an unquoted value at " #": quote the description' }
    if (/:(?:\s|$)/.test(raw)) return { value, problem: 'YAML takes ": " in an unquoted value for a field: quote the description' }
    return { value, problem: null }
  }
```

- Что делает: читает одну строку `description:` и отвергает формы, в которых хост увидел бы другой текст: блок, продолжение,
  незакрытую кавычку, escape не из YAML, « #» и «: » без кавычек.
- Почему здесь: Ticket называет этот файл; библиотеки YAML в зависимостях нет, как и у соседнего test-а 176.
- Без него: пустая строка внутри значения прятала хвост от счёта, а снятые кавычки молча обрезали бы description.
- Требование: [Что строить](../issues/178-короткие-description-skill-ов-триггер-первым.md#что-строить)
- Риски и пробелы test-ов: это не разбор YAML. Удвоенный апостроф и escape считаются двумя знаками, сумма чуть больше настоящей.

## 4. Что держит предел

Code: `test/contract/harness-plugin.test.ts:212-230` · key lines: 213, 216, 221, 225, 229

```ts
  it('has 20 copied skills and a one-line description in each skill', () => {
    expect(skills.length - own.length).toBe(20)
    expect(own.length).toBeGreaterThan(10)
    const problems = skills.flatMap((name) => readDescription(frontMatter(name)).problem?.replace(/^/, `${name}: `) ?? [])
    expect(problems).toEqual([])
  })

  it('has at most 6 000 characters of description in all skills together', () => {
    const lengths = skills.map((name): [string, number] => [name, description(name).length])
    expect(lengths.reduce((sum, [, length]) => sum + length, 0), overLimit(lengths)).toBeLessThanOrEqual(LIMIT)
  })

  it('has no angle bracket in the description of a skill of its own', () => {
    expect(readable.filter((name) => /[<>]/.test(description(name)))).toEqual([])
  })

  it('begins the description of a skill of its own with the trigger: "Use …"', () => {
    expect(readable.filter((name) => !/^Use /.test(description(name)))).toEqual([])
  })
```

- Что делает: складывает длины всех 35 skill-ов; у своих не даёт `<` и `>` и требует начала `Use `. При превышении сообщение
  печатает длины и говорит, что сократить.
- Почему здесь: Ticket называет этот файл и обе проверки; начало `Use ` и сообщение добавлены по review.
- Без него: следующий длинный description снова вывел бы список за предел, и заметил бы это только ручной `harness-check`.
- Требование: [Что строить](../issues/178-короткие-description-skill-ов-триггер-первым.md#что-строить)
- Риски и пробелы test-ов: сумма 5 980, запас 20 знаков. `Use ` не доказывает, что дальше стоит настоящий триггер.

## 5. Что сознательно не меняли

Тело всех `SKILL.md`, `argument-hint` у `owner-check` (в нём остались `<…>`) и 20 скопированных skill-ов: сокращать ли их, решает
владелец.

## 6. Как проверено

`node scripts/vitest-electron.mjs test/contract/harness-plugin.test.ts` — до правки exit 1 (2 failed), теперь exit 0, 42 passed;
остальные test-ы и 15 shell test-ов, которые читают `SKILL.md`, — exit 0; `harness-check` по 35 skill-ам — без `CC-LIST-BUDGET` и
`CX-LIST-BUDGET`, на `origin/main` обе причины у всех 35; `pnpm eval:harness -- --changed origin/main --dry-run`, `pnpm typecheck`,
`pnpm lint` — exit 0; 8 мутантов первого раунда и 18 второго и третьего красные. Матрица срабатывания, прогнанная Orchestrator-ом по текстам до
раунда 2: 61 из 66.

## Проверить себя

1. Почему предел — сумма 6 000 по всем skill-ам, а не длина одного description?
   - Ответ: предел у хостов общий на весь список, 8 000 знаков; запас нужен skill-ам других plugin-ов той же сессии.
   - Строки: `test/contract/harness-plugin.test.ts:219-222`
2. Что случится, если у `ship-ticket` снять одинарные кавычки?
   - Ответ: YAML обрежет значение на « #»; test увидит « #» в значении без кавычек и назовёт `ship-ticket`.
   - Строки: `test/contract/harness-plugin.test.ts:159-159`, `test/contract/harness-plugin.test.ts:215-216`
3. Что случится, если скопированный skill пропадёт из `THIRD_PARTY.md`?
   - Ответ: test посчитает его своим и упадёт на числе 20, а не пропустит молча.
   - Строки: `test/contract/harness-plugin.test.ts:138-140`, `test/contract/harness-plugin.test.ts:213-213`

## 7. Что нашёл review и что осталось

> VERIFIED
>
> Head ddd298095. Round 1 (9e9a7f936): correctness VERIFIED with lows; tests REJECTED for three med (a description of several lines read otherwise than by YAML; the fixed cut on ` #` held by no test; a red sum that does not say what to do). Round 2 (306eb3ce9): tests VERIFIED; correctness REJECTED for one med (orchestrator-rules was offered to main Sessions that get no orchestrator rules). Round 3 (ddd298095, narrow): VERIFIED.
>
> Paid trigger matrix (worfy-harness-eval 14), credits, 23.5 USD by API prices in all: 66 cases on 9e9a7f936 — 61 pass; the five below 0.8 were repeated on main: diagnosing-bugs-2, orchestrator-rules-1 and writing-for-agents-1 are as on main; diagnosing-bugs-1 (0 of 3 against 2 of 3) and domain-modeling-1 (1 against 2) are lower, the texts of both skills are unchanged. Repeat on 306eb3ce9 (the skills with a changed text and two controls): every own skill passes, every "not" case 3 of 3, diagnosing-bugs-1 1 of 3 (worfy-polish 187), domain-modeling-1 2 of 3. orchestrator-rules-* repeated on ddd298095: 3 cases, 9 of 9 runs pass.
> Noted (low, no ticket): `\` + TAB in double quotes is refused by the test and read by YAML; the sum leaves 20 characters.
> Not verified: the parsers of Claude Code and Codex themselves; a real Session with the plugin after the Stable update.
>
> Review depth: medium — the ticket's line
> Review tokens: 268k subagent tokens as reported (cumulative)
