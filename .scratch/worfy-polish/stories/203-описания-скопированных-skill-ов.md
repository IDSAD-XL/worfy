# Code story — worfy-polish 203: Описания скопированных skill-ов: короче и с триггером первым

Kind: pr · Epic: worfy-polish · Ticket: 203 · PR: - · Language: ru

## 1. Что было не так

Скопированные skill-ы промахивались на своей фразе: `writing-for-agents` (фраза 1 — 0 из 3), `domain-modeling` (2 из 3) и
`diagnosing-bugs` (фраза 1 — 5 из 9 после worfy-polish 187). Четыре — `code-review`, `codebase-design`, `research`, `to-tickets` — длиннее
200 знаков. Сумма description всех 35 skill-ов была 5 995 при пределе test-а 6 000. После платного eval раунда 1 `code-review` и
`writing-for-agents` вернулись к тексту main: правлены пять, сумма — 5 798.

- Требование: [Что происходит](../issues/203-описания-скопированных-skill-ов.md#что-происходит)

## 2. Триггер первым, потом одна фраза о деле

Code: `harness/skills/diagnosing-bugs/SKILL.md:3-3` · key lines: 3

```md
description: Use on "diagnose", "debug this", a wrong result or something broken/throwing/failing/slow ("got slower", "takes longer since", "find out why"). Diagnosis loop for any bug or slowdown.
```

- Что делает: первым — когда звать skill; «a wrong result» покрывает фразу 1 («returns "23" instead of 5»), а «hard» у «bugs» убрано:
  ошибка из фразы простая. Формы жалобы из 187 на месте. Ещё четыре файла правлены так же, только строка 3; тексты — в «Итог».
- Почему здесь: файлы и правило «триггер первым, потом одна фраза» названы в Ticket-е; почему модель молчала на фразе 1, не записано.
- Без него: фраза 1 оставалась бы у порога, а четыре длинных description занимали бы место в общем пределе списка skill-ов.
- Требование: [Что строить](../issues/203-описания-скопированных-skill-ов.md#что-строить)
- Риски и пробелы test-ов: срабатывание меряет только платный eval Orchestrator-а; test-ы держат текст и сумму, не выбор модели.

## 3. Правка записана в списке отличий от upstream

Code: `harness/skills/THIRD_PARTY.md:72-78` · key lines: 72, 75, 77

```md
- `codebase-design`, `diagnosing-bugs`, `domain-modeling`, `research` and `to-tickets` have a `description`
  that is trigger first: what the user asks or when the skill is needed comes first, then one sentence of what
  the skill does. `codebase-design`, `research` and `to-tickets` were longer than 200 characters;
  `domain-modeling` and `diagnosing-bugs` missed a phrase of their own in the trigger cases on main `efc8c8ec5`.
  The descriptions of all skills share the limit of the skill list of Claude Code and Codex. Only line 3 of each
  `SKILL.md` changed. `code-review` and `writing-for-agents` keep their text: with a trigger-first one their eval
  cases failed (`skill-code-review`, `trigger-writing-for-agents-1`).
```

- Что делает: называет пять правок и причину выбора каждой, и два skill-а, которые остались с прежним текстом; таблица того же
  раздела получила строки `| 3 | the description |`.
- Почему здесь: Ticket требует пункт в «Reference edits»; раздел «Source» и файл лицензии не тронуты.
- Без него: test копии красный — файл отличается от 1.3.1, а в таблице его нет.
- Требование: [Что строить](../issues/203-описания-скопированных-skill-ов.md#что-строить)
- Риски и пробелы test-ов: test сверяет пути в таблице, а не слова пункта.

## 4. Hash-и закрепляют новый текст

Code: `test/contract/harness-third-party-skills.test.ts:82-86` · key lines: 84, 85

```ts
const EDITED: Record<string, string> = {
  'code-review/SKILL.md': 'a16bf4a6a3a68fa8457376877fd4ce485023a34cc0e856a4a6d7e488c13c4bee',
  'codebase-design/SKILL.md': '05afb7358120cc2100ef0b27c81e3575a952ab4202c7fe64b6767235dc77a517',
  'diagnosing-bugs/SKILL.md': 'dc84b745e8c56853e541b880dcca5177cb2e194d9fdd807ad6dddcaf69238376',
  'domain-modeling/SKILL.md': 'e72c3781764c34f7459f20ed87bb9bf3ab4abf4bbf63662964d1e7864712dd87',
```

- Что делает: sha256 пяти файлов с правкой; `codebase-design`, `research` — новые ключи. У `code-review` hash прежний, как на main.
- Почему здесь: файл назван в «Где в коде»; комментарий над картой велит менять её вместе с `THIRD_PARTY.md`.
- Без него: test списка правок красный по hash-у.
- Требование: [Что строить](../issues/203-описания-скопированных-skill-ов.md#что-строить)
- Риски и пробелы test-ов: hash говорит «текст изменился», а не «текст лучше».

## 5. Сообщение о пределе больше не запрещает править копию

Code: `test/contract/harness-plugin.test.ts:170-170` · key lines: 170

```ts
    return `${total} characters of description, at most ${LIMIT}: shorten another description (a copied one only with an entry in THIRD_PARTY.md and a new hash in harness-third-party-skills.test.ts). The limit is the 8 000 characters of the hosts' skill list minus room for the skills of other plugins. Longest first:\n${longest.join('\n')}\n`
```

- Что делает: при превышении 6 000 знаков говорит, как править скопированный skill, вместо прежнего «a copied one stays as it is».
- Почему здесь: решение владельца 2026-12-03 (Q8) разрешило сокращать и копию; прежний текст стал неверен.
- Без него: следующий, кто упрётся в предел, не тронул бы копию по устаревшему совету.
- Требование: [Что происходит](../issues/203-описания-скопированных-skill-ов.md#что-происходит)
- Риски и пробелы test-ов: ожидание test-а на это сообщение (строка 207) поправлено вместе с ним.

## 6. Что сознательно не меняли

Тела skill-ов, `agents/openai.yaml`, case-ы и их фразы, `wayfinder` (197 знаков), предел 6 000 и description своих skill-ов.
`code-review` и `writing-for-agents` — текст main байт в байт: в раунде 1 их новый текст провалил `skill-code-review` (нет двух
sub-agent-ов) и `trigger-writing-for-agents-1` (0 из 3).

## 7. Как проверено

Сначала красный: строки таблицы `THIRD_PARTY.md` до правки `SKILL.md` — `node scripts/vitest-electron.mjs
test/contract/harness-third-party-skills.test.ts` exit 1. После: 33 файла `test/contract/harness-*.test.ts` и семь test-ов документов
и Codex — exit 0 (`harness-plugin` после правки ожидания сообщения); `plugin-neutral`, `start-context`, `agents-text` — exit 0; `pnpm lint`,
`pnpm typecheck` — exit 0; 2 мутанта красные. `pnpm eval:harness -- --changed origin/main --dry-run` — exit 0, 31 case. Платный run
Orchestrator-а на head раунда 1: 29 из 31 прошли, два провала — причина возврата двух description. После возврата те же test-ы,
shell test-ы, `pnpm typecheck`, `pnpm lint` — exit 0. Две дополнительные серии `trigger-diagnosing-bugs-1` (Orchestrator): 3 из 3 и 2 из 3 — вместе с
первой 8 из 9, новый текст `diagnosing-bugs` остаётся.

## Проверить себя

1. Почему из description `diagnosing-bugs` ушло слово «hard»?
   - Ответ: фраза 1 — простая ошибка («"23" instead of 5»), а «hard bugs» подсказывало модели, что skill не для неё.
   - Строки: `harness/skills/diagnosing-bugs/SKILL.md:3-3`
2. Что станет красным, если поправить description скопированного skill-а без строки в таблице `THIRD_PARTY.md`?
   - Ответ: test «keeps every file byte for byte, except the reference edits THIRD_PARTY.md lists» — файл не совпал с 1.3.1.
   - Строки: `harness/skills/THIRD_PARTY.md:72-76`

## 8. Что нашёл review и что осталось

> VERIFIED (round 2; head 21d0af7ebfd8fa2efc86d0cf3ef79443a0770279)
>
> PR #2584, worfy-polish/203: trigger-first descriptions of five copied skills (codebase-design, research, to-tickets shorter; domain-modeling, diagnosing-bugs reworded). Depth low, one reviewer (documentation and the descriptions).
>
> Paid eval (Orchestrator, --billing credits): `pnpm eval:harness -- --changed origin/main` on dfb3c97c0, 31 cases, 6.88 USD: 29 passed; trigger-writing-for-agents-1 0/3 and skill-code-review (two-sub-agents 0/3) failed, so code-review and writing-for-agents returned to main's text byte for byte. Two extra series of trigger-diagnosing-bugs-1 on 9583f2590: 3/3 and 2/3; with the first, 8 of 9 runs (0.94 ≥ 0.8): the new text stays.
> Round 1 (dfb3c97c0): REJECTED on a false sentence in docs/features/skills-agents-and-hooks.md (all seven "shorter"). Round 2: closed; THIRD_PARTY.md rows and hashes match the five edited files; numbers agree in «Итог», the Code story and the trigger matrix.
>
> Act on: none
> Consider: none
> Noted (low, no ticket):
> - the PR description and one Evidence line say "about 3.4 USD"; the log sums to 6.88 USD («Итог» says which is right)
> - harness/skills/THIRD_PARTY.md:116: the blank line after the table is gone, so the next paragraph renders as a table row
> - test/contract/harness-third-party-skills.test.ts:97: the closing `}` of EDITED shares a line
> - writing-for-agents misses its phrase 1 with both texts (0/3): a question for the owner in «Итог»
> Dismissed: none
>
> Review depth: low — the ticket
> Review tokens: 165k subagent tokens as reported (cumulative)

Code: `harness/skills/THIRD_PARTY.md:116-116` · key lines: 116

```md
`test/contract/harness-third-party-skills.test.ts` pins the sha256 of every 1.3.1 file: a file not
```

Code: `test/contract/harness-third-party-skills.test.ts:97-97` · key lines: 97

```ts
  'wayfinder/SKILL.md': 'e0bc29e391256cb08b00d8c754ff826daf6f40e9a553d5351234083c8c1f3801',}
```
