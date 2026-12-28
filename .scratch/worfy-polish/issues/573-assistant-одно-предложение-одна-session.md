# 573: Одно предложение Assistant-а начинает одну Session, и остатки одного экрана на двух Machine

Type: task
Status: done 2026-12-28T19:36Z
PR: #3632
Blocked by: None — can start immediately
Source: review worfy-assistant-home/03 (PR #3565), находки уровня low, 2026-12-28

Кто: агент. Глубина review — `medium`.

## Что делаем

1. Предложение, которое worfy сделала сама (`proposalId: null`), держится по пункту: Start на обеих Machine сразу даёт одну Session (`src/main/assistant/window/view.ts:1043`).
2. Пометка «началось» снимается после записи файла, переживает перезапуск и уходит, когда Assistant заменил текст (`view.ts:310`, `:1050-1051`).
3. Карточка настройки с правилом Demo Project-а не уходит на другую Machine (`view.ts:407`).
4. Summary закрыли, пока связи не было меньше 10 s: `home` перестаёт его писать (`src/main/assistant/home/forward.ts:260`).
5. Меню Snooze не открывается само, когда вернулся Full access (`src/renderer/assistant/parts.tsx:80`). Отказ при открытом Prepare называет Machine по имени (`home.ts:45`). Поле не теряет фокус при обрыве связи (`AssistantPanel.tsx:638`). Имя Machine в 50 символов не выталкивает Start (`PrepareDialog.tsx:77,118`).

## Готово, когда

- [ ] Пункты 1–5: test на каждый, красный без исправления.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/assistant-pair.test.tsx test/unit/assistant-window.test.ts test/unit/assistant-home-ids.test.ts test/contract/assistant-home-view.test.ts` exit 0 · mac - · df432b090d19968802f38fd12d79628a53027def
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/assistant-pair.test.tsx test/unit/assistant-window.test.ts test/unit/assistant-home-ids.test.ts test/unit/assistant-window-app.test.ts test/contract/assistant-home-view.test.ts` exit 0 · mac - · 79c24596b1984ae437d1f0c8e3e7537835b0fa4b
  - evidence: review pass · PR #3615 · - - · 17fe27175022e9c0c11cd510a2e6c19deb587e81
- [ ] `docs/features/assistant.md` и русская страница верны. CI PR-а зелёный.
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0 · mac - · df432b090d19968802f38fd12d79628a53027def
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0 · mac - · 79c24596b1984ae437d1f0c8e3e7537835b0fa4b

## Где в коде

- `src/main/assistant/window/view.ts`, `home/forward.ts`; `src/renderer/assistant/`

## Итог

- **До кода.** Один запрос qmd: `docs/features/assistant.md` (раздел «One proposal starts one Session»), story и ticket worfy-assistant-home/03, spec worfy-assistant-home (ADR-0129, ADR-0114). Запрета на решение ниже там нет.
- **Одно предложение, одна Session.** Start держится за само предложение: за proposal с digest-ом текста или, если текст написала worfy, за пункт с его revision. Start по proposal о пункте занимает и сам пункт: текст worfy на тот же красный run вторую Session не начнёт. Снова начать можно, когда пункт изменился, Assistant дал новый текст или Node той Session удалили. Для красного CI ветки main revision — это красный commit.
- **Что хранится.** В `assistant/window.json` новое необязательное поле `starts`: предложение, Project и Node его Session. Отказ действует, пока этот Node есть; закрытая и архивная Session считаются, удалённая нет. «Start в пути» остаётся в памяти: после перезапуска никто не знает, чем он кончился. Запись без Node ничего не держит: проверить её нельзя, а файлов с такими записями ни одна выпущенная worfy не писала.
- **Session на другой Machine.** Есть ли там ещё Node, знает только та Machine, поэтому Start сначала спрашивает её (`layout.get`). Node есть — отказ. Machine не ответила — тоже отказ, и он говорит почему. Второй Session вслепую не будет.
- **Карточка.** Она заранее говорит «A Session was started already, on the Canvas of Mac», и кнопка Open Session ведёт к ней; на другой Machine открывается её Project. Prepare в это время скрыт, если новый Start точно получит отказ. Он остаётся при новом тексте Assistant-а и когда ответить может только другая Machine.
- **Переезд Assistant-а.** Поле `starts` умеет переводить только функция `turn().window` в `home/ids.ts`. В `src/main` её пока никто не вызывает, поэтому на деле пометки переедут с тем ticket-ом, который переносит Assistant-а.
- **Файл не записался.** Session уже есть, поэтому Start отвечает успехом, ошибка идёт в журнал приложения, а предложение помечено как начатое.
- **Карточка настройки.** Карточка с правилом Project-а, который живёт только на этой Machine, на другую не уходит. Строка Journal об Undo такой карточки тоже остаётся дома.
- **Summary.** Machine помнит, в каком соединении она сказала home, что вкладка открыта. Закрыли вкладку во время обрыва короче 10 s — home узнаёт об этом вместе со следующим экраном.
- **Экран.** Меню Snooze закрывается насовсем, когда кнопка стала неактивной. Prepare запоминает имя Machine при открытии, и отказ про чужую Machine говорит «shop on Mac» вместо id; в остальных ошибках id остаётся, он бывает частью пути. Длинное имя переносится, Start остаётся в окне.
- **Поле сообщения при обрыве.** Поле — один элемент под экраном и под строкой о причине. Человек «пишет», пока фокус где угодно в этом блоке, на Send и Stop тоже: тогда фокус и текст остаются, отправить нельзя («Mac cannot be asked now»). Остальным поле без связи не показывается, как решено в worfy-assistant-home/03.
- **Пункт Project-а, который другая Machine не прочитала (просьба к ticket 566).** Карточка скажет «PC could not read the items of docs. This is from before 03:10.», а про Snooze — «ends once PC can read them». Без поля всё как раньше. Соединяет две ветки одна строка в `src/main/assistant/home/forward-app.ts`, сразу после `knownAt`: `notRead: () => appPartnerItems().notRead(),`. Метод `notRead()` есть только в ветке 566, поэтому здесь строки нет. С ней нужна фраза в обеих страницах, после «each with the time they are of and the reason»: «An item of a Project that Machine answers it could not read says that instead.» и «Пункт Project-а, о котором та Machine ответила, что не смогла его прочитать, говорит об этом.»
- **Для ADR-0005.** В перечне своих данных нет поля `starts` файла `assistant/window.json`. ADR этот ticket не меняет.
- **Не исправлено.** Причина в placeholder-е поля обрезается при узкой панели (240 px). `src/main/assistant/calls/cards.ts:488` пишет изменение Schedule без его Project-а, и такая строка Journal о Demo Project-е может уйти на другую Machine (нашёл reviewer). Ни того, ни другого в ticket нет.
- **Не проверено.** Две настоящие Machine, окно приложения, Windows, e2e, gate fast.
