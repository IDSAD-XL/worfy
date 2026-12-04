# affectUI и worfy: что это за библиотека, покрывает ли она worfy, стоит ли покупать

- **Дата:** 2026-12-04, main `2592c55aa`. Все источники прочитаны 2026-12-04.
- **Вопрос владельца.** affectUI «покрывает 100% нашего приложения, и даже больше». Значит ли это, что worfy не
  уникален? Купить ли её компоненты?
- **Статус:** исследование, не решение. Карта темы — [map.md](map.md).
- **Заметки агентов:**
  - [notes/affectui-facts.md](notes/affectui-facts.md) — цена, лицензия, вендор, что Free и что Pro;
  - [notes/affectui-components.md](notes/affectui-components.md) — 24 компонента, ближайших к worfy: API, таймеры,
    тема, a11y;
  - [notes/mapping-worfy.md](notes/mapping-worfy.md) — 212 поверхностей UI worfy против 169 компонентов affectUI.
- **Что я перепроверил сам:**
  - текст лицензии и цены в коде сайта: `assets/LicensePage-CWuZsFAG.js`, `assets/index-CkutvXn_.js`;
  - счёт Free и Pro в https://www.affectui.com/llms.txt;
  - репозиторий бесплатной части через `gh repo view`;
  - исходник бесплатного `tool-call-card`;
  - число компонентов на страницах категорий.

  Остальное взято из заметок агентов.

## Коротко

1. **«100%» данные не подтверждают.** Точная пара есть у 14 из 212 поверхностей worfy (7%). Точная пара — компонент
   рисует ту же поверхность для той же цели и с теми же данными. Ещё 35 поверхностей закрывают общие primitives
   (кнопки, меню, toast-ы), и свои такие у worfy уже есть. 72 поверхности похожи только по идее, у 91 пары нет.
2. **Совпадают слова, а не продукт.** Approval, inbox, context, limits, дерево Subagent-ов — понятия самих агентных
   runtime-ов, таких как Claude Code. Их рисует любой, кто строит UI для агентов. affectUI — каталог для любых
   AI-приложений, а не библиотека «под worfy». Из 169 компонентов про агентов 90. Среди них много observability
   (trace, cost, latency) и бизнес-процессов (CMMN, DMN, Petri net). Остальные 79 — чат, формы, графики, SaaS.
3. **Уникальность.** Окно с агентами у worfy не уникально, это видно было и до affectUI: исследование рынка
   2026-11-08. affectUI добавляет одно: вид агентного dashboard теперь продаётся за $249. Отличие worfy — процесс:
   Ticket-файлы в репозитории, волны, gate до PR, merge, Autopilot по очереди Epic-ов с учётом лимитов, Flight
   Recorder. Ни одна UI-библиотека этого не даёт: компонент получает данные через props, а добыть эти данные и
   есть продукт.
4. **Лицензия покупке не мешает.** Наш публичный репозиторий без LICENSE подходит. Pro можно класть в публичный
   репозиторий как часть приложения, с пометкой affectUI в каждом Pro-файле. Нельзя раздавать Pro как kit или
   библиотеку. Нельзя давать другим строить интерфейсы из Pro.
5. **Цена с 2026-12-04.** Components — $249 (все 169 компонентов). Complete — $299 (всё Pro, включая 55 экранов).
   Team — $699 (10 мест). Платёж разовый, обновления бесплатные навсегда. Pro-код нельзя посмотреть до покупки.
   Деньги возвращают, только если компонент не работает, как описано, и это не исправили за 14 дней.
6. **В worfy код встанет с трудом.** Компонент — один файл примерно на 1 000 строк со своими стилями, токенами
   `--aui-*` и анимацией. Вендор сам советует не трогать стиль и motion и менять только данные. У worfy свой kit на
   Base UI и своя спецификация вида. Виртуализации длинных списков в affectUI нет нигде. Бесплатный `tool-call-card`
   держит таймер на 100 мс у каждой работающей карточки.
7. **Мой совет: сейчас не покупать.** Превью и docs affectUI открыты бесплатно, по ним можно брать идеи.
   Components за $249 стоит купить позже, под spec конкретной новой поверхности, если готовый Pro-компонент сэкономит
   Ticket. Работающие поверхности worfy на affectUI не менять.

## 1. Что такое affectUI

