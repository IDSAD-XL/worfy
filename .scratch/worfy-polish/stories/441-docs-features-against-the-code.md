# Code story — worfy-polish 441: Страницы docs/features говорят то же, что код

Kind: pr · Epic: worfy-polish · Ticket: 441 · PR: - · Language: ru

## 1. Что было не так

Проверка страниц `docs/features` против кода нашла в них неверные фразы. Два места неверны в самом окне. Описание Reset layout не называло Schedules, хотя кнопка возвращает и её. В списке MCP server-ов Integration, включённая после старта Session, стояла под чужой причиной: «Allowed in this Project, but Claude Code did not start them in this Session.»

- Требование: [Что происходит и что делаем](../issues/441-docs-features-against-the-code.md#что-происходит-и-что-делаем)

## 2. Когда группа «не запустились» смешанная

Code: `src/renderer/session/McpChip.tsx:568-570` · key lines: 568, 570

```tsx
  const joined = notStarted.filter((row) => row.source === 'integration').length
  /** Servers of the Project's list beside Integrations turned on later: each row of the group gives its own reason. */
  const mixed = joined > 0 && joined < notStarted.length
```

- Что делает: группа смешанная, когда в ней есть и Integration, и сервер списка. Тогда заголовок — «Not started in this Session.», без причины.
- Почему здесь: файл назван в ticket-е. Раньше заголовок спрашивал только, все ли строки — Integration-ы, и на смешанную группу отвечал причиной серверов.
- Без него: одна причина на всю группу неверна для части её строк.
- Требование: [Что происходит и что делаем](../issues/441-docs-features-against-the-code.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: вид группы в настоящем окне не снят, проверено в jsdom.

## 3. Причина под каждой строкой

Code: `src/renderer/session/McpChip.tsx:264-268` · key lines: 264

```tsx
      {row.error === null || (reasonInHeading && !ownReason(row)) ? null : (
        <p className="w-mcp__error" data-testid="mcp-row-error">
          {errorText(row, row.error)}
        </p>
      )}
```

- Что делает: строка молчит о причине, только если её уже сказал заголовок. В смешанной группе `reasonInHeading` равен `false`, и каждая строка показывает свою.
- Почему здесь: раньше условие смотрело на `grouped`, то есть «строка стоит в группе». `grouped` остался для другого: у строки группы нет кнопок, Restart Session один и стоит в заголовке.
- Без него: заголовок без причины, и под строками её тоже нет.
- Требование: [Что происходит и что делаем](../issues/441-docs-features-against-the-code.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: группы из одних серверов и из одних Integration-ов держат прежние test-ы.

## 4. Reset layout называет Schedules

Code: `src/renderer/settings/GeneralSection.tsx:245-245` · key lines: 245

```tsx
          'Puts Canvas and Session back in the header, Pull requests and Acceptance on the sidebar, Pipeline, Runs and Schedules in the footer.'
```

- Что делает: описание перечисляет все кнопки, которые возвращает Reset layout.
- Почему здесь: файл назван в ticket-е.
- Без него: человек не узнаёт, что Schedules тоже вернётся в footer.
- Требование: [Что происходит и что делаем](../issues/441-docs-features-against-the-code.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: текст остаётся строкой, но test собирает ожидаемую фразу из `DEFAULT_VIEW_BUTTONS`.

## 5. Правила Harness знают и об Update, который не встал

Code: `harness/hooks/rules/orchestrator.md:165-166` · key lines: 166

```md
restarts once nothing works. Its message `worfy updated to <version>; continue <epic>`
(or `was not updated`) resumes by "How to resume a wave" of that skill and takes the next Wave.
```

- Что делает: после неудачного Update worfy пишет «worfy was not updated to <version>; continue <epic>», и Orchestrator продолжает Epic так же.
- Почему здесь: раздел правил называл только сообщение об удаче.
- Без него: Orchestrator получает сообщение, о котором правила молчат.
- Требование: [Что происходит и что делаем](../issues/441-docs-features-against-the-code.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: текст этих правил ограничен 10 000 знаков, сейчас в нём 9 998 при длинном пути plugin-а. Следующей фразе здесь места нет.

## 6. Что сознательно не меняли

- Верные фразы страниц не переписаны, новых страниц нет. Русские страницы догоняет отдельный ticket: здесь исправлена только та же фраза, где она есть.
- Абзац о «continue» после Update, вопрос Canvas при перезапуске, `masking.md` и конец run-а в `schedules.md` принадлежат другим ticket-ам.

## 7. Как проверено

- Два новых test-а без исправления красные, с ним зелёные, и с `--repeats 9`: exit 0. 6 mutant-ов красные.
- `check-feature-docs`, `check-cyrillic`, `check-personal`, eslint изменённых файлов, typecheck: exit 0. Ссылки с якорем проверены разовым script-ом: 493, ни одной в никуда.
- `rules-hooks.test.sh`, `agents-text.test.sh`, `plugin-neutral.test.sh`: exit 0.

## Проверить себя

### 1. Почему заголовок смешанной группы не называет причину?
Ответ: одной верной причины нет. Сервер списка Claude Code не запустил, а Integration включили уже после старта Session. Причину говорит каждая строка.
Строки: `src/renderer/session/McpChip.tsx:568-570`

### 2. Что увидит человек, если в группе одни Integration-ы?
Ответ: то же, что раньше: причина в заголовке, под строками её нет.
Строки: `src/renderer/session/McpChip.tsx:264-268`
