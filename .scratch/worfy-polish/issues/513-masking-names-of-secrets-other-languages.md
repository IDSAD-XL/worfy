# 513 — Masking: «Пароль: …», «API key: …» и «Passwort: …» считаются именем секрета

Type: task
Status: done 2026-12-27T23:55Z
PR: #3549
Branch: worfy-polish/513
Blocked by: 512
Source: review worfy-jira/03, 2026-12-27 (PR #3540), раздел «вне diff»; проверка на head `6102a1656`

Кто: агент. Глубина review — `high` (секреты).

## Что видит человек

Masking прячет `Password: Zx81…`, а `Пароль: Zx81…`, `API key: …`, `Credentials: …` и `Passwort: …` — нет: эти имена секрет не выдают ни в обычном тексте, ни в имени поля
Jira. Значение уходит к модели открытым, если его не узнал другой detector по форме.

## Что делаем

1. Имена, после которых значение считается секретом (`secretType` и её соседи в `src/shared/masking/detectors.ts`), получают формы русского языка с падежами, имена из двух
   слов через пробел (`API key`, `access token`, `secret key`) и частые имена немецкого, французского, испанского, польского и украинского. Слова из `src/shared/masking/words.ts`
   (Ticket 512) — основа для русского; список один на все detector-ы.
2. В обычном предложении («пароль нужно сменить», «the API key is stored in the vault», «ключ: значение») ничего не прячется: значение берётся только после `:` или `=`, и только
   если оно похоже на секрет (цифра, знак, смешанный регистр). Одно обычное слово после `:` остаётся видно.
3. Замер до и после тем же скриптом, что в Ticket-е 512: ложные находки в `src`, `harness`, `docs`; их число не растёт. Время engine на 1 MB — в пределах 20 %.

4. Остатки review Ticket-а 512 (head `54c2fc303`):
   - `src/shared/masking/detectors.ts:202`: номер строки с чертой (`12 | type SecretKind = 'signing' | 'legacy'`, вывод eslint и Babel) принят за строку таблицы, и слово на этом
     месте скрыто;
   - `src/shared/masking/detectors.ts:197`, `:202`: пароль из одних букв в таблице Markdown виден в трёх формах: строка без черты по краям, скобка в ячейке раньше пароля
     (`| db (main) | password: '…' | 'note'`), строка под паролем без черты в конце;
   - `src/shared/masking/placeholders.ts:263`: слово, скрытое рукой, снова видно на Linked machine после перехода в Session, где его номер занят другим значением, а самого
     слова в таблице нет;
   - `src/main/agent/session/masking.ts:369`: пароль вида «слово.слово» не узнаётся даже один в поле с именем секрета.

Кириллица в коде — escape-ами, как в `words.ts` (`scripts/check-cyrillic.mjs`).

## Готово, когда

- [ ] Unit test по каждому языку и форме: значение спрятано в тексте, в YAML и в имени поля Jira; красный без исправления.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/masking-names.test.ts test/unit/jira-masking.test.ts` exit 0 · mac - · 134479c5d3ab614720be758d4660a85df46087e6
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/masking-names.test.ts test/unit/jira-masking.test.ts test/unit/masking-plain-words.test.ts` exit 0 · mac - · a181d2de96cdb67ddcac66789c6332e2a7edb28c
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/masking-names.test.ts test/unit/jira-masking.test.ts test/unit/masking-plain-words.test.ts` exit 0 · mac - · a6d4a7dd334a6e549c8f114af40677ea837d6e60
  - evidence: review pass · PR #3546 · - - · 9a47fc5dbb99a8fab51c74bf717c8a1d7ca9026a
- [ ] Unit test: предложения из пункта 2 и заголовки таблиц остаются как есть.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/masking-names.test.ts` exit 0 · mac - · 134479c5d3ab614720be758d4660a85df46087e6
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/masking-names.test.ts` exit 0 · mac - · a181d2de96cdb67ddcac66789c6332e2a7edb28c
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/masking-names.test.ts` exit 0 · mac - · a6d4a7dd334a6e549c8f114af40677ea837d6e60
  - evidence: review pass · PR #3546 · - - · 9a47fc5dbb99a8fab51c74bf717c8a1d7ca9026a
- [ ] Test на каждый пункт списка 4, красный без исправления; неподтверждённый — в «Итог» с причиной.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/masking-plain-words.test.ts test/unit/masking-names.test.ts test/unit/jira-masking.test.ts` exit 0 · mac - · 134479c5d3ab614720be758d4660a85df46087e6
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/masking-plain-words.test.ts test/unit/masking-names.test.ts test/unit/jira-masking.test.ts` exit 0 · mac - · a181d2de96cdb67ddcac66789c6332e2a7edb28c
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/masking-plain-words.test.ts test/unit/masking-names.test.ts test/unit/jira-masking.test.ts` exit 0 · mac - · a6d4a7dd334a6e549c8f114af40677ea837d6e60
  - evidence: review pass · PR #3546 · - - · 9a47fc5dbb99a8fab51c74bf717c8a1d7ca9026a
- [ ] `masking-frozen`, `masking-engine` и остальные test-ы Masking зелёные; числа замера в «Итоге».
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` on the 79 test files that name masking, exit 0 · mac - · 134479c5d3ab614720be758d4660a85df46087e6
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` on the 79 test files that name masking, exit 0 · mac - · a181d2de96cdb67ddcac66789c6332e2a7edb28c
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` on the 79 test files that name masking, exit 0 · mac - · a6d4a7dd334a6e549c8f114af40677ea837d6e60
  - evidence: review pass · PR #3546 · - - · 9a47fc5dbb99a8fab51c74bf717c8a1d7ca9026a
- [ ] `docs/features/masking.md` называет языки; `node scripts/check-feature-docs.mjs` — exit 0.
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0 · mac - · 134479c5d3ab614720be758d4660a85df46087e6
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0 · mac - · a181d2de96cdb67ddcac66789c6332e2a7edb28c
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0 · mac - · a6d4a7dd334a6e549c8f114af40677ea837d6e60
  - evidence: review pass · PR #3546 · - - · 9a47fc5dbb99a8fab51c74bf717c8a1d7ca9026a
- [ ] CI PR-а зелёный.

## Где в коде

- `src/shared/masking/detectors.ts`, `src/shared/masking/words.ts`, `src/shared/masking/pairs.ts`, `src/main/jira/masking.ts`, `docs/features/masking.md`

## Итог

Значение после `Пароль:`, `API key:`, `Passwort:` и таких же имён ещё пяти языков теперь скрыто в тексте, в `.env`, YAML, JSON, URL, TOML, в колонке таблицы и в поле Jira. То, что было скрыто раньше, осталось скрыто. Все четыре остатка review подтвердились и закрыты.

1. **Список имён** один: `src/shared/masking/names.ts`. Языки: русский и украинский (с падежами), немецкий (и слитно: `Datenbankpasswort`), французский, испанский, польский и английские имена из двух слов. Буква с диакритикой узнаётся в обеих формах (NFC, NFD) и без неё: `contrasena`, `haslo`, `Passwoerter`. За именем могут стоять уточнения: «Пароль от базы», `API key (prod)`.
2. **Новые находки только добавляются.** На место нового имени подставляется имя, которое прежние detector-ы знают, и они читают строки вокруг него. Поэтому значение кончается там же, где после `password`. Для `password` ничего не менялось.
3. **Значение должно быть похоже на секрет:** цифра, знак внутри слова или буквы, смешанные не как в имени из кода (`qWeRtYui`). После имени пароля ещё подходят четыре слова через дефис и одни цифры: любые сразу после имени, от 6 знаков после уточнения («Пароль от почты»). После множественного числа с уточнением одни цифры — количество (`Mots de passe compromis : 1200000`) и видны. От 16 цифр значение скрыто после любого имени. Остаются обычное слово, сумма (и с единицей, и пара сумм), дата, версия, класс символов, путь, файл с номером строки, адрес, сочетание клавиш, тип, имя из кода, номер Ticket-а и имя известного сервиса.
4. **Имя говорит не о значении:** «Длина пароля: 12abc», `length of the API key: 32ab`, `Länge der API-Schlüssel: …`, `credentials_id: …` не прячут ничего. `der` перед именем считается родительным падежом только после слова о секрете или перед множественным числом (`Menge der Passwörter`): «der API-Schlüssel: …» скрыт.
5. **Поле Jira.** Имя из списка читается как `password`, `token` или `secret`, дальше работает правило Ticket-а worfy-jira/03: значение скрыто целиком, проза остаётся.
6. **Остатки review Ticket-а 512:**
   - строка кода с номером (`12 | type SecretKind = 'signing' | 'legacy'`) больше не строка таблицы;
   - пароль из букв скрыт в трёх формах строки таблицы;
   - слово, скрытое рукой, получает новый номер, если его номер занят;
   - `horse.battery` один под именем пароля или секрета в объекте агента скрыт; путь из кода, имя файла, адрес и scope под именем token (`keyword.control`) видны.
7. **Первый review этого Ticket-а** (два reviewer-а, REJECTED) нашёл 12 пунктов, все исправлены с test-ами:
   - были видны: ключ с `0-9` внутри, имя после `der`, одни цифры после уточнения, пароль перед `TOKEN=…` на той же строке, Base64 с `/` в начале, имена с одним уточняющим словом («Пароль БД», `Mot de passe root`) и с мягким переносом;
   - были скрыты зря: `userInput`, `iPhone`, `WhatsApp`, `8–64 символа`, `200k→50k`, `Alt+Shift+S`, `src/auth/token.ts:42`, имена типов в `lib/dom.js` из typescript-eslint, строки словаря.
8. **Второй review** (REJECTED) нашёл два дефекта этих правок и пять мелочей, все исправлены с test-ами:
   - pattern для класса символов перебирал варианты экспоненциально: 41 знак после `API key:` занимал 2,9 s. Теперь диапазоны вырезаются, и проверяется остаток. Все остальные pattern-ы проверены на 510 знаках из 1300 повторяющихся кусков: не дольше 1,2 ms на значение;
   - заголовок листа или фраза над CSV с тем же числом разделителей (`Export, 2026-12-27`, `sep=;`) оставляли видимой всю колонку паролей. Теперь строка выше считается строкой таблицы, только когда каждая её ячейка — одно слово;
   - ещё: ровно шесть цифр, количество после множественного числа, `der` перед ним, длинный путь вместо Base64, список лицензий вместо любого слова с `-2.0`.

### Слова, которых в списке нет

- «Ключ», `Schlüssel`, `clé`, `clave`, `klucz` сами по себе: ими называют ключ настройки, таблицы, Epic-а. Взяты только с уточнением: «ключ доступа», `API-Schlüssel`, `clé secrète`.
- `identifiants` (это и id), `Geheimnis`, «код доступа». `secreto` в список не взято (это и прилагательное), но прежние detector-ы видят в нём `secret` и скрывают значение, как и раньше.

### Замеры

Все числа после первого review. После второго повторены scan-ы (те же 134, 21 и 1048, новых находок нет), 100 000 текстов (не открылось ни одно значение) и 30 mutant-ов изменённых строк (все красные).

- Ложные находки, скрипт Ticket-а 512, на текущем дереве: `src`, `harness`, `docs` — 134 с кодом main и 134 с новым, те же самые. `docs/features/ru` — 21 и 21.
- `node_modules`, 29 066 файлов, 245 MB: 1043 и 1048. Новые пять просмотрены: четыре `passphrase: 'passphrase1'` в примерах `got` и ключ с адресом запроса после `Credential=` в примере `aws4`. В `typescript/lib` и `@typescript-eslint` новых нет.
- Остальные файлы репозитория, `.scratch` и `test`: новые находки — пароли в test-ах и примеры в этом Ticket-е и его story; одна ложная — `SPAKE2` после «по паролю:» в Ticket-е worfy-link/01.
- Время на 1 MB, до и после: код 85 / 90 ms, страницы 52 / 58, `.env` 138 / 140, слова секретов 82 / 87, типы из строк 62 / 71, URL 68 / 72, история 249 / 254 и 256 / 263. Больше всего прибавили типы из строк, 14 %. На 100 000 одинаковых знаков поиск линейный.
- 600 000 придуманных текстов (имена, `.env`, JSON, YAML, TOML, shell, URL, таблицы, проза): открылось одно слово, `battery` в `> 14 | type SecretKind: 'battery' | 'x'`. Это строка кода с номером, её и просил открыть пункт 4. 30 000 пар «текст, потом следующий текст Session»: ни одного.
- Случайные секреты по 40 000 штук: UUID, ключи 5×5, hex и Base64 из 40 знаков узнаются все (Base64 с `/` в начале — кроме 0,03 %); пароли из 8 букв и цифр — все, кроме единиц; пароли из 8–12 любых знаков остаются видны в 0,14 % случаев (похожи на путь или класс символов).
- 134 mutant-а, все красные, среди них выжившие в review. С прежним кодом красны: без новых имён 302 test-а, со старым `detectors.ts` 10, `placeholders.ts` 1, `agent/session/masking.ts` 3, `jira/masking.ts` 18.

### Цена

- Пароль из одних букв (`Passwort: sonnenschein`, «Пароль: SunShine», «Пароль: red-kestrel») после нового имени в тексте виден: так требует пункт 2. В поле Jira он скрыт.
- «Формат пароля: Zx81…» и значение на строке под именем видны (кроме блока YAML).
- Таблица с номером строки в первой ячейке и с отступом в три пробела во второй читается как код: пароль из одних букв в ней виден.
- CSV без пустой строки после другой таблицы из одних слов: когда над её заголовком стоит строка с тем же числом слов, заголовок считается строкой словаря, и пароли под новым именем видны. То же с паролем из одних цифр после множественного числа с уточнением (`Passwörter für den Server: 12345678`).
- Слово протокола с цифрой после «пароль:» (`SPAKE2`) скрыто.
- Маскировка уже замаскированного текста изредка находит ещё кусок рядом с placeholder-ом: в 6 придуманных текстах из 1 200 000.

### Осталось открытым

- `docs/features/ru/masking.md` говорит прежнее: перевод делается отдельно.
- `**password:** Zx81` и `password for staging: …` не скрыты, как и раньше: Ticket не меняет английские имена в одно слово.
- Колонки `access_key` и `license_key` в CSV (имя через `_`) не считаются секретом, как и раньше; `Access key` с пробелом считается.

ADR менять не понадобилось.
