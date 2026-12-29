# 516 — Summary Assistant-а рассказывает о фичах, а не о ходе работы

Type: task
Status: done 2026-12-28T03:02Z
PR: #3554
Branch: worfy-polish/516
Blocked by: —
Source: сообщение владельца, 2026-12-28: «много технических деталей, нет описания конкретных фич над которыми идет работа, а это то что нужно юзера»; «и добавь маркдаун и цветов в текст, что бы читалось проще и разборчивее»

Кто: агент. Глубина review — `medium` (текст тикета впервые уходит в запрос модели).

## Что видит человек

Сейчас Summary пишет: «Локальные проверки прошли (8509 тестов), merge запустится сам. В работе шесть тикетов, готово 504 из 512». Что изменится в продукте, из
текста не узнать. После ticket-а Summary сначала говорит, ждёт ли что-нибудь ответа, а потом называет фичи: что уже можно делать, что делается сейчас.

## Почему так

- Запись `ticket` (`src/main/assistant/summary/digest.ts`, `ticketEntries`) несёт только название и имя Epic-а. Что получит человек, написано в тексте тикета, а он в
  запрос не попадает.
- Запись `epic` состоит из счётчиков, и модель их пересказывает. Слова агента в записи `session` чаще всего о проверках и merge.
- Инструкция (`instructions.ts`) сама просит «what is done, what still goes on, what to check» и ничего не говорит о фичах.

## Что делаем

1. **Запись `ticket` получает `what_it_is_for`:** обычный текст первого раздела тикета, до 700 знаков: абзацы и пункты списка с начала раздела до следующего
   заголовка, без таблиц и блоков кода. Тикет без разделов, но с `**What to build:**` — этот абзац. Правило не знает слов языка. Читаются только тикеты, которые идут в
   сводку: в работе и законченные за 16 часов. Текст берётся из той же ветки или Workflow folder, что и статус тикета; не прочитан — поля нет. В модель
   workflow, окно и на Linked machine он не добавляется.
2. **Запись `epic`:** `about` и `state` (`goes on` или `all done`), без счётчиков.
3. **Инструкция** по образцу, проверенному на Haiku (в брифе): сначала то, что ждёт человека; дальше по абзацу на крупную фичу: что готово, что делается. Тесты, CI,
   сборки, merge, ветки, PR, commit-ы, review, номера и счётчики не называются, пока человеку не нужно что-то сделать. Epic назван по смыслу, а не коротким
   именем. Готовым названо только то, что в состоянии `done`.
4. **Вид текста:** у каждой фичи свой заголовок, под ним короткие строки с цветной меткой: `Ready`, `In work`, `Waits for you`; главное слово строки
   выделено. Модель пишет `### `, `- [ready] `, `- [work] `, `- [waits] ` и `**…**`, остальное остаётся обычным текстом: ссылка, картинка, HTML, код и команда из ответа не
   работают. Прежний сохранённый текст без разметки показан абзацами, как сейчас.
5. Текст тикета проходит Masking своего Project-а и общий предел сводки. Перемена текста тикета сама по себе нового запроса не вызывает.

## Готово, когда

- [ ] Test: сводка с тикетом несёт `what_it_is_for` из его ветки; секрет в нём закрыт; тикет без текста и непрочитанный файл — без поля; лишние тикеты не читаются.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/assistant-summary-tickets.test.ts test/contract/workflow-read-from-main.test.ts` exit 0 · mac - · 5cf8b154e102a68dc9c487de15029eee786a23a0
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/assistant-summary-tickets.test.ts test/contract/workflow-read-from-main.test.ts` exit 0 · mac - · 1ece48db3ae1e6e6e5c6b4aa7532f48120a30ab2
  - evidence: review pass · PR #3551 · - - · 2f1317f52257815083d5d82a1d8772d1e57e8570
- [ ] Test: запись `epic` без счётчиков; предел сводки держится, когда тикетов много, и записи о том, что ждёт человека, на месте.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/assistant-summary-tickets.test.ts test/unit/assistant-summary-digest.test.ts` exit 0 · mac - · 5cf8b154e102a68dc9c487de15029eee786a23a0
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/assistant-summary-tickets.test.ts test/unit/assistant-summary-digest.test.ts` exit 0 · mac - · 1ece48db3ae1e6e6e5c6b4aa7532f48120a30ab2
  - evidence: review pass · PR #3551 · - - · 2f1317f52257815083d5d82a1d8772d1e57e8570
