# Время, prompt-ы и автоматизация: шесть идей affectUI и архитектура worfy

Заметка темы [affectui](../map.md), 2026-12-04, main `2592c55aa`. Каждый `path:line` ниже прочитан при написании
этой заметки.

Вопрос: насколько шесть идей из affectUI, которые выбрал владелец, совпадают с тем, что в worfy уже есть. Код
affectUI не берётся. Берутся вид и идея.

Источники:

- пары «поверхность worfy — компонент affectUI» — [mapping-worfy.md](mapping-worfy.md); здесь они не пересчитаны;
- что показывает каждый компонент — [ideas-affectui-pages.md](ideas-affectui-pages.md): разделы 8 (Run Window),
  9 (Scheduled Runs), 10 (Prompt Library), 13 (Judge Bracket), 14 и 15 (два экрана workflow);
- `docs/features/*.md` без `docs/features/ru/`, код, spec-и Epic-ов в `.scratch/`, черновики в
  `docs/product/*/drafts/`, `docs/roadmap.md`, состояние Epic-ов по `epic-status` на 2026-12-04.

У каждой идеи семь пунктов: 1 — что есть сегодня, 2 — данные и механизмы, 3 — чего не хватает, 4 — где могло бы жить,
5 — пересечение с планами, 6 — риски, 7 — размер. Размер — оценка, не план: S — 1–2 Ticket-а, M — 3–6, L — 7 и больше.

Термины worfy, которые нужны ниже:

- **Run** — один запуск Autopilot. **Wave** — Ticket-ы Epic-а, которые можно брать в работу параллельно.
- **Limits** — доля окон подписки и время их сброса. У Claude окна два: 5 часов и 7 дней.
- **Schedule** — правило «какую Session и когда запускать». Один его запуск — **scheduled run**.
- **Duty** — обязанность Assistant-а: что поднимает пункт внимания и что Assistant может с ним сделать.
- **p90** — 90-й перцентиль.

## Коротко

- **Run Window.** Есть Start window Autopilot-а (целые часы) и Work hours Assistant-а (получасы, до 4 окон, свой
  пояс). Обе настройки — поля Select. Шкала времени с линией «сейчас» есть только в Work track, и только для прошлого.
  Нет шкалы, которую тянут мышью, и нет общей модели времени. Размер S–M.
- **Scheduled Runs.** Ближе всего Epic forecast и дневная доля недели режима Budget-aware. Вид Schedules — список,
  недели в нём нет. Вперёд worfy считает в долях недели и по дням. 5-часового окна в прогнозе нет, оценки расхода
  scheduled run-а нет, `limits.json` не хранит истории. Раскладывать задачи сам worfy не должен: ADR-0100 (Run берёт
  готовый список Epic-ов) и roadmap. M — неделя только для чтения, L — раскладка.
- **Prompt Library.** Есть шаблоны действий в Project settings… (13 placeholders, значения даёт worfy), меню «/»,
  ↑ и ↓ по сообщениям одной Session, Copy. Своих переменных пользователя нет. Поле ввода — обычный `<textarea>`.
  Повторы можно посчитать только по transcript-ам, а индекс transcript-ов текста не хранит: это вопрос приватности.
  Всё вместе — L; без счёта повторов — M.
- **AI Chat / Workflow Builder.** Ближе всего Product Session (чат строит Mind map рядом) и Card. Исполнителя шагов и
  запуска на sample-данных нет. Schedule по решению владельца только стартует Session. L и больше; нужен новый ADR
  против ADR-0002 (worfy не владеет состоянием workflow).
- **Workflow Builder.** Части есть порознь: Schedule, Duty, правила Project-а без экрана, Pipeline без условий
  пользователя. Связи на Canvas вычисляет только worfy. L; экран правил списком — S–M.
- **Judge Bracket.** Judge в eval-ах Harness оценивает один ответ, сводка сравнивает две ветки по долям. Экрана нет,
  только файлы в `evals-history/`. Несколько попыток одной задачи — направление 6 без spec-а. S — вид, M — попарный
  judge, L — попытки одного Ticket-а.
- **Слово «workflow» уже значит шесть вещей:** процесс Epic-ов и Ticket-ов, Workflow folder, группа Settings,
  workflow-скрипт Claude Code, поля Profile-а, workflow CI. «Workflow Builder» прочтут как правку Epic-ов или как
  редактор workflow-скриптов. Слова «Automation» нет ни в `CONTEXT.md`, ни в `docs/features/*.md`.
- **Плотнее всего с планами** пересекаются Epic `worfy-schedules` (открыт, 7 из 15) и принятые черновики
  `worfy-prompt-privacy` и `worfy-results`. Второй уже занял слово Library.

## Run Window

У affectUI: блок на шкале времени, тонкая линия «сейчас», окно тянут целиком и за края; шаг 5 минут
(`ideas-affectui-pages.md:231`).

**1. Сегодня.**

- Start window в Settings → Autopilot: часы «from» и «to», в которые Run начинает новые Wave
  (`docs/features/run-planning.md:40-41`). Компонент — `src/renderer/settings/AutopilotSection.tsx`, два Select-а по
  24 часа (`:43-44`).
- Work hours в Settings → Assistant → General: дни, часы, пояс (`docs/features/assistant.md:358-361`). Компонент —
  `src/renderer/settings/AssistantSection.tsx:113-117`, два Select-а с шагом полчаса (`:53-55`).
