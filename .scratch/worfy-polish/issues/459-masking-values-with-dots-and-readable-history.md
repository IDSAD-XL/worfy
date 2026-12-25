# 459 — Masking: пароль с точкой или скобкой, читаемая история и остатки после 426, 427 и 437

Type: task
Status: done 2026-12-25T22:21Z
PR: #3482
Branch: worfy-polish/459
Blocked by: 426, 437
Source: review 426 (раунды 2–4), 427, 437 и implementer 439, 2026-12-25

Кто: агент. Глубина review — `medium`.

## Что происходит и что делаем

Сначала покажи каждый пункт красным test-ом. Если пункт не подтвердился, исправления не делай и напиши почему. Все значения в test-ах придуманные.

1. **Пароль с точкой или скобкой виден.** В строке `.env` с именем прописными буквами значение вида `Tr0u.Kq9` или `ab(c1)` считается кодом и остаётся открытым. Это около 2 % случайных паролей из 16 знаков и около 10 %, когда из знаков есть только `.`, `_` и `-`. Считать значение кодом только тогда, когда в нём нет цифры. Проверить, что ссылки и вызовы (`os.environ["KEY"]`, `config.auth.v2`, `make(x1)`) не начинают скрываться там, где это мешает читать код; если правило с цифрой для них не годится, найти более узкое и записать цену в «Итог».
2. **Остаток значения скрывает обычный текст в истории.** После `PASSWORD=<A>|production` в истории, которую читает Linked machine, `|production` заменяется на placeholder и там, где это обычный текст; то же с `;restart`, `,enabled` и именами рядом с паролем (`;Uid=sa;Pwd=`). Остаток (`untakenParts` в `src/shared/masking/detectors.ts`) хранить в таблице только для восстановления и не искать его в тексте истории. Утечек от этого стать больше не должно: сгенерированные пары «сообщение и история», в том числе с новыми паролями, против head-а 437.
3. **`/clear` у Linked machine.** `client-events.ts`: текст, который Subagent пишет в момент `/clear`, может уйти на Linked machine без части Masking. Показано только чтением.
4. **«Send as is» там, где его нет или где он не сработает.** Отказ на ответ в Needs you (`NeedsYou.tsx`) не предлагает «Send as is», хотя ответ в чате предлагает. В окне Linked machine `MessageInput` показывает «Send as is», а main его отклоняет: там кнопки не должно быть, а текст должен говорить, где это делается.
5. **Имена `pass` и `DB_PASS`.** Значение под ними не считается секретом. Добавить, если слово `pass` в обычном тексте и коде (`pass: 12 tests`, `--pass`, `if ok: pass`) при этом остаётся видимым.
6. **Linked machine при `store.json`, который не открывается.** `src/main/agent/session/masking.ts:655`: маскировка бросает ошибку при любом уровне, и события Session, в том числе запросы разрешений, до Linked machine не доходят. Нужен текст «не показано» вместо каждого текста, как при нечитаемых настройках, а запрос разрешения должен быть виден. Показано чтением.

## Готово, когда

- [ ] Test-ы на каждый пункт, красные без исправления.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9` on the 9 changed test files and linked-texts.test.ts exit 0; the same tests against the code of main: exit 1, 51 failed · mac - · b744c106223f617b0d7b3c70dd9fe0194ad277b2
  - evidence: review pass · PR #3478 · - - · 107d5c6e28b7571157e68f3e491dc733311350c6
- [ ] Прежние test-ы Masking зелёные, mutant-ы красные. Время на длинных текстах не выросло. `docs/features/masking.md` говорит то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` on the 150 test files that touch Masking and Needs you exit 0, 6973 passed; 60 of 61 mutants red, the other one is equivalent; `pnpm typecheck` exit 0 · mac - · b744c106223f617b0d7b3c70dd9fe0194ad277b2
  - evidence: review pass · PR #3478 · - - · 107d5c6e28b7571157e68f3e491dc733311350c6
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3478 · - - · 107d5c6e28b7571157e68f3e491dc733311350c6

