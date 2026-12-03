# Code story — worfy-polish 187: diagnosing-bugs молчит на просьбе найти регрессию производительности

Kind: pr · Epic: worfy-polish · Ticket: 187 · PR: - · Language: ru

## 1. Что было не так

Фраза «The tests of this project got ten times slower after the last commit. Find out why.» ни в одном из трёх run-ов не вызвала
`worfy:diagnosing-bugs`, хотя регрессии производительности названы в его description. Жалоба на медленную работу обычно звучит
без слов «diagnose» и «debug».

- Требование: [Что происходит](../issues/187-diagnosing-bugs-молчит-на-регрессии-производительности.md#что-происходит)

## 2. Description называет жалобы на медленную работу

Code: `harness/skills/diagnosing-bugs/SKILL.md:3-3` · key lines: 3

```md
description: Use on "diagnose", "debug this" or something broken/throwing/failing/slow ("got slower", "takes longer since", "find out why"). Diagnosis loop for slowdowns and hard bugs.
```

- Что делает: первым идёт триггер; три формы жалобы стоят в скобках после «slow» и относятся к сломанному или медленному, а не к
  любому вопросу «почему».
- Почему здесь: файл и формы жалобы названы в Ticket-е; порядок «триггер первым» и короткая запись — из worfy-polish 178.
- Без него: модель искала причину сама, без skill-а (что именно она делала, не записано).
- Требование: [Что строить](../issues/187-diagnosing-bugs-молчит-на-регрессии-производительности.md#что-строить)
- Риски и пробелы test-ов: срабатывание меряет только платный eval (раздел 6). Test-ы держат текст и длину, не действие.

## 3. Правка записана в списке отличий от upstream

Code: `harness/skills/THIRD_PARTY.md:69-71` · key lines: 69, 70, 71

```md
- `diagnosing-bugs` has another `description`, short and trigger first: it names the complaints about slow
  work ("got slower", "takes longer since", "find out why"), because with the 1.3.1 text the model did not
  call the skill on a request to find a performance regression. The text below the frontmatter is upstream's.
```

- Что делает: называет правку и её причину; строка 77 той же таблицы называет файл и строку.
- Почему здесь: Ticket требует пункт в разделе «Reference edits».
- Без него: test копии upstream красный — файл отличается от 1.3.1, а в списке его нет.
- Требование: [Что строить](../issues/187-diagnosing-bugs-молчит-на-регрессии-производительности.md#что-строить)
- Риски и пробелы test-ов: test сверяет имя файла в списке, а не слова пункта и не номер строки.

## 4. Что держит новый текст

Code: `test/contract/harness-third-party-skills.test.ts:82-84` · key lines: 84

```ts
const EDITED: Record<string, string> = {
  'code-review/SKILL.md': 'a16bf4a6a3a68fa8457376877fd4ce485023a34cc0e856a4a6d7e488c13c4bee',
  'diagnosing-bugs/SKILL.md': '6bbb3a8be63f3a0d74d1b2d14b00c6d398ea118052e36a354ca46eaaaedfecd5',
```

- Что делает: закрепляет sha256 файла с правкой; другая правка того же файла делает test красным.
- Почему здесь: комментарий над картой велит менять её вместе с `THIRD_PARTY.md`; в «Где в коде» Ticket-а файла нет.
- Без него: test списка правок красный.
- Требование: [Что строить](../issues/187-diagnosing-bugs-молчит-на-регрессии-производительности.md#что-строить)
- Риски и пробелы test-ов: hash говорит «текст изменился», а не «текст стал хуже».

## 5. Что сознательно не меняли

Case-ы срабатывания и их фразы, тело skill-а, предел 6 000 знаков на все description и description других skill-ов.

## 6. Как проверено

`node scripts/vitest-electron.mjs test/contract/harness-third-party-skills.test.ts` — с новым hash-ем до правки skill-а exit 1
(1 failed), после — exit 0. Десять файлов test-ов, которые читают skill-ы Harness, и `harness-evals-self-check` — exit 0; `pnpm lint`,
`pnpm typecheck` — exit 0; 6 мутантов красные. `pnpm eval:harness -- --changed origin/main --dry-run` — exit 0, выбраны 5 case-ов.

Платный повтор на `5cc35b9ed` (exit 1, 1.07 USD): фраза 2 — 3 из 3 (было 0 из 3), обе фразы «не должен» — 3 из 3, фраза 1 — 1 из 3,
score 0.67, ниже порога 0.8. Ещё две серии фразы 1: ветка 2 из 3 и 2 из 3, main 2 из 3 и 2 из 3. Строка матрицы обновлена.

## Проверить себя

1. Почему формы жалобы стоят в скобках после «slow», а не отдельными фразами рядом с «diagnose»?
   - Ответ: так «find out why» относится к сломанному или медленному и не забирает чужие вопросы «почему».
   - Строки: `harness/skills/diagnosing-bugs/SKILL.md:3-3`
2. Что случится, если поправить ещё одно слово этого файла и не тронуть test?
   - Ответ: sha256 разойдётся с закреплённым, и test списка правок станет красным.
   - Строки: `test/contract/harness-third-party-skills.test.ts:82-84`

## 7. Что нашёл review и что осталось

> VERIFIED
>
> Head 8237a6092. Round 1 (9454e55e8): REJECTED for one med in the text of the ticket (the run counts of main for phrase 1 mixed in a series of another branch) and two low. Round 2 (8237a6092, narrow): VERIFIED; the counts agree with worfy-polish 178 (main 6 of 9, all series with the old text 9 of 18, this branch 5 of 9), the Code story names the paid repeat.
>
> What it does: a new `description` of the copied skill `diagnosing-bugs` that names complaints about slow work; the edit is listed in THIRD_PARTY.md with its hash.
>
> Noted: item 2 of the ticket is not met by the letter: the first series of `trigger-diagnosing-bugs-1` was 1 of 3 (0.67, threshold 0.8); two more series are 2 of 3 on both sides, no difference from main seen. Phrase 1 goes to worfy-polish 203 (PR #2563).
> Not verified by the reviewer: the paid runs themselves and the mutants (by the records).
>
> Review depth: low — the ticket's line
> Review tokens: 84k subagent tokens as reported (cumulative)