- Шкала с линией «сейчас» есть только в Work track: «A line marks now» (`docs/features/work-track.md:87-89`,
  `src/renderer/work-track/Lanes.tsx:384`). Work track показывает прошлое: Day, Week или Month до сегодняшнего дня
  (`work-track.md:33-37`).
- В mapping-worfy.md обе настройки — пара Run Window со степенью «похоже» (`mapping-worfy.md:135`, `:566`).

**2. Данные и механизмы.**

- Start window — целые часы 0–23 (`src/shared/settings/app-settings.ts:247`), местное время Machine, без пояса
  (`src/shared/autopilot/run-mode.ts:34-38`). По умолчанию 23:00–07:00 (`run-mode.ts:41`).
- Решение у границы Wave принимает `windowDecision` (`run-mode.ts:120`). Wave ждёт, если по p90 длительности она
  кончится после окна (`run-planning.md:63-64`).
- Окно считается по стенным часам. В ночь перевода часов оно на час короче или длиннее (`run-planning.md:52-54`).
- p90 длительности Wave уже показан в tooltip-е: «a Wave usually takes up to 1 h 40 min» (`run-planning.md:132`).
- Work hours — до 4 окон в день, в минутах, с IANA-поясом (`src/shared/assistant/schedule/work-hours.ts:23-24`,
  `:49-57`). Экран правит первое окно, остальные показывает текстом (`assistant.md:359-360`).
- У Schedule своё время и свой пояс в правиле повтора. Ближайшие даты даёт `nextOccurrences`
  (`src/shared/schedules/recurrence.ts:214`).
- Настройки Settings → Autopilot принадлежат Machine (`run-planning.md:35`).

**3. Чего не хватает.**

- Шкалы с блоком, который тянут мышью. В worfy есть range-slider Effort (`src/renderer/session/composer/Pickers.tsx:342`)
  и перетаскивание строк очереди Epic-ов (`docs/features/autopilot.md:39-40`). Блока на шкале нет.
- Общей модели времени. Сейчас их три: часы без пояса, минуты с поясом, правило повтора с поясом.
- Шага меньше часа у Start window.

**4. Где могло бы жить.** Варианты:

- Settings → Autopilot, вместо двух Select-ов Start window.
- Settings → Assistant → General, вместо полей Work hours. На шкале видны все 4 окна, а не только первое.
- Окно Start Autopilot в режиме Start window: ночь, линия «сейчас», блок окна и длина Wave по p90.
- Вид Schedules: полоса одного дня с датами Schedule-ов, Start window и Work hours этой Machine.

**5. Пересечение с планами.**

- Epic `worfy-resource-planner` (прогноз Epic-а и Run mode) закрыт, 13 из 13. Start window сделан в нём.
- Epic `worfy-assistant` — 26 из 27, остался Ticket 20 (приёмка владельцем). Work hours — его.
- Epic `worfy-schedules` — 7 из 15. Время Schedule задаёт редактор — Ticket 08 (редактор и Run now), открыт.

**6. Риски.**

- Имена. Run в глоссарии — один запуск Autopilot (`CONTEXT.md:111-113`). Start window — уже термин
  (`CONTEXT.md:119-121`). «Run Window» стал бы третьим именем того же окна.
- Три модели времени. Общая шкала требует выбрать одну: часы без пояса (`app-settings.ts:247`) или минуты с поясом
  (`work-hours.ts:56`).
- Поведение Run-а. Шаг меньше часа меняет `windowDecision` и его test-ы (`test/unit/autopilot-run-mode.test.ts`,
  строка таблицы `run-planning.md:310`).
- Перевод часов. Шкала должна показать ночь на час короче или длиннее (`run-planning.md:52-54`).
- Сон Machine. Будить Mac worfy не умеет: `pmset` требует root (`.scratch/worfy-schedules/spec.md:59-60`). Ночное окно
  работает, только если Mac не спит.

**7. Размер (оценка).** S — шкала вместо Select-ов Start window, логика Run-а та же. M — одна шкала на Start window,
Work hours и даты Schedules, с общей моделью времени и шагом меньше часа.

## Scheduled Runs

У affectUI: колонки — дни, строки — «сессии» «07:00», «12:00», «17:00» с подписью «5-hour sessions»
(`ideas-affectui-pages.md:261`, `:266`). У задачи `usage` — процент лимита сессии; больше лимита — задача режется
(`:274`). Режим Auto раскладывает стопку сам и стоит по умолчанию (`:278`, `:282`).

**1. Сегодня.**

- Epic forecast: какую долю недели возьмут оставшиеся Wave Epic-а (`docs/features/run-planning.md:118-122`). Он же
  советует, сколько Wave пустить до сброса недели: «Recommended: 2 Waves now, the other 2 after the reset»
  (`run-planning.md:154`). Показан в tooltip кнопки Autopilot (`src/renderer/canvas/actions/AutopilotAction.tsx`) и в
  окне Start Autopilot с очередью Epic-ов (`src/renderer/autopilot/QueueList.tsx`).
- Budget-aware: дневная доля недели с reserve. Когда она кончилась, Run ждёт следующего дня
  (`run-planning.md:85-98`).
- Run history ставит прогноз рядом с фактом: `Forecast 18–31% · actual 24%` (`run-planning.md:187-188`).
- Вид Schedules — список карточек по Project-ам (`src/renderer/schedules/SchedulesView.tsx:1-4`). У карточки одна
  строка «Next: …» (`src/renderer/schedules/words.ts:42-53`).
