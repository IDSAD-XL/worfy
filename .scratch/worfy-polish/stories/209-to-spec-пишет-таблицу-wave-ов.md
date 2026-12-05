# Code story — worfy-polish 209: `/worfy:to-spec` пишет таблицу Wave-ов, которую читает `/worfy:epic-wave`

Kind: pr · Epic: worfy-polish · Ticket: 209 · PR: - · Language: ru

## 1. Что было не так

`/worfy:epic-wave` на «run wave N of epic X» берёт Ticket-ы строки N таблицы плана из раздела Wave-ов spec-а. Шаблон
spec-а `/worfy:to-spec` такого раздела не знал, и в новом Project-е команда Wave не находила, что запускать.

- Требование: [Что происходит](../issues/209-to-spec-пишет-таблицу-wave-ов.md#что-происходит)

## 2. Правило заполнения — шаг 4 процесса

Code: `harness/skills/to-spec/SKILL.md:19-21` · key lines: 19,21

```md
3. Write the spec using the template below and fill its Waves section (step 4), then publish it to the project issue tracker. It carries no label.

4. Fill the Waves section of the spec: on "run wave N of epic X" `/worfy:epic-wave` takes the tickets of row N of this table. A wave is the set of tickets that run at the same time, one agent each. A row holds the wave number, counted from 1; the ticket numbers as the ticket files spell them, joined by a comma and a space (`05, 06`); and why these tickets go together. Tickets of one wave do not wait for each other: none names another in its `Blocked by:` line, and they share no file of their trail section (the heading `"${CLAUDE_PLUGIN_ROOT}/bin/profile" --field tickets.trail_section` prints). The waves follow the order of dependencies: a ticket's wave comes after the waves of all its blockers. If the tickets are not cut yet, publish the section with the header and separator rows only: `/worfy:to-tickets` fills the table once it has written them, from their `Blocked by:` lines; for "run wave N" the preflight runs tickets that share files one after the other.
```

- Что делает: говорит автору spec-а, что пишется в строку, какие Ticket-ы могут стоять в одной Wave, что spec
  публикуется после этого шага и кто заполняет таблицу, если Ticket-ов ещё нет.
- Почему здесь: Ticket называет `harness/skills/to-spec/SKILL.md` и просит правило в тексте skill-а. Отдельный шаг, а не
  текст в шаблоне: шаблон копируется в spec, правило нужно тому, кто его пишет.
- Без него: таблица есть, но Ticket-ы одной Wave могут ждать друг друга, и Wave встанет.
- Требование: [Что строить](../issues/209-to-spec-пишет-таблицу-wave-ов.md#что-строить)
- Риски и пробелы test-ов: test ищет фразы правила дословно; что модель по ним правильно разложит Ticket-ы, не
  проверено (eval-а нет).

## 3. Раздел Waves в шаблоне

Code: `harness/skills/to-spec/SKILL.md:73-80` · key lines: 73,75,77,79

```md
## Waves

The order in which the tickets run, one row per wave (step 4 of the process); replace the example rows.

| Wave | Tickets | Why |
| --- | --- | --- |
| 1 | 01, 02 | no blockers; no shared file |
| 2 | 03 | blocked by 01 |
```

- Что делает: каждый spec получает раздел `## Waves` с таблицей в той форме, что читают preflight `epic-wave` и парсер
  приложения `parseWavePlan`. Строки-примеры помечены: их заменяют.
- Почему здесь: Ticket требует таблицу «Wave | Tickets | Why» в шаблоне. Место перед «Further Notes» — мой выбор,
  назван в «Итоге».
- Без него: «run wave N» в spec-е от `/worfy:to-spec` не находит строку N.
- Требование: [Готово, когда](../issues/209-to-spec-пишет-таблицу-wave-ов.md#готово-когда)
- Риски и пробелы test-ов: обычно spec пишется до нарезки Ticket-ов, и этот раздел уходит только со строкой заголовка
  и строкой-разделителем;
  строки потом пишет `/worfy:to-tickets` (шаг 4 ниже). `to-spec` — копия skill-а Matt Pocock; правка названа в
  `harness/skills/THIRD_PARTY.md`, а contract test `harness-third-party-skills.test.ts` держит новый sha256 файла.

## 4. `/worfy:to-tickets` заполняет таблицу после нарезки

Code: `harness/skills/to-tickets/SKILL.md:62-62` · key lines: 62

```md
- **Local files** → write one file per ticket under `.scratch/<feature-slug>/issues/<NN>-<slug>.md`, numbered from `01` in dependency order (blockers first). Each file's `Blocked by:` line lists the numbers of the tickets it depends on (`Blocked by: 01, 03`), or says `None — can start immediately`. Use the per-ticket file template below: one ticket per file, never a single combined file; its `## Done when` heading is the heading `tickets.done_section` of the profile (`"${CLAUDE_PLUGIN_ROOT}/bin/profile" --field tickets.done_section`). Then fill the `## Waves` table of the spec, `<tickets root>/<epic>/spec.md` (`"${CLAUDE_PLUGIN_ROOT}/bin/ticket" root` prints the absolute tickets root; in Silent mode the Workflow folder), from the tickets' `Blocked by:` lines: one row `| <wave> | <tickets> | <why> |` per wave, counted from 1, ticket numbers joined by a comma and a space (`05, 06`); a ticket's wave comes after the waves of all its blockers, and tickets of one wave do not block each other. `/worfy:epic-wave` runs row N on "run wave N of epic X".
```

- Что делает: сразу после файлов Ticket-ов skill пишет строки таблицы `## Waves` spec-а по их строкам `Blocked by:`.
  Spec он ищет там, где его написал `to-spec`: `<tickets root>/<epic>/spec.md`, как его называет `bin/TICKETS.md`
  («Wayfinding operations»). В Silent mode это папка Workflow вне репозитория.
- Почему здесь: `to-tickets` не в списке файлов Ticket-а; правка — решение review раунда 1 (verdict PR #2653).
  Это шаг, где появляются номера Ticket-ов и их блокеры. Путь через tickets root, а не через поле `tickets.spec`, —
  решение review раунда 2: поле печатается как записано, относительным путём.
- Без него: в обычном порядке работы (to-spec, потом to-tickets) таблица остаётся без строк Wave, и «run
  wave 1» не находит строку.
- Требование: [Что происходит](../issues/209-to-spec-пишет-таблицу-wave-ов.md#что-происходит)
- Риски и пробелы test-ов: у Ticket-ов `to-tickets` нет trail-а, поэтому общие файлы здесь не проверяются; на «run
  wave N» preflight `epic-wave` запускает такие Ticket-ы один за другим. Shell test проверяет, что фраза называет
  tickets root и не называет `--field tickets.spec`, и что `bin/TICKETS.md` даёт тот же путь spec-а.

## 5. Test сверяет форму строки с preflight

Code: `harness/bin/tests/to-spec-waves.test.sh:124-134` · key lines: 125,130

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

## 6. Парсер приложения читает таблицу шаблона

Code: `test/contract/harness-third-party-skills.test.ts:380-390` · key lines: 384

```ts
  // worfy-polish 209: the Waves table of to-spec is the plan the app's command "wave N of epic X" reads.
  it("the Waves table of the to-spec template is read by the app's wave plan parser", () => {
    const text = readFileSync(join(SKILLS, 'to-spec', 'SKILL.md'), 'utf8')
    const template = /<spec-template>\n([\s\S]*?)<\/spec-template>/.exec(text)?.[1] ?? ''
    expect(parseWavePlan(template)).toEqual(
      new Map([
        [1, [1, 2]],
        [2, [3]],
      ]),
    )
  })
```

- Что делает: прогоняет шаблон spec-а через `parseWavePlan` (`src/shared/workflow/wave-plan.ts`) — тот же код, которым
  команда приложения «wave N of epic X» читает план.
- Почему здесь: предложение review раунда 1; в этом файле уже есть test-ы, что копии skill-ов пишут то, что читает worfy.
- Без него: шаблон может разойтись с парсером приложения при зелёном shell test-е.
- Требование: [Готово, когда](../issues/209-to-spec-пишет-таблицу-wave-ов.md#готово-когда)
- Риски и пробелы test-ов: проверяет строки-примеры, а не настоящую таблицу, которую пишет `to-tickets`.

## 7. Как проверено

- `bash harness/bin/tests/to-spec-waves.test.sh` до правки skill-а — exit 1 (13 проверок); раунд 2 до правки — exit 1
  (8 проверок); раунд 3 до правки — exit 1 (5 проверок: путь spec-а, `--field tickets.spec`, строка-разделитель, «one
  after the other»); после — exit 0 (39).
- Mutant-ы красные: строка `01,02`, без правила общих файлов, заголовок `## Wave plan`, колонка `Issues`, Wave-ы не по
  порядку, preflight с «the stages section», `to-tickets` с «comes before», строка `01, 04` (ловит `parseWavePlan`).
- `agents-text`, `plugin-neutral`, `start-context`, `skill-positional-tokens`, `skills-allowed`, `skill-blocks`,
  `tickets-root` — exit 0.
- `node scripts/vitest-electron.mjs` на шести файлах (third-party skills, wave-plan, plugin, migrate, ci-workflow,
  windows-tests-workflow) — exit 0. `pnpm typecheck`, `pnpm lint` — exit 0.

## Проверить себя

1. Почему таблицу заполняет `to-tickets`, а не `to-spec`?
   - Ответ: spec обычно пишется до нарезки, номеров Ticket-ов ещё нет; `to-tickets` пишет их и их `Blocked by:`, и
     сразу после этого заполняет строки.
   - Строки: `harness/skills/to-tickets/SKILL.md:62`
2. Кто не пускает в одну Wave два Ticket-а с общим файлом, если у Ticket-ов `to-tickets` нет trail-а?
   - Ответ: preflight `epic-wave`: на «run wave N» он запускает их один за другим; шаг 4 `to-spec` говорит это прямо.
   - Строки: `harness/skills/to-spec/SKILL.md:21`
3. Почему test берёт имя раздела из текста preflight, а не просто ищет `## Waves` в шаблоне?
   - Ответ: так переименование раздела на стороне `epic-wave` делает test красным; иначе шаблон и читатель
     разошлись бы при зелёном test-е.
   - Строки: `harness/bin/tests/to-spec-waves.test.sh:125`

## 8. Что нашёл review и что осталось

> VERIFIED
>
> Round 3 of worfy-polish 209 (narrow, the delta 85a7fef55..7afd4b2ba), lens correctness (the round-2 finding was this lens's). The round-2 med is fixed: to-tickets/SKILL.md:62 names `<tickets root>/<epic>/spec.md`, with `bin/ticket root` printing the absolute root (the Workflow folder in Silent mode, harness/bin/ticket:72-73,370-373) — the place to-spec writes by the Spec line of harness/bin/TICKETS.md:477 and where the app reads it (src/main/ipc/agent.ts:153). Both lows are done: for «run wave N» the preflight runs tickets that share files one after the other (step-1-preflight.md:181-182); «the header and separator rows only» (parseWavePlan needs the separator, wave-plan.ts:79). The new checks go red when broken: the spec path back to `--field tickets.spec` (3 FAIL, to-spec-waves.test.sh:104-109), «header row only» back (1 FAIL, :88).
>
> Follow-up (pre-existing, outside this ticket, same line on origin/main): to-tickets/SKILL.md:62 writes ticket files into a fixed `.scratch/<feature-slug>/issues/`, which in Silent mode is inside the repository instead of the tickets root — a polish ticket.
>
> Commands (reviewer, head 7afd4b2ba): to-spec-waves.test.sh exit 0 (39/39); vitest-electron harness-third-party-skills.test.ts exit 0 (54); 2 mutants red. Implementer: agents-text.test.sh exit 0, plugin-neutral.test.sh exit 0, pnpm lint exit 0, story-check exit 0.
>
> Review depth: medium — ticket «Кто:» line
> Review tokens: 138167

Code: `harness/bin/ticket:72-73` · key lines: 72

```
// (the tickets.root field); epic-status and epic-board take the root from here too. In Silent mode
// (profile mode "silent") a relative root — and the default .scratch — is taken from the Workflow
```

Code: `harness/bin/TICKETS.md:477-477` · key lines: 477

```md
- **Spec**: `<tickets root>/<epic>/spec.md`, the epic being a new folder named by the effort.
```

Code: `src/main/ipc/agent.ts:153-153` · key lines: 153

```ts
  const path = join(layout.ticketsRoot, epic, 'spec.md')
```