- [ ] Test: в инструкции есть правила из пункта 3; данные из сводки в неё не попадают.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/assistant-summary-tickets.test.ts` exit 0 · mac - · 5cf8b154e102a68dc9c487de15029eee786a23a0
  - evidence: review pass · PR #3551 · - - · 2f1317f52257815083d5d82a1d8772d1e57e8570
- [ ] Test: заголовок, три метки и выделение нарисованы; незнакомая метка, ссылка, HTML и незакрытое `**` остаются словами; прежний текст читается; метка слышна
  screen reader-у словом, а не цветом.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/assistant-summary-text.test.tsx` exit 0 · mac - · 5cf8b154e102a68dc9c487de15029eee786a23a0
  - evidence: review pass · PR #3551 · - - · 2f1317f52257815083d5d82a1d8772d1e57e8570
- [ ] Снимки в обеих темах, sidebar 224 и 330 px, «Updating…» и «Not updated» тоже; без родных элементов, цвета из tokens.
  - evidence: review pass · PR #3551 · - - · 2f1317f52257815083d5d82a1d8772d1e57e8570
- [ ] `docs/features/assistant.md` говорит то же.
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0 · mac - · 5cf8b154e102a68dc9c487de15029eee786a23a0
  - evidence: review pass · PR #3551 · - - · 2f1317f52257815083d5d82a1d8772d1e57e8570
- [ ] Orchestrator сравнил ответы настоящей Haiku до и после на одном состоянии: фичи названы, слов о проверках и счётчиков нет. Числа в «Итоге».
  - evidence: review pass · PR #3551 · - - · 2f1317f52257815083d5d82a1d8772d1e57e8570
- [ ] CI PR-а зелёный.
- [x] (вручную) Владелец читает Summary в Stable: из текста понятно, какие фичи делаются и какие готовы.
  - needs: mac stable
  - evidence: owner-check pass · 2026-12-29: accepted by use, not checked: the owner accepted the list of features in daily use · mac stable · adb9a18a1bc883b8febb5b508c30ee7f415abbf8

## Где в коде

- `src/main/assistant/summary/digest.ts`, `instructions.ts`, `install.ts`, `app.ts`
- `src/renderer/assistant/SummaryText.tsx`, `src/renderer/assistant/assistant.css`
- `test/unit/assistant-summary-text.test.tsx`, `test/unit/assistant-summary-digest.test.ts`, `test/unit/assistant-summary-app.test.ts`

## Итог

Summary получает текст Ticket-а и просьбу рассказать о фичах, а окно рисует заголовки, цветные метки и выделенные слова.

1. **Текст Ticket-а.** Берётся первый раздел или абзац `**What to build:**`, смотря что стоит раньше: у шаблона Harness-а после абзаца есть `## Done when`. Читает его прежний reader просмотра Ticket-а; ему добавлена ветка, из которой пришёл статус.
2. **Сколько Ticket-ов входит.** С полными текстами по 700 знаков, когда другого почти нет, — 17 из 80, остальные по названию, пока есть место. Рядом с 30 Sessions и 30 сообщениями — три с текстом и ещё три по названию. Текст Ticket-а занимает место только других Ticket-ов: то, что ждёт человека, и остальные записи остаются те же, что без текстов.
3. **Чтение с диска.** Только перед запросом, по четыре файла, не дольше 5 секунд. Закрыли tab или выключили Assistant за это время — запрос не уходит. Обещание про выключенный Assistant теперь верно и для кнопки «Update now», когда tab уже закрыт: запрос не уходит, а ушедший останавливается.
4. **Длинный ответ** режется после целой строки, чтобы не порвать метку.
5. **Файлы вне списка:** `teller.ts`, `masks.ts` и новый `ticket-text.ts` рядом с ними, `src/main/ipc/tickets.ts`, `src/main/workflow/main-ref.ts`, `src/shared/workflow/epic-overview.ts`, новый `src/shared/assistant/summary-marks.ts`, Amendment в ADR-0114.

### Замер на настоящей Haiku

Сделал Orchestrator 2026-12-28: Haiku 5.5, настоящие Ticket-ы, окончательная инструкция.

- **После:** шесть ответов из шести держат форму: одно предложение о том, что ничего не ждёт, заголовок у каждой фичи, метки, мелкие исправления в конце. Ни один не называет test, batch, счётчик или короткое имя Epic-а. Длина от 128 до 168 слов, четыре из шести не длиннее 150.
- **До:** три ответа из трёх рассказывают о batch-е, о 8509 test-ах и о «504 из 512 тикетов».

Проверено: test-ы затронутых модулей, новые с `--repeats 9`, gate fast, mutant-ы, снимки в обеих темах. Не запускались окно приложения, e2e и Windows.