- В mapping-worfy.md Epic forecast — пара Scheduled Runs «похоже» (`mapping-worfy.md:137`). Budget-aware — частичная
  пара Rate Limit Planner (`:844-846`).

**2. Данные и механизмы. Есть ли данные на неделю — частично.**

Вперёд есть:

- доля 7-дневного окна и время его сброса; доля 5-часового окна и его сброс, если оно есть в плане
  (`src/shared/agent/limits.ts:28-45`);
- формула дневной доли: (1 − reserve − доля недели в начале дня) / дни до сброса (`run-planning.md:249-254`);
- доля недели на один Ticket по последним Wave и p90 длительности Wave (`run-planning.md:217-227`);
- даты каждого Schedule: `nextOccurrences(rule, after, n)` (`src/shared/schedules/recurrence.ts:214`);
- Start window и Work hours (раздел Run Window).

Назад есть:

- доля недели по Ticket, роли и Session — Limits ledger (`docs/features/limits-ledger.md:14-24`). Область «Session»
  считает `src/main/usage/ledger-view.ts` (`limits-ledger.md:165`);
- 50 последних run-ов каждого Schedule с id Session (`src/shared/schedules/schedule.ts:13`, `:119-150`). По ним ledger
  мог бы дать расход прошлых run-ов.

Нет:

- истории Limits: `limits.json` хранит последнее известное состояние окон (`src/main/agent/limits.ts:1-2`);
- 5-часового окна в прогнозе: «The Epic forecast does not use it» (`run-planning.md:113-115`);
- оценки расхода scheduled run-а: «Сколько съест сам run, worfy заранее не знает»
  (`.scratch/worfy-schedules/spec.md:274-275`);
- связи двух окон. Ledger калибруется только по доле 7-дневного окна (`limits-ledger.md:114`).

Единица, которую worfy считает вперёд, — день и доля недели. Единицы «5-часовое окно» в расчётах нет.

**3. Чего не хватает.**

- Сетки «дни × окна Limits».
- Оценки задачи в доле 5-часового окна. Есть доля недели на Ticket.
- Деления задачи на куски. В worfy делится только Epic и только по границам Wave. Wave Run не прерывает
  (`run-planning.md:13-16`; ADR-0093 — режим Run-а действует только на границе Wave).
- Заполнения пустых мест мелкими задачами. Порядок работы задаёт человек.
- Будущих дней в Work track: кнопка «›» выключена, пока следующий период не начался (`work-track.md:35-37`).

**4. Где могло бы жить.** Варианты:

- Вид Schedules: вкладка «Week» рядом со списком. Даты из `nextOccurrences`, исходы из истории.
- Окно Start Autopilot: Wave-ы очереди Epic-ов по дням до сброса недели, по дневной доле.
- Work track: дни после линии «сейчас».
- Run history: план по дням против факта.

**5. Пересечение с планами.**

- `worfy-schedules` — 7 из 15. Вид Schedules сделан (Ticket 07). Планировщик (Ticket 05) и scheduled run (Ticket 06)
  открыты. Недели и календаря в spec-е нет: вид — список, редактор, история (`.scratch/worfy-schedules/spec.md:315-337`).
- `worfy-limits-ledger` — 12 из 13, осталась приёмка владельцем (Ticket 14).
- `worfy-limits-autopilot-rule` — черновик без Ticket-ов.
- Направление 7, принятое владельцем 2026-11-14: раздача Ticket-ов без барьера конца Wave
  (`docs/research/2026-11-13-competitors/README.md:1196`). Spec-а нет.

**6. Риски.**

- Имена. «scheduled run» — термин глоссария: один запуск Schedule (`CONTEXT.md:476-478`). Session — один разговор с
  агентом, слово «сессия» стоит в _Avoid_ (`CONTEXT.md:281-283`). У affectUI «sessions» — окна Limits.
- Кто раскладывает. Run берёт готовый список Epic-ов и сам их не выбирает (`docs/adr/0100-run-epic-queue.md:44-46`).
  Roadmap держит вне направления «Epic-и, которые worfy выбирает или ставит в очередь сам» (`docs/roadmap.md:438-439`).
  Режим Auto у affectUI с этим расходится.
- Неделя может обещать то, чего не будет. Schedule идёт, только пока worfy открыт и Machine не спит
  (`.scratch/worfy-schedules/spec.md:59-60`). На Windows фон и запуск при входе — Ticket 11, открыт (`spec.md:356-361`).
- Мало данных. Без 5 прошлых Wave прогноз не даёт диапазона (`run-planning.md:140`). Ledger не даёт оценки, пока неделя
  занята меньше 5 % (`limits-ledger.md:33-34`).
- Пределы Schedules: не чаще раза в час, не больше 20 активных, run до 2 часов (`spec.md:129-130`,
  `src/shared/schedules/schedule.ts:11`).
- Производительность. Прошлое по transcript-ам Work track читает долго: Month — около 12 секунд в первый раз
  (`work-track.md:243-244`).

**7. Размер (оценка).** M — неделя только для чтения: даты Schedules, Start window, сброс недели, дневная доля,
прогноз очереди Epic-ов. L — раскладка и перенос задач мышью: нужна модель 5-часового окна, оценка scheduled run-а и
решение владельца по ADR-0100.

## Prompt Library

