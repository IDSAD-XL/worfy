# 437 — Masking для Linked machine: пароль с известным словом внутри и секрет в аргументах tool-а

Type: task
Status: done 2026-12-25T16:09Z
PR: #3468
Branch: worfy-polish/437
Blocked by: 427
Source: глубокий review Masking и Link, 2026-12-25 (Opus, Fable); показано чтением кода на ee1f15a52, test-ов ещё нет

Кто: агент. Глубина review — `high`: это то, что уходит с Machine.

## Что происходит и что делаем

Сначала покажи каждый пункт красным test-ом. Если пункт не подтвердился, исправления не делай и напиши почему.

1. В таблице Session уже есть слово `Acme`. Агент выводит `DB_PASSWORD=Acme-2024-prod`, и Linked machine получает `DB_PASSWORD=‹WORD_1›-2024-prod`; `anna.smith@acme.example.com` уходит как `anna.smith@‹WORD_1›.example.com`. `src/main/agent/session/masking.ts:572-575` сначала заменяет известные значения, потом ищет detectors по изменённому тексту, а находка, которая задевает placeholder, выбрасывается (`detectors.ts:600-622`). Detectors смотрят исходный текст, перекрытия с известными значениями объединяются, скрывается всё объединение. То же для живых событий, прочих текстов и истории.
2. MCP tool с аргументом-объектом `{ user: "app", password: "…" }`: каждая строка проверяется отдельно, имя ключа до detector-а не доходит, и Linked machine видит значение (`masking.ts:326-330`, `:562-576`, `client-events.ts:64`, `:101-107`, `notify.ts:292`). Строки объекта проверяются вместе с именем ключа, во вложенных объектах и массивах тоже; найденное попадает в таблицу Session. Правило одно, без второй копии в `notify.ts`. Проверь тот же путь на Codex (`items.ts:175`).
3. Прямой путь к модели не меняется, и Masking, выключенный в Project, ничего не прячет.

## Готово, когда

- [x] Test-ы на каждый пункт, красные без исправления; скорость на длинной истории не хуже прежней больше чем на 10 %, число в отчёте.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9` over the 10 changed test files exit 0, each new case red before its fix; time of a 1.9 MB history 0.97 to 1.04 of the old one · mac - · cb687fba3adbae9c7d49a919c33e827ef908f7a2
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9` over the 11 changed test files exit 0, each case of a defect red before its fix, those for surviving mutants green from the start; time of a 1.9 MB history 1.03 of the old one without known values, 1.73 with one in every record (decision of the Orchestrator, 2026-12-25) · mac - · 25124b5e56776b53ed33c84e68dc21de9dd2af71
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9` over the 12 changed test files exit 0 · mac - · 3206fa650a9a50dfa0914462cba8936d4de75ea1
- [x] Прежние test-ы Masking и link зелёные, mutant-ы красные. `docs/features/masking.md` говорит то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` over 117 test files of the touched modules exit 0; 26 mutants red; the pages read against the code · mac - · cb687fba3adbae9c7d49a919c33e827ef908f7a2
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` over the 106 test files that use the touched modules exit 0; 43 mutants red; 0 of 180000 random texts hide less than the old code; the pages read against the code · mac - · 25124b5e56776b53ed33c84e68dc21de9dd2af71
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` over the 106 test files that use the touched modules exit 0; 57 mutants red; 0 of 180000 random texts hide less than the old code · mac - · 3206fa650a9a50dfa0914462cba8936d4de75ea1
- [x] Уровень, категория или режим в `masking` файла settings.json, которых эта сборка не знает, — те же настройки, которые не прочитать: тот же отказ и «Send as is», что в 427. Без ключа `masking` действует умолчание (`src/shared/projects/action-templates.ts:429`; добавлено после review 427).
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/masking-settings.test.ts test/contract/masking-unreadable.test.ts` exit 0 · mac - · cb687fba3adbae9c7d49a919c33e827ef908f7a2
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/masking-settings.test.ts test/contract/masking-unreadable.test.ts` exit 0 · mac - · 25124b5e56776b53ed33c84e68dc21de9dd2af71
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/masking-settings.test.ts test/contract/masking-unreadable.test.ts` exit 0 · mac - · 3206fa650a9a50dfa0914462cba8936d4de75ea1
- [x] Test держит отказ для Habit (`src/main/agent/session.ts`, `habits` в `begin()`): settings.json повреждён, в Habit есть своё слово, и до fake agent не доходит ничего из него; то же с нечитаемым `masking/store.json`.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/masking-unreadable.test.ts` exit 0; the refusal taken out of the Habits is red · mac - · cb687fba3adbae9c7d49a919c33e827ef908f7a2
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/masking-unreadable.test.ts` exit 0; the refusal taken out of the Habits is red · mac - · 25124b5e56776b53ed33c84e68dc21de9dd2af71
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/masking-unreadable.test.ts` exit 0; the refusal taken out of the Habits is red · mac - · 3206fa650a9a50dfa0914462cba8936d4de75ea1
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3459 · - - · 0128561ac7404f72322c6baa87addd35fbe2b42c

