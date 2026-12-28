# 01: Skill `variants` — три экрана рядом без кода приложения

Type: task
Status: done 2026-12-28T13:16Z
PR: #3610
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/harness-plugin.test.ts test/contract/harness-migrate.test.ts test/contract/harness-evals.test.ts test/contract/harness-evals-run.test.ts` exit 0 · mac - · ecfec86c29e8982e9cf41572c093d237f716f523
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/harness-plugin.test.ts test/contract/harness-migrate.test.ts test/contract/harness-evals.test.ts test/contract/harness-evals-run.test.ts` exit 0 · mac - · c1017794759abc340b7474c5ca5aeffd41b3c43a
  - evidence: review pass · PR #3592 · - - · 214914e8c7fbfedc6a7900a5d38de938c2ffbf01
- [ ] Contract test: `SKILL.md` называет только существующие tool-ы Canvas (сверка с `CANVAS_TOOL_NAMES`), а `page.md` — атрибут `data-variant-part` и запрет `<form>`.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/harness-variants-skill.test.ts --repeats 9` exit 0 · mac - · ecfec86c29e8982e9cf41572c093d237f716f523
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/harness-variants-skill.test.ts --repeats 9` exit 0 · mac - · c1017794759abc340b7474c5ca5aeffd41b3c43a
  - evidence: review pass · PR #3592 · - - · 214914e8c7fbfedc6a7900a5d38de938c2ffbf01
- [ ] `bash harness/bin/tests/plugin-neutral.test.sh` и `bash harness/bin/tests/skill-blocks.test.sh` — exit 0.
  - evidence: test-run pass · `bash harness/bin/tests/plugin-neutral.test.sh` exit 0, `bash harness/bin/tests/skill-blocks.test.sh` exit 0 · mac - · ecfec86c29e8982e9cf41572c093d237f716f523
  - evidence: test-run pass · `bash harness/bin/tests/plugin-neutral.test.sh` exit 0, `bash harness/bin/tests/skill-blocks.test.sh` exit 0 · mac - · c1017794759abc340b7474c5ca5aeffd41b3c43a
  - evidence: review pass · PR #3592 · - - · 214914e8c7fbfedc6a7900a5d38de938c2ffbf01
- [ ] `pnpm eval:harness -- --changed origin/main` (сначала `--dry-run`): три case-а `trigger-variants-*` и `variants-three-screens` прошли; отдельно прошли
      `trigger-prototype-1`, `-2` и `-not`: новый skill не перехватывает фразы соседа. Строки `eval:harness …` — в описании PR.
  - evidence: test-run pass · `node scripts/eval-harness.mjs --changed origin/main` exit 0: trigger-variants-1, -2, -not and variants-three-screens, each 3 of 3; `--case trigger-prototype-*` exit 0: 3 of 3 each · mac - · a027e3520f48584c663bd59e6145990ab7f5128a
  - evidence: review pass · PR #3592 · - - · 214914e8c7fbfedc6a7900a5d38de938c2ffbf01
- [ ] Case `variants-three-screens`: без ответа человека не создано ни одного файла варианта, направлений ровно три.
  - evidence: test-run pass · `node scripts/eval-harness.mjs --changed origin/main` exit 0: variants-three-screens 3 of 3, no file, Card or Subagent before the answer, three directions · mac - · a027e3520f48584c663bd59e6145990ab7f5128a
  - evidence: review pass · PR #3592 · - - · 214914e8c7fbfedc6a7900a5d38de938c2ffbf01
- [ ] В «Итог» записаны порог похожести с девятью числами, tokens и доля недели.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.

## Итог

Skill `variants` готов: `/worfy:variants`, «show me variants» или сама модель на запрос экрана без описанной раскладки. Session пишет три направления, спрашивает
«Make 3 variants» или «Build without variants» и до ответа только читает. После согласия — три Card-а 480 × 640 с одним `data.js`, выбор словами и Card D.
Из кода приложения меняется одна строка: карточка вопроса сохраняет переносы строк.

### Замеры

Два придуманных экрана: стол мастерской велосипедов (Header, Filter, List, Details) и ночные backup-ы (Summary, Backups, Details). Страницы делали настоящие
Subagent-ы по тексту skill-а. Снято Chromium headless shell 159, светлая и тёмная темы, ширины 800, 480 и 390: страница шире окна не бывает, запросов в сеть и ошибок нет.
Похожесть — среднее по Part отношение пересечения прямоугольников к объединению.

| Пара | 800 × 1000 | 480 × 640 |
|---|---|---|
| мастерская A–B | 0.36 | 0.51 |
| мастерская A–C | 0.14 | 0.19 |
| мастерская B–C | 0.37 | 0.37 |
| backup-ы A–B | 0.47 | 0.57 |
| backup-ы A–C | 0.26 | 0.31 |
| backup-ы B–C | 0.25 | 0.45 |
| почти одинаковые: мастерская B и её копия | 0.82 | 0.82 |
| почти одинаковые: backup-ы A и её копия | 0.61 | 0.90 |
| почти одинаковые: backup-ы C и её копия | 0.61 | 0.88 |

- **Порог на ширине 800 — 0.54**, середина между 0.47 и 0.61. Запас мал: 0.07 в каждую сторону.
- **Ticket-у 06 лучше мерить на 480 × 640 с порогом 0.70**, между 0.57 и 0.82. Человек видит страницу узкой, и там же варианты сливаются. Первая попытка это показала:
  мастерская A–B дала 0.44 на 800, то есть «разные», и 0.85 на 480, где список и детали встали друг под друга в обеих.
