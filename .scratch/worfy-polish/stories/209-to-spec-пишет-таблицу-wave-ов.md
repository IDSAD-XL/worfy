# Code story — worfy-polish 209: `/worfy:to-spec` пишет таблицу Wave-ов, которую читает `/worfy:epic-wave`

Kind: pr · Epic: worfy-polish · Ticket: 209 · PR: - · Language: ru

## 1. Что было не так

`/worfy:epic-wave` на «run wave N of epic X» берёт Ticket-ы строки N таблицы плана из раздела Wave-ов spec-а. Шаблон
spec-а `/worfy:to-spec` такого раздела не знал, и в новом Project-е команда Wave не находила, что запускать.

- Требование: [Что происходит](../issues/209-to-spec-пишет-таблицу-wave-ов.md#что-происходит)

## 2. Правило заполнения — шаг 4 процесса

Code: `harness/skills/to-spec/SKILL.md:19-21` · key lines: 21

```md
3. Write the spec using the template below, then publish it to the project issue tracker. It carries no label.

4. Fill the Waves section of the spec: on "run wave N of epic X" `/worfy:epic-wave` takes the tickets of row N of this table. A wave is the set of tickets that run at the same time, one agent each. A row holds the wave number, counted from 1; the ticket numbers as the ticket files spell them, joined by a comma and a space (`05, 06`); and why these tickets go together. Tickets of one wave do not wait for each other: none names another in its `Blocked by:` line, and they share no file of their trail section (the heading `"${CLAUDE_PLUGIN_ROOT}/bin/profile" --field tickets.trail_section` prints). The waves follow the order of dependencies: a ticket's wave comes after the waves of all its blockers. If the tickets are not cut yet, publish the section with the header row only and fill the table after `/worfy:to-tickets` has written them, from their `Blocked by:` lines and trail sections.
```

- Что делает: говорит автору spec-а, что пишется в строку, какие Ticket-ы могут стоять в одной Wave и когда заполнять
  таблицу, если Ticket-ов ещё нет.
- Почему здесь: Ticket называет `harness/skills/to-spec/SKILL.md` и просит правило в тексте skill-а. Отдельный шаг, а не
  текст в шаблоне: шаблон копируется в spec, правило нужно тому, кто его пишет.
- Без него: таблица есть, но Ticket-ы одной Wave могут ждать друг друга или править один файл, и Wave встанет.
- Требование: [Что строить](../issues/209-to-spec-пишет-таблицу-wave-ов.md#что-строить)
- Риски и пробелы test-ов: test ищет фразы правила дословно; что модель по ним правильно разложит Ticket-ы, не
  проверено (eval-а нет).

## 3. Раздел Waves в шаблоне

Code: `harness/skills/to-spec/SKILL.md:73-80` · key lines: 73,77,79

```md
## Waves

The order in which the tickets run, one row per wave (step 4 of the process).

| Wave | Tickets | Why |
| --- | --- | --- |
| 1 | 01, 02 | no blockers; no shared file |
| 2 | 03 | blocked by 01 |
```

- Что делает: каждый spec получает раздел `## Waves` с таблицей в той форме, что читает preflight `epic-wave`.
- Почему здесь: Ticket требует таблицу «Wave | Tickets | Why» в шаблоне. Место перед «Further Notes» — мой выбор,
  назван в «Итоге».
- Без него: «run wave N» в spec-е от `/worfy:to-spec` не находит строку N.
- Требование: [Готово, когда](../issues/209-to-spec-пишет-таблицу-wave-ов.md#готово-когда)
- Риски и пробелы test-ов: `to-spec` — копия skill-а Matt Pocock; правка названа в `harness/skills/THIRD_PARTY.md`, а
  contract test `harness-third-party-skills.test.ts` держит новый sha256 файла.

## 4. Test сверяет форму строки с preflight

Code: `harness/bin/tests/to-spec-waves.test.sh:94-104` · key lines: 95,100

```bash
# The section the preflight names is the template's heading.
name="$(printf '%s\n' "$PRE_FLAT" | grep -oE 'row N of the plan table \(the [a-z]+ section of' | head -n 1 | awk '{ print $8 }')"
[ "$name" = waves ] && printf '%s\n' "$TEMPLATE" | grep -qx '## Waves' \
    && ok "both: the preflight reads the \"$name\" section, the template's heading is ## Waves" \
    || bad "both: the preflight names the [$name] section, the template has no matching ## heading"
# Ticket numbers: the preflight's own example of a ticket list fits the form of the template's rows.
example="$(printf '%s\n' "$PRE_FLAT" | grep -oE 'epic-wave tickets [0-9, ]+ of epic' | head -n 1 | sed -e 's/^epic-wave tickets //' -e 's/ of epic$//')"
[ -n "$example" ] && [[ "$example" =~ $LIST ]] && ok "both: the preflight's ticket list [$example] has the form of a template row" \
    || bad "both: the preflight's ticket list [$example] does not have the form ${LIST} of a template row"
in_pre 'joined by a comma and a space' && in_spec 'joined by a comma and a space' \
    && ok "both: ticket numbers are joined by a comma and a space" || bad "both: the texts do not both join ticket numbers by a comma and a space"
```

- Что делает: берёт из preflight имя раздела и пример списка Ticket-ов и проверяет, что шаблон с ними совпадает.
- Почему здесь: Ticket называет новый `harness/bin/tests/to-spec-waves.test.sh` и требует, чтобы test сверял оба
  текста.
- Без него: preflight может переименовать раздел или сменить форму списка, а шаблон останется старым, и все test-ы
  зелёные.
- Требование: [Готово, когда](../issues/209-to-spec-пишет-таблицу-wave-ов.md#готово-когда)
- Риски и пробелы test-ов: preflight читается из `step-1-preflight.md` напрямую. Если фраза переедет в другой файл
  skill-а, test красный и называет фразу — правка нужна в test-е.

## 5. Как проверено

- `bash harness/bin/tests/to-spec-waves.test.sh` до правки skill-а — exit 1 (13 проверок), после — exit 0 (26).
- Шесть mutant-ов красные: строка `01,02`, без правила общих файлов, заголовок `## Wave plan`, колонка `Issues`,
  Wave-ы не по порядку, preflight с «the stages section».
- `agents-text`, `plugin-neutral`, `start-context`, `skill-positional-tokens`, `skills-allowed`, `skill-blocks` — exit 0.
- `node scripts/vitest-electron.mjs` на пяти contract-файлах (third-party skills, plugin, migrate, ci-workflow,
  windows-tests-workflow) — exit 0. `pnpm typecheck`, `pnpm lint` — exit 0.

## Проверить себя

1. Почему test берёт имя раздела из текста preflight, а не просто ищет `## Waves` в шаблоне?
   - Ответ: так переименование раздела на стороне `epic-wave` делает test красным; иначе шаблон и читатель
     разошлись бы при зелёном test-е.
   - Строки: `harness/bin/tests/to-spec-waves.test.sh:95`
2. Что делает автор spec-а, если Ticket-ов ещё нет?
   - Ответ: публикует раздел только со строкой заголовка и заполняет таблицу после `/worfy:to-tickets`, по их
     `Blocked by:` и trail-ам.
   - Строки: `harness/skills/to-spec/SKILL.md:21`