## Где в коде

- `src/shared/masking/`, `src/main/agent/session/masking.ts`, `src/main/agent/client-events.ts`, `src/renderer/session/`

## Не входит

- Номер карты числом под обычным именем (`card: 4111…`): 437 скрывает числа только под именем секрета.

## Added by the orchestrator (2026-12-25), from the third round of 437

- When `store.json` cannot be opened, the resume of a Session fails with the raw error (the constructor of `SessionMasker`, `src/main/agent/session/masking.ts`); a table that cannot be written gives a raw error too, without "Send as is". Say both in Masking's words, as ticket 437 does for `send`.
- Lows of the third review of 437 (`src/main/agent/session/masking.ts` at 78334d868): `:1066`, the preview of "Send as is" with an opened value and a store that cannot be opened says "The preview could not be made: Not sent…" though the message will go: leave the placeholders, as `firstOnesOf` does; `:1137`, the notice about opened values is given when the message is queued, and is untrue when the store opens before the delivery: give it at the delivery; `src/main/agent/session.ts:937`, `/btw` takes only `text` and loses that notice; two mutants survived (no second read at "Send as is", `:1134`; a notice without opened values, `:1137`): a test for each.

Из узкого раунда review 426 (head 6364a2cd4), всё low:

- `src/main/agent/session/masking.ts:745` (`joined`): когда весь кусок уже есть в таблице, находки внутри него в неё не попадают. Вход tool-а `{password: "X|DB_PASSWORD=Y"}`, потом строка `SQL_SECRET=X|DB_PASSWORD=Y`, потом `X` отдельно: `X` открыт, на main скрыт. Только живые события. Перенести цикл записи находок выше return; test 437, который держит нынешнее поведение, пересмотреть.
- `src/shared/masking/detectors.ts:869`: ветка «находка целая, без `rest`» без test-а (mutant «каждая часть — rest» зелёный).
- `src/main/agent/session/masking.ts:749`: своё слово внутри пароля получает вторую запись (`WORD_1` рядом с `TOKEN_3`). Ничего не открывается.
- `password=X&--token=Y`: в сообщении два placeholder-а, в живом тексте и истории три. Ничего не открывается.

## Итог

Все шесть пунктов и добавления подтвердились красными test-ами: девять изменённых test-файлов против кода main дают 51 красный test. Test-ы, добавленные после этого run, проверены mutant-ами.

- **Пароль с точкой или скобкой.** Под именем прописными буквами значение с цифрой считается кодом, только когда начинается как настройки (`config.auth.v2`, `process.env.OAUTH2_KEY`), когда это index или вызов с именем в кавычках (`getenv('OAUTH2_KEY')`) или маленький index (`tokens[0]`). Одного правила с цифрой не хватало: оно скрыло бы и эти ссылки. То же для `NAME="Tr0u.Kq9"`.
- **Остаток значения.** Таблица помнит, после каких значений остаток стоял. `|production`, `;restart`, `;Uid=sa;Pwd=` в обычном тексте истории открыты, а сразу за паролем или другим секретом скрыты.
- **`/clear`.** Текст, который пишет Subagent, переходит на новый id Session целиком: остаток значения отдельно не уходит.
- **«Send as is».** Есть в Needs you у ответа на Ticket и у сообщения для Session с ошибкой. В окне Linked machine кнопки нет ни там, ни в поле ввода, а отказ говорит, что отправить можно в worfy на Machine этого Project.
- **`pass` и `DB_PASS`.** Значение скрыто. Слово `pass` в отчётах и коде открыто: `pass: 12 tests`, `--pass`, `if ok: pass`, `PASS: test_login2`.
- **`store.json`, который не открывается.** Linked machine получает «Not shown here…» вместо каждого текста при любом уровне, события и запросы разрешений доходят. Файл ждут один раз, а не на каждый текст.
- **Добавления.** Resume и запись таблицы говорят словами Masking; preview у «Send as is» оставляет placeholder-ы; notice об открытых значениях приходит при доставке, у `/btw` тоже; оба выживших mutant-а теперь красные. Находки внутри известного куска попадают в таблицу, test 437 пересмотрен; своё слово второй записи не получает.

