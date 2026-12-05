# affectUI: факты для решения о покупке Pro

Прочитано 2026-12-04

Как читал. Страницы /license, /terms, /refund, /privacy, /docs, /changelog на сервере отдают пустую оболочку. Текст рисует браузерный JavaScript. Я прочитал его из публичных файлов сайта: `https://www.affectui.com/assets/LicensePage-CWuZsFAG.js`, `https://www.affectui.com/assets/LegalPage-DCrlSVA6.js`, `https://www.affectui.com/assets/PricingPage-D7koqg_Y.js`, `https://www.affectui.com/assets/index-CkutvXn_.js`. Цитаты ниже взяты оттуда дословно. Файлы на диск не сохранялись.

## Главное

- Pro-файлы можно держать в публичном repository, но только "as part of" продукта с открытым кодом, с уведомлением affectUI в каждом Pro-файле. Наше приложение не имеет LICENSE, то есть формально не open source. Подходит ли это под условие, текст не говорит. Нужно письмо вендору до покупки.
- Это правило появилось недавно: changelog 2026-11-02, "The license now allows Pro items inside an open-source product, with the Pro notice kept". Условия обновлены 2026-11-03.
- Цены изменились сегодня. С 2026-12-04 по логике сайта "Individual $249 = всё Pro" заменён: Components $249 (только components), Complete $299 (всё), Team $699 (10 seats).
- Про AI-агентов, несколько машин и LLM в лицензии ничего нет.
- Каталог вырос с 13 до 282 items примерно за два месяца.

## 1. Тексты лицензий

Источники: `https://www.affectui.com/license` (простым языком), `https://www.affectui.com/terms` раздел 5 (обязывающая версия). Из `/license`: "The binding version is section 5 of our Terms of Service."

### 1a. Публичный repository

Из `/license`, список "You can":
- "Keep Pro code in private repositories, including one per client"
- "Use Pro items in an open-source product with a public repository – with the affectUI notice kept in those files"

Из `/license`, раздел вопросов:
- "Yes, as part of a product – an app, a tool, a website – even when its repository is public. Keep this notice at the top of each Pro file: “affectUI Pro – licensed under https://www.affectui.com/license, not under this project's open-source license. Don't copy it out of this project.” Anyone who forks your project may run it, but needs their own license to use the Pro files in anything else. Not allowed: an open-source UI kit, template or component library with Pro items."

Из `/license`, случай "Open-source app or tool":
- "Your product's repository may be public. Keep the affectUI Pro notice at the top of each Pro file – those files stay under the Pro license, not your project's open-source license."

Из `/terms` раздел 5:
- "Include them in an open-source product, also in a public repository, as part of that product. Each Pro file keeps the affectUI Pro notice at the top; those files stay under this license, not the project's open-source license, and may not be used outside that product without a license of one's own."

Запрет в тех же текстах:
- "Publishing Pro source on its own – as files, a package, a registry or a download"

Что это значит для нас. Все формулировки говорят об "open-source product". У нашего repository нет LICENSE. Текст не отвечает, считается ли такой публичный repository открытым продуктом. Это моё наблюдение, не цитата.

### 1b. Бинарник для пользователей

Из `/license`, "You can":
- "Ship it inside finished products – websites, apps, SaaS, client work"

Из `/license`, вопросы:
- "No. A license is only needed for the people who work with the Pro source code – designers and developers. Users of the finished product never need one."

Из `/terms` раздел 5:
- "Ship them as part of a finished product – a website, an app, a client project. People using that product don't need a license."

Слова "desktop" и "Electron" в текстах не встречаются. Прямого запрета на desktop-приложение нет.

### 1c. Конкуренты, шаблоны, builders, перепродажа

Из `/license`, "You can't":
- "Publishing Pro source on its own – as files, a package, a registry or a download"
- "Selling or giving away Pro items as a UI kit, template or component library – open source or not"
- "Building a page builder, design tool or similar product for others with Pro items"
- "Sharing your license, seat or access key, or using one seat for several people"

Из `/license`, случай "Website or page builder":
- "A tool whose main purpose is letting others create interfaces with Pro items is not covered."

Из `/terms` раздел 5:
- "Building a product whose main purpose is to let others create interfaces with Pro items, such as a page builder or a design tool."

Пункта про "competing products" как таковые я не нашёл. Запрещены kits, templates, libraries, builders, перепродажа и передача ключа.

### 1d. "One person"