У affectUI: список шаблонов, предложение с полями для переменных `{audience}` прямо в тексте, готовый prompt ниже, Use
работает, когда всё заполнено (`ideas-affectui-pages.md:293-294`). Больше шести переменных — уже форма (`:302`).

Владелец добавил четыре вещи: (а) помнить частые prompt-ы; (б) после 3 повторов предлагать сохранить prompt как общий
template; (в) потом встраивать его в Schedules или workflow; (г) выбирать prompt из библиотеки в любом чате.

**1. Сегодня.**

- Шаблоны действий в Project settings… (General): «Ship ticket», «Run wave» и ещё шесть
  (`docs/features/projects.md:381-385`). Компонент — `src/renderer/shell/ProjectSettings.tsx`. Их правят. Значения
  подставляет worfy.
- Меню «/» в поле ввода: slash-команды и skills, которые сообщает Vendor (`docs/features/sessions.md:137-141`,
  `src/renderer/session/SlashMenu.tsx:7-12`).
- ↑ и ↓ в пустом поле — отправленные сообщения этой Session (`sessions.md:135`, `src/renderer/session/history.ts:1`,
  `:13`).
- Copy под сообщением и на code block, Run на командном блоке (`sessions.md:212-216`, `:219`, `:226`).
- Command palette: группа Action запускает Ship ticket и Run wave по шаблонам (`docs/features/app-shell.md:398`).
  Группа In transcripts ищет по сообщениям Session-ов Project-а (`app-shell.md:403`).
- В mapping-worfy.md шаблоны действий — пара Prompt Library «похоже»: «у worfy их правят, а не заполняют»
  (`mapping-worfy.md:261-262`).

**2. Данные и механизмы.**

Шаблоны действий:

- placeholders — закрытый список из 13 имён (`src/shared/projects/action-templates.ts:11`);
- любой `{…}` вне списка — ошибка под полем и запрет Save (`action-templates.ts:172`, `:182`);
- заполняет `renderTemplate`; значения берутся из Epic-а, Ticket-а и PR (`src/shared/actions/render-template.ts:5`,
  `:54-55`);
- лежат в `<Project data folder>/settings.json` (`src/main/projects/settings.ts:1`,
  `docs/features/storage-and-diagnostics.md:198`).

Подстановка самого Claude Code: в тексте skill-а `$ARGUMENTS` — вся строка аргументов, `$0`, `$1` — слова по порядку
(`.scratch/worfy-harness/issues/31-позиционные-токены-в-текстах-skills.md:11-12`). Меню «/» у Codex своё: `/compact`,
`/review` и его skills (`docs/features/vendors.md:92-97`).

Где лежат prompt-ы пользователя:

- transcript-ы Claude Code в `~/.claude`. worfy их читает и туда не пишет (`docs/features/transcripts-and-usage.md:92-94`);
- Claude Code хранит их 30 дней по умолчанию (`docs/features/flight-recorder.md:256`);
- threads Codex читает тот же поиск по Project-у (`src/main/claude-home/search.ts:17-19`);
- черновик — в localStorage окна (`src/renderer/session/drafts.ts:28`, `sessions.md:156-162`);
- текст Schedule — в `<WORFY_DATA_DIR>/schedules/schedules.json` (`.scratch/worfy-schedules/spec.md:213`);
- `~/.claude/history.jsonl` (история CLI) worfy не читает: в `src`, `docs/features` и `docs/adr` его нет.

Объём: за 30 дней — 1 158 prompt-ов в 86 Session-ах. 977 пришли через Agent SDK, 4 — через CLI
(`docs/product/prompt-privacy/research-секреты-в-prompt-ах-владельца.md:13`, `:25-26`). Медиана — 52 символа (`:20`).

Индекс transcript-ов работает в worker thread и лежит в `<WORFY_DATA_DIR>/usage-index/`. Он хранит записи разбора без
текста. Файлы старше 35 дней из него выпадают (`docs/adr/0092-run-history.md:62-74`,
`src/main/usage/transcript-index/worker.ts:1-3`).

Вызов модели вне Session — `oneShot`: один запрос с read-only tools и ответом по схеме
(`src/main/vendors/claude/one-shot.ts:1-6`).

Предложения с паузой: Duty встаёт на паузу после 5 проигнорированных предложений подряд
(`docs/features/assistant.md:295-297`).

Card уже умеет «шаблон → текст → Session». `worfy.data.set` хранит до 1 MB. `worfy.ask` шлёт до 10 000 символов
только после Send человека (`docs/features/cards.md:159-160`, `:176-178`). Получателя Card не выбирает
(`cards.md:180-181`).

Schedule берёт точный текст до 20 000 символов (`src/shared/schedules/schedule.ts:9`, `:40-44`). Согласие — SHA-256
текста, Project-а, Vendor-а и модели (`schedule.ts:55`). Другой отпечаток — run не стартует, Schedule ждёт нового
Accept (`.scratch/worfy-schedules/spec.md:239-241`).

**3. Чего не хватает.**

- Шаблонов пользователя со своими переменными.
- Заполнения переменных прямо в предложении. Поле ввода — обычный `<textarea>`
  (`src/renderer/session/MessageInput.tsx:463`). У чата Assistant-а свой `<textarea>`
  (`src/renderer/assistant/AssistantPanel.tsx:467`). Меню «/» есть только в MessageInput.
