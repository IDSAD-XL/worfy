# 01 — Движок Masking: категории, уровни, детекторы, placeholder-ы и планка Q4

Type: task
Status: done 2026-12-04T22:34Z
PR: #2623
Branch: worfy-prompt-privacy/01
Blocked by: —
Source: [spec.md](../spec.md), «Ticket-ы», строка 1; «Решения по реализации» → «Движок Masking»; «Решения по test-ам»,
Seam 1; решения владельца Q4, Q5, Q6 и второй раунд (термин, планка качества); истории 1, 7, 12, 13, 15, 16, 17;
«Волны», Wave 1

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Маскирования текста, который worfy отдаёт агенту, нет. Есть только своя redaction Terminal AI —
  `redactSecrets` в `src/shared/terminal-ai/redact.ts` (её test — `test/unit/terminal-ai-redact.test.ts`) — и правила
  `harness/lib/privacy.cjs` для Harness-а. Оба остаются как есть; движок берёт у `redactSecrets` семейства детекторов.
- Прототип `docs/product/prompt-privacy/prototype-маскирование-вставки.html` показал, что движок без DOM проверяется в
  node без окна. Ключи в его fixture-ах собраны из кусков при запуске.

## Что строить

1. **Модуль без DOM**, общий для renderer и main, в `src/shared/masking/`: категории Secrets, Finance, Contacts,
   Network, People, Identifiers, Own words; уровни Off, Secrets (Secrets + Finance + Own words), Secrets + contacts
   (+ Contacts + Network), All personal (+ People); Identifiers выключены во всех уровнях; режимы Mask и Detect only.
   Категорию можно включить или выключить поверх уровня.
2. **Детекторы.**
   - Secrets — семейства `redactSecrets` и префиксы известных форматов из наборов правил gitleaks и secretlint (MIT,
     источник указан в коде). trufflehog (AGPL-3.0) не берём. Без расчёта entropy.
   - Finance — номера карт только с верной суммой Luhn, IBAN только с верной контрольной суммой.
   - Contacts, Network — email, телефоны, IP и хосты.
   - People вне дампов — адреса, номера документов, даты рождения по ключевым словам. Имён в свободном тексте движок не
     ищет (Q6).
   - Own words — слова из своего списка Project-а; список движок получает на входе.
3. **Placeholder-ы** `‹TYPE_N›`: тип по категории значения, номер растёт в пределах Session. Повторное значение получает
   прежний placeholder. Значение уже в виде placeholder-а второй раз не маскируется. Таблица «placeholder → значение» в
   этом Ticket-е — в памяти; на диск её кладёт Ticket 04.
4. **Detect only** возвращает найденное, не меняя текст.
5. **Набор fixture-ов** выдуманных текстов разработчика: лог с ключами, письмо клиента, код, diff, лог с git SHA, UUID и
   путями (дамп psql и CSV-отчёт добавляет Ticket 02). Ключи собираются из кусков при запуске test-а: guard
   `scripts/check-personal.mjs` ловит token-ы и email во всех tracked-файлах, а GitHub push protection —
   правдоподобные token-ы. Сам guard этот Ticket не правит.
6. **`CONTEXT.md`**: Masking — замена конфиденциальных значений в тексте, который worfy отдаёт агенту,
   placeholder-ами с типом и номером; настоящие значения остаются на этом компьютере. Masked value — значение, скрытое
   от модели.

## Где в коде

- `src/shared/masking/` — новый модуль движка
- `src/shared/terminal-ai/redact.ts` — `redactSecrets`, источник семейств детекторов Secrets (не меняется)
- `test/contract/masking-engine.test.ts` — новый contract test планки Q4
- `test/fixtures/masking/` — новый набор выдуманных текстов
- `CONTEXT.md` — термины Masking и masked value

## Готово, когда

- [ ] Contract test на наборе fixture-ов: на уровне «Secrets» скрыты 100% ключей известных форматов из набора; в коде,
      diff и логе с git SHA, UUID и путями не скрыто ничего.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/masking-engine.test.ts` exit 0 · mac - · 615152a208564d6ddd34fd4523db423112657971
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/masking-engine.test.ts` exit 0 · mac - · b12c5d9cd5b671f5a8215811ace90a8f817e044d
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/masking-engine.test.ts` exit 0 · mac - · 8eb996c8fa62078698b961edce806ba9ec528b92
  - evidence: review pass · PR #2623 · - - · 5356ba9643fafd5697410c87e0b4ae05b050630a
- [ ] Contract test: одно значение в одной Session получает один placeholder; значение-placeholder второй раз не
      маскируется; номер растёт в пределах Session.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/masking-engine.test.ts` exit 0 · mac - · 615152a208564d6ddd34fd4523db423112657971
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/masking-engine.test.ts` exit 0 · mac - · b12c5d9cd5b671f5a8215811ace90a8f817e044d
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/masking-engine.test.ts` exit 0 · mac - · 8eb996c8fa62078698b961edce806ba9ec528b92
  - evidence: review pass · PR #2623 · - - · 5356ba9643fafd5697410c87e0b4ae05b050630a