## Где в коде

- `src/main/agent/session/masking.ts`, `src/shared/masking/detectors.ts`, `src/main/agent/client-events.ts`, `src/main/notify.ts`

## Added by the orchestrator (2026-12-25)

- The own words of Masking in `masking/store.json`: when that file cannot be read it is put aside today, the words are empty and messages go without them. By the owner's answer Q1 of 2026-12-25 (Masking settings that cannot be read: do not send, show the reason with «Send as is») it is refused the same way as ticket 427 refuses the settings. Same words, same button, same Linked machine answer; the page docs/features/masking.md that writes the opposite changes with it.
- The card of a question (`QuestionCard.tsx`) shows the refusal of ticket 427 and has no «Send as is»: add it (428, PR #3433, changed the same file: read it first).

## Итог

Все пункты воспроизведены красными test-ами до исправления.

- **Значение вокруг известного слова.** Detectors читают исходный текст, пересечения с известными значениями объединяются и прячутся целиком: `DB_PASSWORD=‹PASSWORD_1›`, а не `‹WORD_1›-2024-prod`. Текст с известным значением они читают второй раз, с placeholder-ами на его месте: `&` в `Smith & Co` не должен открыть пароль в той же команде. То же для email, живых событий, прочих текстов и истории.
- **Секрет в аргументах tool-а.** Строка объекта проверяется вместе с ключом, во вложенных объектах и массивах тоже; найденное попадает в таблицу Session. Обход один, `maskedData`; `notify.ts` пользуется им же. Codex отдаёт аргументы объектом через тот же путь, правок в `items.ts` не понадобилось.
- **Own words в повреждённом `masking/store.json`.** Сообщение не уходит, причина называет файл, рядом «Send as is»; Linked machine читает «Not shown here…». Так до Save в Project settings, пустой список тоже считается. Project-ы, которые own words не прячут (Off, Own words выключены, Detect only), и добавленные позже не задеты; review sheet длинной вставки там работает без этих слов. На Detect only Linked machine всё же читает «Not shown here…»: ей текст прячется при любом режиме. Место файла не бывает пустым: сначала копия, потом запись поверх.
- **`masking/store.json`, который система не даёт открыть.** В нём лежат и placeholder-ы, поэтому отказ получает каждый Project, кроме Off: те же слова, повторы чтения и «Send as is», в том числе при выключенных Own words и на Detect only. «Send as is» уходит без таблицы: открытое человеком значение остаётся placeholder-ом, и chat об этом говорит.
- **Review sheet** пишет строкой, что own words не искали, и почему.
- **Незнакомый уровень, категория или режим** в settings.json — тот же отказ. Когда worfy сам пишет в этот файл, выбор остаётся в копии рядом, и причина говорит о незнакомом уровне, а не о повреждении.
- **Project, который ушёл из списка**, получает другой совет: отправить как есть или добавить Project снова. Save ему негде нажать.
- **Карточка вопроса** показывает «Send as is» при этом отказе; в окне Linked machine кнопки нет, и main такой ответ оттуда не принимает.
- **Habit** с own word не доходит до агента, пока настройки не читаются, и рядом с «Send as is» тоже.

Что стоит знать:

- Если `store.json` не JSON или записи в нём лежат не там, где их держит worfy, по нему не видно, у кого были слова: Save один раз попросит каждый Project, который прячет own words.
- Не прячутся: имя и значение в разных полях, список аргументов (`["--password", "…"]`), объект под именем секрета, остаток пароля вокруг placeholder-а, который написал сам агент. Записано в `docs/features/masking.md`.
- Имена вроде `pass` и `DB_PASS` detector не знает ни в тексте, ни в объекте.
- Ответ на вопрос из «Needs you» получает отказ без кнопки: отправить как есть можно с карточки в chat.

Скорость, решение Orchestrator-а от 2026-12-25: для текста, в котором есть известное значение, граница в 10 % снята, допустимо до двух раз; текст без него остаётся таким же быстрым. Измерено на истории 1,9 MB (median, прежний код = 1): без известных значений 1,03, в 5 % записей 1,06, в 20 % записей 1,13–1,16, в каждой записи 1,73 (324 ms против 187 ms).

Сравнение с прежним кодом на 180 000 случайных склеек: ни одной, где прежний код прятал больше.

Проверено: 106 test-файлов, которые обращаются к изменённым модулям, 12 изменённых файлов с `--repeats 9`, `pnpm typecheck`, eslint изменённых файлов — exit 0; 57 mutant-ов красные. gate fast не запускался: полный run делает CI.

Не проверено: e2e, окно приложения, настоящие Claude Code и Codex, Windows.
