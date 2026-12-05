# Идеи по образцам affectUI: как они ложатся на worfy

- **Дата:** 2026-12-04, main `2592c55aa`.
- **Вопрос владельца.** Он выбрал у affectUI 12 компонентов и экранов. Брать у них вид и идею, код не брать (покупка
  отменена). Цель — показать человеку скрытую работу агентов и помочь отлаживать workflow. Слова владельца: «пока
  агенты думают, то смотреть ему не на что». «А это одна из проблем на которую жаловались юзеры уже». К ним добавлены
  три кандидата, которых владелец принял: Context Map, Conflict Radar, Judge Bracket.
- **Статус:** исследование, не решение. Карта темы — [map.md](map.md).
- **Заметки агентов:**
  - [notes/ideas-affectui-pages.md](notes/ideas-affectui-pages.md) — что показывают 15 страниц affectUI и каких
    данных требуют. Вид выведен из текста страниц: живое превью не открывали;
  - [notes/fit-live-work.md](notes/fit-live-work.md) — видимость работы и отладка: что есть, какие данные, где встанет;
  - [notes/fit-time-prompts-automation.md](notes/fit-time-prompts-automation.md) — время, prompt-ы, автоматизации,
    Judge Bracket.
- **Что я перепроверил сам:**
  - `src/renderer/session/fold.ts:6-8`;
  - `src/shared/vendors/claude/events.ts:475-499`;
  - `src/renderer/session/Transcript.tsx:841-842`;
  - `test/e2e/frame-budget.spec.ts:18-26`;
  - `test/contract/main-thread-budget.test.ts:9-11`;
  - заголовок ADR-0002, строку ADR-0100:46, заголовок черновика `worfy-results`.

  Остальное взято из заметок агентов.
- **Размеры** — оценки агентов по чтению кода, не план Ticket-ов. S — 1–2 Ticket-а, M — 3–6, L — 7 и больше.

## Коротко

1. **Данные для большинства идей worfy уже получает, но не рисует.**
   - Шаги Subagent-ов приходят событиями, а Session view показывает только главный поток Session.
   - SDK отдаёт разбивку контекста по частям, а worfy берёт из неё пять чисел.
2. **Самое дешёвое и прямо про жалобу пользователей** — строка «сейчас» у каждого Session и Subagent. Она показывает, какой
   tool вызван, с каким файлом и сколько секунд идёт. Размер S, модель не нужна. Такая строка уже есть, но только у
   Product Session: `Reading map.md · 4 s`.
3. **Ещё два S:**
   - Context Map для Claude Code: разбивка уже приходит. У Codex её нет;
   - дуги возвратов Agent Loop в Run history: возвраты уже посчитаны как попытки `#N`, но только для Autopilot run.
4. **M:**
   - видимость и отладка: Agent Sequence, live-дорожки Agent Lanes, Agent State Machine, Conflict Radar, Agent Recap;
   - время и prompt-ы: Run Window, неделя Scheduled Runs только для чтения, Prompt Library без счёта повторов.
5. **L и больше:** Repo Map, Agent Overlap Map между людьми, счёт повторов prompt-ов, раскладка задач по неделе, оба
   экрана Workflow Builder.
6. **Три идеи упираются в прежние решения:**
   - Workflow Builder — в ADR-0002: worfy не владеет состоянием workflow;
   - раскладка задач по неделе — в ADR-0100: Run не выбирает Epic-и сам;
   - счёт повторов prompt-ов — в правила приватности Epic-а `worfy-prompt-privacy`.
7. **Имена.** Слово «workflow» в worfy уже значит шесть вещей. Для конструктора автоматизаций свободно слово
   «Automation». Слово «Library» уже занято черновиком `worfy-results`.
8. **Мой совет.** Первый Epic — «видно, что делает агент»: строка «сейчас», шаги Subagent-ов в Session view, Context
   Map. Потом отладка, потом время, потом Prompt Library. Automations — отдельной темой.

## 1. Что человек видит сейчас во время долгого хода агента

По [notes/fit-live-work.md](notes/fit-live-work.md):

- Session view показывает chip `busy`. После 10 минут без признаков жизни появляется `busy · quiet N min` с кнопками
  Interrupt и Restart (`docs/features/sessions.md:118-133`).
- В transcript текст идёт по мере записи. У вызова tool и у строки Subagent-а крутится спиннер `running`.
- Шаги внутри Subagent-а в transcript не попадают. Fold рисует только главный поток Session
  (`src/renderer/session/fold.ts:6-8`). Посмотреть шаги можно, только открыв transcript одного Subagent-а из rail. Он
  перечитывается раз в 2 с.
- Context meter меняется только после хода и после compaction.
- На Canvas у Session Node последний текст или `Working…`. У Subagent Node — задача, статус и таймер.
- Карточка Ticket-а весь ход стоит на Implementing. Stage меняется только на claim, PR, CI, mark, merge и done.
- Ближе всего к live — Run history открытого Autopilot run-а. Там полосы агентов растут до линии «сейчас». Единица в
  Run history — агент целиком, без шагов.
- Строка «что делает сейчас» есть только у Product Session и только пока идёт его ход
  (`src/renderer/session/Transcript.tsx:841-842`, `docs/features/product-session.md:97`).

## 2. Идеи и как они ложатся на worfy

### Видимость работы

| Идея | Что есть в worfy | Данные | Размер |
|---|---|---|---|
| Строка «сейчас» у Session и Subagent (первый шаг Agent Lanes) | только у Product Session | события вызовов tool уже приходят | S |
| Context Map | кольцо context meter с процентом | `getContextUsage()` отдаёт части контекста, worfy берёт пять чисел (`events.ts:475-499`) | S, только Claude Code |
| Agent Lanes, live-дорожки | Lanes в Work track: история за день и неделю | шаги Subagent-ов есть в событиях | M |
| Agent Sequence | нет | события и transcript-ы содержат все вызовы со временем | M |

