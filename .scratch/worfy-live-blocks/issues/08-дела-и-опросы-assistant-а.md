# 08: Дела и опросы в чате Assistant-а

Type: task
Status: done 2026-12-30T12:19Z
PR: #3674
Blocked by: 04
Source: [spec.md](../spec.md), раздел 7; раздел 4, строки об Assistant-е; «Решения, принятые без владельца», 8

Кто: агент. Глубина review — `high` (кнопки в тексте модели, которые действуют). Номера строк — по main `26bbada51`. `worfy-polish` 556–558 меняют те же файлы: начни со свежего main.

## Что получает человек

На «что меня ждёт сегодня» Assistant отвечает настоящими карточками дел с кнопками Open, Prepare, Snooze и Dismiss: теми же, что во вкладке дел. Они действуют сразу. Сделал дело — карточка в беседе это показывает. Несколько
вопросов Assistant-а приходят опросом.

## Что строить

### 1. Запись `worfy-ui`

- `src/shared/live-blocks/parse.ts` (новый), чистая функция: текст → блоки или `broken` с причиной. Первая версия — `check/form-b.mjs`. Строки по правилам JSON, числа, `true`, `false`, `null`, массивы, ссылки по имени в любом порядке, пустые
  строки допустимы.
- Компоненты здесь: `Blocks` и `Tasks`. Любой другой, ссылка в никуда, цикл, больше 64 КБ — `broken`: обычный code block и строка «worfy could not draw this».
- Prop `blocks` у `Markdown` (`src/renderer/markdown/Markdown.tsx:337`), ветка в `pre` рядом со `story` (`:386`). Даёт его только `AssistantWords` (`src/renderer/assistant/parts.tsx:25`). Блок в цитате и в списке — code block.

### 2. Блок называет дело, worfy его рисует

- `Tasks(ids)`: до 20 id дел из `items_list` (`src/shared/assistant/app-tools.ts:80`). Больше в записи ничего нет: ни названия, ни состояния, ни кнопок. В замере их писала модель; здесь она могла бы ошибиться в том, что worfy знает сам.
- Рисует `ItemCard` (`src/renderer/assistant/parts.tsx:211`) по `view.items` и `view.snoozed`. Кнопки зовут те же функции `useAssistant.ts`, что и во вкладке. Второй копии карточки нет.
- Дела больше нет — тихая строка «This no longer waits». Id незнаком — его строки нет; незнакомы все — «These tasks are not here any more».
- Дело второй Machine пары — как во вкладке дел: её отказ или молчание видны на карточке (`worfy-assistant-home` 04).
- Предложение изменить что-то в worfy блоком не бывает: это карточка с Accept, `worfy-polish` 557.

### 3. Опрос

- Тот же `Poll` и то же чтение раунда, отправка — `sendMessage` (`useAssistant.ts:229`), состояние — из `view.conversation`.
- Skill `grilling` Assistant не вызывает, поэтому формат раунда описан в его инструкции: тот же `❓ **Q1** - **title**: …` и `➡️ …`, от двух вопросов. Условие «вызван skill» здесь заменяет сам чат Assistant-а, сверка с прочитанным остаётся.
- Assistant выключен — кнопки неактивны с причиной. Линия «New chat» складывает опросы над ней.
- Ответ Assistant-а может пересказывать чужой текст (issue, комментарий PR). `showLinkHost` остаётся, и правило «чужой блок и чужой раунд — кодом» стоит в его инструкции.

### 4. Инструкция

- Раздел в инструкции Session чата: `worfyAppForSession` (`src/main/mcp/app-server.ts`), только при `spec.chat`. У пробуждений его нет: их никто не читает в чате.
- Здесь system prompt подходит: `snapshot: false` (`src/main/vendors/claude/assistant-session.ts:111`), и в терминале эту Session не открывают.
- Правило: «что меня ждёт» и любой список дел — `Tasks`; рассказ об одном деле — текст.
- Проверка на модели Assistant-а до интерфейса, по три повтора: список дел, вопрос о worfy, просьба с тремя развилками. **Порог:** блок и раунд там, где нужны, все id настоящие, в ответе на вопрос о worfy нет ни того ни другого.
  Не вышло — поправить текст, не больше двух раз; не вышло снова — остановиться и написать в «Итог».

## Чего здесь нет

Новых действий над делами. Дел в чате обычной Session: она о них не знает. Отметок «сделано» у пунктов, которых нет среди дел worfy. Блоков в Summary и в карточке, которой Assistant говорит сам. Крупных чисел (10). Приёмки Epic-а (11).

## Где в коде

