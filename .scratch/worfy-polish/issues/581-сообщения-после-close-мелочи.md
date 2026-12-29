# 581: Сообщения, вернувшиеся после Close: порядок, причина, файлы

Type: task
Status: done 2026-12-29T20:04Z
PR: #3648
Blocked by: None — can start immediately
Source: остатки review batch-ей 62 и 63, 2026-12-28 (номера строк — по голове batch-а 63, перечитать перед правкой)

Кто: агент. Глубина review — `medium`. Нужны снимки Session Node 300×120 и 240×140 в обеих темах.

## Что случилось

Ticket 568 возвращает сообщения из очереди в поле после Close. Review нашёл редкие случаи, где человек видит не всё:

- Node 300×120: причина отказа, в том числе «May have been sent», закрыта полем, если в поле три строки или рядом ждёт сообщение (`src/renderer/canvas/nodes/SessionNode.tsx`). Человек может отправить то же второй раз.
- Link потерял ответ на Close. Сообщение, равное абзацу более длинного вернувшегося, принято за него и выброшено (`src/renderer/session/drafts.ts`, `returnQueue`).
- После перезагрузки окна порядок «three, one, two»; новый test прячет это через `.sort()`.
- После потерянного ответа в тексте остаётся строка «Attached files: …», а следующий Close добавляет ещё и chip.
- Close раньше ответа `agent.controls` при потерянном ответе оставляет поле пустым без пометки.
- Смена аккаунта Project-а (`src/main/projects/accounts.ts`) закрывает Orchestrator, и его очередь пропадает без слова.
- «Process gate queue», который ждёт в очереди, после перезапуска worfy не узнаётся, и его можно отправить второй раз.

## Что получает человек

Ни одно сообщение не пропадает и не уходит дважды; причина видна и на маленьком Node.

## Что делаем

1. Причина отказа получает место первой, поле ужимается до строки.
2. `returnQueue` сначала снимает длинные сообщения, потом короткие; порядок хранится вместе с черновиком.
3. Пришёл файл — строка «Attached files» из текста уходит.
4. Очередь неизвестна, а ответ потерян: под полем сказано, что сообщения могли пропасть.
5. Смена аккаунта возвращает очередь в поле тем же путём, что и Close.
6. «Process gate queue» узнаётся после перезапуска, как Run wave.

## Готово, когда

- [ ] Test на каждый из семи случаев, красный без исправления.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/session-node-drop.test.tsx` exit 0 · mac - · c4811dc9cc88fd722cd0e87c0ad5bddd743dccf5
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/message-drafts.test.tsx` exit 0 · mac - · c4811dc9cc88fd722cd0e87c0ad5bddd743dccf5
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-account.test.tsx` exit 0 · mac - · c4811dc9cc88fd722cd0e87c0ad5bddd743dccf5
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/project-accounts.test.ts` exit 0 · mac - · c4811dc9cc88fd722cd0e87c0ad5bddd743dccf5
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/project-of-folder-places.test.ts` exit 0 · mac - · c4811dc9cc88fd722cd0e87c0ad5bddd743dccf5
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/run-wave-again.test.ts` exit 0 · mac - · c4811dc9cc88fd722cd0e87c0ad5bddd743dccf5
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/app-orchestrators-set-aside.test.ts` exit 0 · mac - · c4811dc9cc88fd722cd0e87c0ad5bddd743dccf5
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/session-node-drop.test.tsx` exit 0 · mac - · e129637441ca572a185bdbbcc491e634d63b36e8
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/message-drafts.test.tsx` exit 0 · mac - · e129637441ca572a185bdbbcc491e634d63b36e8
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-account.test.tsx` exit 0 · mac - · e129637441ca572a185bdbbcc491e634d63b36e8
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/project-accounts.test.ts` exit 0 · mac - · e129637441ca572a185bdbbcc491e634d63b36e8
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/project-of-folder-places.test.ts` exit 0 · mac - · e129637441ca572a185bdbbcc491e634d63b36e8
  - evidence: review pass · PR #3645 · - - · b4dfae37d23a0e1a7c17c5aee98f7b2ea128473f
- [ ] Снимки маленького Node в обеих темах.
  - evidence: review pass · PR #3645 · - - · b4dfae37d23a0e1a7c17c5aee98f7b2ea128473f