Из `/license`, раздел Seats:
- "A seat is one designer or developer who works with the Pro source."
- "Team covers 10 seats; the buyer decides who holds them and can reassign a seat when someone leaves."

Из `/license`, вопросы:
- "As soon as two or more people work with the Pro code, take Team – it includes 10 seats you can assign and reassign. For more than 10 seats we set up a custom license."

Из `/terms` раздел 3:
- "Your personal access key for the CLI is yours alone. Don't share it, and create a new one if it leaks."

Про несколько машин одного человека и про AI-агентов, которые используют код, в лицензии ничего нет. Источник: `https://www.affectui.com/license`, `https://www.affectui.com/terms`.

### 1e. AI, LLM, MCP

В `/license` и `/terms` пунктов про AI-инструменты и LLM нет. Единственное упоминание MCP в правовых текстах, `/privacy`, раздел "Using Pro":
- "When a Pro member fetches Pro code – in the Code tab, with the CLI, through the MCP server or as a download – we note which account fetched which item and when. We don't store the IP address with it. We do this to spot misuse, such as shared access keys or mass downloads, to enforce the license, and to see which Pro items are used."

Из `/terms` раздел 9:
- "Don't try to get Pro source without a license, overload or scrape the site or registry, or get around access controls."

### 1f. Refund

Источник: `https://www.affectui.com/refund` и `/terms` раздел 8.

- "Pro is source code you receive the moment you pay. That's why purchases are final – with clear exceptions when something is on us."
- "If something you bought doesn't work as described and we can't fix it within 14 days, you get your money back."
- "If a Pro item doesn't do what its page says – it fails to install, throws errors in a supported setup, or behaves differently from its docs – email us with what you tried. We'll fix it or offer a working alternative within 14 days. If we can't, we refund the full purchase."
- "Charged twice, charged the wrong amount, or a technical error at checkout? We refund the wrong payment in full, no questions asked."
- "Bought Individual but meant another plan, or picked too many seats? Tell us within 14 days and we switch you to the right plan and settle the difference."
- Право отказа для потребителей ЕС: "For digital content this right ends once delivery starts, if you agreed to that."
- После возврата: "The license ends: please remove Pro source that isn't already part of a shipped product. Free items stay yours."
- Из `/license`: "Products you already shipped may keep their Pro code. Remove Pro source from anything that isn't shipped yet; the free items stay yours."

Прочие условия, важные для решения:
- Из `/terms` раздел 5: "“Lifetime” means for as long as we run affectUI. If we ever stop, you keep the right to use everything you received until then."
- Из `/terms` раздел 12: "We may update these terms ... We'll email you about important changes at least 30 days before they apply. Changes never take away rights you already paid for."
- Из `/terms` раздел 13: "Polish law applies."
- Из `/license`: "My case isn't listed here – what now?" "Write to us before you buy and describe what you're building. If your case needs a custom license, we'll set it up." Контакт: адрес для лицензий на сайте affectui.com (`https://www.affectui.com/terms`).

### Планы и цены (из кода сайта)

Источник: `https://www.affectui.com/assets/index-CkutvXn_.js` и `PricingPage-D7koqg_Y.js`. Статический текст `/pricing`, который вы уже читали, расходится с кодом.
- Код: `{announce:"2026-12-01...", from:"2026-12-04T00:00:00+01:00", components:249, complete:299}`. Сегодня 2026-12-04, значит действует новая схема.
- Components, $249: "All 169 components for AI products"; "Access key for CLI and MCP"; "Unlimited commercial projects".
- Complete, $299, "Most popular": "Everything in Components, plus: 55 complete app screens ... 16 blocks ... 31 illustrations ... 11 motion effects ... Pro agent skills ... ZIP downloads of the whole library".
- Team, $699: "Everything in Complete", "10 seats on one license".
- Старая схема в коде: Individual $199, Team $499, потом с 2026-11-06 Individual $249, Team $699. Black Friday −30% шёл с 2026-11-23 до 2026-12-01.
- Вывод: за $249 теперь нет screens, blocks, illustrations, motion. Для них нужен Complete $299. Я не проверял, что покажет checkout.

## 2. Free и Pro

Источник: `https://www.affectui.com/llms.txt` (у каждого item пометка "(Pro, …)" или "(Free, …)"). Итог совпадает с `https://www.affectui.com/pricing`: 75 free, 207 Pro, всего 282. Число 40 на /compare (из вашей заметки) ничем не подтверждено.

Счёт по разделам:

| Раздел | Free | Pro | Всего |
|---|---|---|---|
| Components | 51 | 118 | 169 |
| Screens | 0 | 55 | 55 |
| Blocks | 2 | 14 | 16 |
| Illustrations | 18 | 13 | 31 |
| Motion | 4 | 7 | 11 |

Все 55 screens помечены Pro. Это подтверждает free repository: в нём есть только папки components, blocks, illustrations, motion (`https://github.com/flohoeller/affectui`).

### Components: Free (51)

Avatar; Badge; Breadcrumb; Button; Card; Change Summary; Checkbox; Code Block; Color Picker; Comment Thread; Context Menu; Date Picker; Decision Inbox; Dialog; Dropdown Menu; Email Draft; Empty State; Filter Menu; Form Field; Hover Card; Icon Button; Kbd; Message Actions; Notification Stack; Number Input; OTP Input; Pagination; Popover; Profile Menu; Progress Tracker; Rating; Reaction Bar; Resizable; Scroll Area; Segmented Control; Select; Separator; Skeleton; Smart Recommendation; Spinner; Switch; Tag Input; Text Area; Text Field; Thinking Loader; Time Picker; Tips Panel; Toggle Group; Tool Call Card; Tooltip; Tree View

### Components: Pro (118)

Agent Branches; Agent Checkpoints; Agent Crew; Agent Cursors; Agent Finder; Agent Findings; Agent Flame Graph; Agent Fleet; Agent Graph; Agent Handoff; Agent Inbox; Agent Issue Stack; Agent Lanes; Agent Ledger; Agent Loop; Agent Metro Map; Agent Monitor; Agent Org Chart; Agent Overlap Map; Agent Plan; Agent Queue; Agent Recap; Agent Router; Agent Sequence; Agent State Machine; Agent Steering; Time Split; Agent Timing; Agent Trail; Agent Tree; Agent Workbench; AI Answer; Approval Card; Approval Gates; Autonomy Dial; Away Summary; Billing Schedule; Breakdown Chart; Case Model; Chat Composer; Cited Answer; Collaboration Stream; Combobox; Command Menu; Comments Panel; Commit Trail; Compact Breakdown; Conflict Radar; Context Compaction; Context Map; Context Window; Cost Waterfall; Critical Path; Data Table; Date Range Picker; Decision Card; Decision Loop; Decision Pipeline; Decision Table; Decision Tree; Deep Research Progress; Delegate Board; Diff Timeline; Dropzone; Experiment Card; Fallback Chain; Fan-out Grid; Flow Builder; Guardrail Funnel; Handoff Relay; Handoff Swimlanes; Inline Diff; Integration Picker; Integration Settings; Judge Bracket; KPI Chart; Latency Range; Memory Graph; Memory Panel; Metering Chart; Model Picker; Model Router; Model Usage; Parallel Attempts; Permission Request; Petri Net; Plan vs Actual; Project Card; Prompt Library; Rate Limit Planner; Reasoning Summary; Repo Map; Rerank List; Response Stream; Review Center; Root Cause Tree; Run Controls; Run Transit; Run Window; Running Now; Scheduled Runs; Setup Guide; Source Map; Stat Card; Stepper Form; Thinking State; Threat Model; Toaster; Token Budget; Token Flow; Tool Access Map; Tool Activity; Tool Calls Network; Trace Waterfall; Trend Chart; Usage Meter; Voice Session; Writing Assistant

Заметка: Combobox, Command Menu, Data Table, Dropzone, Date Range Picker, Toaster, Chat Composer, Stepper Form, Stat Card — Pro. Бесплатны Dialog, Dropdown Menu, Popover, Select, Tooltip, Tabs-подобного (Segmented Control, Toggle Group), Date Picker, Context Menu, Tree View, Code Block.

### Free GitHub repository

Источник: `https://github.com/flohoeller/affectui` (8 вызовов GitHub API).
- URL: `https://github.com/flohoeller/affectui`. Владелец: user `flohoeller`.
- License file: `LICENSE`, "MIT License", "Copyright (c) 2026 Florian Höller (adfects)". GitHub SPDX: MIT.
- Stars: 1115. Forks: 71. Не archived, public.
- Первый commit: 2026-10-03T19:58:09Z, "First release: 13 free components and illustrations".
- Последний commit: 2026-12-03T16:57:39Z, "Sync free items from affectUI (176656a)".
- Всего commits: 199 (по заголовку Link страницы commits).
- Содержимое: `.github`, `CONTRIBUTING.md`, `LICENSE`, `README.md`, `blocks`, `components`, `illustrations`, `motion`, `skills`.
- README: "Items marked Pro are part of affectUI Pro and are not in this repository; everything else installs from here for free."
- CONTRIBUTING: "The files here are generated: every free item is synced from the affectUI source whenever the site is updated."

