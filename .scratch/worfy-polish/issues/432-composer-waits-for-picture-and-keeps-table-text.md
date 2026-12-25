# 432 — Поле сообщения: Send ждёт картинку, таблица вставляется текстом, IME не сохраняет Habit

Type: task
Status: done 2026-12-25T06:19Z
PR: #3458
Branch: worfy-polish/432
Blocked by: —
Source: scan composer, 2026-12-25; все пункты показаны красными test-ами на ee1f15a52

Кто: агент. Глубина review — `medium`.

## Что происходит и что делаем

1. Человек вставляет screenshot и сразу жмёт Return: сообщение уходит без картинки, а она появляется в пустом поле уже для следующего. `MessageInput.tsx:463-477` не смотрит, что файл ещё читается (`arriving` в `drafts.ts`); в `SessionNode.tsx:641` то же. Send с читаемым файлом не отправляет, оставляет текст и говорит причину теми же словами, что комментарий к цитате: «Wait for the images to be read.» (`QuoteComments.tsx:360`). Файл, который не прочитался, Send не держит вечно. Проверь остальные места, где отправляют текст с вложениями.
   Дополнение Orchestrator-а 2026-12-25: так же Send ждёт вставленный текст, который main ещё маскирует (Return сразу после ⌘V отправлял сообщение без него); вставка, которая не удалась, Send не держит.
2. Ячейки из Excel вставляются картинкой, текст теряется, и Masking такую картинку не проверяет. `MessageInput.tsx:538-567`, `QuoteCommentParts.tsx:321`, `src/renderer/changes/LineComment.tsx:108`: есть картинка — `text/plain` не читается. Скопированный текст с картинкой рядом вставляется текстом. Осторожно: картинка, скопированная файлом в Finder или Explorer, несёт в `text/plain` своё имя или путь, и она должна остаться картинкой; картинка со страницы браузера несёт `text/html` с одним `<img>` и тоже остаётся картинкой. Одно правило в одном месте для всех трёх полей.
3. «Insert as is» для текста, где больше 500 скрытых значений, даёт сообщение, которое main не принимает (`src/shared/ipc/agent.ts:80`, `reveal … .max(500)`). Предел согласован с тем, что поле может положить: отправка проходит, или отказ приходит при вставке с понятной причиной, а не при Send.
4. Enter, который подтверждает ввод IME, сохраняет недописанную Habit (`HabitsChip.tsx:78`, `:290`, нет `isComposing`). Поищи такие же однострочные поля и формы в `src/renderer` и исправь тем же способом, что в `MessageInput.tsx:508`.

## Готово, когда

- [x] Test-ы на каждый пункт, красные без исправления; для 2 также: файл картинки из Finder, картинка из браузера, screenshot без текста, таблица с картинкой.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs <16 changed test files> --repeats 9` exit 0; 34 of them red on the source of the base · mac - · 405e382f0aa466973f7210cb16513c7fd4b1739d
  - evidence: test-run pass · after the review: masking-input-field, masking-sheet, message-input-attach, session-node-drop `--repeats 9` exit 0 (two files in a second run: the first timed out under load); without the fix of each point its test is red · mac - · dc2c0f8458cb26f0d3a5bc207572dae494937077
- [x] Прежние test-ы поля, черновиков, цитат и Habits зелёные, mutant-ы красные. `docs/features/sessions.md` говорит то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs <87 test files around>` exit 0; `node scripts/check-feature-docs.mjs` exit 0; 36 mutants red · mac - · 405e382f0aa466973f7210cb16513c7fd4b1739d
  - evidence: test-run pass · after the review: 19 more mutants red; `pnpm typecheck` and `node scripts/check-feature-docs.mjs` exit 0 · mac - · dc2c0f8458cb26f0d3a5bc207572dae494937077
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3435 · - - · 186ab59eb4d59faee39fc112d55330658c4d4e1f

## Где в коде

- `src/renderer/session/MessageInput.tsx`, `HabitsChip.tsx`, `QuoteCommentParts.tsx`, `src/renderer/canvas/nodes/SessionNode.tsx`, `src/renderer/changes/LineComment.tsx`, `src/shared/ipc/agent.ts`
- test-ы scan-а: `scans/composer/`

## Итог

- **Send ждёт.** Пока файл читается или проверяется, сообщение не уходит: текст остаётся в поле, под ним «Wait for the images to be read.». То же для вставленного текста, который main ещё маскирует: «Wait for the pasted text to be masked.»
  Механизм один — `arriving` в `src/renderer/session/drafts.ts`, теперь с причиной ожидания; его спрашивают `MessageInput.tsx` и `SessionNode.tsx`. Строка уходит сама, когда ждать больше нечего, и во втором поле того же черновика.
  Кнопка «Mask» на выделении держит Send так же, пока main не дал placeholder: «Wait for the selected text to be masked.» Раньше Enter до ответа отправлял открытое значение.
  Файл, который не прочитался или не принят, и вставка, которую main не замаскировал, Send больше не держат. Окно выбора файлов («+») держит, пока открыто.
- **Другие отправки.** Комментарии к цитатам и к строкам кода с читаемой картинкой не сохраняются и раньше, поэтому без неё не уходят; у остальных `agent.send` вложений нет.
- **Таблица — текстом.** Одно правило, `pastedImages` в `src/renderer/session/attach-files.ts`, для поля сообщения, комментария к цитате и к строкам. Картинка остаётся картинкой, если текста нет, если каждая его строка — имя или путь скопированного файла
  (имя может быть без расширения и в другой форме Unicode, `:` и `/` в нём равны, у адреса `file:` читаются escape-ы вроде `%20`), если `text/html` — картинка без слов
  или если HTML нет, а весь текст — один адрес. От имени картинки не отличить ссылку, скопированную текстом без HTML рядом с картинкой: приложится картинка. Так сказано в комментарии к правилу.
- **«Insert as is».** Предел — 2000 значений на сообщение вместо 500 (`MAX_SENT_AS_IS`). Вставка сверх него остаётся в review sheet с причиной, «Insert masked» работает. Считаются только значения, чьи placeholder-ы стоят в поле; остальные уходят из списка при вставке. main принимает вдвое больше, чтобы ещё одно «Send as is» из меню не дало отказ при Send.
  Больше 2000 не ставим: main открывает значения по одному по всему тексту, на тексте в 1 МБ это около 2,4 с для 2000 и около 6 с для 5000 на загруженном Mac.
- **IME.** Enter, который подтверждает ввод, больше не срабатывает в Habits (новая и правка), шаблонах Project settings, адресе Browser-а, имени Browser profile (новый и правка), теге в selection toolbar, поиске на Canvas, Command palette, адресе и коде Linked machine, окне autocompact.

Что стоит знать:

- `src/renderer/pr-inbox/SearchBar.tsx:208` и `:313` — тот же дефект IME; файл у другого ticket-а, здесь не тронут.
- Настоящие clipboard-ы Excel, Finder и Explorer не проверялись: test-ы дают полю те же типы данных.

Проверено: 34 test-а в 16 изменённых файлах красные на исходном `src` и зелёные с исправлением, `--repeats 9`; 87 файлов test-ов вокруг, `pnpm typecheck`, eslint изменённых файлов — exit 0. 36 mutant-ов красные. После review-а: 4 test-файла с `--repeats 9`, ещё 19 mutant-ов красные. gate fast не запускался: полный run делает CI.