- **На 380 × 640 порог 0.70 тоже делит:** шесть пар дают 0.52, 0.20, 0.37, 0.48, 0.22 и 0.45, копии — 0.86, 0.93 и 0.87. Столько страница получает в Columns при окне 1440.
- Копии сделаны правкой CSS: шире колонка, выше строки, крупнее заголовок, другой фон. Девять пар — мало; порог предварительный.
- Прямоугольник берётся целиком, вместе с перекрытым: панель Details у backup-ов B лежит поверх Backups.

**Tokens.** Счётчик `subagent_tokens` из уведомлений Claude Code, модель Opus 5.6:

| Набор | A | B | C | Вместе |
|---|---|---|---|---|
| мастерская | 65 141 | 55 978 | 53 876 | 174 995 |
| backup-ы | 65 148 | 63 108 | 57 488 | 185 744 |

Набор готов за 2–2,5 минуты: Subagent-ы идут вместе. Расход самой Session на направления, данные и сборку сюда не входит.
**Доли недели нет.** `scripts/agent-cost.mjs` читает транскрипты Claude Code, а бриф Wave это запрещает агентам. Оценку снимает Orchestrator:
`node scripts/agent-cost.mjs --calibrate --utilization <0..100> --resets-at <дата>`.

### Что замеры поправили в skill-е

Наборы сделаны дважды: первый текст подвёл, второй проверен заново.

- **Раскладка держится на узкой странице,** после review — от 380. По первому тексту список с деталями сбоку на узком Card-е превращался в столбик, как у соседа. Теперь рядом стоящее сужается, а каждая Part
  начинается в первых 640 пикселях.
- **«Детали под строкой» убраны из направлений.** Такие Details лежат внутри List, а Part не вложены друг в друга: взять их отдельно нельзя.
- **Subagent смотрит страницу в браузере один раз и останавливается.** Наборы первой попытки стоили 190 954 и 189 422 tokens, второй — 174 995 и 185 744.
- **Похожесть Session сравнивает на узкой странице,** после review — на 380 × 640, а не на широкой странице: по той же паре, 0.44 против 0.85.

Сборка тоже пройдена: Backups от A, Details от C, «и строки выше». Основа по правилу равенства — A, её таблица больше. Стыки: классы `.head`, `.run`, `.runs` и `.failed` были в обеих
страницах, а выбранная запись хранилась в двух переменных. В D таблица и детали меняются вместе, Run now работает, ошибок нет.

### Решения

- **Нет `create_card`** — skill говорит об этом в самом вопросе, но направления и ответы те же; в `worfy:prototype` работа уходит только после «Make 3 variants». Иначе человек
  без Canvas-а не выбирал бы вовсе, а case не мог бы проверить вопрос: Canvas-а в прогоне eval-ов нет.
- **При равенстве** невыбранная Part приходит от варианта, чьи взятые Part занимают больше страницы. Ticket этот случай не называл.
- **D собирает сама Session**, а не четвёртый Subagent: потолок — три.
- **Переделывают не тот вариант, что записан как `own`:** так же решено в Ticket-е 06.
- **`record.json` перезагружает Card A** при каждой записи (`src/main/cards/store.ts` следит за всей папкой). Поэтому `readyAt` пишется до сообщения человеку.
- **`page.md` и `mix.md` стоят в `uncovered`, а не за case-ом,** вопреки разделу «Где в коде». `variants-three-screens` кончается на вопросе и этих файлов не читает: запись за ним
  обещала бы проверку, которой нет. Правила `page.md` держит contract test, `mix.md` получит case `variants-mix` в Ticket-е 04.

### Известные пределы

- Настоящих Card-ов, Focus mode Columns и вопроса с кнопками в замерах не было: страницы лежали в файлах.
- Похожесть Session оценивает сама, по чтению. Числом её проверит Ticket 06.
- Header у трёх вариантов почти одинаков, и это поднимает среднее пары.
- Папку Card-а A видит и её Subagent: имя `record.json` он заметил, внутрь не смотрел, как и велит задание.
- Платные case-ы прошли на head-е до review; после правок `SKILL.md` Orchestrator прогоняет их снова.
- После ответа карточка вопроса показывает его текст одной строкой, как раньше.

### После review, round 1

- **`<title>` страницы — `A · <имя>`, B, C, у сборки `D · <что от кого>`.** Header Card-а показывает `<title>` страницы, а не название из `create_card`: три Card-а
  назывались бы одинаково. Правило есть в правилах страницы, в задании Subagent-у, в проверке и в `mix.md`.
- **Карточка вопроса сохраняет переносы строк:** `white-space: pre-line` в `src/renderer/session/question-card.css`. Раньше три направления сливались в один абзац. Снято в
  обеих темах. Вопросов Codex эта карточка не показывает: туда приходит только AskUserQuestion из Claude Code.
- **Session без человека и Subagent не спрашивают:** они делают то, что сказано в задании. Нет одного лишь tool-а вопроса — это ещё не «без человека».
- **Раскладка держится от 380, вместо 390 из раздела 3.** Одно число в правилах, задании и проверке. Обе темы шести страниц просмотрены на 380: три раскладки остаются тремя,
  страница шире окна не бывает.
- **Product Session Card-ов не создаёт:** запрос идёт по её собственным правилам о прототипах.
- В `docs/features/harness.md` теперь шестнадцать процедур, в русской странице тоже.