## 3. Вендор и история

Источник: `https://www.affectui.com/imprint` (тот же `LegalPage` chunk) и `https://www.affectui.com/terms` раздел 1.
- Вендор: "Florian Höller, trading as adfects", Wrocław, Poland, VAT ID PL8982328320. Это физическое лицо с торговым именем. Imprint: "Business: design agency, trading as adfects".
- В `/terms`: "affectUI is run by Florian Höller, trading as adfects".

Changelog, `https://www.affectui.com/changelog`:
- Записей: 33.
- Первая: 2026-10-01, "affectUI goes live": "The first version of the library ... starting with Button".
- Последняя: 2026-11-29, "Faster on very large pages" (исправления производительности).
- Номеров версий в changelog нет. Записи имеют только дату и заголовок.
- Между 2026-11-12 и 2026-11-29 записей нет (17 дней).
- Темп: первые 12 дней (10-01 … 10-12) — 10 записей, в них десятки items. 2026-10-02 первые components и Pro. 2026-10-07 Screens. 2026-10-08 разом около 14 items. 2026-11-12 "Twenty-three basic components, free and in both styles".
- Рост каталога очень быстрый. Первый commit free repository 2026-10-03: 13 items. На 2026-12-04: 282 items. Это 282 за 2 месяца и 3 дня. Сайт создан 2026-10-01, repository 2026-10-03 (`created_at` 2026-10-03T19:58:10Z).
- Условия лицензии менялись внутри этого срока: 2026-10-07 "A license page that says in plain words what Pro allows"; 2026-11-02 разрешили Pro в open-source product; 2026-11-03 обновлены Terms; 2026-12-04 новая схема цен.

## 4. MCP server

Источник: `https://www.affectui.com/docs/ai` (текст из `index-CkutvXn_.js`), `https://www.affectui.com/llms.txt`.
- URL: `https://www.affectui.com/api/mcp`, Streamable HTTP. GET на него отвечает 405.
- Подключение: `claude mcp add --transport http affectui https://www.affectui.com/api/mcp`. Есть варианты для Cursor, VS Code, Codex.
- Инструменты: `search_components`, `list_components`, `get_component` ("docs, usage, props, install command"), `get_source`.
- Без ключа и без аккаунта: "Docs of every item are open." (раздел "Pro items through MCP").
- Для исходника Pro items нужен ключ: "For the source of Pro items, add your access key from Account → Downloads as a header – the same key the shadcn CLI uses".
- Пример: `--header "Authorization: Bearer aui_…"`.
- Ключ создаётся в аккаунте (вход по ссылке на email, `https://www.affectui.com/terms` раздел 3). Ключ входит в план: "Access key for CLI and MCP" (`/pricing` JS).
- Роль в продукте: "It is a development-time library connection. Your deployed product connects to its own tools and supplies runtime data to the installed React components." (`https://www.affectui.com/guides/mcp-ui-react`, текст в `llms-full.txt`). Это не MCP client SDK.
- Каждая выдача Pro-кода записывается на аккаунт на 12 месяцев (`/privacy`, раздел 4: "The record of fetched Pro items: 12 months").
- Free: бесплатный agent skill для Claude Code и Cursor, Pro: семь Pro skills (changelog 2026-11-10; `/docs/agent-skill`).

## 5. Screens, Blocks, Illustrations, Motion

Источник: `https://www.affectui.com/llms.txt`.

Количество: Screens 55 (все Pro), Blocks 16 (2 Free, 14 Pro), Illustrations 31 (18 Free, 13 Pro), Motion 11 (4 Free, 7 Pro).

### Screens (55, все Pro), подходящие для desktop-приложения с агентами

