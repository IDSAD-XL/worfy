# 589: Summary: имя Project-а один раз, между Project-ами черта

Type: task
Status: done 2026-12-29T20:04Z
PR: #3648
Blocked by: None — can start immediately
Source: сообщение владельца, 2026-12-29, со снимком Summary: «постоянное повторение названий проектов выглядит шумно, лучше один раз и сепаратор между проектами»

Кто: агент. Глубина review — `medium` (меняется инструкция модели).

## Что случилось

- Инструкция Summary (`src/main/assistant/summary/instructions.ts`) просит ставить имя Project-а перед каждой фичей: `### Shop: faster search`. На снимке шесть заголовков подряд начинаются с одного имени.
- В строках, которые ждут человека, имя Project-а тоже повторяется.
- На том же снимке метку `Waits for you` получила строка, где от человека ничего не требуется: задача отклонена, PR закрыт.

## Что получает человек

Имя Project-а стоит один раз, крупнее заголовков фич. Под ним всё об этом Project-е: сначала что ждёт человека, потом фичи, потом мелкие исправления. Между Project-ами тонкая черта. Когда в сводке один Project, нет ни имени, ни черты.

## Что делаем

1. **Форма ответа модели:** новая строка `## <имя Project-а>`. Под ней `- [waits] …`, `### <фича>` со строками, последним — мелкие исправления этого Project-а. Имя Project-а в заголовке фичи и в строках не повторяется. Записи без Project-а идут последними, под своим коротким заголовком.
2. **Порядок:** Project-ы, где что-то ждёт человека, первыми. Когда не ждёт ничего, наверху одна фраза об этом, как сейчас.
3. **Разбор** (`src/shared/assistant/summary-marks.ts`): блок «Project». Два блока с одним именем складываются в один. Имя перед заголовком фичи (`Shop: …` под `## Shop`) убирает код, если модель его всё же написала.
4. **Вид** (`SummaryText.tsx`, `assistant.css`): имя Project-а, черта из tokens только между Project-ами. Уровни заголовков идут по порядку и слышны screen reader-у; черта для него молчит. Прежний сохранённый текст без `## ` показан как сейчас.
5. **`[waits]`** — только строка, где человеку есть что ответить, решить или сделать. Отклонённая или закрытая задача, о которой ничего не спрашивают, этой метки не получает. Сначала найти, из какой записи пришла строка на снимке: если запись сама говорит «ждёт человека» о законченном деле, исправить запись, а не только инструкцию.
6. Предел слов и размер запроса не растут.

## Готово, когда

- [ ] Test: разбор `## `, склейка двух блоков с одним именем, снятое повторение имени, прежний текст без `## `.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/assistant-summary-marks.test.ts` exit 0 · mac - · d7008cb3c7d551ba043635b89ab90a42a51a11ad
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/assistant-summary-marks.test.ts` exit 0 · mac - · 4972af2d734eb2a0f48c8879ef51a87726307cf0
  - evidence: review pass · PR #3634 · - - · b4dfae37d23a0e1a7c17c5aee98f7b2ea128473f
- [ ] Test: черта стоит только между Project-ами; один Project — без имени и черты; уровни заголовков по порядку.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/assistant-summary-text.test.tsx` exit 0 · mac - · d7008cb3c7d551ba043635b89ab90a42a51a11ad
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/assistant-summary-text.test.tsx` exit 0 · mac - · 4972af2d734eb2a0f48c8879ef51a87726307cf0
  - evidence: review pass · PR #3634 · - - · b4dfae37d23a0e1a7c17c5aee98f7b2ea128473f
- [ ] Test: в инструкции есть правила из пунктов 1, 2 и 5; данные сводки в неё не попадают.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/assistant-summary-tickets.test.ts test/unit/assistant-summary-digest.test.ts` exit 0 · mac - · d7008cb3c7d551ba043635b89ab90a42a51a11ad
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/assistant-summary-tickets.test.ts test/unit/assistant-summary-digest.test.ts` exit 0 · mac - · 4972af2d734eb2a0f48c8879ef51a87726307cf0
  - evidence: review pass · PR #3634 · - - · b4dfae37d23a0e1a7c17c5aee98f7b2ea128473f
- [ ] Test: запись о закрытом деле не названа ждущей (если причина в записи).
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/assistant-summary-digest.test.ts` exit 0 · mac - · d7008cb3c7d551ba043635b89ab90a42a51a11ad
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/assistant-summary-digest.test.ts test/unit/assistant-window.test.ts` exit 0 · mac - · 4972af2d734eb2a0f48c8879ef51a87726307cf0
  - evidence: review pass · PR #3634 · - - · b4dfae37d23a0e1a7c17c5aee98f7b2ea128473f
- [ ] Снимки в обеих темах, sidebar 224 и 330 px: три Project-а и один Project.
  - evidence: review pass · PR #3634 · - - · b4dfae37d23a0e1a7c17c5aee98f7b2ea128473f