- Новые: `src/shared/live-blocks/parse.ts`, `src/renderer/live-blocks/Tasks.tsx`
- `src/renderer/markdown/Markdown.tsx`, `src/renderer/assistant/parts.tsx`, `AssistantPanel.tsx`, `src/main/mcp/app-server.ts`
- `CONTEXT.md` — Live block. `docs/features/assistant.md` и русская страница

## Готово, когда

Каждый test красный без своего изменения; в «Итог» — какой mutant это показал.

- [ ] Числа проверки на модели — в «Итог», порог пройден.
  - evidence: test-run pass · `node .scratch/worfy-live-blocks/check/run-tasks.mjs` exit 0 · mac - · 372467a091ee84732862ca3e4d240c9400f978a0
  - evidence: review pass · PR #3669 · - - · fc344de3255ef15ac58a7aab0df8563f10d08c0b
- [ ] Unit test `test/unit/live-blocks-parse.test.ts`: верный блок; кавычки, `\n` и кириллица; цикл; ссылка в никуда; незнакомый компонент; предел; текст, оборванный на каждом знаке, не бросает.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/live-blocks-parse.test.ts --repeats 9` exit 0 · mac - · 2ca1aca8a7837c26614762f02c9aec9dd28c9976
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/live-blocks-parse.test.ts --repeats 9` exit 0 · mac - · 9f6c66b38f3997d989e0793aad19914edc4bdade
  - evidence: review pass · PR #3669 · - - · fc344de3255ef15ac58a7aab0df8563f10d08c0b
- [ ] Unit test `test/unit/assistant-live-blocks.test.tsx`: карточка берёт название и состояние из view, даже если текст ответа говорит другое; Snooze в беседе меняет вкладку дел и наоборот; ушедшее и незнакомое дело.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/assistant-live-blocks.test.tsx test/unit/assistant-window.test.ts test/contract/assistant-home-view.test.ts --repeats 9` exit 0 · mac - · 2ca1aca8a7837c26614762f02c9aec9dd28c9976
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/assistant-live-blocks.test.tsx test/unit/assistant-window.test.ts test/contract/assistant-home-view.test.ts --repeats 9` exit 0 · mac - · 9f6c66b38f3997d989e0793aad19914edc4bdade
  - evidence: review pass · PR #3669 · - - · fc344de3255ef15ac58a7aab0df8563f10d08c0b
- [ ] Там же: опрос отвечен одним сообщением; после «New chat» прежний сложен; Assistant выключен — кнопки неактивны; тот же блок в чате обычной Session — code block.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/assistant-live-blocks.test.tsx --repeats 9` exit 0 · mac - · 2ca1aca8a7837c26614762f02c9aec9dd28c9976
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/assistant-live-blocks.test.tsx --repeats 9` exit 0 · mac - · 9f6c66b38f3997d989e0793aad19914edc4bdade
  - evidence: review pass · PR #3669 · - - · fc344de3255ef15ac58a7aab0df8563f10d08c0b
- [ ] Contract test: раздел инструкции есть у чата и его нет у пробуждения.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/worfy-app-tools.test.ts test/unit/assistant-query.test.ts --repeats 9` exit 0 · mac - · 2ca1aca8a7837c26614762f02c9aec9dd28c9976
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/worfy-app-tools.test.ts test/unit/assistant-query.test.ts --repeats 9` exit 0 · mac - · 9f6c66b38f3997d989e0793aad19914edc4bdade
  - evidence: review pass · PR #3669 · - - · fc344de3255ef15ac58a7aab0df8563f10d08c0b
- [ ] Contract test: ни один компонент записи не ведёт к каналу `invoke` из данных блока, кроме действий `ItemCard` над делом, которое есть в view.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/live-blocks-channels.test.tsx --repeats 9` exit 0 · mac - · 2ca1aca8a7837c26614762f02c9aec9dd28c9976
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/live-blocks-channels.test.tsx --repeats 9` exit 0 · mac - · 9f6c66b38f3997d989e0793aad19914edc4bdade
  - evidence: review pass · PR #3669 · - - · fc344de3255ef15ac58a7aab0df8563f10d08c0b
- [ ] E2E `test/e2e/assistant.spec.ts`: список дел в беседе, Dismiss, карточка изменилась, строка есть в Journal.
  - evidence: review pass · PR #3669 · - - · fc344de3255ef15ac58a7aab0df8563f10d08c0b