Отступления от ticket-а:

- Ticket просил не искать остаток в тексте истории совсем. Правило «ничего не открыть» этого не даёт: в `DB_PASSWORD=Tr0ub4)battery` detector читает `)battery` как остаток, а это половина пароля. Поэтому остаток, который может быть частью пароля (с цифрой, со смешанными буквами, от 16 знаков, с другим знаком в начале, с `;Pwd=hunter` внутри), скрыт везде, как раньше.
- `password=X&--token=Y` не менялось: два placeholder-а в сообщении и три в истории ничего не открывают.

Сделано сверх списка, без этого правило не держалось:

- Слово, найденное под `DB_PASS`, а потом под `X_KEY` или скрытое кнопкой «Mask», ищется в тексте как секрет. Иначе новое имя `DB_PASS` открыло бы его.
- Два значения таблицы, которые пересекаются в тексте, скрываются вместе. Раньше длинное резало короткое, и его начало оставалось открытым.

Цена:

- `make(x1)` под именем прописными буквами скрыт. Без цифры `horse.battery` остаётся открытым. `dbPass` не читается как имя пароля.
- На 7132 файлах репозитория и `node_modules` три новых находки: одна верная, две лишние (`work_done` под `TWIN_PASS`, `!strict` под `strict_pass`). Потерянных нет.
- Остаток, приклеенный к обычному слову (`a mule|battery`), теперь открыт.
- Сравнение с main на сгенерированных сообщениях и историях, около 1,3 млн текстов последним кодом: три текста в двух историях, где main прятал кусок, а новый код нет. Оба случая — пароль, приклеенный к другому слову или паролю без знака между ними (`API_TOKEN=<A><B>`): таблица помнит склейку целиком, а вторую часть отдельно нет.
- В таблице, сохранённой прежней версией, остатки скрыты везде, как раньше.

Время на текстах около 1 MB, main и новый код: обычный текст 57 и 58 ms, строки `.env` 114 и 115 ms, JSON 87 и 89 ms, остаток в каждой строке 124 и 139 ms. Дольше стало там, где таблица большая: 300 паролей в таблице, известные значения в каждой строке — 176 и 221 ms; весь текст из строк с этими 300 паролями — 456 и 570 ms.

После review (VERIFIED) закрыты три находки low:

- Имя Session на Canvas у Linked machine бралось из cache, ключ которого знал только значения таблицы. После `DB_PASS=kestrel` и потом `X_KEY=kestrel` слово в имени оставалось открытым. Теперь в ключе вся таблица (`src/main/layout/linked.ts`).
- Запись об остатке при вставке в поле ввода держит отдельный test.
- `pass: v2.1.0` и `pass: 2026-12-25T10:00:00Z` в отчётах видны. `pass: step-3` скрыт, `PASS=v2.1.0` в строке `.env` тоже.

Что осталось:

- 300 паролей, у каждого свой остаток: 1 MB маскируется 4,2–4,7 s, на main 1,9–2,0 s. Измерил reviewer; рост линейный.
- `src/main/agent/session/masking.ts:1299`: `pending` становится `null` до записи. Если первая запись у Codex не удалась, таблица теряется. Так было и раньше.
- `src/main/ipc/claude-home.ts:425`: когда таблицу нельзя записать, чтение истории с Linked machine не удаётся целиком. Так было и раньше.

Проверено: 150 test-файлов, которые обращаются к Masking и Needs you, десять файлов с `--repeats 9`, `pnpm typecheck`, eslint изменённых файлов — exit 0. Mutant-ов 61, красных 60; оставшийся (notice без проверки пустого списка) меняет только лишнее чтение файла. gate fast, e2e, окно приложения, Windows и настоящие Claude Code и Codex не запускались.
