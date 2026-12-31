# 04: Projects и чаты списком

Type: task
Status: done 2026-12-31T12:36Z
PR: #3725
Blocked by: 03, 17
Source: [spec.md](../spec.md); порядок — [tickets.md](../tickets.md)

Кто: агент. Глубина review — `medium`. Размер — L. Номера строк — по commit-у `e7f48acec`, места искать по словам.

## Что получает человек

Видит все Project-ы и чаты, что ждёт и что идёт, и может остановить Autopilot.

## Что строить

`src/data/home.ts` (несколько компьютеров вместе, последний список на диске, зашифрован iOS), `src/screens/projects`, `project` (сжимающийся заголовок, Chats), полоса Autopilot: Stop, Stop now, Start again, Resume, Discard. Tab-ов Overview и Assistant ещё нет: пустых не показываем.
Адреса страниц «чат» и «пункт, который ждёт» есть уже здесь, на них — «Open on the computer»: 05 и 06 заполняют их врозь, а ссылка между ними работает.

## Готово, когда

- [ ] в Node с настоящим `LinkService`: два компьютера, один пропал и вернулся, patch пришёл не по порядку — список верен;
  - evidence: test-run pass · `npm test --prefix mobile` exit 0 (home.test.ts) · mac - · 411e06d089b524a1c1472811b701435512406551
  - evidence: screenshot pass · `../evidence/04-projects-light.png` · mac dev · 6baa3543230947856fbab74aa6c99c8c0030291c · scrub: 2026-12-31
  - evidence: screenshot pass · `../evidence/04-unread-light.png` · mac dev · 411e06d089b524a1c1472811b701435512406551 · scrub: 2026-12-31
  - evidence: review pass · PR #3724 · - - · 941359491d9514ca75a6bc21518fa9dfba721ba2
