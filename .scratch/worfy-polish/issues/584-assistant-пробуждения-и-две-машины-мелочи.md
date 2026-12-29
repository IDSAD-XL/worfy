# 584: Assistant: пробуждения и карточки второй машины, мелочи

Type: task
Status: done 2026-12-29T20:04Z
PR: #3648
Blocked by: None — can start immediately
Source: остатки review batch-ей 62 и 63, 2026-12-28 (номера строк — по голове batch-а 63, перечитать перед правкой)

Кто: агент. Глубина review — `medium`.

## Что случилось

После ticket-ов 566 и 573 осталось:

- `src/main/assistant/wake/planner.ts`: пробуждение бережётся на утро, даже если рабочие часы сегодня уже не начнутся; при исчерпанном пределе `nextCheckAt` называет рабочие часы, а не полночь; порядок «сначала короткие группы» не держит ни один test.
- Пункт стоит без движения после конца пары или когда Project ушёл с другой машины (`window/view.ts`, `home/start-there.ts`).
- Карточка на второй машине говорит «Session started», когда Session там уже удалена (`home/forward.ts`).
- Placeholder поля Assistant-а обрезан на 240 px.
- `src/main/assistant/calls/cards.ts`: смена Schedule пишется в Journal без Project-а, и строка demo Project-а уходит на другую машину.

## Что получает человек

Assistant говорит точное время следующей проверки и не показывает того, чего уже нет.

## Что делаем

1. Исправить каждый пункт отдельно; правила ADR-0114 не меняются.
2. Смена Schedule пишет Project этого Schedule.

## Готово, когда

- [ ] Test на каждый пункт, красный без исправления.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 <file>`, each alone: test/unit/assistant-wake-planner.test.ts, test/unit/assistant-window.test.ts, test/unit/growing-field.test.tsx, test/unit/assistant-pair.test.tsx, test/contract/assistant-home-view.test.ts, test/contract/assistant-calls.test.ts exit 0 · mac - · d73c8dc15736dcf5a8488847f47dc98be023e2f2
  - evidence: review pass · PR #3643 · - - · b4dfae37d23a0e1a7c17c5aee98f7b2ea128473f
- [ ] Снимок узкой панели в обеих темах.
  - evidence: screenshot pass · `../evidence/584-panel-light-240.png`, the panel in headless Chrome, not the app window · mac dev · d73c8dc15736dcf5a8488847f47dc98be023e2f2 · scrub: 2026-12-29
  - evidence: screenshot pass · `../evidence/584-panel-dark-240.png`, the panel in headless Chrome, not the app window · mac dev · d73c8dc15736dcf5a8488847f47dc98be023e2f2 · scrub: 2026-12-29
  - evidence: review pass · PR #3643 · - - · b4dfae37d23a0e1a7c17c5aee98f7b2ea128473f
- [ ] `docs/features/assistant.md` и русская страница верны. CI PR-а зелёный.
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0 · mac - · d73c8dc15736dcf5a8488847f47dc98be023e2f2
  - evidence: review pass · PR #3643 · - - · b4dfae37d23a0e1a7c17c5aee98f7b2ea128473f

## Итог

- **До кода.** Один запрос qmd: worfy-assistant-home/01 и 02, spec worfy-assistant-home, ADR-0114, ADR-0129. Запрета на решение ниже там нет.
- **Пробуждение на утро.** Оно бережётся, только если рабочие часы начнутся до местной полуночи. Вечером срочный пункт, который уже оборвал Session в одиночку, берёт и последнее пробуждение дня: у утра свой счёт.
- **Следующая проверка.** При исчерпанном дневном пределе `nextCheckAt` называет полночь или начало рабочих часов после неё. После причины не в пунктах (нет сети, отказ Limits) время прежнее: такая попытка идёт сверх предела.
- **Порядок групп.** В ticket-е сказано «сначала короткие группы», а код пускает первой более длинную из групп одного деления, даже если срочный пункт в короткой. Поведение не менялось, test держит то, что есть; страницы теперь говорят об этом.
- **Пункт после конца пары.** Session на машине, которой в паре больше нет, или Project-а, которого у неё больше нет, считается удалённой: пункт снова обычный, с текстом worfy. Текст Assistant-а для такого Project-а теряет Prepare, его «почему» остаётся. Пока машину спросить нельзя, ничего не освобождается. Если Project ушёл только что, об этом говорит сама машина в ответ на Start. Сам конец пары не тронут: это worfy-assistant-home/05.
- **Карточка на второй машине.** Слова «A Session was started already» уходят, как только Session удалена с Canvas этой машины. На home они остаются до нажатия Start, как и раньше.
- **Journal.** Изменение Schedule, его Undo и удаление пишут Project этого Schedule. При переходе между Project-ами в строке стоит тот, который живёт только на этой машине. То же исправлено для Habit: там была та же ошибка. Для изменения на другой машине Project пишется с её именем. Прежние строки без Project-а остаются такими до конца своих 14 дней.
- **Placeholder.** Поле измеряет себя заново, когда сменился placeholder. Этим кодом пользуется и поле в виде Session.
- **Для ADR-0005.** В перечне своих данных нет нового необязательного поля `projects` файла `assistant/change-cards.json`, как и поля `starts` файла `assistant/window.json` из ticket-а 573. ADR этот ticket не меняет.
- **Проверка правил.** 21 mutant, все красные. Один сначала выжил (машина, которую нельзя спросить, считалась ушедшей), для него добавлен test в `assistant-window.test.ts`.
- **Test-ы репозитория.** 335 файлов, все test-ы Assistant-а и все, что называют изменённый файл, девятью частями: восемь частей exit 0. В одной при загруженной машине три test-а не уложились в 15 s и потянули за собой остальные (`poll-in-transcript`, `message-input-cache-line`, `linked-read-only`); отдельно эти файлы exit 0. `poll-in-transcript` сравнён с прежним кодом поля: первый test идёт 5–16 s и там, и там. types, eslint, `plugin-neutral.test.sh`: exit 0.
- **Снимки.** Headless Chrome с настоящими стилями и кодом панели, 240 px, четыре состояния; не окно приложения.
- **Общие файлы с worfy-assistant-home/05.** `src/main/assistant/window/view.ts`, `src/main/assistant/home/forward.ts`, `home/forward-app.ts`, `home/start-there.ts`.
- **Не проверено.** Две настоящие машины, окно приложения, Windows, e2e, gate fast.