- Хранилища библиотеки и её формата.
- (а) Счёта повторов. Нужен текст или его hash. Индекс сейчас хранит записи без текста.
- Правила «тот же prompt»: точное совпадение или похожий. Порога длины тоже нет.
- (б) Обобщения: вызова модели или локального сравнения трёх повторов, где различие становится переменной.
- (в) Связи «шаблон → Schedule». Своих workflow у пользователя в worfy нет. Ближе всего — шаблоны действий.
- (г) Выбора во всех полях: Session view и Session Node (MessageInput), чат Assistant-а, Prepare
  (`src/renderer/assistant/PrepareDialog.tsx:70`), поле Prompt редактора Schedule (Ticket 08).

**4. Где могло бы жить.** Варианты:

- Кнопка у поля ввода: список и предложение с полями над полем. Use кладёт текст в поле.
- Своя группа в меню «/».
- Группа Command palette. Palette возвращает фокус туда, где он был (`app-shell.md:388`), поэтому строка может
  вставить текст в поле.
- Управление списком: раздел Settings или Project settings… рядом с шаблонами действий.
- Предложение сохранить: иконка рядом с Copy под сообщением пользователя (`sessions.md:212-216`); Proposal Assistant-а
  (шаг, который Assistant предлагает пользователю, `CONTEXT.md:468-469`); toast после третьего повтора.
- Поле Prompt редактора Schedule: вставка шаблона.
- Прототип без кода worfy: Card с шаблонами в `worfy.data` и отправкой через `worfy.ask`.

**5. Пересечение с планами.**

- `worfy-prompt-privacy` — черновик принят владельцем 2026-11-28. Epic-а в `.scratch` ещё нет. Masking заменяет
  значения placeholder-ами до модели, и transcript видит только их
  (`docs/product/prompt-privacy/drafts/worfy-prompt-privacy.md:32-34`).
- `worfy-results` — черновик принят 2026-12-04. Library в нём — экран всех результатов Project-а
  (`docs/product/claude-projects-parity/drafts/worfy-results.md:57`).
- `worfy-project-panel` — черновик принят 2026-12-03: окно открывается на разговоре Orchestrator-а, рядом — панель
  Project-а (`docs/product/claude-projects-parity/drafts/worfy-project-panel.md:1`). Главный чат — первое место для
  выбора prompt-а.
- `worfy-schedules`, Ticket 08 (редактор и Run now): поле Prompt.
- Предложение советника 2026-11-20, не spec: «если вопрос повторяется — предлагает постоянное правило»
  (`docs/product/proactive-runtime/предложение-агент-worfy.md:197`).
- Кандидат исследования конкурентов: один механизм предложений worfy с пределами частоты
  (`docs/research/2026-11-13-competitors/README.md:793`).

**6. Риски.**

- Имя Library занято принятым черновиком `worfy-results` (`worfy-results.md:57`).
- Template и синтаксис `{…}`. Шаблоны действий уже есть (`CONTEXT.md:383`). У них `{name}` из закрытого списка, и
  чужое имя — ошибка (`action-templates.ts:172`). affectUI пишет переменную так же: `{audience}`
  (`ideas-affectui-pages.md:294`). Два правила с одним синтаксисом смешаются. Код и JSON в prompt-е тоже содержат
  `{…}`.
- Хранение текста. Поиск по transcript-ам ничего не пишет в log: «a transcript may hold secrets»
  (`src/main/claude-home/search.ts:26-27`). Ledger и индекс не хранят текста (`docs/features/limits-ledger.md:94-95`,
  `docs/adr/0092-run-history.md:69`). Счёт повторов — первое место, где worfy сохранит текст prompt-а или его hash.
- Masking. Одно значение получает один placeholder в пределах одной Session (`worfy-prompt-privacy.md:44`). Таблица
  значений — на Session (`:216`). Шаблон из замаскированного prompt-а унесёт placeholder-ы, которые в другой Session
  ничего не значат.
- Публичный репозиторий. Тема prompt-privacy держит в своих файлах только счётчики и категории
  (`docs/product/prompt-privacy/map.md:20-21`). Библиотека — личные данные Machine, не файлы репозитория.
- Аналитика. «аналитика продукта — у worfy её нет» (`docs/roadmap.md:438`). Локальный счёт повторов надо отделить от
  аналитики решением владельца.
- Цена обобщения. Это отдельный вызов модели. Прецедент — narrator Product Session, второй вызов с тем же текстом
  (`docs/product/prompt-privacy/map.md:49-50`). Terminal AI выключает свои автоматические вызовы выше 80 % 5-часового
  окна (`docs/features/terminal.md:288`).
- Дубли. Частые prompt-ы worfy — команды из шаблонов действий: `/worfy:ship-ticket {epic} {NN}`,
  `/worfy:epic-wave tickets {tickets} of epic {epic}` (`action-templates.ts:116-117`). Предложение сохранить их второй
  раз дало бы дубль.
- Производительность. 2026-12-01 полный обход transcript-ов вешал main process минутами: 7600 файлов, 4.3 GB
  (`docs/adr/0092-run-history.md:65-67`). Считать повторы можно только в worker-е индекса. Budget main thread
  (ADR-0116): p99 блока не больше 50 ms, ни одного блока больше 200 ms (`docs/adr/0116-main-thread-budget.md:18-19`;
  `pnpm test:perf`, `package.json:20`).
