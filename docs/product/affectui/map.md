# affectUI: купить ли библиотеку и что она говорит об уникальности worfy — карта

Тема Product Session `affectui`, начата 2026-12-04. Владелец нашёл библиотеку
[affectUI](https://www.affectui.com/components): «покрывает 100% нашего приложения, и даже больше». Два
вопроса владельца: если есть библиотека под приложения такого типа, значит ли это, что worfy не уникален?
И стоит ли купить её компоненты?

## Destination

Владелец решил две вещи, на фактах о лицензии, стеке, качестве и покрытии:

- покупать ли affectUI Pro (Individual $249 или Team $699, разово), брать только бесплатные компоненты
  (MIT) или не брать ничего;
- если брать, то как: код в worfy, образец вида для своего kit, источник идей для новых фич.

Отдельно владелец получил ответ про уникальность worfy с опорой на прежнее исследование рынка.

## Notes

- Факты, прочитанные 2026-12-04 на страницах сайта:
  - [/components](https://www.affectui.com/components): 169 компонентов React «for AI products and SaaS».
    Категории: agents, chat, inputs, data display, navigation, feedback, cards, buttons;
  - [/docs](https://www.affectui.com/docs): всего 282 позиции (components, screens, blocks, illustrations,
    motion). Каждая — один файл `.tsx` со стилями внутри: «no Tailwind, no animation library, no other
    dependencies». Ставится через shadcn CLI, copy-paste или MCP server;
  - [/pricing](https://www.affectui.com/pricing): 75 позиций бесплатно (MIT). Individual — $249 разово, «for
    one person», lifetime updates, unlimited commercial projects. Team — $699 разово;
  - [/compare](https://www.affectui.com/compare) в таблице пишет «40 items, MIT» — расходится с /pricing.
- Факты о worfy на 2026-12-04 (main `2592c55aa`):
  - репозиторий [IDSAD-XL/worfy](https://github.com/IDSAD-XL/worfy) публичный, файла LICENSE нет
    (`gh repo view`: `"visibility":"PUBLIC"`, `"licenseInfo":null`);
  - stack renderer-а: React 19.3, `@base-ui/react` 1.9.0, `@xyflow/react` 12.12 (canvas), свой CSS на design
    tokens, Tailwind нет ([package.json](../../../package.json));
  - Epic `worfy-ui-kit` (слой поведения Base UI под свой CSS) закрыт: `epic-status` печатает
    `closed · worfy-ui-kit 19/19`.
- Прежние решения владельца по UI — в теме [ui-overhaul](../ui-overhaul/map.md), 2026-11-11: без shadcn/ui и
  Tailwind; Base UI как слой поведения; вид можно брать у других продуктов (запрет `BRIEF.md:88` снят).
- Прежнее исследование рынка: [research-рынок-приложений-для-параллельных-агентов.md](../roadmap-worfy/research-рынок-приложений-для-параллельных-агентов.md)
  и `docs/research/2026-11-13-competitors`.
- Сводка исследования: [research-affectui.md](research-affectui.md), 2026-12-04. Заметки агентов:
  [notes/affectui-facts.md](notes/affectui-facts.md), [notes/affectui-components.md](notes/affectui-components.md),
  [notes/mapping-worfy.md](notes/mapping-worfy.md). Главное:
  - точная пара в affectUI есть у 14 из 212 поверхностей UI worfy (7%), ещё 35 закрывают общие primitives;
  - лицензия Pro разрешает публичный репозиторий как часть приложения, с пометкой в каждом Pro-файле;
  - с 2026-12-04 цены: Components $249, Complete $299, Team $699 (10 мест), разово;
  - компоненты — файлы примерно по 1 000 строк со своими стилями; виртуализации нет; Pro-код до покупки не виден;
  - отличие worfy — процесс (Ticket-файлы, волны, gate до PR, merge, Autopilot), а не вид.

- Идеи владельца по образцам affectUI и как они ложатся на worfy: [ideas-from-affectui.md](ideas-from-affectui.md),
  2026-12-04. Заметки агентов: [notes/ideas-affectui-pages.md](notes/ideas-affectui-pages.md),
  [notes/fit-live-work.md](notes/fit-live-work.md), [notes/fit-time-prompts-automation.md](notes/fit-time-prompts-automation.md).

## Decisions so far

Владелец, 2026-12-04:

- affectUI не покупать: «ты чутка охладил мой пыл насчет этой либы, покупка отменяется».
- Кандидаты в новые поверхности приняты: Context Map, Conflict Radar, Judge Bracket — «3 кандидата справедливо ты
  подметил».
- У affectUI брать вид и идею, не код: «Не в плане конкретной реализации из этой либы, ибо код мы не видим, а то как
  это выглядит визуально и какую идею за собой несет».
- Цель идей — показать скрытую работу агентов и помочь отлаживать workflow. «Пока агенты думают, то смотреть ему не на
  что». «А это одна из проблем на которую жаловались юзеры уже».
- Владелец выбрал 12 образцов:
  - компоненты: Agent State Machine, Agent Lanes, Agent Overlap Map, Agent Sequence, Agent Recap, Agent Loop, Repo
    Map, Run Window, Scheduled Runs, Prompt Library;
  - экраны: AI Chat / Workflow Builder, Workflow Builder.
- К Prompt Library владелец добавил фичу. Запоминать частые prompt-ы; после 3 повторов предлагать сохранить
  обобщённый шаблон; потом встраивать его в schedules или workflows; выбирать prompt из библиотеки в любом чате.
- Порядок идей принят: «Да, давай так». Первым идёт Epic «видно, что делает агент»: строка статуса у Session и
  Subagent-ов, шаги Subagent-ов в Session view, Context Map. Потом отладка, время, Prompt Library. Automations —
  отдельной темой.
- Черновик первого Epic-а: [drafts/worfy-agent-activity.md](drafts/worfy-agent-activity.md), 2026-12-04. Ждёт
  ответов на три вопроса в его конце и приёмки владельцем.
- Прототип к черновику: [prototype-agent-activity.html](prototype-agent-activity.html). Это три варианта Context Map и
  строка статуса во всех местах. Данные выдуманы, файл выбросить после решения.
- Черновик `worfy-agent-activity` принят: «Принимаю». Отдать его сначала критику владелец не стал. Перенос в Epic —
  [записка для Orchestrator-а](для-orchestrator-а-worfy-agent-activity.md). Место в очереди решает владелец.
- Отладка — три Epic-а: путь Ticket-а, ход агента (Agent Sequence), Conflict Radar. Начинаем с пути Ticket-а: «Да».
  Путь Ticket-а — для любого Ticket-а, не только в Autopilot run. Это допущение советника по принципу «статус всегда»,
  владелец ответил «Да» и не возразил. Agent State Machine делится: Ticket и его Stages — в пути Ticket-а, Session и её
  состояния — в ходе агента.
- Черновик пути Ticket-а принят 2026-12-04: «да». Перенос в Epic —
  [записка для Orchestrator-а](для-orchestrator-а-worfy-ticket-path.md). Ответы владельца на вопросы черновика:
  - чтение и квота GitHub: Ticket-ы в работе раз в 5 минут, остальное по запросу, на диске ничего — «Все да»;
  - возврат, у которого виден только новый commit, подписан «новый commit · причина неизвестна», и сводка Epic-а
    считает такие возвраты отдельно — «окей, давай так». Красный CI — не возврат: Ticket стоит на CI с пометкой
    `failing` (`src/shared/workflow/pipeline.ts:413`);
  - вид: путь — вариант A прототипа без вкладки Graph, сводка Epic-а — вариант A — «Согласен, граф тут не несет
    пользы». В черновике стало 8 Ticket-ов.
- Обзор Epic-а целиком (текст, связанные файлы, материалы, работа) владелец поднял 2026-12-04. Это отдельная тема
  [epic-overview](../epic-overview/map.md).

## Not yet specified

- Перенос черновика `worfy-agent-activity` в Epic делает orchestrator. Когда Epic начнётся, решает владелец. Ответы
  на три вопроса черновика, 2026-12-04:
  - вид Context Map — вариант A прототипа: «Давай А»;
  - seam-ы test-ов приняты: «Да, пойдет»;
  - строка статуса на карточке Ticket-а нужна всегда, в Autopilot run и без него: «Думаю что статус всегда должен
    быть вне зависимости от того автопилот это или нет, потому что даже простой промпт способен затянуть временя на
    десятки минут».
- Следующие темы по принятому порядку: отладка, время, Prompt Library, Automations.
- Отладка (начата 2026-12-04, «Давай сразу следующую»). Идеи: Agent Loop, Agent State Machine, Agent Sequence,
  Conflict Radar. Факты — в [notes/fit-live-work.md](notes/fit-live-work.md), разделы с теми же именами. Открытые
  вопросы:
  - ~~одним Epic-ом или тремя~~ — тремя, решено;
  - ~~для любого Ticket-а или только в Autopilot run~~ — для любого. Вне run-а возвраты сейчас не считаются: есть
    только флаг `rework` (`src/shared/workflow/pipeline.ts:239-240`), а ручной Run wave не пишет journal
    (`docs/features/autopilot.md:98-100`). Факты для черновика собирает агент: `notes/fit-ticket-path.md`;
  - черновик пути Ticket-а: [drafts/worfy-ticket-path.md](drafts/worfy-ticket-path.md), 2026-12-04. Факты —
    [notes/fit-ticket-path.md](notes/fit-ticket-path.md). Черновик принят 2026-12-04: «да». Перенос в Epic —
    [записка для Orchestrator-а](для-orchestrator-а-worfy-ticket-path.md), место в очереди решает владелец.
    [Прототип](prototype-ticket-path.html) с выдуманными данными выбросить после переноса;
  - ход агента — начат 2026-12-04: «давай просто следующий». Что происходило внутри одного хода агента: время каждого
    вызова tool, параллельные вызовы, повторы после ошибки, Subagent-ы внутри хода, состояния Session. Уже закрыто
    принятыми черновиками: строка «что делает сейчас» и live-шаги Subagent-а
    ([worfy-agent-activity](drafts/worfy-agent-activity.md)), Stages и возвраты Ticket-а
    ([worfy-ticket-path](drafts/worfy-ticket-path.md)). Факты — [notes/fit-live-work.md](notes/fit-live-work.md),
    разделы Agent Sequence и Agent State Machine, вариант (б). Единица — один ход одной Session с её Subagent-ами, от
    prompt до result: переключатель Transcript | Sequence в Session view и в view Subagent-а, вход из Run history,
    только события, которые worfy уже получает, без модели — «Да». Смены состояния Session записывать: маленький
    журнал на Session в папке данных worfy (состояние и время, какой вызов ждал permission, итог хода), без текста
    tools; вид — полоса и цифры на ходе, без диаграммы состояний — «да, согласен». Причина: в файле transcript-а нет
    длительности ожидания permission, событий `status` и итога хода (`src/shared/transcript/parse.ts`). Поправка
    2026-12-04: само решение по permission и кто ответил в файле есть, поле `permissionDecision` у каждого
    `tool_result`; журнал его не копирует (ADR-0005). Факты — [notes/fit-agent-turn.md](notes/fit-agent-turn.md). Agent Lanes входит сюда же:
    live-режим Work track — «Добавляем лайв режим в work track»; совет советника отложить его отклонён. Сейчас Work
    track читает данные при открытии и смене периода и за работой не следит (`docs/features/work-track.md:25-26`).
    Единица уточнена фактами [notes/fit-agent-turn.md](notes/fit-agent-turn.md): почти все Subagent-ы background и
    переживают ход «от prompt-а до result», поэтому ход — от сообщения человека до следующего, ходы Claude Code внутри —
    разделами, Subagent-ы — до своего конца — «вопрос 4 - да». Вид — вариант A [прототипа](prototype-agent-turn.html),
    sequence diagram: «вариант А самый подходящий, но можно сделать читаемей. Например названия файлов или команд от
    названий инструментов выделять». Прототип переделывается под новую единицу и читаемость. Черновик Epic-а —
    [drafts/worfy-agent-turn.md](drafts/worfy-agent-turn.md), 2026-12-04. Критик:
    [разбор](../critic/worfy-agent-turn-2026-12-04.md), вердикт Reorder; все три возражения приняты — «да», «да», «да».
    Стало 13 Ticket-ов в 7 волнах. Переделанный прототип: chip tool и моноширинный аргумент, ответ на строке вызова,
    полоса «Where time went» — «да прототип норм / берем все три». Черновик принят 2026-12-04: «принимаю». Перенос в
    Epic — [записка для Orchestrator-а](для-orchestrator-а-worfy-agent-turn.md), место в очереди решает владелец.
    [Прототип](prototype-agent-turn.html) с выдуманными данными выбросить после переноса;
  - Conflict Radar дешёвый (пересечение списков файлов) или точный (`git merge-tree`). Точный пишет объекты в
    репозиторий, а Changes обещает ничего не писать (`docs/features/changes.md:3-4`).
- Имя конструктора автоматизаций: «workflow» уже занято шестью смыслами, «Automation» свободно.
- Решение по приватности для счёта повторов prompt-ов.
- Нужен ли новый ADR вместо ADR-0002 для Automations, и пересмотр ADR-0100 для раскладки задач по неделе.

## Out of scope

- Переделка UI worfy целиком: решение темы `ui-overhaul` в силе, пока владелец его не пересмотрит.
