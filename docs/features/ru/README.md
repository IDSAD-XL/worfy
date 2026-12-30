# Документация Feature-ов worfy

> Перевод [английской версии](../README.md), commit `0a235377`.

Постоянная документация worfy в его нынешнем виде: как ведёт себя каждый Feature, по каким принципам работает и как
реализован. Feature — это возможность продукта, которой пользуется разработчик: Canvas, Terminal, Autopilot. Feature
живёт дольше любого Epic-а, и его меняют несколько Epic-ов, поэтому страницы организованы по Feature-ам, а не по
Epic-ам и Ticket-ам.

Страницы написаны для разработчиков, которые пользуются worfy, и для разработчиков, которые его меняют, на равных.
Читатель — разработчик: отдельного текста для остальных нет.

Английская версия: [docs/features/README.md](../README.md). Если термины незнакомы, начните с
[Concepts](concepts.md). Планов здесь нет: они в [roadmap](../../roadmap.md). Причины и история остаются в
[ADR](../../adr/) и в Ticket-ах, страница на них ссылается.

## Страницы

| Страница | Разделы |
|---|---|
| [Autopilot](autopilot.md) | Autopilot |
| [Autopilot faults and recovery](autopilot-faults.md) | Ожидания, остановки и восстановление: ожидание Limits, повтор после ошибки API, причины остановки, Fault scenario-и |
| [Starting Autopilot from a chat](autopilot-chat.md) | Команда `/worfy:epic-wave`, набранная в чате, canvas-инструмент `autopilot_start` и его просьба |
| [Auto-approval](auto-approval.md) | Auto-approval: режимы Off, Shadow, On и All, approval policy, park |
| [Run planning](run-planning.md) | Run mode и Epic forecast: Start window, budget Limits |
| [Flight Recorder](flight-recorder.md) | Run history: шкала времени run-а Autopilot |
| [Work track](work-track.md) | Work track: вся работа Project-а за Day, Week или Month |
| [Terminal](terminal.md) | Terminal, Terminal AI |
| [Cards](cards.md) | Card как файл, Card API, Canvas MCP |
| [Canvas](canvas.md) | Node и Layout, Find, вставка изображений |
| [Epic frames](epic-frames.md) | Epic frame, Done shelf |
| [Epic overview](epic-overview.md) | Epic overview: один Epic на всё окно, входы, вкладки Overview, Spec, Tickets, Materials и Work, материалы на месте и живой прототип, правка по разделам в Full mode и Silent mode, Save и Undo, что только для чтения, большой Epic, Linked machine |
| [Focus mode](focus-mode.md) | Focus mode |
| [Projects](projects.md) | Full mode и Silent mode, переключатель, просмотр ADR и HANDOFF |
| [Team reviewer](human-review.md) | Team reviewer: частный skill ревью Project-а голосом его команды, предложение, сборка, проверка и ежемесячное обновление |
| [Workflow](workflow.md) | Ticket и Epic на Canvas, Pipeline, Binding |
| [Changes](changes.md) | Чтение изменений Ticket-а: предмет, база, scope-ы, пределы, ничего не пишется в репозиторий; вид Changes во всё окно |
| [Evidence](evidence.md) | Evidence, privacy check, снимки и клипы |
| [Code stories](code-stories.md) | Code story: story PR, story Epic-а, story по кнопке, `story-check` и guard на merge; вид Story, вопрос к строке, Check yourself, отметки «прочитано» |
| [Sessions](sessions.md) | Session, Subagent |
| [Project panel](project-panel.md) | Старт окна на разговоре Orchestrator-а и «Open worfy on»; Project panel: её вкладки, Needs you и все виды Ask-ов, «Sent» и «Not recorded yet», In work, Context, место и полоса, «N need you» в sidebar, Linked machine |
| [Results and Library](results.md) | Result: Results в Project panel, её плитки, строка Code stories и 7 дней тишины; Library, её фильтр, поиск, дни и «Show older»; картинки Card-ов и прототипов и права страницы, с которой их снимают; просмотрщик прототипа; файлы Results Linked machine; Pinned Card и «+» |
| [Masking](masking.md) | Masking: категории и уровни, «Secrets» по умолчанию, где маскируется, поле ввода, чат и Linked machine, подсказки о границах, чего Masking не закрывает |
| [Habits](habits.md) | Habit: короткое постоянное указание владельца, хранение и пределы, как он доходит до Claude Code и Codex рядом с каждым сообщением, кто его не получает, чего он не снимает; chip «Habits · N» и его popover; «Don't ask this again» и его черновик |
| [MCP servers of a Session](mcp-servers.md) | Chip «MCP n/m» и его popover, Reconnect, Sign in, Turn off for this Session, Allow, подхват нового сервера, MCP inventory, статус в Project settings |
| [Integrations](integrations.md) | Integration: учётная запись сервиса, в который worfy входит и которую держит на Machine, каталог, token или страница входа сервиса, фильтр Tools и его цена, Project settings и Settings → Integrations, Autopilot, Health check, Linked machine |
| [Product Session](product-session.md) | Product Session, Mind map, критик перед приёмкой spec-а, продуктовые идеи, доля принятых советов |
| [Orchestrator modes](orchestrator-modes.md) | Меню Modes: Eco mode, Auto-approval, Auto-continue; продолжение ручного хода Orchestrator-а и его обратный отсчёт |
| [Vendors](vendors.md) | Vendor: Claude Code и Codex, driver каждого |
| [Transcripts и usage](transcripts-and-usage.md) | Transcript, Claude home, Memory, Limits |
| [Limits ledger](limits-ledger.md) | Куда ушли Limits: расход по Session, роли, Ticket-у, раунду, модели и Vendor, оценка доли недели, потери prompt cache |
| [Claude memory](claude-memory.md) | Claude memory: раздел Settings с поиском, правкой и удалением, индекс против своих пределов, guard в Session без человека, правила Harness |
| [Gate и GitHub](gate-and-github.md) | Gate, Gate full, Failure records, badge-ы PR и CI |
| [Pull requests](pr-inbox.md) | PR inbox: открытые PR пользователя и запросы ревью Project-а, нити ревью, раздел sidebar |
| [Assistant](assistant.md) | Assistant: собственный агент worfy над всеми Project-ами Machine; включение и знакомство, его раздел (Waits, Summary, Journal, Chat), Duty и Action mode, Check Slack, Jira и CI основной ветки, пробуждения, дневной предел и расход, его уведомления, Linked machine |
| [Acceptance](acceptance.md) | Acceptance: ручные пункты всех Project-ов, которые ждут владельца, их Evidence и строка Stable copy, Pass и Fail, входы, Linked machine |
| [Schedules](schedules.md) | Schedule и scheduled run: вид Schedules, редактор и карточки чата, согласие и Needs Accept, правило и его пояс, порог Limits, worktree и ветка run-а, сон и catch-up, сбои и что видит пользователь, Linked machine, Windows |
| [Browser](browser.md) | Browser, Browser profile |
| [Link](link.md) | Machine, Linked machine |
| [App shell](app-shell.md) | Sidebar, Command palette, shortcuts, menu, Settings, theme |
| [Notifications](notifications.md) | уведомления |
| [Onboarding](onboarding.md) | First run, Getting started, Demo project |
| [Storage и диагностика](storage-and-diagnostics.md) | папка данных, diagnostics |
| [Ежедневные Report-ы](insights.md) | Report и Diagnosis: что worfy отправляет своему разработчику о своих ошибках и о том, чем пользуются, чего там нет, как посмотреть и выключить, toast «Fixed: …» |
| [Harness](harness.md) | установка из приложения, plugin |
| [Updates](updates.md) | Update, Available update |
| [Skills, agents and hooks](skills-agents-and-hooks.md) | skills, агенты, hooks |

