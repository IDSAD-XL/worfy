# 01: Skill `variants` — три экрана рядом без кода приложения

Type: task
Status: open
Blocked by: —
Source: [spec.md](../spec.md), «Что делаем в этом Epic-е»; «Как варианты выходят разными»; «Одни и те же данные»; «Ticket-ы», строка 01

Кто: агент. Глубина review — `medium`. Номера строк — по main `71e350647`. Образец поведения — [прототип](../prototype/index.html): открой его в
браузере. Выбор «In the Project’s code» и адреса `localhost` на нём относятся ко второму Epic-у.

## Что получает человек

На просьбу о новом экране Session предлагает три направления и после согласия ставит на Canvas три работающих экрана с одними данными. Человек
открывает их рядом, говорит «шапка от A, список от C» и получает четвёртый. Кода приложения в этом Ticket-е нет.

## Что строить

### 1. Файлы skill-а

| Файл | Что в нём |
|---|---|
| `harness/skills/variants/SKILL.md` | когда предлагать, порядок шагов, выбор словами, что делать без Canvas |
| `harness/skills/variants/page.md` | правила страницы и текст задания Subagent-у |
| `harness/skills/variants/mix.md` | сборка D: основа, стыки, запись решений |

- `description` — одна строка, начинается с `Use `, без `<` и `>`, **не длиннее 240 знаков**: у всех skill-ов сейчас 5725 знаков из 6000
  (`test/contract/harness-plugin.test.ts:132`). Предложение: `Use on "/worfy:variants", "show me variants", or a request for a new screen whose layout the person
  has not described. Makes three working screens side by side; the person picks one or mixes their parts.` (с кавычками YAML).
- Модель может вызвать skill сама: `disable-model-invocation` нет, `agents/openai.yaml` с запретом тоже нет.
- `harness/skills/prototype/` не меняется: это копия с закреплённым sha256. Её правила о непохожих вариантах перескажи, а не копируй.
- Файлы Harness-а нейтральны: ни Ticket-ов worfy, ни номеров ADR, ни путей `src/main/` (`harness/bin/tests/plugin-neutral.test.sh`). Имена tool-ов Canvas называть можно.

### 2. Порядок в SKILL.md

1. **Предлагать или нет.** Да: новый экран или новая раскладка, и человек её не описал. Нет: правка текста, цвета, отступа, ошибки; «как на экране X»; Session без человека.
2. **Три направления** по четырём осям: раскладка; что первым; где открываются детали и действия; сколько помещается. Любые два расходятся в раскладке и ещё
   в одной оси. Цвет и текст осью не считаются.
3. **Вопрос** через AskUserQuestion: по строке на направление, ответы «Make 3 variants» и «Build without variants». Свой текст человека — новые
   направления и новый вопрос. До ответа не создано ничего.
4. **Запись.** До первого показа в папку Card-а A пишется `record.json`: `own` (буква направления, которое модель сделала бы одна), `why`, `startedAt`. Человеку это
   говорят **после** выбора. Потом туда же идут `picks`, `words`, `readyAt`.
5. **Три Card-а** через `create_card`: `w` 480, `h` 640, в ряд, названия `A · <имя>`, `B · …`, `C · …`.
6. **`data.js` пишет Session один раз** и кладёт одинаковый файл в каждую папку: у каждого Card-а свой origin, чужую папку он не читает
   (`src/main/cards/protocol.ts:202`). Внутри `window.VARIANT_DATA`: длинное название, пустое поле, ошибка, строк хватает на прокрутку. Имён людей и настоящих значений нет.
7. **Три Subagent-а сразу**, по одному на вариант. Каждый знает запрос, данные, список Part, своё направление и что занято другими; чужих файлов не открывает.
8. **Как сравнить.** Session говорит: выдели три Card-а, нажми ⌘↩ (на Windows Ctrl+Enter) и выбери Columns.
9. **Выбор словами** и Card D по `mix.md`. Невыбранная Part приходит от варианта, у которого взято больше всего. D стоит рядом, A, B и C не меняются.
   Всё взято у одного — сборки нет.
10. **В конце** Session называет направление, которое сделала бы сама, и дописывает `record.json`.

