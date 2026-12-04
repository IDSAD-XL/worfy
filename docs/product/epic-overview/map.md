# Обзор Epic-а: открыть Epic целиком и прочитать его — карта

Тема Product Session `epic-overview`, начата 2026-12-04 из темы [affectui](../affectui/map.md). Владелец: «не хватает
овервью по эпику, в ворфи нельзя открыть эпик целяком что бы прочитать его текст, все связанные файлы, материалы,
работу и т.д. Это более понятный человеку вью, потому что эпики дробятся на много тикетов каждый из которых
просматривать человеку лень».

## Destination

Владелец решил три вещи:

- что показывает обзор Epic-а: текст, Ticket-ы, связанные файлы, материалы, работа;
- где обзор открывается;
- как обзор связан с соседними поверхностями.

Владелец принял черновик Epic-а для обзора.

## Notes

- Соседние поверхности, которые нужно сверить:
  - Epic frame на Canvas: [docs/features/epic-frames.md](../../features/epic-frames.md);
  - панель Project-а — принятый черновик
    [worfy-project-panel](../claude-projects-parity/drafts/worfy-project-panel.md), строки работы сгруппированы по Epic-ам;
  - Epic `worfy-results`, «что получилось» — черновик [worfy-results](../claude-projects-parity/drafts/worfy-results.md);
  - Code story Epic-а: [docs/features/code-stories.md](../../features/code-stories.md);
  - сводка возвратов Epic-а в черновике [worfy-ticket-path](../affectui/drafts/worfy-ticket-path.md).
- Факты о том, что worfy показывает про Epic сейчас и где лежат части Epic-а, собирает агент. Заметка —
  `research-что-есть-про-epic.md` в этой папке.

## Decisions so far

- Пока нет.

## Not yet specified

- Что входит в обзор и откуда берётся каждая часть.
- Где обзор открывается: из Epic frame, из панели Project-а, отдельным окном.
- Нужен ли обзор и закрытым Epic-ам.
- Как обзор связан со сводкой возвратов из черновика `worfy-ticket-path` и с Epic-ом `worfy-results`.

## Out of scope

- Пока нет.
