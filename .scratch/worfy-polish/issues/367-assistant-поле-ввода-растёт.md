# 367 — Assistant: поле ввода растёт вместе с текстом, как в Session

Type: task
Status: done 2026-12-24T02:49Z
PR: #3365
Branch: worfy-polish/367
Blocked by: None — can start immediately
Source: сообщение владельца со снимком экрана, 2026-12-24

Кто: агент. Глубина review — `low`.

## Что происходит

Поле «Ask Assistant…» всегда одной высоты: две строки текста уже обрезаны и прокручиваются. Поле Session растёт до предела.

## Что делаем

- Поле растёт со строками до того же предела, что поле Session, дальше прокручивается; после отправки возвращается к одной строке.
- Берётся тот же приём, что у поля Session, а не второй такой же. Кнопка Send стоит так же, как у поля Session.
- Черновик остаётся при смене вкладки, закрытии панели и перезапуске, как у поля Session: через тот же `drafts.ts`.

## Готово, когда

- [x] Test: черновик переживает закрытие панели и перезапуск, уходит с отправкой.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/assistant-panel.test.tsx test/unit/growing-field.test.tsx` exit 0 · mac - · da04ae02ac506f8ff61f47cf4dead8b3e035637d
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/assistant-panel.test.tsx` exit 0 · mac - · f93b484e2563048db5c2a8911d7eec2b44438ef0
- [x] Снимки на тёмной и светлой теме: одна строка, четыре строки, больше предела; рядом поле Session для сравнения отступов.
  - evidence: screenshot pass · agent check of the field at 1, 4 and 30 lines next to the Session's field, dark and light, by the implementer; 4 lines light and 30 lines dark by the Orchestrator too; kept outside the repo (owner decision 2026-11-11 Q3) · mac dev · bceeabc25f4692a730a8b49b366452b8b0f1c9a0
- [x] `docs/features/assistant.md` говорит то же. Mutant-ы красные.
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0; 9 mutants red · mac - · da04ae02ac506f8ff61f47cf4dead8b3e035637d
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0; 10 mutants red · mac - · f93b484e2563048db5c2a8911d7eec2b44438ef0
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3360 · - - · c4822f10739226449e1a23267fca85304c1ebab8

## Где в коде

- `src/renderer/assistant/AssistantPanel.tsx`, `src/renderer/assistant/assistant.css`, `src/renderer/session/drafts.ts`, `src/renderer/session/MessageInput.tsx`

## Итог

Поле Assistant-а растёт тем же приёмом, что поле Session: приём вынесен из `MessageInput.tsx` в `src/renderer/session/growing-field.ts`, предел
у обоих 200 px. Одна строка — 26 px, вровень с кнопкой Send; дальше Send остаётся у нижнего края. Поле меряется ещё раз при смене ширины: так
черновик, прочитанный в закрытой секции, получает свою высоту, когда её откроют.

Черновик лежит в `drafts.ts` под ключом `assistant`, один на Machine. Изменение поведения: Send очищает поле сразу, а не после ответа main; если
main сообщение не взял, текст возвращается перед тем, что набрали с тех пор, через пустую строку. Так же теперь в поле Session и в поле Node на
Canvas (там строка одна, между текстами пробел); раньше набранный текст стирал отказанный. Сообщение, которое могло уйти, к новому тексту не
присоединяется.

Снимки просмотрены: 1, 4 и 30 строк на тёмной и светлой теме, рядом поле Session. Высота поля Assistant-а 26, 80 и 200 px, поля Session 44, 96 и
200 px. Сняты в Chromium со страницы с настоящими компонентами и поддельным main, без Electron и без данных владельца. В PR их нет: картинке в
`.scratch` нужна отметка человека, пути названы в отчёте исполнителя.