- **Каталог.** 282 позиции: 169 компонентов, 55 экранов, 16 blocks, 31 иллюстрация, 11 motion-эффектов
  ([llms.txt](https://www.affectui.com/llms.txt), [заметка агента](notes/affectui-facts.md)).
- **Категории компонентов** (я посчитал ссылки на страницах `/category/<name>`): agents — 90, inputs — 21, data
  display — 18, chat — 10, feedback — 10, navigation — 9, cards — 5, buttons — 4.
- **Как устроен.** Каждая позиция — один файл `.tsx` со стилями внутри. Нужен React 19. Tailwind, библиотеки
  анимации и другие зависимости не нужны ([/docs](https://www.affectui.com/docs)).
- **Как ставится.** Через shadcn CLI из registry сайта, копированием или через MCP server для Claude, Cursor и v0.
  Pro требует ключ покупателя. Без ключа registry отвечает 401 ([llms.txt](https://www.affectui.com/llms.txt)).
- **Кто делает.** Один человек: «affectUI is run by Florian Höller, trading as adfects», Wrocław, Poland
  ([/terms](https://www.affectui.com/terms), по заметке агента).
- **Возраст.** Бесплатный репозиторий [flohoeller/affectui](https://github.com/flohoeller/affectui): MIT, 1 115
  звёзд, создан 2026-10-03, последний push 2026-12-03 (`gh repo view`). За два месяца каталог вырос с 13 до 282
  позиций: 33 записи в [changelog](https://www.affectui.com/changelog), номеров версий нет (по заметке агента).

## 2. Цена и лицензия

**Цены** записаны в коде сайта (`assets/index-CkutvXn_.js`, константы цен):

| С какого дня | Для одного человека | Для команды |
|---|---|---|
| до 2026-11-06 | $199 | $499 |
| 2026-11-06 | $249 | $699 |
| 2026-12-04 | Components $249 (только компоненты) или Complete $299 (всё Pro) | $699, 10 мест |

Текст на [/pricing](https://www.affectui.com/pricing) в HTML ещё старый: «Individual – $249 … every Pro item».

**Free и Pro.** Бесплатно 75 позиций под MIT, из них 51 компонент. Pro — 207 позиций, из них 118 компонентов. Все 55
экранов — Pro ([llms.txt](https://www.affectui.com/llms.txt)).

**Лицензия.** Цитаты из страницы [/license](https://www.affectui.com/license) (текст в `assets/LicensePage-CWuZsFAG.js`):

- можно: «Change, extend and restyle the code however you like»;
- можно: «Your product's repository may be public. Keep the affectUI Pro notice at the top of each Pro file»;
- можно: «Users of the finished product never need one» — пользователям собранного приложения лицензия не нужна;
- нельзя: «Selling or giving away Pro items as a UI kit, template or component library – open source or not»;
- нельзя: «A tool whose main purpose is letting others create interfaces with Pro items is not covered»;
- место: «A seat is one designer or developer who works with the Pro source». Одно место на несколько человек
  запрещено. Про AI-агентов лицензия ничего не говорит.

**Что это значит для worfy.** Публичный репозиторий подходит. По моему прочтению, Pro-файлы можно держать только в
UI самого worfy. Давать их Card-ам, прототипам Product Session или plugin-у Harness нельзя. Там Pro-код уходит
другим разработчикам, а это запрещено. Если Pro-файлы начнут править внешние участники, каждому нужно своё место.

**Возврат.** «Purchases are final – with clear exceptions». Деньги возвращают, если компонент не работает, как
описано, и это не исправили за 14 дней ([/refund](https://www.affectui.com/refund), по заметке агента).

## 3. Какого качества компоненты

- **24 компонента, ближайших к worfy.** По API 12 подходят для живых данных, 12 нужно дорабатывать, ни один не
  оказался «только демо» ([заметка агента](notes/affectui-components.md)). 23 из 24 — Pro. Их код до покупки не виден,
  поэтому оценка сделана по docs и таблицам props, не по коду.
- **Исходник бесплатного `tool-call-card`** ([/r/tool-call-card.json](https://www.affectui.com/r/tool-call-card.json)),
  проверил сам:
  - 944 строки в одном файле;
  - `setInterval(tick, 100)` у каждой работающей карточки;
  - `JSON.stringify` два раза за render, `useMemo` нет;
  - стили вставляет `<style precedence>` — это возможность React 19;
  - 39 обращений к переменным `--aui-*`, prefers-reduced-motion учтён, 17 атрибутов `aria-`.
- **Виртуализации нет.** В [llms-full.txt](https://www.affectui.com/llms-full.txt) слово не встречается ни разу.
  Длину списков держат фиксированные пределы. Например, в `agent-recap` не больше 3 карточек на дорожку, в
  `diff-timeline` не больше 7 строк ([заметка агента](notes/affectui-components.md)).
- **Превью — сценарии по кругу.** Демо `agent-tree` повторяет сценарий на 18,5 с. `agent-inbox` без обработчика сам
  меняет статус карточки (по заметке агента).
- **Тема.** Токены `--aui-*` с запасными значениями, тёмная тема — по классу `.dark` или `[data-theme="dark"]`.
  Связать их с 85 токенами worfy — около 30 строк CSS (оценка агента). Часть цветов зашита в код. Строки английские,
  prop-а для своих подписей нет.
- **Совет самого вендора:** «keep the component's own styles and motion; adapt only content and props»
  ([llms.txt](https://www.affectui.com/llms.txt)).
- **Что это значит для worfy.** У worfy есть test-ы бюджета времени: `test:perf` (main thread) и `test:frames`
  (кадры) в [package.json](../../../package.json). Компоненты affectUI с таймером на каждую карточку и без
  виртуализации на этих бюджетах никто не мерил. Это риск, а не известный провал.

## 4. Сколько worfy покрывает affectUI

По [заметке агента](notes/mapping-worfy.md): 212 поверхностей UI на 39 страницах `docs/features`.

| Оценка | Поверхностей | Что это |
|---|---|---|
| то же самое | 49 (23%) | 14 — компоненты для агентов и чата: Run Controls, Chat Composer, Model Picker, Permission Request, Decision Card, Approval Card, Agent Tree, Memory Panel, Command Menu и другие; 35 — общие primitives |
| похоже | 72 (34%) | идея та же, форма или данные другие |
| нет | 91 (43%) | 67 собираются из primitives; 19 требуют того, чего в affectUI нет совсем; 5 — native элементы ОС |

- Все 14 точных пар требуют хотя бы одного Pro-компонента.
- **В worfy есть, в affectUI нет:** Canvas с Node-ами, линиями Binding и Minimap; Terminal Node и Terminal AI;
  Browser Node; code diff в Changes view и Review mode; Mind map; просмотр Markdown; раскладка графа.
- **В affectUI есть, в worfy нет.** Из 118 компонентов категорий agents, chat и data display пара в worfy есть у 54,
  частичная у 10, нет у 54. Самые близкие к планам worfy:
  - Context Window и Context Map — из чего состоит контекст модели. В worfy есть только кольцо context meter с
    процентом;
  - Conflict Radar — где сталкиваются ветки параллельных агентов;
  - Diff Timeline — правки агента в PR по одной;
  - Threat Model — касается Epic-а `worfy-prompt-privacy` (маскирование секретов до модели);
  - Judge Bracket — касается Epic-а `worfy-harness-eval` (проверка Harness с LLM judge).
- **За UI** у каждой фичи стоит работа, которой нет в UI-библиотеках. Это Agent SDK, git, `gh`, CI, файлы, Harness.
  По оценке агента, у медианной фичи это около 70% работы. Это оценка по текстам страниц, не измерение.

## 5. Уникален ли worfy

- **Почему кажется, что всё совпало.** Описания компонентов повторяют понятия самих агентов. Permission Request:
  «allow it once, for an hour or always». Decision Card: «asked the way Claude asks one». Scheduled Runs: «each
  session has a usage limit» ([/components](https://www.affectui.com/components)). worfy рисует те же понятия по
  той же причине: их даёт Claude Code.
- **Что известно о рынке.** [Исследование 2026-11-08](../roadmap-worfy/research-рынок-приложений-для-параллельных-агентов.md),
  разделы 3 и 5:
  - параллельные Session-ы с diff, PR, terminal и browser уже входят в подписки Anthropic, OpenAI, GitHub, Cursor и
    Google;
  - Canvas есть у Agor, OpenCove, Horizon, Whiteboard, Cate и Maestri;
  - никто из просмотренных не соединяет Ticket-файлы, волны, локальный gate до PR, merge, очередь Epic-ов с учётом
    недельных лимитов и историю run-ов.
- **Что меняет affectUI.** Вид агентного приложения теперь можно купить. Coding-агент ставит компоненты сам через MCP
  server: «let Claude, Cursor or v0 do it through the MCP server» ([/docs](https://www.affectui.com/docs)). Значит,
  отличаться видом нельзя. Отличаться можно тем, что стоит за видом.
- **Чего мы не знаем.** Аналитики нет. Неизвестно, какие фичи worfy важны пользователям и ценят ли процесс другие
  люди, кроме владельца.

## 6. Варианты для владельца

| Вариант | Деньги | Что даёт | Чего стоит |
|---|---|---|---|
| Не покупать; превью и docs — каталог идей; бесплатные компоненты (MIT) — по надобности | $0 | идеи для новых поверхностей, 51 бесплатный компонент | ничего |
| Components под spec новой поверхности | $249 | готовый код для поверхности, которой в worfy нет | перевод на токены и kit worfy, test-ы, проверка perf budget |
| Complete | $299 | плюс 55 экранов | экраны в виде affectUI; для worfy — только образец |
| Перевести UI worfy на affectUI | $249–299 | вид affectUI | против решений темы [ui-overhaul](../ui-overhaul/map.md); точная пара у 7% поверхностей; второй визуальный язык рядом с kit worfy; риск для perf budget |

**Мой совет.** Сейчас не покупать: превью и docs дают идеи бесплатно. Купить Components, когда будет spec новой
поверхности и готовый Pro-компонент сэкономит Ticket. Работающие поверхности worfy не менять: в них уже вложены
test-ы, a11y и Epic `worfy-ui-kit` (общий kit на Base UI, закрыт 19/19). Цена за месяц поднялась с $199 до $249, так
что позже может стать дороже. Разница пока около $50.

## 7. Что не проверено

- Код 118 Pro-компонентов: ключа нет. Оценки 23 Pro-компонентов сделаны по docs.
- Производительность: ни один компонент не запускали ни в браузере, ни в worfy.
- Как компоненты уживутся с `@base-ui/react` и глобальным CSS worfy.
- Сравнение поверхностей в основном шло по однострочным описаниям. Подробно прочитаны страницы 20 компонентов.
  Приложение worfy не запускали.
- Считает ли вендор AI-агентов людьми, которым нужно место: лицензия об этом молчит. Ответ даст письмо вендору.
