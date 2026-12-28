# 568: Новая Orchestrator Session не теряет сообщения очереди, и остатки 539

Type: task
Status: done 2026-12-28T21:11Z
PR: #3633
Blocked by: 539
Source: review worfy-polish/539 (PR #3581), находки уровня low вне ticket-а, 2026-12-28

Кто: агент. Глубина review — `high`: пропадает текст человека.

## Что делаем

1. «New Orchestrator Session» и Close молча теряют сообщения, которые ждут в очереди (`src/main/agent/orchestrator.ts:451`). Вопрос 539 называет и их число. «New Orchestrator Session» переносит их в новую Session в том же порядке, а Close возвращает текст в поле ввода.
2. Привязка «Run wave» к разговору, которая ждёт своей очереди, пропадает при перезапуске (`src/main/actions/launch.ts`, `bind`): после него тот же Wave привязан снова.
3. Вид Session в состоянии `error` показывает причину и после попытки начать заново (`src/renderer/session/SessionView.tsx:371`).
4. `/clear` первым сообщением после Resume не записывает всю прежнюю стоимость второй раз (`src/main/agent/session-states.ts:256`).
5. Вопрос о закрытии помещается на Node 240×140 (`src/renderer/canvas/nodes/SessionNode.tsx:858`), «Close anyway» не нажимается второй раз, пока закрытие идёт.

## Готово, когда

- [ ] Пункты 1–5: test на каждый, красный без исправления.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/session-close.test.ts` exit 0 · mac - · 6e28113940edf8751d5a86b2b4814c3e70dacb2e
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/app-orchestrators-set-aside.test.ts` exit 0 · mac - · 6e28113940edf8751d5a86b2b4814c3e70dacb2e
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/run-wave-again.test.ts` exit 0 · mac - · 6e28113940edf8751d5a86b2b4814c3e70dacb2e
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/session-view.test.tsx` exit 0 · mac - · 6e28113940edf8751d5a86b2b4814c3e70dacb2e
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/session-states.test.ts` exit 0 · mac - · 6e28113940edf8751d5a86b2b4814c3e70dacb2e
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/session-node-drop.test.tsx` exit 0 · mac - · 6e28113940edf8751d5a86b2b4814c3e70dacb2e
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/orchestrator-node.test.tsx` exit 0 · mac - · 6e28113940edf8751d5a86b2b4814c3e70dacb2e
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/session-close.test.ts` exit 0 · mac - · 558c55190a0e8befa272edd345d26bd00effd4cb
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/app-orchestrators-set-aside.test.ts` exit 0 · mac - · 558c55190a0e8befa272edd345d26bd00effd4cb
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/run-wave-again.test.ts` exit 0 · mac - · 558c55190a0e8befa272edd345d26bd00effd4cb
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/session-view.test.tsx` exit 0 · mac - · 558c55190a0e8befa272edd345d26bd00effd4cb
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/session-states.test.ts` exit 0 · mac - · 558c55190a0e8befa272edd345d26bd00effd4cb
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/session-node-drop.test.tsx` exit 0 · mac - · 558c55190a0e8befa272edd345d26bd00effd4cb
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/orchestrator-node.test.tsx` exit 0 · mac - · 558c55190a0e8befa272edd345d26bd00effd4cb
  - evidence: review pass · PR #3628 · - - · c0573a821aece46f840f9fd326237a815eafda3e
- [ ] `docs/features/sessions.md`, `workflow.md` и русские страницы говорят новое поведение.
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0 · mac - · 6e28113940edf8751d5a86b2b4814c3e70dacb2e
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0 · mac - · 558c55190a0e8befa272edd345d26bd00effd4cb
  - evidence: review pass · PR #3628 · - - · c0573a821aece46f840f9fd326237a815eafda3e
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/agent/orchestrator.ts`, `session-states.ts`; `src/main/actions/launch.ts`, `sent-waves.ts:89-93` (без test-а)
- `src/renderer/session/SessionView.tsx`, Node Session

## Итог

- **Что уже было решено** (поиск qmd): ticket 539 (вопрос о фоновых задачах), `docs/features/masking.md`, «Следующая Session на Node» (новая Session начинает с таблицей
  прежней, поэтому placeholder-ы переданной очереди сохраняют значения), ADR-0099 и ticket 14 аудита 2026-12-21 (очередь Orchestrator-а откладывается и переживает
  перезапуск). Новый код идёт тем же путём, второго хранилища нет.
- **New Orchestrator Session.** До закрытия прежней Session её очередь откладывается (`Orchestrators.keep`), поэтому выход из worfy или неудачный старт ничего не теряет, а
  новая Session её забирает (`giveKept`): порядок, файлы, таблица Masking и «Send as is» те же. Там она всегда придержана: сообщения писались для прежнего разговора,
  отправляет их «Send queued». То, что поставил в очередь сам worfy, не переходит. Комментарии, которые ждут вместе с сообщением, переходят с ним.
- **Close.** `sessions.close` с `takeQueue` отвечает сообщениями очереди, и окно ставит их в поле Node-а перед набранным. Команда и сообщение, тексту или файлам
  которого нет места, ждут рядом. Без `takeQueue` (`agent.close`, окно старой версии, вызов Assistant-а) закрытие с такими сообщениями отклоняется словами. На Linked machine тексты уходят
  замаскированными; если показать их нельзя, закрытие отклоняется, а очередь остаётся. Если link потерял ответ, окно возвращает то, что видело в очереди, с пометкой
  «May have been sent».
- **Поле Node-а** стало `textarea`: возвращённое сообщение из нескольких строк потеряло бы их в `input`. Enter отправляет, Shift+Enter начинает строку, тексты
  разделяет пустая строка, как в Session view.
- **Run wave после перезапуска.** Сообщение хранит свой Epic (`wave`) в очереди, в `live-sessions.json` и в событии `prompt`. После перезапуска и в новой Orchestrator
  Session Wave получает Binding с началом своего хода, а второй Run wave отклоняется, пока первый ждёт.
- **Orchestrator Session, которая не стартовала.** Session view показывает «The Session did not start: …» с Retry, а отказ Retry заменяет причину.
- **`/clear` после Resume.** Событие `renamed` называет разговор, который был до него (`after`), и прежняя стоимость не записывается второй раз.
- **Вопрос о закрытии** занимает весь Node: текст прокручивается, кнопки видны при 240×140, обе не нажимаются, пока закрытие идёт. В нём же число сообщений очереди и
  что с ними станет.
- **После review (2026-12-28).** Node сам спрашивает у main очередь, а не полагается на вопрос о фоновых задачах. Файл очереди,
  которая пережила перезапуск, узнаётся копией по своей папке, и его можно отправить снова. Второй Close после потерянного ответа не
  удваивает текст, а два одинаковых сообщения возвращаются оба: считаются только тексты с пометкой «May have been sent». Run wave
  спрашивает «уже ждёт?» ещё раз после старта Orchestrator-а. На Node 300×120 и 240×140 видны файл, сообщение рядом и строка поля;
  строке с папкой Session там места может не остаться. Замечания low взяты все.
- **E2e.** CI головы `a2af0be4b` нашёл `test/e2e/product-session.spec.ts:925`: он закрывал Session без `takeQueue` и ждал «not sent».
  Test ждёт теперь новое поведение; вид «not sent» держат `test/unit/contrast.test.ts` и `test/unit/product-transcript.test.tsx`.
- **Известные границы.** Выбор «Send as is» у сообщения, которое вернул Close, не возвращается: значение остаётся placeholder-ом. «Process gate queue», который ждёт в
  очереди, после перезапуска не узнаётся. Смена аккаунта Project-а («Stop Sessions and change», `src/main/projects/accounts.ts`) закрывает Orchestrator-а и о его очереди
  не говорит: это вне ticket-а.
