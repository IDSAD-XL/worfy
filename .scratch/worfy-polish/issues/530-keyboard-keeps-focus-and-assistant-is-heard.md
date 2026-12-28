# 530: Клавиатура и screen reader: ответ Assistant слышен, фокус не теряется, Escape не уходит в скрытый экран

Type: task
Status: done 2026-12-28T13:16Z
PR: #3610
Blocked by: None — can start immediately
Source: поиск ошибок 2026-12-28, область «keys», head `17d054100`

Кто: агент. Глубина review — `medium`. Номера строк — по этому head, пути от `src/renderer/`.

## Что получает человек

С клавиатуры можно принять несколько пунктов подряд, закрыть карточку или удалить комментарий и остаться на месте. Screen reader читает ответ Assistant. Escape действует на том экране, который виден.

## Что делаем

1. **[med]** Chat Assistant-а — live region, как чат Session (`assistant/AssistantPanel.tsx:391`; образец `session/Transcript.tsx:1605`): читается ответ, а не каждая буква и не вся история при открытии.
2. **[med]** Панель в скрытом Runs не забирает Escape (`work-track/SpanPanel.tsx:206-217`, `work-track/LimitsPanel.tsx:124-135`). Остальные обработчики на `globalThis` проверить на то же.
3. **[low]** Фокус после Dismiss, Close карточки (`assistant/parts.tsx:141`, `assistant/AssistantSpeech.tsx:86`, `:122`), после решения в Acceptance (`acceptance/AcceptanceView.tsx:353`, `:405`), после Remove в Finish review
   (`pr-review/FinishReviewDialog.tsx:318`), после «Try again» в Triage (`jira/TriagePart.tsx:62-66`), после ✕ в «Where the Limits went» (`work-track/LimitsPanel.tsx:141`), после Delete правила памяти (`settings/AssistantSection.tsx:432`).
   Один помощник на все места; фокус не забирается, если человек уже ушёл дальше.
4. **[low]** Стрелки во вкладках Assistant (`assistant/AssistantPanel.tsx:561-563`) и в Verdict (`pr-review/FinishReviewDialog.tsx:276-291`): `Tabs` и `RadioGroup` из `theme/kit`; вид не меняется.
5. **[low]** Escape во время набора через IME не закрывает «Why not now?» (`jira/TriagePart.tsx:503`); остальные поля проверить.
6. **Подозрения, проверить:** `session/QuoteComments.tsx:596-602`; `pr-review/ReviewMode.tsx:403`; кнопки, которые становятся `disabled` сразу после нажатия.

## Готово, когда

- [ ] Каждый пункт: test, красный без исправления.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/kept-focus.test.tsx test/unit/assistant-panel.test.tsx test/unit/assistant-speech-card.test.tsx test/unit/work-track-panel.test.tsx test/unit/acceptance-view.test.tsx test/unit/finish-review-dialog.test.tsx test/unit/jira-triage-view.test.tsx test/unit/settings-assistant.test.tsx` exit 0 · mac - · ad67806f795d35aa989028a9bfacca6d889e0124
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/kept-focus.test.tsx test/unit/assistant-panel.test.tsx test/unit/assistant-schedule-card.test.tsx test/unit/assistant-speech-card.test.tsx test/unit/settings-assistant.test.tsx test/unit/finish-review-dialog.test.tsx` exit 0 · mac - · 750b02a7488fce6624c3e1be0a382b889b0ba32d
  - evidence: review pass · PR #3604 · - - · 214914e8c7fbfedc6a7900a5d38de938c2ffbf01
