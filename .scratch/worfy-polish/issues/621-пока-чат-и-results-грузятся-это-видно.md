# 621: пока история чата и Results грузятся, это видно

Type: task
Status: done 2026-12-31T09:37Z
PR: #3721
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/chat-loading.test.tsx --repeats 9` exit 0 · mac - · 7119d2712435a1a15f7e0da43dda266354ba6d51
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/chat-loading.test.tsx --repeats 9` exit 0 · mac - · 146d07966985a8bda034874318a1927fc63d19c5
  - evidence: review pass · PR #3711 · - - · 48b65e5d0eeb642c3a2636f09e6a4f61e47f4083
- [ ] Test: те же состояния у Results в Project panel и в библиотеке; отказ `results.get` виден.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-panel-results.test.tsx --repeats 9` exit 0 · mac - · 7119d2712435a1a15f7e0da43dda266354ba6d51
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/library-view.test.tsx --repeats 9` exit 0 · mac - · 7119d2712435a1a15f7e0da43dda266354ba6d51
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-panel-results.test.tsx --repeats 9` exit 0 · mac - · 146d07966985a8bda034874318a1927fc63d19c5
  - evidence: review pass · PR #3711 · - - · 48b65e5d0eeb642c3a2636f09e6a4f61e47f4083
- [ ] Test: ответ быстрее 150 ms не показывает контуров; через 5 секунд есть слова, с именем компьютера для Linked machine.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/kit-skeleton.test.tsx --repeats 9` exit 0 · mac - · 7119d2712435a1a15f7e0da43dda266354ba6d51
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/kit-skeleton.test.tsx --repeats 9` exit 0 · mac - · 146d07966985a8bda034874318a1927fc63d19c5
  - evidence: review pass · PR #3711 · - - · 48b65e5d0eeb642c3a2636f09e6a4f61e47f4083
- [ ] Test: появление строк не сдвигает конец чата; `prefers-reduced-motion` убирает движение.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/transcript-latest.test.tsx --repeats 9` exit 0 · mac - · 7119d2712435a1a15f7e0da43dda266354ba6d51
  - evidence: review pass · PR #3711 · - - · 48b65e5d0eeb642c3a2636f09e6a4f61e47f4083
- [ ] Снимки в `.scratch/worfy-polish/evidence/`: чат, Results и библиотека во время загрузки, светлая и тёмная тема.
  - evidence: screenshot pass · `../evidence/621-chat-results-light.png` · mac dev · 7119d2712435a1a15f7e0da43dda266354ba6d51 · scrub: 2026-12-31
  - evidence: screenshot pass · `../evidence/621-chat-results-dark.png` · mac dev · 7119d2712435a1a15f7e0da43dda266354ba6d51 · scrub: 2026-12-31
  - evidence: screenshot pass · `../evidence/621-library-light.png` · mac dev · 7119d2712435a1a15f7e0da43dda266354ba6d51 · scrub: 2026-12-31
  - evidence: screenshot pass · `../evidence/621-library-dark.png` · mac dev · 7119d2712435a1a15f7e0da43dda266354ba6d51 · scrub: 2026-12-31
  - evidence: screenshot pass · `../evidence/621-long-wait-light.png` · mac dev · 7119d2712435a1a15f7e0da43dda266354ba6d51 · scrub: 2026-12-31
  - evidence: screenshot pass · `../evidence/621-long-wait-dark.png` · mac dev · 7119d2712435a1a15f7e0da43dda266354ba6d51 · scrub: 2026-12-31
  - evidence: screenshot pass · `../evidence/621-failed-light.png` · mac dev · 7119d2712435a1a15f7e0da43dda266354ba6d51 · scrub: 2026-12-31
  - evidence: screenshot pass · `../evidence/621-failed-dark.png` · mac dev · 7119d2712435a1a15f7e0da43dda266354ba6d51 · scrub: 2026-12-31
  - evidence: screenshot pass · `../evidence/621-panel-narrow-light.png` · mac dev · 7119d2712435a1a15f7e0da43dda266354ba6d51 · scrub: 2026-12-31
  - evidence: screenshot pass · `../evidence/621-panel-narrow-dark.png` · mac dev · 7119d2712435a1a15f7e0da43dda266354ba6d51 · scrub: 2026-12-31
  - evidence: screenshot pass · `../evidence/621-chat-results-light.png` · mac dev · 146d07966985a8bda034874318a1927fc63d19c5 · scrub: 2026-12-31
  - evidence: screenshot pass · `../evidence/621-chat-results-dark.png` · mac dev · 146d07966985a8bda034874318a1927fc63d19c5 · scrub: 2026-12-31
  - evidence: screenshot pass · `../evidence/621-long-wait-light.png` · mac dev · 146d07966985a8bda034874318a1927fc63d19c5 · scrub: 2026-12-31
  - evidence: screenshot pass · `../evidence/621-long-wait-dark.png` · mac dev · 146d07966985a8bda034874318a1927fc63d19c5 · scrub: 2026-12-31
  - evidence: screenshot pass · `../evidence/621-panel-narrow-light.png` · mac dev · 146d07966985a8bda034874318a1927fc63d19c5 · scrub: 2026-12-31
  - evidence: screenshot pass · `../evidence/621-panel-narrow-dark.png` · mac dev · 146d07966985a8bda034874318a1927fc63d19c5 · scrub: 2026-12-31
  - evidence: review pass · PR #3711 · - - · 48b65e5d0eeb642c3a2636f09e6a4f61e47f4083
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.

