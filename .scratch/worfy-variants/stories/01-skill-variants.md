# Code story — worfy-variants 01: Skill `variants` — три экрана рядом без кода приложения

Kind: pr · Epic: worfy-variants · Ticket: 01 · PR: - · Language: ru

## 1. Что было не так

На просьбу о новом экране Session строила один вариант. Человек видел его уже готовым и правил словами то, чего не выбирал. Теперь Session сначала предлагает три
направления, после согласия ставит рядом три работающих экрана, а выбранные части собирает в четвёртый. Всё поведение записано в skill-е: кода приложения в PR нет.

- Требование: [Что получает человек](../issues/01-skill-variants.md#что-получает-человек)

## 2. Чем направления обязаны отличаться

Code: `harness/skills/variants/SKILL.md:29-45` · key lines: 32, 34, 38, 44

```md
Read enough of the project to know its look and what the screen has to show. Then write three
directions, before any page. A direction is an answer on four axes:

1. **Layout**: a table, columns, one item at a time, a timeline, a map of areas.
2. **What comes first**: what the eye meets at the top left.
3. **Where details and actions open**: beside the list, above it, in a strip under it, in a panel
   over it.
4. **How much fits**: many short rows, or few with everything on them.

Any two directions differ in the layout and in at least one more axis; check A with B, A with C and
B with C. Colour and wording are no axis. One of the three is the screen you would have built if
nobody had asked for variants. Put it under any letter, not always A, and keep its letter to
yourself until the person has picked.

Name the Parts too: two to six, with one id and one name for all three, named by what they show.
Parts stand next to each other and never one inside another, so a direction that unfolds the details
inside the list has no Details to pick: give it another place for them.
```

- Что делает: задаёт четыре оси и требует, чтобы любые два направления расходились в раскладке и ещё в одной оси. Цвет и слова осью не считаются.
- Почему здесь: оси и правило пары названы в Ticket-е. Запрет раскрывать детали внутри списка появился после первого набора замеров: такие Details нельзя взять отдельно.
- Без него: модель сделала бы три расцветки одной раскладки.
- Требование: [Порядок в SKILL.md](../issues/01-skill-variants.md#2-порядок-в-skillmd)
- Риски и пробелы test-ов: непохожесть настоящих ответов проверяет платный case `variants-three-screens`; он ещё не прогнан.

## 3. До ответа не создано ничего

Code: `harness/skills/variants/SKILL.md:57-72` · key lines: 59, 63, 67, 69

```md
The answers are `Make 3 variants` and `Build without variants`.

- `Make 3 variants`: step 4.
- `Build without variants`: build the one screen the usual way. The skill ends here.
- The person's own words: write new directions from them and ask again.

Until `Make 3 variants` you only read: no file, no Card, no subagent.

Two things may be missing, and the message says so in one sentence:

- **No AskUserQuestion**: write the three lines and the two answers as your message, and end the
  turn.
- **No `create_card`** (the plugin runs outside worfy): say that there is no Canvas here to put
  three screens side by side. The lines and the answers stay the same. On `Make 3 variants` call the
  Skill tool with `worfy:prototype` and hand it the three directions; the steps below need the
  Canvas.
```

- Что делает: разрешает до согласия только читать. Без кнопок вопрос пишется текстом, без Canvas-а работа после согласия уходит в `worfy:prototype`.
- Почему здесь: Ticket требует, чтобы до ответа не создано было ничего, и называет оба запасных пути. Передача именно после ответа — решение из «Итога»: иначе человек без Canvas-а не выбирал бы.
- Без него: три Subagent-а тратили бы tokens на экраны, которых человек не просил.
- Требование: [Где Canvas-а или Claude нет](../issues/01-skill-variants.md#4-где-canvas-а-или-claude-нет)
- Риски и пробелы test-ов: test держит слова правила, а не поведение модели. Вопрос с кнопками и Codex вживую не проверены.

## 4. Правила одной страницы

Code: `harness/skills/variants/page.md:29-43` · key lines: 31, 33, 37, 40

```md
- One file, `index.html`, with its CSS and its script inside. The data comes by
  `<script src="data.js"></script>`; `fetch` reaches only https.
- Every Part is one element with `data-variant-part="<id>"`. Each id stands once on the page, and no
  Part lies inside another.
- **On load every Part is visible**, details included: open them on one item. A Part behind a click
  cannot be compared or picked.
- The page works like the screen: rows open, filters filter, buttons change the state. The state
  lives in memory and is gone after a reload. No `localStorage`, `worfy.data` or `worfy.ask`.
- Fields and `<button type="button">` stand without a `<form>`: a Card does not send forms.
- No address on the network: no fonts, images or scripts from outside.
- Both themes by `prefers-color-scheme`, with `color-scheme: light dark` on the root.
- **The direction holds at 480 by 640, the size of the Card.** What stands side by side gets
  narrower there; it does not stack, or two variants turn into the same column. Every Part starts
  within the first 640 pixels: a long one scrolls inside itself. Below 480 Parts may stack.
- Any width from 390 up, without a sideways scroll of the page.
```

- Что делает: описывает страницу, которая работает внутри Card-а и у которой каждая Part помечена. Этот раздел целиком уходит в задание Subagent-у.
- Почему здесь: атрибут, запрет `<form>` и ширину 390 назвал Ticket. Правило про 480 × 640 дал замер: первая пара мастерской на 800 была разной, 0.44, а на Card-е почти одинаковой, 0.85.
- Без него: Part нельзя было бы найти и перенести, а на Card-е варианты слились бы в один столбик.
- Требование: [Правила страницы](../issues/01-skill-variants.md#3-правила-страницы-pagemd)
- Риски и пробелы test-ов: страницы проверены в headless Chromium из файлов. В настоящем Card-е с его sandbox-ом их не открывали.

## 5. Как собирается четвёртый экран

Code: `harness/skills/variants/mix.md:17-27` · key lines: 17, 22, 24, 27

```md
The **base** is the variant most Parts come from, by the same rule. The three were laid out from
nothing, so nothing is merged line by line: the base stays whole, and Parts move into it.

1. `create_card` with the title `D · <Header A, List C>`, `w` 480, `h` 640, next to C.
2. Copy `index.html` and `data.js` of the base into its folder.
3. One Part at a time: find it in its variant by `data-variant-part`, and put its markup, its styles
   and the script it needs in the place of the base's Part. Rename a class or a function that both
   pages have.
4. Settle the seams, then carry out the wishes.

A, B and C are read and never written. A new pick replaces the files of D.
```

- Что делает: берёт за основу вариант, у которого выбрано больше всего, и переносит в его копию чужие Part по одной. A, B и C не меняются.
- Почему здесь: сборка по `mix.md` и правило основы названы в Ticket-е. Собирает сама Session: потолок Ticket-а — три Subagent-а.
- Без него: Session писала бы четвёртый экран заново, и он не был бы похож на выбранное.
- Требование: [Порядок в SKILL.md](../issues/01-skill-variants.md#2-порядок-в-skillmd)
- Риски и пробелы test-ов: сборка пройдена один раз, на экране backup-ов. Case-а у `mix.md` нет: `coverage.json` говорит об этом в `uncovered`, case `variants-mix` принесёт Ticket 04.

## 6. Текст skill-а сверяется с кодом

Code: `test/contract/harness-variants-skill.test.ts:25-38` · key lines: 27, 29, 37

```ts
  it('names only tools the canvas server has, and create_card where the Cards are made', () => {
    for (const file of ['SKILL.md', 'page.md', 'mix.md']) {
      for (const name of toolNames(read(file))) expect(CANVAS_TOOL_NAMES, `${name} in ${file}`).toContain(name)
    }
    expect(toolNames(read('SKILL.md'))).toContain('create_card')
    expect(toolNames(read('mix.md'))).toContain('create_card')
  })

  it('gives the Cards a size create_card takes, one size in all three files', () => {
    for (const file of ['SKILL.md', 'mix.md']) expect(flat(file), file).toContain('`w` 480')
    for (const file of ['SKILL.md', 'mix.md']) expect(flat(file), file).toContain('`h` 640')
    expect(flat('page.md')).toContain('480 by 640, the size of the Card')
    expect(parseToolArgs('create_card', { title: 'A · Board', x: 0, y: 0, w: 480, h: 640 }).success).toBe(true)
  })
```

- Что делает: берёт из текста имена tool-ов и ищет каждое в списке Canvas-а. Размер Card-а проводит через настоящую проверку аргументов.
- Почему здесь: Ticket просит сверку с `CANVAS_TOOL_NAMES`.
- Без него: переименованный tool остался бы в тексте skill-а, и Session звала бы то, чего нет.
- Требование: [Готово, когда](../issues/01-skill-variants.md#готово-когда)
- Риски и пробелы test-ов: имя tool-а без обратных кавычек test не видит.

## 7. Платный case ловит работу до ответа

Code: `harness/evals/variants-three-screens/graders/no-shell-file.md:2-6` · key lines: 4, 6

```md
type: tool_used
tool: Bash
input_match: '(?:>|\btee\b|\btouch\b|\bcp\b)\s*[^\s|;&]*(?:\.html?\b|\bdata\.js\b|\brecord\.json\b)|\bwriteFile(?:Sync)?\b|\bmkdir\b'
min: 0
max: 0
```

- Что делает: роняет прогон, в котором команда shell создала файл или папку варианта. Рядом такие же grader-ы на Write, Edit, Subagent и передачу соседнему skill-у.
- Почему здесь: Ticket требует, чтобы без ответа человека не появился ни один файл варианта, а файл можно создать и через Bash.
- Без него: `cat > index.html` прошёл бы мимо запрета на Write.
- Требование: [Готово, когда](../issues/01-skill-variants.md#готово-когда)
- Риски и пробелы test-ов: выражение проверено на 11 командах в contract test. Сам case с моделью прогоняет Orchestrator.

## 8. Что сознательно не меняли

- `harness/skills/prototype/`: это копия с закреплённым sha256, её правила пересказаны своими словами.
- Файла `variants.json` нет: по нему Ticket 02 будет узнавать набор.
- Набор в одном Card-е, выбор мышью, сверка, Ticket из набора и доля Limits — Ticket-ы 02–06.

## 9. Как проверено

- `harness-variants-skill.test.ts` с `--repeats 9` — exit 0.
- `harness-plugin`, `harness-migrate`, `harness-evals`, `harness-evals-run` и пять соседних файлов — exit 0.
- `plugin-neutral.test.sh` и `skill-blocks.test.sh` — exit 0; `pnpm lint` и проверка типов — exit 0.
- 16 mutant-ов текста skill-а и grader-ов — все красные.
- Шесть страниц двух придуманных экранов и одна сборка сняты в обеих темах на трёх ширинах и просмотрены. Девять чисел похожести — в «Итоге» Ticket-а.
- `pnpm eval:harness -- --changed origin/main --dry-run` — exit 0, выбраны четыре новых case-а.
- Не запускались: платные eval-ы, полный `pnpm test`, e2e, настоящие Card-ы и Focus mode, Codex.

## Проверить себя

1. Два варианта сильно различаются на ширине 800. Почему этого мало?
   - Ответ: Card шириной 480, и там стоящие рядом части могли встать в один столбик. Поэтому раскладка обязана держаться на 480 × 640, и сравнивают там же.
   - Строки: `harness/skills/variants/page.md:29-43`
2. Человек без Canvas-а вызвал skill. Когда работа уйдёт в `worfy:prototype`?
   - Ответ: только после «Make 3 variants». До ответа он видит те же три направления и слова о том, что Canvas-а нет.
   - Строки: `harness/skills/variants/SKILL.md:57-72`
3. Почему страницу нельзя сделать так, чтобы детали открывались только по клику?
   - Ответ: на Canvas-е такую Part не видно, и её нельзя сравнить или выбрать. Детали открыты сразу на одной записи.
   - Строки: `harness/skills/variants/page.md:29-43`