- [ ] `docs/features/sessions.md`, `vendors.md` и русские страницы верны. CI PR-а зелёный.
  - evidence: review pass · PR #3645 · - - · b4dfae37d23a0e1a7c17c5aee98f7b2ea128473f

## Итог

- **Что уже было решено** (поиск qmd): ticket 568 (`takeQueue`, `returnQueue`, отметка `wave`, запись `live-sessions.json`), ticket 14 аудита 2026-12-21
  (сообщение, которое ждёт процесс, не теряется), `docs/features/product-session.md`, `link.md` и `schedules.md`. Новый код идёт тем же путём, второго хранилища
  сообщений нет.
- **Причина на маленьком Node.** Она стоит отдельной строкой над файлами и полем и получает место первой: сначала до одной строки ужимается поле, потом уходят
  chip-ы. Длинная причина прокручивается и целиком видна в tooltip. На 300×120 и 240×140 «May have been sent» видна при трёх строках в поле, при сообщении рядом, при
  файле и при всём сразу.
- **Порядок вернувшихся сообщений** хранится с черновиком (`worfy.draftBacks:<поле>`: место, длина и номер каждого сообщения, без текстов). Второй Close узнаёт их по этой записи, а не
  по тексту, поэтому абзац длинного сообщения не принимается за короткое. Черновик старой версии без записи читается по тексту, как раньше, но длинные сообщения
  занимают место первыми. `.sort()` из test-а убран.
- **Файл пришёл — строка «Attached files» уходит** из текста того же сообщения.
- **Очередь неизвестна, ответ на Close потерян.** Поле говорит «Messages that waited in the queue may be lost: check the transcript». Строка переживает перезагрузку окна и
  уходит со следующей отправкой или вместе с Node-ом, одинаково у Session Node и у Orchestrator-а. Новый ответ той же Session её не убирает: окно не может узнать, не
  была ли Session закрыта и продолжена под тем же id.
- **Смена аккаунта Project-а** снимает очереди останавливаемых Session-ов и возвращает их: Orchestrator-у в поле его Session view, Session Node в поле Node-а. Подтверждение
  говорит заранее: «Orchestrator: 2 queued messages go back to its field». Кто сообщений не забирает (старое окно, Assistant) или когда они ждут в Session без Node-а, тот
  получает отказ, и ни одна Session не останавливается. Сообщения приходят в ответе `stopped` сразу, до завершения Session-ов; окно кладёт их в поля и вызывает
  `projects.accounts.set` ещё раз, и этот вызов ждёт завершения и пишет аккаунт.
- **«Process gate queue» после перезапуска.** Сообщение несёт отметку `gateQueue` в очереди, в `live-sessions.json` и в событии `prompt`. Это отдельное поле, а не пустой
  `wave`: старая сборка пустой `wave` не читает. Второй клик отклоняется, пока первое сообщение ждёт или выполняется; после старта Orchestrator-а вопрос задаётся ещё раз.
- **`vendors.md`** и русская страница смену аккаунта Project-а не описывают и остались верны; она описана в `projects.md`. Поправлены также `gate-and-github.md` и
  `workflow.md`.
- **После review (раунд 1).** Сообщение с файлами узнаётся сначала точным сравнением с `messageText`, строки «Attached files» читаются только ради Masking-а: запятая в имени,
  перевод строки в конце и своя такая же строка больше не дают второй копии. Если человек удалил одно из вернувшихся, остальные ищутся от длинного к короткому, и удалённое
  встаёт на своё место. Не тронуто: сообщение без слов («???») теряет пометку «May have been sent» при любой правке (`trimMark`), как и на main.
- **Известные границы.** На Node 300×120 и 240×140 с причиной, сообщением рядом и файлами сразу вместо chip-ов рядом с Send стоит «1 file». Путь с запятой, который изменил Masking,
  по строке не читается. Если окно закрыли между двумя вызовами смены аккаунта, Session-ы остановлены, сообщения в полях, а аккаунт прежний. «Run wave» и «Process gate queue», которые
  смена аккаунта вернула в поле, становятся обычным текстом. Выбор «Send as is» не возвращается, как и в ticket-е 568. Linked machine со старой сборкой не называет
  Node-ы, поэтому с ней смена аккаунта теряет очередь, как раньше.
- **Снимки**: `/private/tmp/claude-501/impl-581/{before,r1}-{light,dark}.png`, HTML этих же компонентов, не окно приложения.