## Где в коде

- `src/renderer/theme/kit/`
- `src/renderer/session/{SessionView,Transcript}.tsx`, `src/renderer/claude-home/useClaudeHome.ts`
- `src/renderer/project-panel/{Results.tsx,results-store.ts}`, `src/renderer/results/Library.tsx`

## Итог

- **До кода.** Один запрос qmd: запрета или готового решения нет. Рядом стоят worfy-polish/77 (кольцо и слова у кнопок Health) и worfy-link/33 (строка загрузки Canvas-а Linked machine).
- **Чат.** Пока история читается, внизу стоят контуры сообщений. «No messages yet» появляется, только когда история прочитана и пуста. Отказ показывает причину и Retry. Копия прошлого показа видна сразу. Так же в чате Subagent-а и Product Session и в секции Assistant-а.
- **Session, которая уже работает.** Новые сообщения видны сразу, а о чтении прежних говорит «Loading earlier…» над верхом чата. Места она не занимает, строки не сдвигаются.
- **Results и библиотека.** Контуры плиток стоят на месте плиток: в Results один ряд, в библиотеке — и контур заголовка дня. Отказ `results.get` виден, с Retry. Плитка, чья картинка едет, показывает контур.
- **Общие правила** в `src/renderer/theme/kit/`: `loading.ts` (150 ms, 5 секунд, слова, имя Linked machine, скрытое окно), `Skeleton.tsx`, `Spinner.tsx`. Ticket 622 берёт их готовыми. Имя Linked machine даёт `src/renderer/machines/LoadingFromMachine.tsx`.
- **Свои кольца убраны** у Epic returns, Ticket path, Update и pull request review, а заодно у Health и переключателя Project-ов: они стояли на том же стиле, что и Update.
- **Сверх текста ticket-а.** Id прошлой Session Orchestrator-а лежит в Layout Canvas-а. Пока Layout не пришёл, чат тоже показывает контуры, а не прочитался — причину и Retry.
- **Mutant-ы, все шесть пойманы, 14 красных:** чтение не сообщается; чат говорит «пусто», не зная Session; отказ `results.get` не запоминается; отказ `assistant.open` не запоминается; имя Linked machine стоит и там, где читает эта машина; контуры видны сразу.
- **Картинки.** Сняты в headless Chrome с настоящими стилями, без окна worfy; просмотрел их агент. Кроме чата с Results и библиотеки сняты долгое ожидание (`621-long-wait-*`), отказ (`621-failed-*`), панель в 220 px (`621-panel-narrow-*`), каждая в двух темах.
- **После review, шесть замечаний low.**
  - Ожидание чата одно: контуры не гаснут, когда Transcript создаётся заново, а 5 секунд идут с первого момента. Начало хранит `useWaitSince` в `SessionView.tsx`.
  - Retry Layout-а показывает контуры, повторный отказ виден (`readAgain` в `src/renderer/canvas/useLayout.ts`).
  - Если сообщений нет только в последнем прочитанном куске, чат предлагает «Load earlier», а не пишет «No messages yet».
  - ▶ у клипа появляется, когда клип пришёл.
  - На Retry файла, который не изменился, есть test.
  - Results в Project panel до 150 ms места не занимают, потом показывают один ряд контуров. Высота секции при ширине 287 px: до 150 ms — 17 px, как у Project-а без плиток; контуры — 148,4 px, как один ряд плиток; два ряда плиток — 283,9 px. Быстрый ответ без плиток не двигает ничего. После долгого чтения In work сдвигается не больше чем на 135,5 px, раньше было 267. Совсем без сдвига нельзя: до ответа неизвестно, сколько плиток придёт. В панели 220 px заголовок плитки занимает две строки, и ряд плиток выше ряда контуров на 17 px.
  - Ещё шесть mutant-ов, по одному на замечание, пойманы, 9 красных.
- **Проверки.** Типы, eslint изменённых папок, проверки docs и личных данных, test-ы стилей и все test-ы, которые называют изменённые файлы renderer-а, — exit 0. Каждый изменённый файл test-ов прошёл отдельно с `--repeats 9`, кроме `session-view.test.tsx`: с девятью повторами процессу не хватило памяти, с двумя — exit 0. Без правки это не сравнивалось.
- **Замечено, не тронуто.** `src/renderer/epic-overview/MaterialsTab.tsx` ещё пишет «Reading the Results…», а `src/renderer/agent-turn/SequenceView.tsx` пишет «No message of yours in this Session yet», пока история читается: оба к ticket 622.
- **Не проверено.** Окно Electron, e2e (два спека изменены только в имени класса кольца), Windows, весь `pnpm test`, весь `pnpm lint` и gate fast: весь набор test-ов на этом Mac агентам запрещён, его держит `ci-ok`.
