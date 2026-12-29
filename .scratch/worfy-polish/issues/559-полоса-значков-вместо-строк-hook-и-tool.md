# 559: Работа агента в чате — одна строка значков вместо столбца строк

Type: task
Status: done 2026-12-28T07:15Z
PR: #3589
Blocked by: None — can start immediately
Source: слова владельца 2026-12-28 (четыре снимка): «вызовы хуков и тулов занимают слишком много места в истории чата, выглядит захламленно. нужно либо как-то сжимать это в одну строку в виде sequence иконок соответствующих действию»

Кто: агент. Глубина review — `medium`. Снимки экрана смотрит Orchestrator, потом владелец.

## Что делаем

Сейчас каждый hook, «Added by Claude Code», «Thinking» и «N tools» — своя строка высотой около 40 px со своим временем. На снимках владельца экран занимают одиннадцать таких строк подряд и ни одного слова агента.

1. **Полоса работы.** Всё служебное, что идёт подряд между сообщениями (thinking, вызовы tools, hooks, «Added by Claude Code»), — одна строка: значки по порядку, слева направо, справа тихо общее время («14 steps · 1 min 20 s»). Время строки слева одно, первого шага.
2. **Значок говорит, что это было:** чтение, правка, terminal, поиск, сеть, skill, MCP, thinking, hook, вставка Claude Code. Свой набор worfy, одной толщины, по одному на вид, взятый у уже нарисованных значков, где они есть (Work track, Sequence). Одинаковые подряд — один значок с числом («terminal ×5»). Удачный шаг без галочки: галочка у каждого и есть тот шум.
3. **Подсказка и раскрытие.** Наведение и фокус на значке — tooltip: имя tool-а, аргумент одной строкой, сколько длился. Клик по значку раскрывает под полосой этот шаг таким, каким его показывают сейчас, ещё клик закрывает. Chevron в начале полосы раскрывает все шаги прежним списком.
4. **Что не прячется.** Ошибка: её значок цвета ошибки, а под полосой одна строка с именем и началом текста ошибки. Hook, который заблокировал или упал, — так же. Запросы разрешения, вопросы, карточки Agent (Subagent), сообщения, итог turn-а, строка о сжатии остаются своими строками. Удачный `SubagentStart` hook и подобное между двумя карточками Agent полосу не создаёт: карточки стоят вместе, а такие шаги уходят в ближайшую полосу.
5. **Пока агент работает,** последний значок живой, а рядом с ним одной строкой то, что идёт сейчас («Run tests… · 12 s»). Строка не прыгает по высоте, когда шаг меняется.
6. **Длинная полоса** в одну строку не помещается: старые шаги сворачиваются в «+38» в её начале, последние видны; при ширине 320 px тоже.
7. **Кнопка Hide tools** в header становится переключателем «Compact / Detailed»: Compact — полоса, вид по умолчанию для всех; Detailed — прежние строки. Выбор на Session хранится как раньше; кто прятал tools, получает Compact.
8. Плотность: полоса не выше 28 px, отступы вокруг неё меньше, чем между сообщениями.
9. Продолжают работать: ⌘F (совпадение в сложенном шаге раскрывает его), «Show in Transcript» из Sequence, переходы к вызову, цитаты, Masking, клавиатура (стрелки внутри полосы, Enter раскрывает), VoiceOver (у полосы имя «14 steps: …»), окно строк длинной истории. Чат Product Session, где служебного нет, не меняется. Read-only Session, Subagent и Linked machine получают то же.
10. Полоса — отдельный компонент: получает шаги и не знает о Session. Чат Assistant-а возьмёт его же (Ticket 558).
11. Предел скорости: 5000 событий складываются и рисуются не медленнее, чем сейчас; измерить.
12. **Из header Session уходят Model, Effort и Permissions**, Week остаётся (владелец, 2026-12-28: «эти надписи думаю стоит убрать, кроме week, потому что они по факту дублируют то что написано и так в выбранных селектах в основном инпуте»). То, что знал только header, переходит в tooltip тех же селектов под полем ввода: полное имя модели, на которой Session работает (`claude-opus-5-6`), и уровень Effort, который Codex взял сам, когда человек его не выбирал. Освободившееся место: название Session длиннее, правила узкого header пересмотреть, пустых разделителей не остаётся.

## Готово, когда