- [ ] Каждое подозрение подтверждено и исправлено или записано в «Итог».
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/pr-search-view.test.tsx test/unit/review-mode.test.tsx test/unit/quote-comments-ui.test.tsx` exit 0 · mac - · ad67806f795d35aa989028a9bfacca6d889e0124
  - evidence: review pass · PR #3604 · - - · 214914e8c7fbfedc6a7900a5d38de938c2ffbf01
- [ ] CI PR-а зелёный.

## Где в коде

- `src/renderer/assistant/`, `src/renderer/work-track/`, `src/renderer/acceptance/`, `src/renderer/pr-review/`, `src/renderer/jira/`

## Итог

- **Chat Assistant-а.** Теперь это `role="log"` с именем «Chat with Assistant». Ответ приходит целиком на место точек «Assistant is writing», поэтому screen reader читает его один раз. Область появляется вместе с вкладкой, поэтому история при открытии не читается. Карточки изменений и вопросы (tickets 556 и 557) стоят внутри неё.
- **Escape скрытого экрана.** «Where the Limits went» и панель Span в скрытом Runs не берут Escape другого вида и остаются открытыми. Проверены остальные общие обработчики. Так же ошибался Canvas: Escape в другом виде снимал активный Node под ним; исправлено. Верны: карточка Assistant-а, Run history, Code story, Epic overview, клавиши diff, Pull requests, панель выделения Canvas, поиск по Canvas и по чату, внешняя Session.
- **Фокус.** Один помощник, `src/renderer/theme/kept-focus.ts` (`useKeptFocus`). Компонент называет место, его строки и запасную цель. Когда кнопка исчезла или стала `disabled`, фокус идёт на саму строку, вставшую на её место, но не на её кнопку; без строк — на запасную цель. Клавиша, которую держат с того нажатия, на новом месте ничего не делает, пока её не нажмут заново.
- **Когда фокус не переносится.** Человек перевёл его сам, нажал что-то после потери или в последний раз нажимал мышью. После мыши фокус остаётся нигде, как раньше: иначе ⌘Z, Delete и стрелки Canvas ушли бы в кнопку.
- **Куда встаёт фокус.** Туда, где второй Enter ничего не решает (review, круг 1). Acceptance: на выбранную строку, а не на следующий Pass. Раздел Assistant: на следующий пункт отдаёт фокус только то, что помечено `data-next-row` (пункт, скрытый пункт, карточка после Dislike). Любая карточка с решением, и новый вид тоже, отдаёт его полю сообщения, а если поле выключено или в нём черновик — вкладке. Открытие пункта с карточки фокус не трогает: его берёт открытое место. «Try again» в Triage исправлен в собственном эффекте этого раздела, а не помощником.
- **Стрелки.** Вкладки Assistant-а — `Tabs`, Verdict — `RadioGroup` из `theme/kit`. Неактивный Verdict стрелкой не выбирается. Для вкладок `TabPanel` получил `ref`. Вид не изменился: снимки до и после в обеих темах совпали по пикселям (headless Chromium, разметка из test-а с настоящими стилями).
- **Второй Enter, который нельзя отменить.** Просмотрены все места помощника. Waits: Dismiss, Show again, Accept, Apply, Not now. Чат: Accept, Dismiss, Allow, Deny. Memory: Delete. Карточка в окне: Close, Like, Dislike, Prepare. Все теперь отдают фокус нейтральному месту. Remove в Finish review обратим до Submit, но ведёт себя так же. Остальные безвредны: поле поиска, итог «Where the Limits went», строка Acceptance.
- **Та же кнопка в DOM.** Apply карточки настроек после нажатия становился Dismiss, а кнопки следующего пункта карточки в окне были теми же элементами: второй Enter убирал карточку вместе с Undo или оценивал непрочитанный пункт. Исправлено через `key`.
- **IME.** Escape, который отменяет набор, больше ничего не закрывает в «Why not now?», поиске Pull requests, адресе и размерах Browser-а, запросе Terminal-а, теге, вопросе к строкам Code story, поиске по Canvas, панели ADR, focus mode, активном Node и цитатах. Было верно: поиск по чату, поле сообщения, комментарии к строкам, Dialog, Menu и Popover из kit.
- **Подозрения.** `QuoteComments`: подтвердилось. Escape закрывал меню, карточку или кнопку и шёл дальше, к следующему слою; теперь нажатие считается потраченным. `ReviewMode`: подтвердилось. Escape при открытом меню вне Review mode закрывал и Review mode; исправлено.
- **Кнопки, которые становятся `disabled`.** Подтвердилось в headless Chromium: фокус уходит на страницу. Исправлены New chat и `× Clear`. Ещё около 50 кнопок вида `disabled={busy}` (аккаунт Project-а, вопросы Session, Needs you, Vendors и другие) теряют фокус так же. Следующий Tab при этом идёт с того же места, поэтому страдает в основном screen reader. Им нужен свой ticket.
- **Не исправлено.** `✕` панели Span некуда вернуть фокус: полосы Work track недоступны с клавиатуры (worfy-ui-kit 18).
- **Сделано другими.** Escape в поле сообщения Session больше не прерывает turn (ticket 560), здесь это не трогалось.
- **Не проверено.** Настоящий VoiceOver и настоящее окно; e2e не запускались.
