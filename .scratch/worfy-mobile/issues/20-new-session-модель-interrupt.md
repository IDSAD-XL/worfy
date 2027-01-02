# 20: New Session, модель, Interrupt

Type: task
Status: done 2027-01-02T00:52Z
PR: #3740
Blocked by: 05
Source: [spec.md](../spec.md); порядок — [tickets.md](../tickets.md)

Кто: агент. Глубина review — `medium`. Размер — M. Номера строк — по commit-у `e7f48acec`, места искать по словам.

## Что получает человек

Начинает работу с телефона и меняет модель.

## Что строить

Канал `sessions.models` (`src/shared/ipc/sessions.ts`, `src/main/ipc/sessions.ts`), экран New Session, меню чата: Model и effort, Open Project, Interrupt.

## Готово, когда

- [ ] отказ на любом из трёх вызовов (создать, модель, сообщение) не теряет текст и не создаёт второй Session при повторе;
  - evidence: test-run pass · `node scripts/vitest-electron.mjs mobile/test/new-session.test.ts --config mobile/vitest.config.ts --repeats 9` exit 0 · mac - · 713de2e5e56c9e43509d3d69484fd0bc87a1034f
  - evidence: review pass · PR #3738 · - - · b5fcbbd27c8c5fb324f488d5b56839cee763f22a
- [ ] Interrupt с фоновыми задачами говорит, сколько их, и шлёт `endTasks`;
  - evidence: test-run pass · `npm run uitest` NewSessionTest with large text, exit 0 · mac - · 713de2e5e56c9e43509d3d69484fd0bc87a1034f
  - evidence: review pass · PR #3738 · - - · b5fcbbd27c8c5fb324f488d5b56839cee763f22a
- [ ] worfy без `sessions.models`: строки Model нет, остальное работает.
  - evidence: test-run pass · `npm run uitest` NewSessionTest/testAnOlderWorfyAndReadOnly exit 0 · mac - · 713de2e5e56c9e43509d3d69484fd0bc87a1034f
  - evidence: review pass · PR #3738 · - - · b5fcbbd27c8c5fb324f488d5b56839cee763f22a
- [ ] Верно всё из раздела «Для каждого Ticket-а» в [tickets.md](../tickets.md).
  - evidence: review pass · PR #3738 · - - · b5fcbbd27c8c5fb324f488d5b56839cee763f22a
  - evidence: test-run pass · `npm test --prefix mobile` exit 0 · mac dev · 10d3db6318a38def8d57a803ca448bd76dcc5f02

## Итог

- **До кода.** Один запрос qmd: решений против этого Ticket-а нет.
- **Что получил человек.** «New Session» на странице Project-а: первое сообщение, модель, effort, Start. Написанное и выбранное остаётся, если уйти со страницы или если приложение закрылось. Три точки вверху чата: модель и effort со следующего сообщения, Open Project, Interrupt, пока идёт turn.
- **Три вызова.** Текст и выбор лежат в `drafts.json`. Перед первым вызовом туда пишется, что чат создаётся, после ответа — Node чата. Поэтому следующее нажатие продолжает тот же чат. Если ответа на «создать» не было, второй чат сам не создаётся: страница так и говорит, ведёт в Project и создаёт новый, только когда человек сказал, что его нет.
  Третий вызов — обычная отправка чата: отказ или «May have been sent» видны уже на странице чата, в той же Session.
- **Откуда модели и чего это стоит.** Из идущей Session того же Vendor и account, иначе последний список с запуска worfy, только в памяти. Процесс ради списка не запускается. Вход Vendor-а без идущей Session спрашивается как в `sessions.vendors`: у Codex это может запустить короткий процесс. Пока списка нет, предлагается модель по умолчанию. Ответ не называет account, email и пути.
- **Interrupt.** Слова и правило окна, общий файл `src/shared/agent/background-work.ts`. Без фоновых задач вопроса нет. «stops» сказано только про Claude Code, иначе «may stop». Без ответа ничего не посылается второй раз.
- **Отличия от прототипа.** Session работает в папке Project-а, а не в своей копии, и страница это говорит. Выбора Project-а нет: страница открывается со страницы своего Project-а. «Results of this chat» — Ticket 14. У Product Session строки Model нет: main отказывает ей в другой модели. У моделей нет описаний: компьютер их не называет.
- **Найдено при проверке.** Клавиатура закрывала модели после выбора: теперь она уходит. С крупным текстом вопрос перед Interrupt открывался уже прокрученным: теперь с заголовка.
- **Проверено.** `mobile/test/new-session.test.ts`, 25 test-ов против настоящего `LinkService`, и с `--repeats 9`. Шесть UI test-ов `NewSessionTest` в светлой и тёмной теме и с крупным текстом, снимки просмотрены рядом с прототипом. Четыре нарочные ошибки (обрыв как отказ, созданный чат забыт, Interrupt без вопроса, модели чужого account-а) — test-ы красные на каждой.
- **Исправлено после review.** Каждое сначала с красным test-ом в `mobile/test/new-session.test.ts` (теперь 39), в Simulator-е не снято.
  1. Новое задание не уходит в чат, созданный для прошлого Start: если в нём уже что-то сказано (есть `sdkSessionId` или идёт turn), создаётся новый. Пока такой чат ждёт, страница говорит, что Start продолжит его.
  2. Interrupt у Codex спрашивает и про агентов идущего turn-а: они в `claudeHome.subagents`, а не среди фоновых задач. Если их или Vendor-а узнать не удалось за 2 секунды, он тоже спрашивает. Правило «кто работает» общее с окном: `subagentsAtWork`.
  3. Effort, выбранный без модели, помнит своего Vendor-а и к другому не переходит.
  4. Черновик, который уже лежал в созданном чате, не теряется: уходит только первое сообщение, остальное остаётся в поле; при отказе там оба текста.
- **Вне следа.** `modelChange` переехал из `Pickers.tsx` в `src/shared/agent/settings.ts`: правило одно для окна и телефона.
- **Известные пределы.** После запуска worfy, пока ни одна Session не работала, телефон видит одну модель по умолчанию. Пустой чат после обрыва человек находит в списке сам. Если уйти со страницы, пока чат создаётся, он появится в списке Project-а, но сам не откроется.
- **Не проверено.** Настоящий iPhone, VoiceOver на слух.
