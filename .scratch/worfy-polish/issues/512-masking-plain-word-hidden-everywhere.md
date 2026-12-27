# 512 — Masking: обычное слово, принятое за секрет, прячется во всей беседе

Type: task
Status: claimed 2026-12-27T17:10Z
Branch: worfy-polish/512
Blocked by: None — can start immediately
Source: владелец 2026-12-27, снимок чата: «Full access» показано как «Full ‹SECRET_16›» («Тут видимо опять баг с масками»); номера строк — main `b794937de`

Кто: агент. Глубина review — `high`: это секреты.

## Что происходит и что делаем

Агент прочитал файл с кодом `export type IntegrationSecretPart = 'access' | 'refresh' | 'client'`. В имени типа есть `Secret`, поэтому Masking принял
`'access'` за секрет, записал его в таблицу Session-а и прячет слово access везде: в ответах, вопросах и сообщениях человека. Таблица у
Session-а и его subagent-ов одна.

Замер 2026-12-27 на transcript-ах subagent-ов одной Session за сутки: значений из одних букв найдено восемь, и ни одно не секрет:
`access`, `invalid` (`GH_TOKEN=invalid`), `kept` (`access_token: 'kept'`), `password` (`redis://:password@host`), `secrets` (`API_KEY: 'secrets'`), `token`
(`FR_GH_TOKEN: 'token'`), `word` (`curl -u bob:word`), `пароль` (`https://bob:пароль@host`).

1. **Тип из строк — не секрет.** `type X = 'a' | 'b'`, `x: 'a' | 'b'`, `Literal["a", "b"]`: значение после имени секрета, за которым через `|` или в
   том же списке стоит другая строка, не прячется.
2. **Слова, которыми называют сами секреты,** значением не считаются ни в одном detector-е: access, refresh, client, secret, secrets, token, tokens,
   password, passwd, key, word, value, invalid, test, dummy, example, placeholder, changeme, пароль, токен, секрет и им подобные. Список один, рядом с
   `NOT_A_SECRET` (`src/shared/masking/detectors.ts:156`), в любом регистре.
3. **Простое слово прячется там, где найдено, но не ищется дальше.** Значение из одних букв, без цифры и без смены регистра в середине, до 16
   знаков (`sunshine`, `Welcome`) остаётся скрытым рядом со своим именем, а в других текстах слово не заменяется. Всё остальное ищется как
   раньше. Цена: такой пароль, повторенный без имени рядом, виден; она называется в `docs/features/masking.md`.
4. **Что выбрал человек, ищется всегда:** «Mask» на выделенном, «Always mask» и Own words, тоже когда это простое слово. Для этого таблица
   помнит, что значение скрыто рукой.
5. **Прежние таблицы.** Слово из пункта 2 в сохранённой таблице больше не ищется, сразу после обновления. Прочие простые слова прежней таблицы
   ищутся как раньше: нельзя узнать, рукой ли они скрыты. Placeholder в уже написанном тексте по-прежнему возвращается в своё значение.

## Чего здесь нет

- Своей кнопки «не прятать это слово». Смены вида placeholder-а.

## Готово, когда