- [ ] Одиннадцать строк с первого снимка — одна полоса; test на fold с этим порядком событий.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/transcript-compact.test.tsx` exit 0 · mac - · aa2c0a4d6023b6acbe522a356e215489bff9a297
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/transcript-compact.test.tsx` exit 0 · mac - · b5052a189702564202fc76fe3c4738064cf93c23
  - evidence: review pass · PR #3580 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] Ошибка и заблокировавший hook видны без клика; test.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/transcript-compact.test.tsx test/unit/work-strip.test.tsx` exit 0 · mac - · aa2c0a4d6023b6acbe522a356e215489bff9a297
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 <file>` for test/unit/transcript-compact.test.tsx and test/unit/work-strip.test.tsx, exit 0 each · mac - · b5052a189702564202fc76fe3c4738064cf93c23
  - evidence: review pass · PR #3580 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] Клик, клавиатура, ⌘F и «Show in Transcript» раскрывают нужный шаг; test.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/transcript-compact.test.tsx test/unit/work-strip.test.tsx test/unit/session-find.test.tsx` exit 0 · mac - · aa2c0a4d6023b6acbe522a356e215489bff9a297
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 <file>` for test/unit/transcript-compact.test.tsx, work-strip.test.tsx, session-find.test.tsx and sequence-view.test.tsx, exit 0 each · mac - · b5052a189702564202fc76fe3c4738064cf93c23
  - evidence: review pass · PR #3580 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] Идущий turn: значки добавляются, высота не меняется, строка «сейчас» верна; test.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/transcript-compact.test.tsx` exit 0 · mac - · aa2c0a4d6023b6acbe522a356e215489bff9a297
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/transcript-compact.test.tsx` exit 0 · mac - · b5052a189702564202fc76fe3c4738064cf93c23
  - evidence: review pass · PR #3580 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] Compact и Detailed, прежний выбор переносится; test.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/transcript-compact.test.tsx` exit 0 · mac - · aa2c0a4d6023b6acbe522a356e215489bff9a297
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/transcript-compact.test.tsx` exit 0 · mac - · b5052a189702564202fc76fe3c4738064cf93c23
  - evidence: review pass · PR #3580 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] В header нет Model, Effort и Permissions, Week на месте; tooltip селекта называет полное имя модели, у Codex — уровень по умолчанию; test. e2e, которые читали header, читают селекты.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/session-view.test.tsx test/unit/effort-slider.test.tsx test/unit/pickers-captions.test.tsx` exit 0 · mac - · aa2c0a4d6023b6acbe522a356e215489bff9a297
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/session-view.test.tsx`, effort-slider.test.tsx, pickers-captions.test.tsx, exit 0 each · mac - · b5052a189702564202fc76fe3c4738064cf93c23
  - evidence: review pass · PR #3580 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] Снимки header при 1000, 1280 и 1600 px.
  - evidence: review pass · PR #3580 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] Снимки в обеих темах: turn из 40 шагов, с ошибкой, идущий, раскрытый значок, раскрытая полоса, ширина 320 и 900 px, interface scale 150 %; рядом — тот же turn, как он выглядит сейчас.
  - evidence: review pass · PR #3580 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] `docs/features/transcripts-and-usage.md`, `sessions.md` и русские страницы.
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0 · mac - · aa2c0a4d6023b6acbe522a356e215489bff9a297
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0 · mac - · b5052a189702564202fc76fe3c4738064cf93c23
  - evidence: review pass · PR #3580 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] CI PR-а зелёный.

## Где в коде

- `src/renderer/session/fold.ts` — строки, `toolSegments`; `Transcript.tsx` — их вид, `row-window.ts` — окно строк
- `src/renderer/session/HideToolsButton.tsx`, `transcript-view.ts`
- `src/shared/transcript/find.ts`, `src/renderer/session/transcript-find.ts` — поиск
- `src/renderer/session/SessionView.tsx`, `header-facts.ts`, `composer/Pickers.tsx` — header и селекты; `test/e2e/session-controls.spec.ts`, `session-view.spec.ts`, `codex-session.spec.ts`
- `src/renderer/session/agent-status.ts` — слова о текущем шаге

## Итог

Работа агента между двумя сообщениями — одна строка значков высотой 24 px. Model, Effort и Permissions из header Session ушли, Week остался.

1. **Fold.** Compact — второй проход над прежним `foldTranscript` (`work-rows.ts`), Detailed — прежние строки. Ключ полосы — ключ её первого события, поэтому окно строк, поиск и переходы работают как раньше. Прежняя строка «N tools» убрана.
2. **Карточки Agent.** Между двумя карточками тихие шаги полосу не создают: они уходят в полосу перед карточками, а если её нет — в следующую. Упавший hook и вызов tool-а карточки разделяют.
3. **Ошибки.** Под полосой до трёх последних ошибок, остальные — строкой «N more failed».
4. **Ширина.** Значков не больше 48; старые уходят в «+N», клик по нему раскрывает все шаги. На узкой полосе время прячется, пока turn идёт.
5. **Полоса ничего не знает о Session** (`src/renderer/work-strip/`): шаги, раскрытое и слова «сейчас» приходят в props.
6. **Переключатель** — одна кнопка-значок «Detailed», а не два слова: в header мало места. Прежний `localStorage` ключ сохранён: кто прятал tools, получает Compact.
7. **Tooltip-ы селектов** называют полное имя модели и уровень, на котором работает Codex, если его не выбирали. Permissions показывает режим, в котором Session работает: если она сама ушла из выбранного, это видно в селекте, а прежний режим можно выбрать снова (для этого `configure` в main отправляет его ещё раз).
8. **Header** после того, как Session-ы стали tab-ами. Сокращается только заголовок. Слова переключателя, «this session» и «Orchestrator» видны при ширине header от 1200 px, а уже 700 px прячутся Vendor и слово состояния: Interrupt остаётся внутри при любой ширине от 560 px.
9. **Что ещё идёт.** Команда в фоне и вызов без ответа остаются идущими, пока не кончатся, и после конца turn-а тоже.
10. **Hook, который ответил JSON** (`decision: block` или `continue: false`), — ошибка с его причиной.
11. **«Show in Transcript»** раскрывает и подсвечивает один шаг, а не все шаги значка.

### Замер, 5000 событий

| | раньше (Detailed) | Compact |
|---|---|---|
| Fold | 0,34 ms | 0,42 ms |
| Ещё одно событие в окне | 1,7–1,9 ms | 1,7–1,8 ms |
| Первый показ | 6,9–7,8 ms | 11,7–11,8 ms |

Это худший случай: turn-ы по 38 шагов с ошибками. Новое событие рисуется не медленнее. Первый показ чата дольше на 4–5 ms, предел из пункта 11 для него не выдержан.

Проверено: test-ы затронутых модулей, каждый изменённый файл test-ов отдельно по десять раз, types, eslint, тринадцать mutant-ов, снимки в обеих темах. Не запускались e2e (specs исправлены чтением), окно приложения, gate fast и Windows.

**Владелец, 2026-12-29:** строка значков остаётся как есть. Вопросов о виде больше нет.