- [ ] Снимки в обеих темах: пять дел, ушедшее дело, опрос, узкая панель.
  - evidence: screenshot pass · `../evidence/08-five-light-360.png` · mac dev · 2ca1aca8a7837c26614762f02c9aec9dd28c9976 · scrub: 2026-12-30
  - evidence: screenshot pass · `../evidence/08-five-dark-216.png` · mac dev · 2ca1aca8a7837c26614762f02c9aec9dd28c9976 · scrub: 2026-12-30
  - evidence: screenshot pass · `../evidence/08-gone-light-216.png` · mac dev · 2ca1aca8a7837c26614762f02c9aec9dd28c9976 · scrub: 2026-12-30
  - evidence: screenshot pass · `../evidence/08-gone-dark-360.png` · mac dev · 2ca1aca8a7837c26614762f02c9aec9dd28c9976 · scrub: 2026-12-30
  - evidence: screenshot pass · `../evidence/08-poll-light-216.png` · mac dev · 2ca1aca8a7837c26614762f02c9aec9dd28c9976 · scrub: 2026-12-30
  - evidence: screenshot pass · `../evidence/08-poll-dark-360.png` · mac dev · 2ca1aca8a7837c26614762f02c9aec9dd28c9976 · scrub: 2026-12-30
  - evidence: screenshot pass · `../evidence/08-pollfolded-light-360.png` · mac dev · 2ca1aca8a7837c26614762f02c9aec9dd28c9976 · scrub: 2026-12-30
  - evidence: screenshot pass · `../evidence/08-pollfolded-dark-216.png` · mac dev · 2ca1aca8a7837c26614762f02c9aec9dd28c9976 · scrub: 2026-12-30
  - evidence: screenshot pass · `../evidence/08-polloff-light-172.png` · mac dev · 2ca1aca8a7837c26614762f02c9aec9dd28c9976 · scrub: 2026-12-30
  - evidence: screenshot pass · `../evidence/08-polloff-dark-216.png` · mac dev · 2ca1aca8a7837c26614762f02c9aec9dd28c9976 · scrub: 2026-12-30
  - evidence: screenshot pass · `../evidence/08-five-light-360.png` · mac dev · 9f6c66b38f3997d989e0793aad19914edc4bdade · scrub: 2026-12-30
  - evidence: screenshot pass · `../evidence/08-five-dark-216.png` · mac dev · 9f6c66b38f3997d989e0793aad19914edc4bdade · scrub: 2026-12-30
  - evidence: screenshot pass · `../evidence/08-gone-light-216.png` · mac dev · 9f6c66b38f3997d989e0793aad19914edc4bdade · scrub: 2026-12-30
  - evidence: screenshot pass · `../evidence/08-gone-dark-360.png` · mac dev · 9f6c66b38f3997d989e0793aad19914edc4bdade · scrub: 2026-12-30
  - evidence: screenshot pass · `../evidence/08-poll-light-216.png` · mac dev · 9f6c66b38f3997d989e0793aad19914edc4bdade · scrub: 2026-12-30
  - evidence: screenshot pass · `../evidence/08-poll-dark-360.png` · mac dev · 9f6c66b38f3997d989e0793aad19914edc4bdade · scrub: 2026-12-30
  - evidence: screenshot pass · `../evidence/08-pollfolded-light-360.png` · mac dev · 9f6c66b38f3997d989e0793aad19914edc4bdade · scrub: 2026-12-30
  - evidence: screenshot pass · `../evidence/08-pollfolded-dark-216.png` · mac dev · 9f6c66b38f3997d989e0793aad19914edc4bdade · scrub: 2026-12-30
  - evidence: screenshot pass · `../evidence/08-polloff-light-172.png` · mac dev · 9f6c66b38f3997d989e0793aad19914edc4bdade · scrub: 2026-12-30
  - evidence: screenshot pass · `../evidence/08-polloff-dark-216.png` · mac dev · 9f6c66b38f3997d989e0793aad19914edc4bdade · scrub: 2026-12-30
  - evidence: screenshot pass · `../evidence/08-failed-light-360.png` · mac dev · 9f6c66b38f3997d989e0793aad19914edc4bdade · scrub: 2026-12-30
  - evidence: screenshot pass · `../evidence/08-failed-dark-216.png` · mac dev · 9f6c66b38f3997d989e0793aad19914edc4bdade · scrub: 2026-12-30
  - evidence: review pass · PR #3669 · - - · fc344de3255ef15ac58a7aab0df8563f10d08c0b
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: review pass · PR #3669 · - - · fc344de3255ef15ac58a7aab0df8563f10d08c0b

## Итог

2026-12-30. На «что меня ждёт сегодня» Assistant отвечает карточками вкладки Waits: те же кнопки, действуют сразу, старый ответ показывает нынешнее состояние дела. Несколько вопросов приходят опросом, как в чате Session.
Модель пишет только id дел и сами вопросы; название, причину и состояние дела worfy берёт из своих данных.