- Дашборды, run и задачи: Agent / Activity; Agent / Agents; Agent / Executions; Agent / Run Detail; Agent / Step Inspector; Agent / Tasks; Agent / Thread; Agent / Tool Calls; Agent / Orchestration; Agent Run / Handoffs; AI Chat / Agent Run; AI Chat / Run; AI Chat / Progress; AI Chat / Double Sidebar; AI Chat / Agents; AI Chat / Start; AI Chat / Overview; Evals; Kanban Board.
- Inbox и approvals: Agent / Inbox; Agent / Inbox Board; Agent / Permissions; Agent / Guardrails.
- Память, расписание, skills, расход: Agent / Memory; Agent / Schedules; Agent / Skills; Agent / Usage; Agent / Model Usage.
- Settings: Settings / General; Settings / Models; Settings / Notifications; Settings / Preferences; Settings / Privacy; Settings / Profile; Settings / Security; Settings / Teams; Settings / Billing.
- Onboarding: Onboarding; Onboarding / Website; Onboarding / Brand; Onboarding / Tone; Onboarding / Ready.
- Оболочка: App Shell Flat; App Shell Inset.
- Остальные (скорее не наши): Analytics; CRM; Folders / Detail; Folders / Overview; Integrations; AI Chat / Revenue Analyst; AI Chat / Spend Planner; AI Chat / Workflow Builder; AI Search / Prompt Explorer; AI Search / Regions; Workflow Builder.

Onboarding-экраны про настройку сайта (Website, Brand, Tone), поэтому по содержимому они вряд ли подойдут. Это моё предположение, содержимое экранов я не открывал.

### Blocks (16)

- Free: Logo Marquee; Testimonial Wall.
- Pro: Agent Gallery; Agent Overview; App Directory; Client Context; Invoice & Credit Note; KPI Board; Live Session; Metrics Dashboard; Mission Control; Mission Timeline; Pricing Plans; Revenue Chat; Run Inspector; Task Board.
- Подходят: Agent Overview; Mission Control; Mission Timeline; Live Session; Run Inspector; Task Board; Agent Gallery.

### Illustrations (31)

- Free (18): Agent Team; Cover Flow; DACH Region; Empty Calendar; Enrichment Orbit; Frost Cloud; Ghosted Chat; Glow Cloud; Integration Beam; Integration Grid; Layer Stack; Lead Sourcing; Logo Cluster; Model Orbit; Model Wheel; Side Folder; Tab Overload; Team Invite.
- Pro (13): Agent Mode; Glass Folder; Glow Keyboard; Inspect Agent Card; Inspect Composer; Integration Flow; Model Menu; Outreach Branches; Progress Pill; Project Flow; Voice Capture; Voice Orb; World Map Continental.
- Для empty states и onboarding могут пригодиться бесплатные Agent Team, Empty Calendar, Team Invite, Ghosted Chat.

### Motion (11)

- Free (4): Grid Background; Number Ticker; Shimmer Loader; Text Reveal.
- Pro (7): Apricot Gradient; Blur Crossfade; Gradient Floor; Gradient Text; Iris Gradient; Lagoon Gradient; Tilt Card.
- Это в основном декоративные эффекты для сайтов. Для приложения полезного мало.

## Не найдено

- Отдельного текста про AI-инструменты, LLM, coding agents, несколько машин одного человека. Искал в `/license`, `/terms`, `/refund`, `/privacy`, `/docs/ai`.
- Пункта про "competing products" под таким названием. Есть запреты на kits, templates, libraries, builders. Искал в `/license`, `/terms`.
- Страницы `/legal` (HTTP 404). Правовые тексты лежат в `/license`, `/terms`, `/refund`, `/privacy`, `/imprint`.
- Номеров версий продукта. Искал в `/changelog` и в README free repository.
- Нормального отдельного LICENSE-файла для Pro. Обязывающий текст — раздел 5 в `/terms`.
- Определения слова "open-source product". Искал в `/license`, `/terms`.

## Что не проверено

- Попадает ли наш публичный repository без LICENSE под "open-source product". Вендору не писал.
- Добавляет ли shadcn CLI или MCP server уведомление "affectUI Pro – licensed under …" в каждый Pro-файл. Pro-код не скачивал, ключа нет.
- Что показывает checkout и какую цену он берёт сегодня. Вывод про Components $249 / Complete $299 сделан из кода сайта (дата 2026-12-04 в условии), страницы я в браузере не открывал.
- Рисунок страницы `/pricing` в браузере. Статический HTML говорит "Individual $249", код — новую схему.
- Расхождение "40 items" на `/compare`. Страницу не перечитывал.
- Содержимое screens и blocks. Названия взяты из `llms.txt`, превью не смотрел.
- Совместимость с `@base-ui/react` и React 19.3. Сайт говорит "React 19", "no other dependencies" (`/docs`, `llms.txt`), на практике не проверял.
- Issues и Discussions free repository, активность вендора вне GitHub и X.
- Чтение GitHub: использовано 8 вызовов API из 10.