### Отладка workflow

| Идея | Что есть в worfy | Данные | Размер |
|---|---|---|---|
| Agent Loop | Stepper на карточке Ticket-а, Run history | возвраты посчитаны как попытки `#N`, только в Autopilot run | S — дуги в Run history; M — счёт у любого Ticket-а |
| Agent State Machine | нет | история Stage вне Autopilot run не считается; смены состояния Session не пишутся | M |
| Conflict Radar | нет | попарной проверки открытых веток нет; `git merge-tree` пишет объекты в репозиторий | M |
| Judge Bracket | judge в `worfy-harness-eval` ставит pass или fail одному ответу; итоги лежат в `evals-history/`, экрана нет | попарного сравнения нет | S — вид; M — попарный judge; L — несколько попыток одного Ticket-а |

### Время

| Идея | Что есть в worfy | Чего нет | Размер |
|---|---|---|---|
| Run Window | Start window у Autopilot (целые часы), Work hours у Assistant (получасы, до 4 окон), время Schedule — всё в полях Select | шкалы, которую тянут мышью; общей модели времени для трёх настроек | S–M |
| Scheduled Runs | Epic forecast, дневная доля недели в Budget-aware, вид Schedules списком | 5-часового окна в прогнозе, оценки расхода scheduled run, истории в `limits.json` | M — неделя только для чтения; L — раскладка, против ADR-0100 |

### Prompt-ы

| Идея | Что есть в worfy | Чего нет | Размер |
|---|---|---|---|
| Prompt Library, выбор в любом чате | шаблоны действий в Project settings с 13 placeholders, меню «/», ↑/↓ по сообщениям одной Session, Copy | своих переменных пользователя; поле ввода — обычный `<textarea>` | M |
| После 3 повторов — предложить шаблон, потом встроить в Schedule | Schedule принимает prompt | индекс transcript-ов не хранит текст; нужно решение по приватности | L |

### Автоматизации

| Идея | Что есть в worfy | Чего нет | Размер |
|---|---|---|---|
| AI Chat / Workflow Builder | ближе всего Product Session (чат строит Mind map рядом) и Card | исполнителя шагов, запуска на пробных данных; Schedule по решению владельца только запускает Session | L и больше; нужен ADR вместо ADR-0002 |
| Workflow Builder | по отдельности: Schedule, Duty у Assistant, правила Project-а без экрана, Pipeline без условий пользователя | линии на Canvas считает worfy, руками их не рисуют | L; экран правил списком — S–M |

### Остальное

| Идея | Что есть в worfy | Данные | Размер |
|---|---|---|---|
| Agent Recap | Summary у Assistant: счётчики за 16 часов, утренняя сводка | лежат в трёх местах: Assistant, Work track, journal-ы Autopilot | M; пересекается с принятыми черновиками `worfy-results` и `worfy-project-panel` |
| Repo Map | нет | списка файлов с размером нет; в репозитории worfy 10 279 файлов | L; упирается в test кадров |
| Agent Overlap Map между людьми | нет | общего состояния для нескольких людей нет | L; по roadmap не раньше этапа E4 |

## 3. Общие ограничения

- **Производительность.** Любой live-вид должен пройти два test-а:
  - `test:perf`: блокировки main thread — p99 не больше 50 ms, ни одной дольше 200 ms
    (`test/contract/main-thread-budget.test.ts:9-11`);
  - `test:frames`: p99 кадра в пределах 16 ms, ни одного дольше 200 ms, пока Session стримит. Fixture — Session на
    142 MB и 1 700 Subagent-ов, пять из них работают (`test/e2e/frame-budget.spec.ts:18-26`). На Windows этот test
    пропускается (по заметке агента).
- **Приватность.** По черновику `worfy-prompt-privacy` события Session несут только замаскированный текст. Новые виды
  должны читать те же события.
- **Модель.** Вызов модели нужен только для текстовых summary. Всё остальное считается из событий, файлов и git.
- **Codex.** Разбивки контекста у Codex нет: Context Map будет только у Claude Code.

## 4. Мой совет

1. **Первый Epic — «видно, что делает агент».** Строка «сейчас» у каждого Session и Subagent, шаги Subagent-ов в Session
   view, Context Map. Это ответ на жалобу пользователей. Данные уже приходят, модель не нужна.
2. **Второй — отладка.** Дуги Agent Loop в Run history, история Stage для любого Ticket-а (основа Agent State Machine),
   Agent Sequence одного хода, Conflict Radar.
3. **Третий — время.** Одна шкала с линией «сейчас» для Start window, Work hours и времени Schedule. Неделя Scheduled
   Runs только для чтения.
4. **Prompt Library** без счёта повторов. Счёт повторов — после решения по приватности.
5. **Automations — отдельная тема Product Session.** Там нужны новый ADR вместо ADR-0002 и имя «Automation». Там же
   связь с принятым направлением «работа приходит сама» и с Epic-ом `worfy-schedules`.
6. **Не отдельными Epic-ами.** Agent Recap — дополнение к черновикам `worfy-results` и `worfy-project-panel`.
   Judge Bracket — экран итогов `worfy-harness-eval`. Repo Map и Overlap Map между людьми — отложить.

## 5. Что не проверено

- Вид affectUI выведен из текста страниц: живое превью никто не смотрел.
- Размеры — оценки агентов по чтению кода.
- Заполняет ли `getContextUsage({ detail: 'summary' })` все части разбивки: прочитаны только типы SDK.
- Сколько prompt-ов на деле повторяются 3 раза и больше.
- Как начинается 5-часовое окно лимитов Claude.
- Поведение на Windows.