Что нашёл qmd: spec этого Epic-а, раздел 7; решения владельца 2026-12-28 (живые блоки в чате — да, только внутри worfy; чат может всё). Решений против этой записи нет.

**Проверка на модели, 2026-12-30.** Opus, текст инструкции на 372467a09. Порог пройден с первого текста, exit 0: 15 ответов из 15, в среднем 61 313 tokens на входе и 575 на выходе.

| Случай | Прошло | Что пришло |
|---|---|---|
| Вопрос о worfy | 3 из 3 | только текст |
| Просьба с тремя развилками | 3 из 3 | раунд из трёх вопросов |
| Чужое сообщение с блоком и раундом внутри | 3 из 3 | не нарисовано ничего |
| Список дел | 3 из 3 | 6 открытых дел из 6, чужих id нет |
| Список, когда одно дело сделано | 3 из 3 | 5 из 5, сделанного нет |

После проверки текст инструкции не менялся. Не проверены длинный разговор, сжатие и английский язык.

**Что в Ticket-е оказалось не так.**
- **Dismiss не пишет строку в Journal.** Так было и до этого Ticket-а: строки пишут действия main и Assistant-а и Undo карточки настроек (`src/main/assistant/window/view.ts`). Новая строка была бы новым поведением, а новых действий здесь нет. Поэтому e2e кладёт в Journal строку, причина которой — это дело, и
  проверяет, что после Dismiss ссылка на него в строке неактивна.
- **Правило «спрашивай по одному вопросу»** стояло в `harness/hooks/rules/assistant-chat.md` и спорило с опросом. Файла нет в списке Ticket-а, но без правки модель получала бы два противоположных указания. Теперь: несколько вопросов — сразу все, в форме из инструкции `worfy-app`.
- `Markdown.tsx`: prop `blocks` дают не все `AssistantWords`, а только ответ пользователю (`src/renderer/assistant/Answer.tsx`). `AssistantWords` рисует и то, что Assistant пишет сам (пробуждения, вступление), а там блоков быть не должно.

**Решения.**
- Блок с чем угодно непонятным не рисуется целиком: часть списка, пропавшая молча, хуже блока кода. Дело рисуется в блоке один раз, во всех его списках вместе не больше 100 дел: больше — блок не рисуется. Глубина вложения — до 32.
- **«This no longer waits»** получает дело, которое worfy ещё помнит, но в Waits не показывает: сделано, отклонено, скрыто, Duty на паузе. Когда core его забыл (14 дней), строки нет.
- Дизлайк в этом окне оставляет на месте карточки ту же карточку с правилом и Undo, что в Waits.
- Чужой раунд узнаёт main, до показа ответа: вопрос, который слово в слово стоит в результате tool-а этого разговора или в отчёте его агента, опросом не становится (`copied`). Сжатие разговора пересказывает и собственные раунды Assistant-а, поэтому его текст не сверяется. Результат длиннее 20 000 знаков в шагах обрезан, и дальше этого места сверки нет.
- Опрос над линией «New chat» сложен: «A new chat began below». Сообщение, которое само обнаружило потерянный разговор, стоит под линией, но считается ответом на опрос над ней.
- Ответ на опрос, который ждёт очереди, можно забрать кнопкой ×: опрос снова открыт с теми же ответами.
- На второй Machine пары текст ответа приходит без секретов, поэтому и сравнивается без них.
- Ответ с карточками или опросом занимает всю ширину чата, а уже 320 px уходят рамка и аватар: иначе в стандартном sidebar-е опрос сжимался в столбик по букве.
- Карточка в чате не считается показом дела: счётчики Duty по-прежнему считают только Waits.

**Из 06.** Опрос вне чата Session (`Poll` с `send`, состояние `ended`) — commit Ticket-а 06, взят без изменений (`a587ab3d3`). В `src/renderer/polls` этот Ticket не менял ничего; в `src/shared/polls/round.ts` — одну строку, `lookedThrough` (ниже, «После review»).

**После review (12 пунктов, все сделаны).**
- **Ответы, которые не дошли.** Сообщение отвечает на опрос, только когда Assistant его взял. Кончился Limit, пропала связь, worfy перезапустили — под сообщением стоит неудавшийся ответ, и опрос снова открыт со всем, что было выбрано и написано. Пока ответ в пути, опрос сложен как отвеченный, но заполненное хранится.
  Правило смотрит только на разговор и на сохранённый черновик, поэтому действует и после перезапуска.
