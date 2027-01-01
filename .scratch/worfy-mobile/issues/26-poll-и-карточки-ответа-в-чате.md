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

- [x] раунд из пяти вопросов: варианты, своё слово, Advice, черновик после ухода из чата;
  - evidence: test-run pass · `xcodebuild test-without-building -only-testing:HandsUITests/PollTest` exit 0 · mac - · c9669a1b87695ef2be3cb2dbf577974524bc8b46
- [x] текст ответа на poll окно worfy прочитало как ответ;
  - evidence: test-run pass · `npm test --prefix mobile` exit 0 · mac - · c9669a1b87695ef2be3cb2dbf577974524bc8b46
- [x] начало раунда дальше прочитанного куска: чат дочитывает его сам;
  - evidence: test-run pass · `xcodebuild test-without-building -only-testing:HandsUITests/PollTest` exit 0 · mac - · c9669a1b87695ef2be3cb2dbf577974524bc8b46
- [x] на poll ответили на компьютере, пока он открыт на телефоне, — «Already answered».
  - evidence: test-run pass · `xcodebuild test-without-building -only-testing:HandsUITests/PollTest` exit 0 · mac - · c9669a1b87695ef2be3cb2dbf577974524bc8b46
- [ ] Верно всё из раздела «Для каждого Ticket-а» в [tickets.md](../tickets.md).
  - evidence: gate pass · `gate fast` exit 0 · mac - · c9669a1b87695ef2be3cb2dbf577974524bc8b46

## Итог

Сделано:
- правила заполненного poll-а вынесены в `src/shared/polls/draft.ts`, окно и телефон берут одни и те же;
- данные: заполнение, черновик, отправка, «Already answered», дочитывание до 4 MB (`mobile/test/chats.test.ts`, `chat-lines.test.ts`, `polls.test.ts`);
- карточка poll-а и карточки разрешения и вопроса в чате, переход «Open the chat» к раунду;
- страницы docs на обоих языках и `mobile/README.md`;
- Simulator, `PollTest`: все 4 теста зелёные; падение на выборе варианта (`toSorted`, в Hermes его нет) нашёл этот тест, оно исправлено;
- Simulator, `ChatTest`, `ProjectsTest`, `NeedsTest`, `OverviewTest`, `BackTest`: 43 теста зелёные;
- сняты все состояния poll-а и карточка вопроса в чате: светлая тема, тёмная и крупный текст;
- `--repeats 9` четырёх изменённых файлов `mobile/test/`: 125 тестов, exit 0;
- мутации: без `stands.is === 'open'` краснеют 4 теста, без `isAsked` и с `SEEK = 0` ещё 4;
- gate fast: первый запуск красный на трёх чужих тестах (`assistant-session-claude`, `docs-folder-later`, `pr-review-agent`), рядом
  работал Simulator. Отдельно они зелёные, второй полный запуск на том же commit-е зелёный.

Решения:
- Ответ уходит только в раунд, который компьютер показывает ждущим. Такой пункт появляется в конце хода агента, до этого карточку можно
  только заполнять. Если в заголовке вопроса скрыто значение (Masking), сравнивается число вопросов.
- Перед отправкой телефон ещё раз читает чат. Ответ идёт тем же `agent.send` с `answerText: true`, что и из окна, нового канала нет.
- Чат дочитывает сам не больше восьми кусков по 512 KB. Если раунда там нет, он говорит об этом.
- `drafts.json` хранит теперь и заполненное, и ответ в пути; в ответе есть заголовки вопросов. Остаются десять последних раундов чата.
- «Open again» из окна на телефоне нет: после обычного сообщения компьютер этот раунд ждущим уже не показывает.
- Поиск в `qmd`: решений против этого Ticket-а нет; учтены ADR-0131 и раздел «Polls» в `docs/features/sessions.md`.

Осталось:
- `ci-ok` на head PR: его ждёт orchestrator, поэтому последний пункт не отмечен;
- настоящий iPhone: поле над клавиатурой, переход к раунду и VoiceOver вслух;
- между последним чтением и отправкой есть короткое окно: если на компьютере ответят именно тогда, уйдут оба ответа. Закрыть его
  может только проверка на компьютере.