Потолок: три Subagent-а, одна переделка похожего варианта, одна сборка на просьбу.

### 3. Правила страницы (`page.md`)

- Один `index.html` на вариант; данные — `<script src="data.js"></script>`, не `fetch`: сеть Card-а только https (`src/main/cards/protocol.ts:59`).
- Каждая Part помечена `data-variant-part="<id>"`; id и имена одинаковы во всех трёх, от двух до шести. Помеченные части не вложены друг в друга.
- Нет `<form>` (sandbox не разрешает, `src/renderer/canvas/nodes/card-frame.ts:14`), `localStorage`, `worfy.data`, `worfy.ask` и адресов в сети.
- Обе темы через `prefers-color-scheme`, ширина от 390. Цвета и шрифт — Project-а, одни на все три.

### 4. Где Canvas-а или Claude нет

- **Codex.** Skill приходит вместе с plugin-ом, Card-ы доступны. Нет вопроса с кнопками — направления и два ответа пишутся текстом, и ход кончается. Нет
  Subagent-ов — варианты делает сама Session по очереди и говорит об этом.
- **Нет `create_card`** (plugin без worfy): skill говорит об этом и передаёт работу `worfy:prototype`.
- **Silent mode:** в репозиторий ничего не пишется, Card-ы лежат в папке данных worfy.

### 5. Замеры

- Два набора на двух придуманных экранах, страницы — в scratchpad. Chromium из Playwright репозитория снимает прямоугольники Part на ширине 800.
- Похожесть пары — среднее по Part отношение пересечения прямоугольников к их объединению. Порог — между шестью парами этих наборов и тремя парами,
  нарочно сделанными почти одинаковыми.
- Tokens трёх Subagent-ов и доля недели: `node scripts/agent-cost.mjs`. Нет оценки — так и написать.

Все числа — в «Итог» этого Ticket-а: порог возьмёт Ticket 06.

## Чего здесь нет

Набора в одном Card-е (02), выбора мышью (03), сверки (04), Ticket-а из набора (05), карточки с долей Limits (06). Файла `variants.json` тоже нет: по нему
Ticket 02 узнаёт набор.

## Где в коде

- `harness/skills/variants/` (новая папка), `harness/evals/variants-three-screens/`, `harness/evals/trigger-variants-1/`, `-2/`, `-not/` (новые)
- `harness/evals/lib/coverage.json`: каждый новый файл skill-а — за своим case
- `test/contract/harness-evals-shared.ts:24` (`TRIGGER_SKILLS`) и `:32` (`CASES`), `test/contract/harness-migrate.test.ts:128` (список skill-ов)
- `docs/features/skills-agents-and-hooks.md` и `docs/features/ru/`: строка skill-а, «fifteen skills», «22 skills»; `docs/features/harness.md:812` и `:885`: числа case-ов
- Те же списки меняет любой Ticket, который добавляет skill: перед PR возьми свежий main.

## Готово, когда

Каждый test красный без своего изменения.

- [ ] `test/contract/harness-plugin.test.ts`, `harness-migrate.test.ts`, `harness-evals.test.ts` и `harness-evals-run.test.ts` зелёные с новым skill-ом; описания вместе не
      длиннее 6000 знаков.
- [ ] Contract test: `SKILL.md` называет только существующие tool-ы Canvas (сверка с `CANVAS_TOOL_NAMES`), а `page.md` — атрибут `data-variant-part` и запрет `<form>`.
- [ ] `bash harness/bin/tests/plugin-neutral.test.sh` и `bash harness/bin/tests/skill-blocks.test.sh` — exit 0.
- [ ] `pnpm eval:harness -- --changed origin/main` (сначала `--dry-run`): три case-а `trigger-variants-*` и `variants-three-screens` прошли; отдельно прошли
      `trigger-prototype-1`, `-2` и `-not`: новый skill не перехватывает фразы соседа. Строки `eval:harness …` — в описании PR.
- [ ] Case `variants-three-screens`: без ответа человека не создано ни одного файла варианта, направлений ровно три.
- [ ] В «Итог» записаны порог похожести с девятью числами, tokens и доля недели.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