- [ ] Unit test-ы: карта с неверной суммой Luhn и IBAN с неверной контрольной суммой не маскируются; Identifiers
      выключены на каждом уровне; категория, включённая поверх уровня, работает; Detect only текст не меняет; слово
      своего списка маскируется, имя вне списка — нет.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/masking-engine.test.ts` exit 0 · mac - · 615152a208564d6ddd34fd4523db423112657971
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/masking-engine.test.ts` exit 0 · mac - · b12c5d9cd5b671f5a8215811ace90a8f817e044d
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/masking-engine.test.ts` exit 0 · mac - · 8eb996c8fa62078698b961edce806ba9ec528b92
  - evidence: review pass · PR #2623 · - - · 5356ba9643fafd5697410c87e0b4ae05b050630a
- [ ] В tracked-файлах нет собранного ключа: `node scripts/check-personal.mjs` — exit 0.
  - evidence: test-run pass · `node scripts/check-personal.mjs` exit 0 · mac - · 615152a208564d6ddd34fd4523db423112657971
  - evidence: test-run pass · `node scripts/check-personal.mjs` exit 0 · mac - · b12c5d9cd5b671f5a8215811ace90a8f817e044d
  - evidence: test-run pass · `node scripts/check-personal.mjs` exit 0 · mac - · 8eb996c8fa62078698b961edce806ba9ec528b92
  - evidence: review pass · PR #2623 · - - · 5356ba9643fafd5697410c87e0b4ae05b050630a
- [ ] Записи Masking и masked value — в `CONTEXT.md`.
  - evidence: commit pass · worfy-prompt-privacy/01: Masking engine with categories, levels, detectors and placeholders · - - · 615152a208564d6ddd34fd4523db423112657971
  - evidence: review pass · PR #2623 · - - · 5356ba9643fafd5697410c87e0b4ae05b050630a
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47421099643/job/145362416863 · ci - · 5356ba9643fafd5697410c87e0b4ae05b050630a

## Итог

Движок — четыре файла в `src/shared/masking/` без DOM и без Node API:

- `categories.ts` — семь категорий (`secrets`, `finance`, `contacts`, `network`, `people`, `identifiers`, `ownWords`),
  четыре уровня (`off`, `secrets`, `secretsContacts`, `allPersonal`), режимы `mask` и `detect`,
  `enabledCategories(level, overrides)` — категории уровня с включёнными и выключенными поверх него; `VALUE_TYPES` —
  тип значения (TYPE placeholder-а) и его категория.
- `detectors.ts` — `findValues(text, categories, ownWords)`: найденное в тексте, без пересечений. Из двух
  пересекающихся находок побеждает детектор раньше в списке, потом более длинная. Кусок `‹TYPE_N›` в находку не
  попадает никогда.
- `placeholders.ts` — `PlaceholderTable` одной Session: `placeholderFor(type, value)` отдаёт прежний placeholder
  значения (ищет по категории и нормализованному значению, так что `TOKEN=x` и `--token x` делят один) или следующий
  номер его типа, пропуская номера чужих placeholder-ов; `noteForeign(text)` запоминает чужие placeholder-ы каждого
  сообщения Session; `valueOf(placeholder)` — настоящее значение. Только в памяти.
- `engine.ts` — `maskText(text, settings, table)`: в Mask текст с placeholder-ами и список найденного, в Detect only
  исходный текст и список без placeholder-ов; в Detect only таблица запоминает только чужие placeholder-ы, значений не
  пишет.

Набор fixture-ов — `test/fixtures/masking/`: лог с ключами (`keys-log.txt`, 35 разных ключей в разных формах записи,
один повторяется), письмо клиента, код TypeScript и Python, diff, лог с git SHA, UUID и путями. Ключи — метки `{{NAME}}`,
test собирает их из кусков при запуске. `node scripts/check-personal.mjs` — 0 находок; `redact.ts` не менялся.
Contract test проверяет и каждый формат ключа отдельно, без подсказки в строке (тип `API_KEY`, `TOKEN`, `SECRET` или
`PRIVATE_KEY`), и время на строках в 200 000 символов (буквы, base64, `a=`, `a:`, `1.`) на каждом уровне.

Ревью, раунд 1 (вердикт REJECTED, 6 high и 7 med), исправлено:

- Одно значение — один placeholder, каким бы детектором оно ни было найдено; тип placeholder-а — по первой находке.
- Номер, который уже стоит во входном тексте (`‹API_KEY_1›` из прошлой Session), новому значению не выдаётся.
- Пароль в кавычках в строке окружения (`DB_PASSWORD="… … …"`) и `--password "… …"` скрываются целиком.
- Все шаблоны ограничены по длине или привязаны к началу слова: схема URL-пароля — до 32 символов после границы
  слова, присваивание — имя до 128, значение в кавычках до 512, голое до 256 (длиннее — дочитывается до конца одним
  проходом), email — по пределам RFC 5321, метка хоста — до 63. Строка в 200 000 символов — миллисекунды, а не
  секунды.
- `process.env.JWT_SECRET!`: `!` TypeScript снимается перед проверкой выражения кода.
- Ключи PGP (`PRIVATE KEY BLOCK`), app-token-ы Slack `xapp-`; `-p` у mysql — только если mysql не значение опции
  (`find . -name mysql -print`).
- `code.txt` — строки `cache_key`, `primary_key`, `sort_key`, `jwtSecret = process.env.JWT_SECRET!`.

Ревью, раунд 2 (вердикт REJECTED, 5 high), исправлено:

- Значение в кавычках длиннее предела в 512 символов дочитывается до закрывающей кавычки — в присваивании, JSON и
  после `--token`/`--password`. Без кавычки на той же строке находки нет. Test — token в 800 символов в JSON, строке
  окружения, коде и двух опциях.
- `-p` у mysql снова скрывается после опций другой команды (`kubectl exec … -- mysql -uroot -p…`,
  `sudo -E mysql -u root -p…`): mysql не команда только после `-name`, `-iname`, `-path`, `-wholename`, `-regex` у
  find.
- Таблица Session запоминает чужие placeholder-ы каждого прежнего сообщения, в Mask и в Detect only: новый ключ не
  получит номер, который модель уже видела у другого значения.
- Команда curl, wget или httpie читается по аргументам один раз, `-u` находится на каждой опции, аргумент в кавычках
  — не опция; команда mysql тоже читается один раз. Пересечения находок проверяются флагом на каждый символ, а не
  сравнением со всеми прежними находками.
- Пройдены все шаблоны на «длинный повтор перед литералом без предела»: оставшиеся без предела повторы привязаны к
  началу слова или к литералу перед ними, поэтому каждый символ читается конечное число раз. Test времени — 32 вида
  строк в 200 000 символов (в том числе `curl `, `curl -u a `, `mysql `, `mysql -x `, JWT-подобные слова, блоки ключа
  без конца, заголовки Basic, группы цифр карты, телефона и IBAN, много email и секретов) и текст из 200 000 находок
  одного слова; каждый вызов — `ms(500)`.

Решено по ходу, где Ticket молчит:

- **Тип placeholder-а — вид значения, а не категория**: `‹API_KEY_1›`, `‹PASSWORD_1›`, `‹CARD_1›`, `‹EMAIL_1›`,
  `‹UUID_1›`, `‹WORD_1›` и так далее, как в прототипе. Номер растёт по каждому типу отдельно.
- **Одно значение — одна запись** в пределах категории, после нормализации: email, хост и слово списка — без учёта
  регистра; карта и телефон — только цифры; IBAN — без пробелов.
- **Detect only не даёт placeholder-ов** и ничего не пишет в таблицу: номер получит только то, что ушло модели.
- **Карта — ещё и по первой цифре сети** (4, 51–55, 22–27, 34/35/37, 6): Luhn сходится у каждого десятого длинного
  числа, и метка времени в миллисекундах на 1… иначе становилась бы картой. Группы цифр — 4-4-4-4(-3) и 4-6-5 или
  без разделителей.
- **IBAN режется назад до верной контрольной суммы**: шаблон может прихватить следующее слово.
- **Присваивание секрету** (`NAME=value`, `name: value`, JSON, YAML) считается секретом по имени, как у
  `redactSecrets` (`*TOKEN`, `*SECRET*`, `*PASSWORD*`, `*PWD`, ключи API, access, private и подобные). Любое `*_KEY`
  — только в строке окружения (`NAME=value`, верхний регистр, без пробелов). Не секрет: ссылка (`$VAR`, `${{ … }}`,
  `<password>`), выражение кода (`config.webhookSecret`, `process.env.X!`, вызов, индекс), тип (`password: string`),
  значение с пробелами в кавычках вне строки окружения (подпись), значение, равное имени (`password: 'Password'`),
  путь в `PWD=`. Без этого планка Q4 на коде и diff не держится.
- **Bearer и `Authorization:`** — только значение от 16 (Bearer) или 8 символов с цифрой: «Bearer authentication» в
  тексте — не token.
- **Хосты Network — только внутренних доменов** (`.internal`, `.intranet`, `.intra`, `.corp`, `.lan`, `.local`,
  `.home.arpa`); публичные хосты (`api.github.com`) не скрываются. IP `127.*` и `0.0.0.0` не скрываются.
- **Ключевые слова People** — на английском и русском (паспорт, ИНН, СНИЛС, дата рождения, улица); в коде — escape-ами
  `\u…`, потому что код ASCII (`scripts/check-cyrillic.mjs`).
- **Свой список слов** — целое слово в любом регистре; пробелы внутри записи совпадают с любыми пробелами.
- Термины в `CONTEXT.md` — в разделе Agents, после Mind map.
- Unit test — `test/unit/masking-engine.test.ts`; в «Где в коде» его нет, но пункт 3 «Готово, когда» требует unit
  test-ы.
- Страница `docs/features/` не правилась: Ticket не меняет поведения, которое видит человек.