- Vendor-ы и Claude home. Шаблон как skill Claude Code — это запись в `~/.claude`. Туда worfy не пишет
  (`transcripts-and-usage.md:92-93`), личные skills не ставит (`docs/roadmap.md:466-467`). Codex такой skill не увидит
  (`vendors.md:92-97`).
- Schedules. Шаблон надо заполнить до Accept. Правка шаблона потом не должна менять текст Schedule: другой отпечаток
  снимает согласие (`spec.md:239-241`).

**7. Размер (оценка).** M — библиотека, кнопка у поля ввода, заполнение переменных, вставка в редактор Schedule.
Ещё M — счёт повторов в worker-е индекса, предложение, обобщение и решения по приватности. Вместе L.

## AI Chat / Workflow Builder (экран)

У affectUI: чат, рядом холст со шагами. Ветки passed и failed; ветка, которую никто не прошёл, — пунктир «skipped»
(`ideas-affectui-pages.md:411`). Кнопки Test workflow и Publish (`:415`). Запуск на выдуманных строках (sample) или
на реальных данных (live) (`:424`).

**1. Сегодня.**

- Product Session: чат, рядом Mind map, который агент строит tool-ами `mind_map_add`, `mind_map_update`,
  `mind_map_decide` (`docs/features/product-session.md:396-401`). Компоненты — `src/renderer/product/MindMap.tsx`,
  `src/renderer/product/NodeChips.tsx` (`product-session.md:474-476`).
- Card — HTML-приложение, которое агент пишет и которое работает в Node на Canvas (`docs/features/cards.md:3`).
- Run history показывает один Run на одной оси времени: Wave, Ticket, Stage, агенты, ожидания
  (`docs/features/flight-recorder.md:3-5`).

**2. Данные и механизмы.**

- Mind map нарисован React Flow. Вид Tree раскладывает ELK `mrtree` в Web Worker-е окна (`product-session.md:453-454`).
- Отклонённое решение на Mind map — пунктир и бледный цвет (`product-session.md:330-331`). Это тот же приём, что
  «skipped» у affectUI.
- Chip в чате стоит у сообщения, которое создало узел (`product-session.md:396-398`).
- «Спросить до реальных данных» в worfy — Approval policy: опасный запрос откладывается до ответа владельца (park).
  Shadow только пишет, что решил бы: `would-allow`, `would-deny`, `would-park` (`docs/features/auto-approval.md:21`).
  `git push` scheduled run-а всегда ждёт владельца (`.scratch/worfy-schedules/spec.md:145`).
- Card API: `worfy.workflow.get` — снимок Epic-ов и Ticket-ов только для чтения. Менять workflow Card не может
  (`cards.md:162-166`).
- Workflow-скрипты Claude Code (tool `Workflow`): worfy показывает запуск записью типа `workflow` с агентами под ней
  (`docs/features/sessions.md:670-671`, `src/shared/transcript/subagents.ts:31-34`; ADR-0035 — Subagent-ы
  workflow-скриптов в дереве под вызовом Workflow). Сам скрипт worfy не строит и не правит.

**3. Чего не хватает.**

- Модели автоматизации: шаги, ветки, вход и выход шага.
- Исполнителя шагов без Session. Schedule по решению владельца только стартует Session с точным prompt-ом
  (`.scratch/worfy-schedules/spec.md:113-114`).
- Тестового запуска на sample-данных. Shadow — про разрешения, не про данные.
- Logs шагов с Input и Output.

**4. Где могло бы жить.** Варианты:

- Вид по образцу Product Session: чат слева, схема справа на React Flow.
- Card на Canvas, которую агент строит и обновляет по ходу разговора.
- Чат Assistant-а: карточка Schedule в чате уже в плане (Ticket 09 Epic-а `worfy-schedules` — карточки Schedule у
  Assistant-а, открыт).

**5. Пересечение с планами.**

- Направление 3, принятое владельцем 2026-11-14: «работа приходит сама»
  (`docs/research/2026-11-13-competitors/README.md:1192`).
- Кандидат `worfy-triggers` 2026-11-20 стал регулярными проверками и обязанностями агента worfy (`README.md:853`,
  `:856`).
- `worfy-schedules` (время → Session) и `worfy-assistant` (событие → действие).

**6. Риски.**

- Имя «workflow» — шесть значений (раздел Workflow Builder, пункт 6).
- ADR-0002: worfy показывает и запускает workflow, но не владеет его состоянием
  (`docs/adr/0002-worfy-is-a-view-over-the-workflow.md:1`). Автоматизация со своими шагами — новое состояние worfy.
  Нужен новый ADR.
- Решение Q2 Epic-а `worfy-schedules`: Schedule только стартует Session (`spec.md:113-114`). Spec выносит «скрипт без
  модели» за рамки (`spec.md:179`). Шаги «request» и «condition» без модели идут против этого.
- Prompt injection. Текст, написанный по Slack или PR, может нести prompt injection. Schedules защищает показ всего
  текста до Accept (`spec.md:426-427`). Автоматизация, которая сама меняет свои шаги, этот показ теряет.
- Расход. Каждый шаг ИИ тратит Limits. У Assistant-а для этого есть дневной предел пробуждений, 1–200
  (`src/shared/assistant/app-tools.ts:128`). Тест на sample-данных добавляет вызовы.

**7. Размер (оценка).** L и больше: исполнитель шагов, модель данных, новый ADR. Узкий вариант — чат собирает Schedule
или правило Project-а и показывает его схемой — M.