- [ ] `docs/features/assistant.md` говорит то же.
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0 · mac - · d7008cb3c7d551ba043635b89ab90a42a51a11ad
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0 · mac - · 4972af2d734eb2a0f48c8879ef51a87726307cf0
  - evidence: review pass · PR #3634 · - - · b4dfae37d23a0e1a7c17c5aee98f7b2ea128473f
- [ ] Orchestrator сравнил ответы настоящей Haiku до и после: имя Project-а один раз, форма держится в шести ответах из шести.
  - evidence: review pass · PR #3634 · - - · b4dfae37d23a0e1a7c17c5aee98f7b2ea128473f
- [ ] CI PR-а зелёный.
- [ ] (вручную) Владелец смотрит Summary в Stable: Project-ы разделены, имена не повторяются.
  - needs: mac stable

## Где в коде

- `src/main/assistant/summary/instructions.ts`, `digest.ts`
- `src/shared/assistant/summary-marks.ts`
- `src/renderer/assistant/SummaryText.tsx`, `src/renderer/assistant/assistant.css`
- `test/unit/assistant-summary-text.test.tsx`, `test/unit/assistant-summary-tickets.test.ts`, `test/unit/assistant-summary-digest.test.ts`

## Итог

Имя Project-а стоит в Summary один раз, крупнее заголовков фич, между Project-ами тонкая черта. Когда в worfy один Project, нет ни имени, ни черты.

1. **Откуда взялась лишняя метка `Waits for you`.** Из записи, а не только из инструкции. Заблокированный Ticket без `Waits: owner` attention core отдаёт пунктом `workflow` / `blocked` (`takeWorkflowRead`, `src/main/assistant/core/sources.ts`), а `itemEntry` в `digest.ts` называл «waits for the person» каждый пункт. Такие Ticket-ы есть в этом репозитории: `worfy-auth-check/06` («Снят владельцем…; draft PR закрыт») и `worfy-auth-check/02`, оба без строки `Waits:`. Саму запись запроса, с которого сделан снимок, никто не сохранил: вывод сделан по коду и по этим файлам.
2. **Исправление записи.** Такой пункт теперь `blocked ticket that asks nothing of the person` и идёт после того, что ждёт, и того, что в работе. Та же ошибка была у Run-а Autopilot-а, который сделал все Ticket-ы (`run-finished`) или который человек сам остановил, отменил или отбросил (`USER_STOP_REASONS`): исправлена там же. Правило одно, `asksNothing` в `src/shared/assistant/attention.ts`. Ticket с `Waits: owner` или именем Machine ждёт, как прежде.
3. **Инструкция:** `summaryInstructions(language)` в `src/main/assistant/summary/instructions.ts`. Она длиннее прежней на 77 знаков (5019 против 4942): столько добавила просьба ставить метку в каждой строке мелких исправлений, без которой Haiku её пропускала. Пределы 150 слов и 16 000 знаков те же. Чтобы уместить новые правила, сокращены соседние фразы: сайт в `source`, жирный шрифт, мелкие исправления.
4. **Разбор:** `summaryParts` вместо `summaryBlocks`. Строка, которая ждёт, остаётся над фичами и после склейки двух частей. Имя Project-а убирается и в начале строки с меткой, не только в заголовке. Имя без текста под ним не показывается. Строка `- …` без метки под заголовком фичи — пункт списка без метки; незнакомая метка остаётся словами.
5. **Порядок Project-ов** держит инструкция; код их не переставляет.
6. **Место в сводке.** Записи, которые ничего не просят, берут только то, что оставили остальные, в том числе тексты Ticket-ов: рядом с 40 такими записями с текстом шли 2 Ticket-а из 12, теперь все 12. Одни такие записи запроса не вызывают, и ещё одна такая — не новость.
7. **Плитки Summary.** «wait for you», строки By Project и What to take first считают по тому же правилу (`view.ts`). Вкладка Waits и число на ней по-прежнему держат все пункты.

### Замер на настоящей Haiku

Сделал Orchestrator при review: с первой инструкцией строки мелких исправлений пришли без метки в 7 ответах из 10; с нынешней фразой верны 10 из 10.

### Как сделать пробу без приложения

- Инструкция: `summaryInstructions('Russian')`; прежняя — тот же файл на `adb9a18a1`.
- Сводка: `digestText(entriesOf(facts), now, () => (text) => text)` из `src/main/assistant/summary/digest.ts`; `facts` — обычный объект `SummaryFacts`. Либо `summaryWorld(dir)` из `test/summary-world.ts`: `w.asked[0].instructions` и `w.asked[0].digest` — ровно то, что ушло бы в запрос.
- Ответ: `summaryParts(answer)` показывает имена и блоки.

qmd: Ticket 516 (форма текста), ADR-0119 (одно правило о том, кого ждёт Ticket).

Проверено: новые и изменённые test-ы с `--repeats 9`, 125 файлов test-ов рядом (под нагрузкой Mac-а семь из них падали по timeout 15 с, поодиночке все зелёные), 15 mutant-ов красные, types, eslint изменённых файлов, снимки в обеих темах. Не запускались gate fast, e2e, окно приложения, Windows.