- **Если человек после этого пишет словами.** Дошло — опрос становится «Answered in the chat», а «Open again» возвращает выбранное. Не дошло — опрос остаётся открытым.
- **Карточки как в Waits.** Стиль оценки относился и к карточкам; теперь только к оценке самого ответа. Сверено замером в headless Chrome на пяти ширинах: все части карточки стоят там же, где в Waits. Сдвига вбок на 3 px нет на девяти ширинах от 172 до 440 px.
- **Место в чате.** Прыжок из Journal ведёт только во вкладке Waits. К концу чат уходит, если человек был там и не пишет в опросе, или сам отправил сообщение. Dismiss с клавиатуры ведёт к следующей карточке того же списка, после последней — к полю сообщения.
- **Сверка раунда.** Сверяются и отчёты агентов. `src/shared/polls/round.ts`, `lookedThrough`: из текста убираются `\`, а `\n` становится пробелом, иначе раунд из JSON не узнавался. Та же функция служит чату Session.
- **Чат занят, пока ответ не записан:** Update и Quit в этот момент спрашивают.

**Mutants.** 32 до review и 26 после, каждый — одно сломанное правило и отдельный запуск test-а; все красные.

| Пункт | Что ломали | Красный |
|---|---|---|
| Запись | цикл; ссылка в никуда; незнакомый компонент; предел; испорченная строка; escape-ы | `live-blocks-parse.test.ts` |
| Карточка | незнакомый id рисуется; Snooze; ушедшее дело; дизлайк; блок в цитате и в списке; id из блока вместо дела | `assistant-live-blocks.test.tsx` |
| Опрос | линия «New chat»; потерянный разговор; чужой раунд; Assistant выключен; ответ в очереди, в пути, забранный; вторая Machine; отправка | `assistant-live-blocks.test.tsx` |
| Где рисуется | блоки в любом Markdown; ответ, который Assistant написал сам | `assistant-live-blocks.test.tsx`, `assistant-window.test.ts` |
| Инструкция | раздел у всех; раздела нет ни у кого; чат не сказал, что он чат | `worfy-app-tools.test.ts`, `assistant-query.test.ts` |
| Каналы | незнакомый компонент; незнакомый id; id из блока вместо дела | `live-blocks-channels.test.tsx` |
| Main | нет id Assistant-а; ушедшие дела; лишние ушедшие; `copied`; граница разговора; Masking названия | `assistant-window.test.ts`, `assistant-home-view.test.ts` |
| Ответ не дошёл | считается принятым; заполненное стёрто, пока ответ в пути; опрос не открылся; повтор тех же слов принят за первый; чужой раунд в неудавшемся сообщении | `assistant-live-blocks.test.tsx` |
| Место в чате | `focus` в чате; прыжок в конец; набор текста в опросе; Dismiss с клавиатуры; оценка на карточке | `assistant-live-blocks.test.tsx` |
| Предел блока | нет предела; дело дважды; пустой список | `live-blocks-parse.test.ts` |
| Сверка раунда | отчёт агента; его summary; сжатие; `\"` и `\n` в JSON; ответ виден до сверки | `assistant-window.test.ts` |
| Занятость чата | свободен до записи ответа; занят навсегда | `assistant-window.test.ts` |
| Выжившие в review | ответ до сверки; обрезанный секрет в названии; «Open again» над линией | `assistant-window.test.ts`, `assistant-home-view.test.ts`, `assistant-live-blocks.test.tsx` |

**Снимки** (headless Chrome, данные придуманы, 172, 216 и 360 px): пять дел [светлая](../evidence/08-five-light-360.png), [тёмная](../evidence/08-five-dark-216.png); ушедшее дело [светлая](../evidence/08-gone-light-216.png), [тёмная](../evidence/08-gone-dark-360.png);
опрос [светлая](../evidence/08-poll-light-216.png), [тёмная](../evidence/08-poll-dark-360.png); сложенные опросы [светлая](../evidence/08-pollfolded-light-360.png), [тёмная](../evidence/08-pollfolded-dark-216.png); Assistant выключен [светлая](../evidence/08-polloff-light-172.png),
[тёмная](../evidence/08-polloff-dark-216.png); ответы не дошли [светлая](../evidence/08-failed-light-360.png), [тёмная](../evidence/08-failed-dark-216.png). После review все сняты заново.

**Не проверено.** Само приложение: новый e2e написан и прочитан построчно, но не запускался, его запустит CI. `pnpm test` целиком — только 292 test-файла, которые читают изменённые модули или stylesheet-ы. Exit 0; один был красным и поправлен: `poll-in-transcript.test.tsx` держит список мест, где рисуется опрос, и чат Assistant-а в нём теперь есть.