## Workflow Builder (экран)

У affectUI: узлы из палитры (trigger, agent, tool, logic, action), у узла порты `out`, `yes`, `no`
(`ideas-affectui-pages.md:441-442`). Сама страница говорит: для сотен узлов нужен список правил с поиском (`:473`).

**1. Сегодня.** Конструктора нет. Части есть порознь:

- Schedule: время → Session с точным prompt-ом (`CONTEXT.md:476-477`).
- Duty Assistant-а: событие и порог → действия. У каждого действия режим On its own, Pre-approved, Ask me или
  Leave to me (`docs/features/assistant.md:239-247`, `:255-262`). Экран — Settings → Assistant → Duties
  (`assistant.md:288`).
- Правило Project-а: «после фоновой задачи с таким текстом и N минут тишины — пункт внимания». Экрана нет: «No screen
  edits these rules yet» (`assistant.md:250-253`). Схема — `src/shared/assistant/duties.ts:64-85`.
- Pipeline: Settings → Pipeline, 12 видов Stage, «with no conditions of the user's own»
  (`docs/features/workflow.md:393-394`).
- Шаблоны действий: какой текст шлёт Ship ticket или Run wave (`docs/features/projects.md:381-385`).

**2. Данные и механизмы.**

- Canvas: каждый вид Node-а — файл `*Node.tsx`, и он сам даёт пункт Canvas menu (`docs/features/canvas.md:194-195`,
  `src/renderer/canvas/nodes/index.ts:109`, `src/renderer/canvas/overlays/CanvasMenu.tsx:32`). Это готовый реестр
  для палитры.
- Виды линий тоже берутся из файлов (`src/renderer/canvas/extensions.ts:50`). Сейчас их два: `RoutedEdge` и
  `StepEdge`.
- Линии вычисляет worfy: Binding, блокеры, Subagent-ы (`src/renderer/canvas/edges/`). Руками связь ставится только
  drop-ом Node-а на Ticket или рамку (`docs/features/workflow.md:529-533`).
- Node-ы не перекрываются: брошенный Node встаёт на ближайшее свободное место (`canvas.md:81-83`).
- Второй граф на React Flow — Mind map с раскладкой ELK (`product-session.md:453-454`).

**3. Чего не хватает.**

- Портов и связей, которые тянут мышью.
- Модели «узел — настройки — ветки yes и no».
- Исполнителя, который проходит граф и подсвечивает шаги.
- Экрана правил Project-а, даже списком.

**4. Где могло бы жить.** Варианты:

- Свой вид со своей View button, как у вида Schedules (`.scratch/worfy-schedules/spec.md:317-320`).
- Canvas: Node-ы шагов через реестр `*Node.tsx`.
- Список правил с поиском в Settings → Assistant или в Project settings…. Такой вид для многих правил советует сама
  страница affectUI.
- Card, которая рисует уже существующие Duty и правила Project-а только для чтения.

**5. Пересечение с планами.**

- `worfy-pipeline` закрыт, 10 из 10.
- `worfy-assistant` — 26 из 27: Duty и правила Project-а.
- `worfy-schedules` — 7 из 15.
- Направление 3 и решение по `worfy-triggers` (`docs/research/2026-11-13-competitors/README.md:856`).

**6. Риски.**

- **Слово «workflow» уже значит шесть вещей:**
  1. процесс Epic-ов и Ticket-ов: раздел глоссария Workflow (`CONTEXT.md:69`), страница
     `docs/features/workflow.md:1-5`, Card API `worfy.workflow` (`cards.md:162-163`), ADR-0002;
  2. Workflow folder — папка с Epic-ами, Ticket-ами, HANDOFF и ADR (`CONTEXT.md:255-257`);
  3. группа Settings «Workflow»: Autopilot, Plan, Pipeline, Pull requests, Schedules
     (`docs/features/app-shell.md:675-679`);
  4. workflow-скрипт Claude Code, tool `Workflow` (`CONTEXT.md:329`, `sessions.md:670-671`, ADR-0035);
  5. поля Profile-а `workflow.ticket_skill`, `workflow.implementer_steps`, `workflow.finish`
     (`harness/skills/epic-wave/step-2-dispatch.md:67-68`);
  6. workflow CI GitHub (`CONTEXT.md:236`).

  «Workflow Builder» в worfy прочтут как правку Epic-ов или как редактор workflow-скриптов. Слова «Automation» нет ни
  в `CONTEXT.md`, ни в `docs/features/*.md`.
- «Trigger» в глоссарии — часть Duty (`CONTEXT.md:458`).
- Canvas. Связи руками идут против правила «линии вычисляет worfy» и против раскладки без перекрытий
  (`canvas.md:81-83`).
- Производительность. Budget кадра при стриминге — 16 ms на heavy-user fixture с деревом из 1700 Subagent-ов
  (`test/e2e/frame-budget.spec.ts:19-26`; `pnpm test:frames`, `package.json:21`). Граф на том же Canvas добавит
  Node-ы в этот сценарий.
- ADR-0002 и решение Q2 Schedules — те же, что у AI Chat / Workflow Builder.

**7. Размер (оценка).** L — редактор графа с портами, исполнитель, запуск с подсветкой шагов. S–M — экран правил
Project-а и Duty списком.

## Judge Bracket

