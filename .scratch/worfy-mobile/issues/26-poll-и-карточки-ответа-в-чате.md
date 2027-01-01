# 26: Poll и карточки ответа в чате

Type: task
Status: open
Blocked by: 05, 06
Source: [spec.md](../spec.md); порядок — [tickets.md](../tickets.md)

Кто: агент. Глубина review — `high`. Размер — M. Номера строк — по commit-у `e7f48acec`, места искать по словам.

## Что получает человек

Отвечает на раунд вопросов и на открытый запрос прямо в чате.

## Что строить

Карточка poll-а на `src/shared/polls/` и истории чата; карточки вопроса и разрешения из 06 на месте строки «Waits for you»; «Open the chat» у poll-а прокручивает прямо к нему.

## Готово, когда

- [ ] раунд из пяти вопросов: варианты, своё слово, Advice, черновик после ухода из чата;
- [ ] текст ответа на poll окно worfy прочитало как ответ;
- [ ] начало раунда дальше прочитанного куска: чат дочитывает его сам;
- [ ] на poll ответили на компьютере, пока он открыт на телефоне, — «Already answered».
- [ ] Верно всё из раздела «Для каждого Ticket-а» в [tickets.md](../tickets.md).

## Итог

Работа идёт, PR ещё нет.

Сделано:
- правила заполненного poll-а вынесены в `src/shared/polls/draft.ts`, окно и телефон берут одни и те же;
- данные: заполнение, черновик, отправка, «Already answered», дочитывание до 4 MB (`mobile/test/chats.test.ts`, `chat-lines.test.ts`, `polls.test.ts`);
- карточка poll-а и карточки разрешения и вопроса в чате, переход «Open the chat» к раунду;
- страницы docs на обоих языках и `mobile/README.md`;
- Simulator, `PollTest`: все 4 теста зелёные; падение на выборе варианта (`toSorted`, в Hermes его нет) нашёл этот тест, оно исправлено;
- снимки всех состояний poll-а в светлой теме просмотрены;
- `--repeats 9` четырёх изменённых файлов `mobile/test/`: 125 тестов, exit 0;
- мутации: без `stands.is === 'open'` краснеют 4 теста, без `isAsked` и с `SEEK = 0` ещё 4.

Дальше:
- `ChatTest`, `ProjectsTest`, `NeedsTest`, `OverviewTest`, `BackTest` в Simulator;
- снимки в тёмной теме и с крупным текстом;
- scanning tests, lint, gate fast, Evidence, Code story, PR.
