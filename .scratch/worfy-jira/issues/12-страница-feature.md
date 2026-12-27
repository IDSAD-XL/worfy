# 12: Страница Feature `docs/features/jira.md`

Type: task
Status: open
Blocked by: 11, 14
Source: [spec.md](../spec.md), «Основной путь»; «Первая версия»; «Данные»; «Чужой текст и Masking»; «Wave-ы», Wave 10

Кто: агент. Глубина review — `medium`. Только документы.

## Что получает человек

Одна страница говорит, что умеет вид Jira, что уходит к модели, что остаётся на Machine и чего worfy не делает.

## Что строить

1. **`docs/features/jira.md`** по-английски (ADR-0088), **по влитому коду**, а не по spec-у: где они расходятся, верен код, а расхождение названо
   в «Итог». О чём страница:
   - подключение, выбор epic-а или задачи, «Start work», «What the agents will get», Triage, Research, экран разбора, «Questions for the
     team», «Plan it», изменения, задетые Ticket-ы, Needs you, строка в окне Autopilot-а, «Unlink»;
   - прямо: **worfy ничего не пишет в Jira и Confluence**; просмотр страниц Confluence может быть виден команде;
   - откуда числа: «in our trial», сколько epic-ов, что шкала — диапазон, а сдвиг от ответа — `rough`;
   - что лежит в `<Project data folder>/jira/`, что из этого содержит текст команды и настоящие значения, что удаляют «Unlink» и удаление Project-а;
   - что уходит Vendor-у модели, и что при выключенном Masking и «Detect only» текст уходит без замены; чего Masking не закрывает: имя внутри текста, если его нет в Own words;
   - защита от чужих инструкций и что она не ловит: ложное утверждение доходит до экрана;
   - «Read only» для Session-ов и что он не закрывает: connector claude.ai и свои серверы человека;
   - сбои: таблица состояний; Linked machine: что видно, что можно нажать, где входят в Jira;
   - чего нет: кнопки, которая показывает значение placeholder-а, Data Center, картинки и вложения, запись в Jira.
2. Строка в оглавлении `docs/features/README.md`.
3. Ссылки и поправки на страницах, которые этот Epic сделал неточными: `integrations.md` (второй потребитель и «Read only»), `masking.md` (вид Jira
   вызывает Masking сам), `storage-and-diagnostics.md` (папка `jira/`), `project-panel.md` (новые Ask-и), `autopilot.md` (строка в окне старта),
   `link.md`. Поправь только то, чего не сделали Ticket-ы поведения.

Примеры — придуманные: `PROJ-210`, `example.com`. Настоящих компаний, сайтов Jira и имён нет, снимков с настоящим текстом — тоже.

## Чего здесь нет

- Перевода в `docs/features/ru/` и статьи Guide: spec их не называет.

## Где в коде

- `docs/features/jira.md` (новый), `docs/features/README.md`
- `docs/features/integrations.md`, `docs/features/masking.md`, `docs/features/storage-and-diagnostics.md`, `docs/features/project-panel.md`,
  `docs/features/autopilot.md`, `docs/features/link.md`

## Готово, когда

- [ ] `node scripts/check-feature-docs.mjs` — exit 0; каждый названный файл и ADR существует.
- [ ] Страница говорит о каждом пункте списка выше; каждое число и предел сверены с константой в коде.
- [ ] Список tools чтения на странице совпадает со списком в `src/main/jira/client.ts`.
- [ ] `node scripts/check-personal.mjs` — exit 0.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
