# 573: Одно предложение Assistant-а начинает одну Session, и остатки одного экрана на двух Machine

Type: task
Status: open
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
- [ ] `docs/features/assistant.md` и русская страница верны. CI PR-а зелёный.
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0 · mac - · df432b090d19968802f38fd12d79628a53027def

## Где в коде

- `src/main/assistant/window/view.ts`, `home/forward.ts`; `src/renderer/assistant/`

## Итог

- **До кода.** Один запрос qmd: `docs/features/assistant.md` (раздел «One proposal starts one Session»), story и ticket worfy-assistant-home/03, spec worfy-assistant-home (ADR-0129, ADR-0114). Запрета на решение ниже там нет.
- **Одно предложение, одна Session.** Start держится за само предложение: за proposal с digest-ом текста или, если текст написала worfy, за пункт с его revision. Повторный Start на любой из двух Machine получает прежний отказ. Prepare у пункта остаётся; снова начать можно, когда пункт изменился или Assistant дал новый текст. Для красного CI ветки main revision — это красный commit, поэтому новый красный commit снова даёт одну Session.
- **Что переживает перезапуск.** «Session сделана» лежит в `assistant/window.json`, в новом необязательном поле `starts`, и переезжает с Assistant-ом на другую Machine. «Start в пути» остаётся в памяти: после перезапуска никто не знает, чем он кончился, как и при «May have been started». Запись о предложении, которого больше нет, уходит при следующей записи.
- **Файл не записался.** Session уже есть, поэтому Start отвечает успехом, ошибка идёт в журнал приложения, а предложение помечено как начатое.
- **Карточка настройки.** Карточка с правилом Project-а, который живёт только на этой Machine, на другую не уходит. Строка Journal об Undo такой карточки тоже остаётся дома.
- **Summary.** Machine помнит, в каком соединении она сказала home, что вкладка открыта. Закрыли вкладку во время обрыва короче 10 s — home узнаёт об этом вместе со следующим экраном.
- **Экран.** Меню Snooze закрывается насовсем, когда кнопка стала неактивной. Prepare запоминает имя Machine при открытии, и отказ говорит «shop on Mac» вместо id. Длинное имя переносится, Start остаётся в окне.
- **Поле сообщения при обрыве.** Поле — один элемент под экраном и под строкой о причине. Если человек в нём писал, фокус и текст остаются, отправить нельзя («Mac cannot be asked now»). Остальным поле без связи не показывается, как решено в worfy-assistant-home/03.
- **Пункт Project-а, который другая Machine не прочитала (просьба к ticket 566).** Карточка скажет «PC could not read the items of docs. This is from before 03:10.», а про Snooze — «ends once PC can read them». Без поля всё как раньше. Соединяет две ветки одна строка в `src/main/assistant/home/forward-app.ts`, сразу после `knownAt`: `notRead: () => appPartnerItems().notRead(),`. Метод `notRead()` есть только в ветке 566, поэтому здесь строки нет. С ней нужна фраза в обеих страницах, после «each with the time they are of and the reason»: «An item of a Project that Machine answers it could not read says that instead.» и «Пункт Project-а, о котором та Machine ответила, что не смогла его прочитать, говорит об этом.»
- **Для ADR-0005.** В перечне своих данных нет поля `starts` файла `assistant/window.json`. ADR этот ticket не меняет.
- **Не исправлено.** Причина в placeholder-е поля обрезается при узкой панели (240 px): в ticket этого нет.
- **Не проверено.** Две настоящие Machine, окно приложения, Windows, e2e, gate fast.