Страница, которая ещё не написана, содержит заголовок и одну строку об этом. PR, который пишет страницу, заменяет эту
строку и индекс не правит.

## Шаблон раздела

Страница описывает один Feature или несколько близких, каждому — свой раздел. В разделе три блока, порядок идёт от
пользователя к коду, поэтому один раздел отвечает обоим читателям:

- **Behaviour** — что видит и делает разработчик, состояния, ограничения. Без путей к файлам.
- **How it works** — принципы и модель. «Почему так» — одна-две фразы и ссылка на ADR.
- **Implementation** — модули и точки входа с путями, поток данных, главные test-ы. Без номеров строк и без копий
  сигнатур: они устаревают первыми.

Отличия платформ и работа на Linked machine идут подзаголовком внутри нужного блока (`On a Linked machine`). Отдельной
страницы у Windows нет, а Linux не описывается: пакета для него нет. Для Feature с многими состояниями внутри Behaviour
разрешены подзаголовки и таблицы. Конкретные числа на странице остаются.

Страница описывает только настоящее: без changelog и без пересказа ADR. Источник страницы — код и test-ы, утверждение,
которое они не подтверждают, на страницу не попадает. Расхождение страницы и кода — баг, который чинят. Скриншотов нет:
они устаревают, и их никто не проверяет. Страница больше примерно 400 строк делится на две.

## Форма путей

Проверка путей в `pnpm lint` (её добавляет Ticket 02 Epic-а `worfy-feature-docs`) читает эту форму на английских
страницах `docs/features/*.md` и падает, только если пути нет. Путём считаются две вещи:

- inline code без пробелов, который начинается с `src/`, `test/`, `scripts/`, `harness/`, `docs/`, `build/` или
  `.github/`; он читается от корня репозитория;
- относительная ссылка Markdown на файл репозитория; она читается от папки страницы. Внешние адреса не считаются, а
  часть после `#` в путь не входит.

Код внутри fenced-блоков не читается. Токен с `<`, `>`, `*` или `{` считается шаблоном и пропускается. Русские файлы
проверка не читает: перевод вправе отставать, и отставший перевод не должен ломать lint после rename.

## Перевод

Английская версия — единственный источник ([ADR-0088](../../adr/0088-feature-pages-in-english.md)). PR, который меняет
поведение Feature, правит только английскую страницу. Термины и названия UI на обоих языках остаются английскими.

Русская версия лежит в `docs/features/ru/` и может отставать. Об этом говорит первая строка под заголовком, она видна
при чтении на GitHub:

```markdown
> Перевод [английской версии](../autopilot.md), commit `1a2b3c4d`.
```

Commit — это последний commit, менявший английский файл, с которого сделан перевод. В первой версии страницы английский
и русский файлы вливаются одним PR. Merge в этом репозитории идёт через squash, поэтому SHA этого commit-а заранее
неизвестен, и шапка несёт слово `same-pr`:

```markdown
> Перевод [английской версии](../autopilot.md), commit `same-pr`.
```

`same-pr` значит: перевод соответствует английской версии на том commit-е, который последним менял русский файл.
Отставание такой страницы считается от этого commit-а. Любая отдельная правка перевода, включая пакетное обновление,
заменяет `same-pr` настоящим SHA: английский файл к этому моменту уже в `main`, его commit известен. Иначе новая правка
сдвинула бы точку отсчёта и скрыла бы отставание.

Скрипт отчёта (Ticket 02 Epic-а `worfy-feature-docs`) печатает страницы, у которых английская версия ушла вперёд от
commit-а в этой строке. Агент обновляет такие переводы пачкой. У страницы, которая ещё не написана, такой строки нет ни
на одном языке.