У affectUI: 2, 4, 8 или 16 участников; матч — два ответа рядом, победитель, оценки и причина judge
(`ideas-affectui-pages.md:380`).

**1. Сегодня.**

- Judge есть только в eval-ах Harness (`pnpm eval:harness`, `pnpm eval:outcome`). Экрана в worfy нет. Итог — файлы
  `evals-history/*.json` и `*.md` в корне репозитория (`docs/features/harness.md:591-597`).
- Вердикт reviewer-а — chip VERIFIED или REJECTED на Node Subagent-а (`docs/features/sessions.md:641-642`). Это оценка
  одной работы, не сравнение.
- В mapping-worfy.md у Judge Bracket пары нет (`mapping-worfy.md:892-893`), у Parallel Attempts тоже (`:897`).

**2. Данные и механизмы.**

- Judge — `claude-opus-5-5` у всех grader-ов (`harness.md:583-585`; `.scratch/worfy-harness-eval/spec.md:206`).
- Judge scorer-а получает один ответ и отдаёт JSON с `pass` (`scripts/eval-outcome-lib.mjs:1041-1054`).
- Сводка сравнивает две ветки по долям: интервал Newcombe и точный test Fisher (`eval-outcome-lib.mjs:6`,
  `:1239-1240`).
- Пилот сравнивает ветки (worfy, Autopilot, Claude Code без plugin-а, auto mode) по задачам, test
  Cochran–Mantel–Haenszel (`spec.md:146-147`).
- Исход пилота решают скрытые test-ы (`spec.md:266`).
- Fork from here делает вторую Session от выбранного сообщения в той же папке (`sessions.md:244-246`). Это ручной
  способ получить вторую попытку.

**3. Чего не хватает.**

- Нескольких попыток одной задачи: N worktree-ов и N Session-ов.
- Попарного judge: «какой из двух ответов лучше и почему».
- Хранения матчей: победитель, оценки, причина.
- Экрана: сетка матчей и два ответа рядом.

**4. Где могло бы жить.** Варианты:

- Отчёт eval-а: Markdown рядом с `evals-history/` или Card, которая читает JSON отчёта.
- Run history, если попытки — часть Run-а.
- Ticket в Focus mode: попытки и их PR рядом.
- Changes view: diff двух попыток рядом.

**5. Пересечение с планами.**

- `worfy-harness-eval` — 17 из 22. Ticket 11 (отбор задач пилота) blocked. Ticket 12 (пилот) открыт.
- Направление 6, принятое владельцем 2026-11-14: несколько попыток одной задачи на разных моделях или Vendor-ах,
  выбор по test-ам и review (`docs/research/2026-11-13-competitors/README.md:1195`). Spec-а и Epic-а нет.
- Направление 8: модель-судья для запросов, которые уходят в Park (`README.md:1197`). Это одиночное решение, не
  сравнение.

**6. Риски.**

- Цена. Сетка из N попыток — N − 1 вызов judge. Judge — Opus (`harness.md:583-585`). Первая полная запись eval-ов —
  28 case-ов за 19.32 USD (`harness.md:596-597`). Потолок одного запуска — 100 USD (`harness.md:587-589`).
- Ошибки judge. Judge `claude-haiku-4-5` трижды ошибался так, что grader-ы переписывали (`spec.md:42`). Judge Tier 3
  SkillEvaluator засчитал успехом 15 из 15 известных провалов (`spec.md:450`).
- Мера. В пилоте исход решают скрытые test-ы, а не judge (`spec.md:266`). Выбор judge в сетке может спорить с test-ами.
- Две попытки в одной папке. Fork работает в той же папке (`sessions.md:244-245`): попытки правят одни файлы.
- Имя. «judge» уже есть в eval-ах (`JUDGE_MODEL`, `harness.md:585`) и в направлении 8. «Bracket» не занято.
- Публикация. Пилот публикует сырые результаты только после поиска token-ов и API key (`spec.md:234`). Ответы в сетке —
  тексты агентов, их надо проверять так же.

**7. Размер (оценка).** S — вид поверх готового JSON вердиктов, например Card. M — попарный judge в scorer-е eval-ов.
L — несколько попыток одного Ticket-а в worfy (направление 6).

## Что не проверено

- worfy не запускали. Всё — по `docs/features`, коду и spec-ам на main `2592c55aa`.
- Как начинается 5-часовое окно Claude: с первого запроса или по часам. В репозитории этого нет. От ответа зависит,
  можно ли рисовать «сессии» недели заранее.
- Сколько prompt-ов владельца повторяются 3 раза и больше, и какой они длины. Счёт читает transcript-ы, его не делали.
  Его можно сделать, как замер темы prompt-privacy: печатать только счётчики.
- Пишут ли Session-ы Agent SDK в `~/.claude/history.jsonl`. Видно только, что worfy этот файл не читает.
- Цена одного вызова «обобщить prompt» и одного попарного judge. Не мерили.
- Windows: развилки по платформе в модулях Start window, Work hours, поиска по transcript-ам и eval-ов не смотрели.
  Ticket 11 Epic-а `worfy-schedules` (фон и запуск при входе на Windows) открыт.
- Перекос попарного judge к первому ответу. В репозитории данных нет.
- Как шкала Run Window и неделя Schedules вели бы себя на Linked machine. Не смотрели.
- Компоненты affectUI описаны по [ideas-affectui-pages.md](ideas-affectui-pages.md): там прочитан текст страниц, живое
  превью не смотрели.
