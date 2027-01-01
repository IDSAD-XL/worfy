# Code story — worfy-polish 626: skills Matt Pocock обновлены до `main` от 2026-12-28

Kind: pr · Epic: worfy-polish · Ticket: 626 · PR: - · Language: ru

## 1. Что было не так

Двадцать skills в `harness/skills/` — копия чужого репозитория, замороженная на версии 1.3.1 от октября. С тех пор upstream исправил 13 из них: предел в 400 слов терял находки ревью, `code-review` не видел незакоммиченных изменений, карта `wayfinder` считалась готовой с пустыми местами.

- Требование: [Что делаем](../issues/626-обновление-skills-matt-pocock.md#что-делаем)

## 2. `grilling` больше не спрашивает, пока Subagent ищет факты

Code: `harness/skills/grilling/SKILL.md:34-34` · key lines: 34

```md
Finding _facts_ is your job, never the user's. When a frontier question needs a fact from the environment (filesystem, tools, etc.), dispatch a sub-agent with a fresh context window to find it; don't ask the user for anything you could look up yourself. The _decisions_ are the user's: put each to them and wait.
```

- Что делает: говорит, что факты ищет агент, а решения принимает человек. Фразы «не жди Subagent-а, задавай остальные вопросы» больше нет.
- Почему здесь: это upstream-файл, правка пришла с commit-ом `558baad3`; владелец выбрал её 2027-01-01.
- Без него: ответ Subagent-а меняет вопросы, на которые человек уже отвечает.
- Требование: [Что делаем](../issues/626-обновление-skills-matt-pocock.md#что-делаем)
- Риски и пробелы test-ов: раунд вопросов может прийти позже. Поведение модели проверяют только eval-ы.

## 3. Правило удалять старый ADR не взято, и test это держит

Code: `test/contract/harness-third-party-skills.test.ts:346-348` · key lines: 347

```ts
it('domain-modeling does not tell the agent to delete an ADR', () => {
  expect(readFileSync(join(SKILLS, 'domain-modeling', 'ADR-FORMAT.md'), 'utf8')).not.toMatch(/delete (the old|any) ADR/)
})
```

- Что делает: краснеет, если в `ADR-FORMAT.md` появится указание удалить ADR.
- Почему здесь: рядом лежат остальные проверки копии; ticket называет этот файл.
- Без него: следующее обновление upstream принесло бы правило, которое спорит с правилом проекта: принятый ADR не переписывают.
- Требование: [Что делаем](../issues/626-обновление-skills-matt-pocock.md#что-делаем)
- Риски и пробелы test-ов: test ищет слова «delete the old ADR» и «delete any ADR»; другую формулировку поймает только hash файла.

## 4. Implementer знает про mock drift

Code: `harness/agents/implementer.md:124-126` · key lines: 124, 125

```md
   each, not the whole `commands.test`; the runs go into the report's `commands`. A mock returns, throws
   and writes only what the real dependency does: take that from a recorded answer, its types or docs, or
   a contract test, never from a guess. Before the PR, one
```

- Что делает: велит брать поведение mock-а из записанного ответа, типов, документации или contract test-а.
- Почему здесь: ticket называет `harness/agents/implementer.md`: этот агент не вызывает skill `tdd`, где upstream добавил то же правило.
- Без него: test проходит на поведении, которого у настоящей зависимости нет.
- Требование: [Что делаем](../issues/626-обновление-skills-matt-pocock.md#что-делаем)
- Риски и пробелы test-ов: выполнение правила ни один test не проверяет. Парная строка есть в `harness/agents/reviewer.md`.

## 5. Память: утверждение о коде несёт дату или commit

Code: `harness/hooks/rules/orchestrator.md:180-182` · key lines: 180

```md
Date a claim about code or name its commit. Keep the index at one line per entry: past 200 lines or
25,000 characters the rest is dropped. In a session without a human, write no memory: note it in
your report.
```

- Что делает: просит датировать утверждение о коде или назвать commit. Остальной абзац сокращён, чтобы текст остался в пределе 10 000 знаков.
- Почему здесь: это раздел о том, что писать в Claude memory; ticket называет файл.
- Без него: старая запись о коде читается как верная сейчас.
- Требование: [Что делаем](../issues/626-обновление-skills-matt-pocock.md#что-делаем)
- Риски и пробелы test-ов: размер проверяет `rules-hooks.test.sh`, выполнение правила — ничто.

## 6. Что сознательно не меняли

- Новые skills из `in-progress/` upstream не взяты.
- Предел размера `reviewer.md` и `orchestrator.md` не поднят: сокращены соседние фразы.
- Русская страница Feature отстаёт от английской, это разрешает `docs/features/README.md`.

- Требование: [Что делаем](../issues/626-обновление-skills-matt-pocock.md#что-делаем)

## 7. Как проверено

- `node scripts/vitest-electron.mjs test/contract/harness-third-party-skills.test.ts` — exit 0
- `bash harness/bin/tests/agents-text.test.sh`, `bash harness/bin/tests/start-context.test.sh`, `bash harness/hooks/tests/rules-hooks.test.sh` — exit 0
- Eval-ы затронутых правил — в «Итоге» ticket-а.

- Требование: [Готово, когда](../issues/626-обновление-skills-matt-pocock.md#готово-когда)

## Проверить себя

1. Почему правило mock drift написано и в agent-ах, если оно уже есть в skill `tdd`?
   - Ответ: implementer не вызывает `tdd`, и правка в skill-е до него не дошла бы.
   - Строки: `harness/agents/implementer.md:124`
2. Что случится, если следующее обновление возьмёт `ADR-FORMAT.md` из upstream целиком?
   - Ответ: test станет красным: в новом тексте есть указание удалить старый ADR, а в worfy его сохраняют.
   - Строки: `test/contract/harness-third-party-skills.test.ts:347`

## 8. Что нашёл review и что осталось

> VERIFIED: worfy-polish 626, review depth low (one reviewer, lens: text that agents follow)
>
> No high or med findings. The reviewer read the first commit `e667e02fd`; three low remarks are fixed in `1adf4e051`:
> - `harness/README.md` and two test comments still named version 1.3.1.
> - `harness/bin/TICKETS.md` said "append to Decisions-so-far" where the updated `wayfinder` says "under the heading".
> - `code-review`, section Agent review: one diff command for both sub-agents, as the section needs.
>
> Checked against upstream `558baad3`: every difference of the 20 folders is listed in `THIRD_PARTY.md`, no worfy edit is lost, the licence is the same file, the shortened sentences of `reviewer.md` and `orchestrator.md` keep their rules.
>
> The fixes after the review were checked by gate fast (green on `1adf4e051`), the contract test of the copy and 15 repeated eval cases, not by a second review round. The head adds only the ticket's evidence and result.