- [ ] каждое слово состояния и каждая строка о Project-е — из общей функции, на каждую есть test;
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/home-words.test.ts test/unit/home-shared.test.ts` exit 0 · mac - · 411e06d089b524a1c1472811b701435512406551
  - evidence: screenshot pass · `../evidence/04-project-dark.png` · mac dev · 6baa3543230947856fbab74aa6c99c8c0030291c · scrub: 2026-12-31
  - evidence: review pass · PR #3724 · - - · 941359491d9514ca75a6bc21518fa9dfba721ba2
- [ ] Read only: кнопок нет;
  - evidence: test-run pass · `npm run uitest --prefix mobile` exit 0 (testAPhoneThatMayOnlyReadHasNoButtons) · mac - · 411e06d089b524a1c1472811b701435512406551
  - evidence: screenshot pass · `../evidence/04-read-only-light.png` · mac dev · 6baa3543230947856fbab74aa6c99c8c0030291c · scrub: 2026-12-31
  - evidence: review pass · PR #3724 · - - · 941359491d9514ca75a6bc21518fa9dfba721ba2
- [ ] Stop и Stop now спрашивают второй раз; ответ «runs elsewhere» показан словами;
  - evidence: test-run pass · `npm run uitest --prefix mobile` exit 0 (testStopAsksASecondTime, testWhatDidNotWorkIsSaid) · mac - · 411e06d089b524a1c1472811b701435512406551
  - evidence: screenshot pass · `../evidence/04-stop-dark.png` · mac dev · 6baa3543230947856fbab74aa6c99c8c0030291c · scrub: 2026-12-31
  - evidence: screenshot pass · `../evidence/04-stop-waits-light.png` · mac dev · 411e06d089b524a1c1472811b701435512406551 · scrub: 2026-12-31
  - evidence: screenshot pass · `../evidence/04-start-light.png` · mac dev · 411e06d089b524a1c1472811b701435512406551 · scrub: 2026-12-31
  - evidence: screenshot pass · `../evidence/04-stuck-dark.png` · mac dev · 411e06d089b524a1c1472811b701435512406551 · scrub: 2026-12-31
  - evidence: review pass · PR #3724 · - - · 941359491d9514ca75a6bc21518fa9dfba721ba2
- [ ] 20 Project-ов и 200 чатов в Earlier листаются в Simulator без поздних кадров.
  - evidence: test-run pass · temporary FrameTest in the Simulator, `xcodebuild test-without-building` exit 0: 0 late frames of 489 and of 2175 · mac - · 0dfd8d325
  - evidence: review pass · PR #3724 · - - · 941359491d9514ca75a6bc21518fa9dfba721ba2
- [ ] Верно всё из раздела «Для каждого Ticket-а» в [tickets.md](../tickets.md).
  - evidence: review pass · PR #3724 · - - · 941359491d9514ca75a6bc21518fa9dfba721ba2

## Сборка A

После этого Ticket-а Orchestrator ставит сборку на телефон владельца. Попробовать: связать телефон; открыть дома и в дороге; сверить список с окном worfy; забрать доступ и вернуть; закрыть приложение и открыть через час.

## Итог

- **До кода.** Один запрос qmd: решений против этого Ticket-а нет. Опирается на `docs/features/link.md`, ADR-0135 и Ticket-ы 03 и 17.
- **Что получил человек.** Первая страница приложения — Project-ы всех компьютеров одним списком: сначала те, где что-то ждёт, потом те, что работают, потом тихие. Поиск находит Project или открытый чат по имени.
  Страница Project-а: полоса Autopilot, карточка Orchestrator-а, потом чаты «Needs you», «Working», «Earlier». Заголовок сжимается при прокрутке. Без связи виден последний список, бледный, с временем последней связи.
- **Autopilot с телефона.** Stop, Stop now, Start again, Resume и Discard спрашивают второй раз и идут по тем же каналам, что и окно. Нажатая кнопка ждёт ответа компьютера и нового списка, телефон состояние не придумывает. Отказ «runs elsewhere» показан словами компьютера.
  Если связь пропала до ответа, телефон говорит, что неизвестно, выполнено ли это, и вызов не повторяет.
- **Чат и пункт, который ждёт** — страницы `Chat` и `Need`. Сейчас они говорят, что известно из списка и где это открыть на компьютере. Их заполняют 05 и 06, ссылки между ними работают. Overview, Assistant и Results не показаны вовсе.
- **Файл `home.json`** на телефоне: имена, состояния, тексты того, что ждёт, всё после Masking, строк чатов нет. Шифрует iOS. Forget, Remove и доступ Off стирают в нём то, что относится к этому компьютеру. Записано в Amendment к [ADR-0135](../../../docs/adr/0135-react-native-and-the-shared-code.md).
- **Отличия от прототипа.** Работающие Project-ы стоят в порядке списка worfy, а не по времени: иначе строки прыгали бы под пальцем. Список компьютеров ушёл за кнопку «Computers», на первой странице компьютер назван, только когда с ним что-то не так.
  «Open on the computer» — строка с адресом, а не кнопка: канала, который открыл бы страницу в окне, нет.
- **Прокрутка, измерено.** Simulator iPhone 17, iOS 27.3, сборка Release, временный счётчик `CADisplayLink` (из кода убран), кадр 16 мс, load Mac-а 41/30/31. 20 Project-ов: 489 кадров в движении, поздних 0, пустых мест 0.
  200 чатов в Earlier: 2175 кадров, поздних 0, пустых мест 0. Поздний кадр в каждом замере был один, 380–465 мс, на девятом кадре после запуска приложения, до первого касания: это первая раскладка страницы. На настоящем iPhone не измерено.
- **Test-ы на ошибку.** Восемь нарочных ошибок делают test-ы красными: старая версия, изменение к чужому ответу, доступ Off, Remove и Forget, строка чата в файле, двойное нажатие, ответ «runs elsewhere», порядок «сначала ждущие».
- **Найдено при проверке.** С самым крупным текстом слово «Orchestrator» разрывалось, возраст строки сжимал её имя в узкий столбец, а две кнопки сжимали слова полосы Autopilot до одной буквы. Теперь с такими буквами возраст и кнопки стоят под словами.
  Поиск называл «Idle» чат, который задал вопрос и ждёт ответа: теперь он говорит «Question».
  UI test-ы не помещались в свои 10 минут: руки искали кнопку «Computers» прокруткой, по 14 с на нажатие. Время test-а поднято до 20 минут: после тайм-аута прежний xcodebuild продолжал нажимать в том же Simulator.
- **После первого review.** Список, который компьютер на связи не смог обновить, выглядел новым. Теперь он бледный, страница Project-а говорит причину и время списка, а Autopilot по нему не нажимается.
  Первые мгновения после подключения список только бледный, без слов. В `home.json` для этого добавлено время, до которого список был новейшим.
  Неудавшийся Discard говорит почему. Отказ и «Stopping» держатся, пока не изменятся состояние, остановка, обрыв или Epic, а не при каждом новом числе. Вопрос «Start again» говорит, что пойдёт всё оставшееся в Epic-е и в режиме Default run mode компьютера.
  У запуска, который ещё ждёт (Orchestrator-а, начала окна, бюджета), вопрос о Stop не говорит о Ticket-ах в работе: кнопка одна. Прошлые чаты, которые не прочитались, читает заново «Try again».
- **Вне следа.** `tsconfig.test.node.json`: корень проверяет типы `mobile/src/data/`, а `use-home.ts` берёт React Native, поэтому `use-*.ts` там исключены (их проверяет `npm run check` в `mobile/`), и добавлены все файлы `mobile/src/demo/`.
- **Известные пределы.** Earlier показывает 200 новейших чатов и говорит, сколько ещё на компьютере: история приходит целиком, канала для её части нет. «Start again» запускает Epic прошлого запуска с режимом по умолчанию, без остатка очереди.
  «Start anyway» нет. Телефон, который после Remove ни разу не подключился, список хранит.
- **Не проверено.** Настоящий iPhone. Пара Simulator — окно worfy (`mobile/uitests/window.spec.ts`) не запускалась: ей нужен Electron.
- **Следующим Ticket-ам.** Адреса страниц — `Pages` в `mobile/src/App.tsx`: `Project {computer, project, name}`, `Chat {computer, project, node, session, title}`, `Need {computer, project, ask}`, `Autopilot {computer, project, act}`.
  Новая страница — строка в `Pages`, `Stack.Screen` под ней и `navigation.navigate(…)`. Из `mobile/src/data/use-home.ts`: `useHomes()`, `useProject(place)` — компьютер, его список и Project, `isOld(view, home)` — старый ли список, `useGone` возвращает назад, когда Project-а больше нет. Подробнее — `mobile/README.md`.
