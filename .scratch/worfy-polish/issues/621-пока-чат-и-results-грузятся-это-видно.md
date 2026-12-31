# 621: пока история чата и Results грузятся, это видно

Type: task
Status: open
Blocked by: None — can start immediately
Source: владелец, 2026-12-31: «Непонятно, это баг или подгрузка идёт. … На все подобные места давай лоадер и скелетоны, чтобы юзер видел, что происходит загрузка»

Глубина review — `medium`.

## Что получает человек

Открыл большой чат, свой или другого компьютера, — видит серые контуры сообщений и слова, что история загружается. То же в Results: контуры плиток вместо пустого места. Пустой экран значит одно: там и правда ничего нет.

## Что сейчас

- `src/renderer/session/Transcript.tsx:1732`: без строк чат пишет «No messages yet». Пока история читается, строк тоже нет, и человек видит неправду. `useSessionTranscript` уже знает разницу (`loaded`, `found`, `error`, `kept`), но `SessionPanel` (`src/renderer/session/SessionView.tsx`) её не передаёт.
- `src/renderer/project-panel/Results.tsx:107`: пока список не прочитан, секция не рисует ничего. Отказ `results.get` выглядит так же, навсегда.
- `src/renderer/results/Library.tsx:460`: одна строка «Reading the Results…».
- Общего спиннера и скелетона нет: у Epic returns, Ticket path, Update и pull request review по своей анимации.

## Что делаем

1. В `src/renderer/theme/kit/` два компонента: `Spinner` (короткое действие, рядом со словами) и `Skeleton` (контуры того, что появится). Свои анимации четырёх мест выше заменить на `Spinner`.
2. Общие правила:
   - появляется, если ждать дольше 150 ms, чтобы быстрый ответ не мигал;
   - контуры занимают место будущих строк или плиток, прокрутка и высота не прыгают;
   - после 5 секунд рядом слова: «Still loading» и имя компьютера, когда данные идут с Linked machine;
   - движутся только `opacity` и `transform`; при `prefers-reduced-motion` и в скрытом окне анимации нет;
   - для screen reader-а: `aria-busy` и одно сообщение в status region, сами контуры `aria-hidden`.
3. Чат: четыре состояния — читается, не прочитался (причина и Retry), пуст («No messages yet»), есть строки. Копия от прошлого показа (`kept`) видна сразу, без контуров. «Load earlier» во время чтения показывает `Spinner`. То же в чате Subagent-а, Assistant-а и в Product Session.
4. Results в Project panel и в библиотеке: контуры плиток, пока список не прочитан; отказ — причина и Retry; у плитки, чья картинка ещё едет, контур на месте картинки.

Почему чтение долгое, решает ticket 619; здесь — только что видно в это время.

## Готово, когда

- [ ] Test: история чата не прочитана — контуры и нет слов «No messages yet»; прочитана и пуста — слова есть; отказ — причина и Retry, который читает снова.
- [ ] Test: те же состояния у Results в Project panel и в библиотеке; отказ `results.get` виден.
- [ ] Test: ответ быстрее 150 ms не показывает контуров; через 5 секунд есть слова, с именем компьютера для Linked machine.
- [ ] Test: появление строк не сдвигает конец чата; `prefers-reduced-motion` убирает движение.
- [ ] Снимки в `.scratch/worfy-polish/evidence/`: чат, Results и библиотека во время загрузки, светлая и тёмная тема.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.

## Где в коде

- `src/renderer/theme/kit/`
- `src/renderer/session/{SessionView,Transcript}.tsx`, `src/renderer/claude-home/useClaudeHome.ts`
- `src/renderer/project-panel/{Results.tsx,results-store.ts}`, `src/renderer/results/Library.tsx`
