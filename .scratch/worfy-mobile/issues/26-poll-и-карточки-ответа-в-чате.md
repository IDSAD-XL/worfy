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
- Simulator, `PollTest`: 3 теста из 4 зелёные; падение `toSorted` (в Hermes его нет) исправлено.

Дальше:
- `PollTest.testARoundIsFilledInLeftAndSent` после правки проверки выбранного варианта; `ChatTest`, `ProjectsTest`, `NeedsTest`, `OverviewTest`, `BackTest`;
- снимки в тёмной теме и с крупным текстом;
- мутации, `--repeats 9`, scanning tests, lint, gate fast, Code story, PR.
