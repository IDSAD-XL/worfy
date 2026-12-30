# 609: Панель Assistant обрезана при обычной ширине sidebar

Type: task
Status: done 2026-12-30T19:33Z
PR: #3688
Blocked by: None — can start immediately
Source: проба копии worfy 0.4.0+61b251e с выдуманными данными, 30 декабря 2026 (Orchestrator)

Кто: агент. Глубина review — `low`.

## Что случилось

Sidebar обычной ширины (264 px, `src/shared/settings/app-settings.ts:342`), обе темы.

1. Карточка «Meet Assistant»: строки списков «It does» и «On its own it never» выходят за рамку карточки, концы слов обрезаны. Причина: `src/renderer/assistant/assistant.css:1712`, колонка не уже 200 px, а места внутри карточки меньше.
2. Ряд Waits, Summary, Journal, Chat шире панели: у Chat обрезан правый край. Со счётчиками у имён места ещё меньше.

## Что делаем

- Список карточки занимает столько, сколько есть, а две колонки остаются там, где они помещаются (страница First run).
- Ряд помещается целиком при 264 px и при самой узкой ширине 220 px, со счётчиками и без них. Имена не обрезаются.
- Пройти остальные части панели при 220 и 264 px: статус сверху, полоса расхода внизу, карточки Waits, Summary, Journal, чат, поле ввода. Что выходит за край, исправить.
- Test держит оба правила.

## Готово, когда

- [ ] Картинки при 220, 264 и 400 px в обеих темах: ничего не обрезано.
  - evidence: screenshot pass · `../evidence/609-panel-light-264.png` · mac dev · 3720a03a044cb691f5f35110a4c118dfa5c5b6de · scrub: 2026-12-30
  - evidence: screenshot pass · `../evidence/609-panel-dark-220.png` · mac dev · 3720a03a044cb691f5f35110a4c118dfa5c5b6de · scrub: 2026-12-30
  - evidence: review pass · PR #3678 · - - · 7d806e139e6f2273190005fd9eca0cf2a7c6a9c3
- [ ] Test красный на нынешних стилях.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/assistant-narrow.test.ts` exit 0; 11 of 11 red on the styles before the change · mac - · 3720a03a044cb691f5f35110a4c118dfa5c5b6de
  - evidence: review pass · PR #3678 · - - · 7d806e139e6f2273190005fd9eca0cf2a7c6a9c3
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: review pass · PR #3678 · - - · 7d806e139e6f2273190005fd9eca0cf2a7c6a9c3

## Итог

- **До кода.** Один запрос qmd: ticket 158 (ширина sidebar), 246 (карточка у края окна), `docs/features/app-shell.md`. Запрета на решение ниже нет.
- **Что меняется для человека.** При обычной ширине sidebar раздел Assistant читается целиком. Списки «Meet Assistant» переносятся внутри карточки. Waits, Summary, Journal, Chat стоят в два ряда по две, со счётчиками и без них; в один ряд они встают, когда sidebar шире примерно 350 px. Имена и размер шрифта прежние, прокрутки вбок нет.
- **Почему два ряда.** В один ряд со счётчиками у Waits и Chat вкладкам нужно 272 px (измерено в Chrome), а раздел занимает 203 px при sidebar 264 и 159 px при 220. Два ряда стоят и без счётчиков, чтобы вкладки не прыгали, когда счётчик появляется.
- **Как сделано.** Только CSS, `src/renderer/assistant/assistant.css`: раздел стал контейнером `w-asst`, а узкий вид — один блок `@container w-asst (width < 290px)` в конце файла. Разметка не менялась.
- **Что ещё выходило за край и исправлено.** Кнопки карточек изменений и расписаний (Accept и Undo были обрезаны), сами строки «до → после», плитки Summary, «By Project» и «What to take first», chip-ы с длинным именем Project-а или обязанности, пункт «caused by» в Journal (обрезался и при 400 px), строка источника, запрос разрешения в чате, кнопки «Turn on and meet» и «Not now», а при 220 px и имя машины в заголовке раздела.
- **Страница First run.** Две колонки «Meet Assistant» остались: при 520 px они на месте.
- **Картинки.** Панель отрисована временным test-ом с настоящими стилями и снята в headless Chrome при 220, 264 и 400 px в обеих темах, девять состояний раздела; рядом с картинкой страница сама измеряла, что выходит за край. В репозитории две: светлая при 264 px и тёмная при 220 px.
- **Что осталось как было.** Блок кода и широкая таблица в ответе прокручиваются вбок внутри пузыря (решение ticket-а 162). Многоточием кончаются имя машины на chip-е, источник длиннее трёх строк и строка «2 questions: …» свёрнутого опроса (`src/renderer/polls/poll.css`; Open again показывает его целиком). При 220 px подсказка «What should be different?» в поле карточки изменений видна не вся.
- **Не проверено.** Окно Electron, e2e, Windows, весь `pnpm test` и gate fast (весь набор test-ов на этом Mac агентам запрещён); их держит `ci-ok`.