- [ ] Test-ы engine на каждый из восьми примеров замера и на пункты 1–3, красные без исправления; пароли с цифрой, знаком или смешанным регистром
      скрыты и ищутся, как раньше.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/masking-plain-words.test.ts` exit 0 · mac - · 53f55969e30463148bfaa4420573dc748acee091
- [ ] Contract test обоих Vendor-ов: агент прочитал строку с `'access'`, следующий ответ и сообщение человека с «Full access» приходят без placeholder-а.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/contract/masking-send.test.ts` exit 0 · mac - · 53f55969e30463148bfaa4420573dc748acee091
- [ ] Test: слово, скрытое рукой, ищется дальше, в том числе после перезапуска.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/masking-plain-words.test.ts test/contract/masking-store.test.ts test/contract/masking-send.test.ts` exit 0 · mac - · 53f55969e30463148bfaa4420573dc748acee091
- [ ] Test: прежняя таблица с `access` и с `sunshine`: первое не ищется, второе ищется, оба placeholder-а возвращаются в значение.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/contract/masking-store.test.ts` exit 0 · mac - · 53f55969e30463148bfaa4420573dc748acee091
- [ ] `test/unit/masking-frozen.test.ts` зелёный или изменён только в том, что меняет этот Ticket; скорость на 1 MB не хуже больше чем на 20 %.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/masking-frozen.test.ts test/contract/masking-engine.test.ts` exit 0 · mac - · 53f55969e30463148bfaa4420573dc748acee091
- [ ] `docs/features/masking.md` говорит то же, что код.
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0 · mac - · 53f55969e30463148bfaa4420573dc748acee091
- [ ] CI PR-а зелёный.

## Где в коде

- `src/shared/masking/detectors.ts`, `src/shared/masking/pairs.ts`, `src/shared/masking/placeholders.ts`, `src/shared/masking/engine.ts`
- `src/main/agent/session/masking.ts` — где известные значения ищутся в новом тексте; `src/main/masking/store.ts` — таблица на диске
- `src/shared/terminal-ai/redact.ts` — свои правила Terminal AI; здесь менять только то, без чего пример из замера не проходит в нём
- `docs/features/masking.md`

## Итог

Слово `access` больше не пропадает из беседы: ни из новых, ни из уже сохранённых. Закрыты все пять пунктов. С кодом до Ticket-а красных test-ов 68, с исправлением все зелёные.

1. **Тип из строк.** `isInUnion` в `src/shared/masking/detectors.ts`: значение в кавычках, за которым стоит `|` и другая строка (и на следующей строке тоже), не секрет, если в нём только буквы, `_` и `-`. С цифрой или другим знаком оно скрыто, как раньше. Строка `NAME='…' | …` в shell и строка таблицы Markdown типом не считаются. `Literal["a", "b"]` и списки detectors не находили и раньше; test это держит.
2. **Слова, которыми называют секреты.** Один список `isNameOfSecret` и `NOT_A_SECRET` рядом с ним переехали в новый файл `src/shared/masking/words.ts`: список нужен и таблице, и истории, а `detectors.ts` сам берёт код из `placeholders.ts`. Его спрашивает каждый detector: `NAME=value`, пары, объявления, `define`, URL, curl, wget, mysql, опции, JSON, колонки dump-а. В списке ещё множественное число, `pass`, `credentials`, `fake`, `redacted`, `api_key` и русские слова с падежами. `password1` и `access-2024` скрыты, `DB_PASSWORD=test,Kq9` тоже: слово может быть началом пароля.
3. **Простое слово** (`isPlainWord`, `reach`) скрыто там, где найдено, и не ищется дальше. Имена секретов в коде (`client_secret`, `GH_ENTERPRISE_TOKEN`, `accessToken`) считаются такими же словами: скан нашёл `const secret = 'client_secret'`, и это имя пропало бы так же, как `access`. Слово с дефисом (`red-kestrel`) ищется, как раньше.
4. **Скрытое рукой.** В таблице новое поле `byHand`: «Mask», «Always mask» и own word, который уже был секретом. Держится после перезапуска, в fork-е, в следующей Session Node-а и в таблице Jira.
5. **Прежние таблицы** узнаются по отсутствию `byHand`. `access` не ищется сразу после обновления; прочие простые слова ищутся; каждый placeholder возвращает своё значение. Прежний worfy после отката поле теряет и прячет больше, а не меньше.

Из восьми слов замера `kept` секретов не называет: `access_token: 'kept'` скрыто на месте, а в других текстах слово видно. Остальные семь видны везде.

### Замеры

- Скан отслеживаемых файлов `src`, `harness`, `docs` (4568 файлов, 45,7 MB). До: 178 находок, из них 60 из одних букв, 19 разных слов (`password` 14, `secrets` 10, `pass` 6, `secret` 5, `battery` 4, `b` 3, `Secret` 3, `invalid`, `text`, `value` по 2, `access`, `grows`, `word`, `пароль`, `секрет`, `ключ`, `правка`, `главный`, `Секреты`). После: 130 находок, 12 из одних букв, 7 разных: `b` 3, `battery` 2, `test` 2, `text` 2, `grows`, `правка`, `главный`. Оба `test` взяты из `DB_PASSWORD=test,Kq9` в комментарии и на странице этого Ticket-а.
- Время на 1 MB, до и после: код 82 / 82 ms, страницы 51 / 50, строки `.env` 132 / 131, строки со словами секретов 112 / 80, типы из строк 63 / 58, URL 71 / 69. История с 5 паролями вида `слово;остаток` в таблице 54 / 57 ms, с 20 — 61 / 67, с 300 — 204 / 263 (29 %): каждый такой пароль ищется ещё и целиком.
- Сравнение с кодом до Ticket-а на 400 000 придуманных текстов и 120 000 пар «текст, потом другой текст с тем же паролем». Меньше скрыто только там, где стоит слово из списка или тип из строк, а за словом идут команда, настройка или другие слова (`secret&&run`, `X_KEY=password|password=2024`). Placeholder-ы возвращаются в значения во всех парах.
- 37 mutant-ов. Пять сначала были зелёными, для них дописаны test-ы; теперь красные все.
- `masking-frozen.test.ts` изменён в одном: значения, которые прежний код скрывал, а новый нет, могут быть только словами из списка.

### Цена

- Простой пароль (`sunshine`), повторённый без имени рядом, на Linked machine виден. Настоящий пароль, равный слову из списка (`password`), виден и рядом с именем. Оба случая названы в `docs/features/masking.md`; помогают «Mask» и Own words.
- В прежней таблице простое слово, которое нашёл detector (`meadow`), прячется дальше: от скрытого рукой его не отличить. В новых Session такого нет.
- Слово, скрытое рукой в новой версии и равное слову из списка (`access`), после отката и нового обновления снова видно.

### Осталось открытым

- `src/shared/terminal-ai/redact.ts` не менялся: он прячет только на месте и дальше не ищет.
- Русская страница `docs/features/ru/masking.md` ещё говорит прежнее: перевод делается отдельно.

ADR менять не понадобилось.
