# 482 — Masking: что ещё видит Linked machine, и три частые записи пароля

Type: task
Status: done 2026-12-26T09:10Z
PR: #3498
Branch: worfy-polish/482
Blocked by: None — can start immediately
Source: остатки review ticket-ов 418, 427, 439, 459 и 475; стояли и до них. Не всё проверено: каждый пункт начинается с красного test-а на `c0b23c1c7`

Кто: агент. Глубина review — `high`: это секреты.

## Что происходит и что делаем

Пункт, который красным test-ом не подтвердился, не чинится: «Итог» говорит, чем это доказано.

1. **Таблица не переезжает с `/clear`.** `moveTo` в `src/main/agent/session/masking.ts`: Session ещё не сохраняла таблицу (`savedAs` пуст), а единственное значение в неё положило чтение истории для Linked machine. После `/clear` или смены id это значение остаётся под старым id, и placeholder в чате может встать за другое значение.
2. **Имя чужой Session в Layout.** `layout.get` в `src/main/ipc/layout.ts` отдаёт Linked machine Layout; Node внешней Session несёт её имя (`data.name`), а это бывает первое сообщение человека. Ticket 424 скрыл имена остальных. Имя идёт через тот же Masking.
3. **Число в поле инструмента.** `input: { card: 4111111111111111 }`: в истории для Linked machine скрываются только строки. Число, которое detectors узнали бы строкой (карта, телефон), уходит placeholder-ом. Форма остального JSON не меняется, обычные числа (строки, размеры, время) видны.
4. **Текст Subagent-а в миг `/clear`.** `src/main/agent/client-events.ts`: текст, который Subagent пишет для Linked machine, пока идёт `/clear`, может уйти без части таблицы. Проверить; починить, если подтвердится.
5. **Три частые записи пароля, которые видны:**
   - `password: |` и `password: >` в YAML, значение на следующей строке с отступом;
   - `**password**: Tr0u.Kq9` и `` `password`: Tr0u.Kq9 `` в Markdown;
   - `password: \"Summer2024\"` в YAML внутри строки JSON.

   Действуют правила ticket-а 475: находка main не меняется, второй проход ничего не добавляет, обычный текст и код остаются видны. Формы идут в таблицы `test/masking-pairs.ts`, а придуманные тексты `test/unit/masking-frozen.test.ts` получают новые записи. Других форм не добавляем.

## Готово, когда

- [x] Test на каждый подтверждённый пункт, красный без исправления; пункты 1, 3 и 5 на обоих Vendor-ах.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/masking-pairs.test.ts test/unit/masking-frozen.test.ts test/unit/masking-history.test.ts test/contract/masking-store.test.ts test/contract/masking-send.test.ts` exit 0 · mac - · 2afc8114dde55e93e9e66babf450ea20603e2de7
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/masking-pairs.test.ts test/unit/masking-frozen.test.ts test/unit/masking-history.test.ts test/contract/masking-store.test.ts test/contract/masking-send.test.ts` after review, exit 0 · mac - · fc9a31ac83d0104afe540b5132fed75c225b9e4c
  - evidence: review pass · PR #3497 · - - · e6775b562e1597c72e10661110126c1ba624ceba
- [x] Прежние test-ы Masking зелёные; время на 1 MB текста и кода не больше чем на 10 % выше `c0b23c1c7`, рост линейный; числа названы в «Итоге»; `docs/features/masking.md` говорит то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/masking- test/contract/masking- test/contract/linked- test/contract/layout-linked-names.test.ts` and the callers, 51 files, exit 0 · mac - · 2afc8114dde55e93e9e66babf450ea20603e2de7
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/masking- test/contract/masking- test/contract/session- test/contract/linked-` and the callers after review, 64 files, exit 0 · mac - · fc9a31ac83d0104afe540b5132fed75c225b9e4c
  - evidence: review pass · PR #3497 · - - · e6775b562e1597c72e10661110126c1ba624ceba
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3497 · - - · e6775b562e1597c72e10661110126c1ba624ceba

## Где в коде

- `src/main/agent/session/masking.ts`, `src/main/agent/client-events.ts`, `src/main/ipc/layout.ts`
- `src/shared/masking/pairs.ts`

## Чего не делаем

Остальные редкие формы (`"db password"`, `'Tr0u''Kq9x'`, значения, обрезанные до кавычки). `continuity.ts`, `orchestrator.ts`: их меняет 481. Русские страницы.

## Итог

До исправления красных test-ов было 24: пункт 1 — четыре, пункт 3 — два, пункт 4 — один, пункт 5 — семнадцать. Пункт 2 не подтвердился.

1. **Таблица и `/clear`: подтверждён.** `moveTo` в `src/main/agent/session/masking.ts` не запоминал id, пока своя таблица Session пуста. Значение, которое в store положило чтение истории для Linked machine, оставалось под старым id. Теперь id запоминается всегда, и таблица переезжает. Test-ы на обоих Vendor-ах в `test/contract/masking-store.test.ts`.
2. **Имя чужой Session в Layout: не подтвердился, код не менялся.** `layout.get` уже отдаёт Linked machine имя через Masking (`src/main/layout/linked.ts`, сделано в ticket-е 424). Доказательство: `test/contract/layout-linked-names.test.ts`, test «layout.get: masked for a Linked machine, as it is for a window; the Layout itself keeps the name», зелёный на `c0b23c1c7`.
3. **Число в поле инструмента: подтверждён.** Целое число от семи цифр внутри объекта агента проходит через detectors как текст (`maskedData` в `masking.ts`). Если скрывать нечего, оно остаётся числом. Короткие числа, дроби, время в секундах, миллисекундах и микросекундах видны; числа в собственных полях записей worfy (`durationMs`, `usage`) не проверяются. Телефон без `+` и разделителей узнаётся, только если он уже есть в таблице Session, как и та же строка цифр.
4. **Subagent в миг `/clear`: подтверждён как следствие пункта 1.** Test в `test/contract/masking-send.test.ts` был красным, после исправления пункта 1 зелёный. `src/main/agent/client-events.ts` не менялся.
5. **Три записи пароля: добавлены все три**, в `src/shared/masking/pairs.ts`; находки main не меняются.
   - Блок YAML: имя первым в строке, после него `|` или `>`, на следующей строке с большим отступом одно слово. Текст, ссылки, другие настройки (`NODE_ENV=production1`) видны.
   - Markdown: значение с цифрой, одно слово до конца строки. Суммы, время, версии, файлы, пути, ссылки видны.
   - YAML в строке JSON: значение в `\"…\"`; слово из одних букв видно (`token: \"extends\"` в source map).

### Что нашло review

1. **Новый id до `init`.** Процесс умер до первого хода, `newSessionId()` дал новый id, а таблица осталась под старым. Чтение для Linked machine заводило под новым id вторую таблицу, после `init` она терялась, и второй пароль был виден. Теперь masker узнаёт новый id сразу, до события `renamed` (`src/main/agent/session.ts:1639`). Test на обоих Vendor-ах.
   - Другие места, где Session получает id: `init` (`/clear`, thread Codex) зовёт `rekey` сам; Resume и fork начинают с id, под которым лежит таблица, у fork-а она скопирована раньше; Restart идёт через Resume или `newSessionId()`.
   - Нашлось ещё одно: Session без Node на Codex. До `init` masker не знал своего первого id, если ни одно сообщение не проверялось на пароли (Masking выключен для сообщения), и прочитанное Linked machine терялось. Исправлено в `SessionMasker.started`, test красный без исправления.
2. **Типы и вызовы в Markdown и блоке YAML.** `varchar(255)`, `string[32]`, `list[Token2]`, `{8,64}` скрывались: проверка получала значение без закрывающей скобки. Теперь получает слово целиком (`wordOf` в `pairs.ts`), без знаков, которые закрывают текст вокруг. 24 вида в обеих формах стоят в `VISIBLE_PAIRS`.
3. **Имена типов с цифрой в Markdown** (`uint256`, `sha256`, `OAuth2`) остаются видны: закрытый список.

Второй раунд:

1. **Пароль со знаком после него** (`Summer2024.` в блоке YAML, `Summer2024'],` в Markdown) стал виден: знак искали в одном куске, а правило спрашивали о другом, уже обрезанном. Теперь оба смотрят на одно слово (`isSecretWord` в `pairs.ts`). Test: три пароля, четыре формы, восемь концов.
2. **Кавычка строки кода** (`['- **password**: …'],`) больше не попадает в таблицу вместе с паролем, и в следующем тексте пароль скрыт и сам.
3. В список типов добавлены `HMAC-SHA256`, `AES-256-GCM`, `base64url`.

### Числа

Время в ms, `c0b23c1c7` и новый код, на 1, 2 и 4 MB:

| Текст | 1 MB | 2 MB | 4 MB |
| --- | --- | --- | --- |
| обычный текст | 82 / 81 | 157 / 154 | 305 / 294 |
| код | 78 / 78 | 153 / 153 | 302 / 303 |
| `.env` | 85 / 85 | 169 / 172 | 336 / 340 |
| JSON | 85 / 87 | 170 / 171 | 347 / 341 |
| YAML | 71 / 70 | 142 / 141 | 281 / 279 |
| только блоки YAML с паролями | 72 / 166 | 145 / 332 | 291 / 677 |
| блоки YAML с текстом | 63 / 75 | 125 / 149 | 250 / 298 |
| блоки YAML без значения | 86 / 106 | 174 / 206 | 342 / 414 |
| глубокие блоки YAML | 56 / 68 | 107 / 134 | 215 / 270 |
| только пароли в Markdown | 45 / 98 | 90 / 201 | 186 / 420 |
| Markdown с текстом | 53 / 59 | 103 / 119 | 217 / 239 |
| Markdown одной строкой | 51 / 64 | 101 / 128 | 213 / 260 |
| только пароли в строке JSON | 62 / 106 | 125 / 214 | 251 / 439 |

Рост линейный. Обычный текст и код — в пределах 2 %. Дороже только тексты, составленные целиком из новых форм.

- Скан репозитория и `node_modules`, 45 492 файла, 388 MB: потерянных находок 0, новых три, все — примеры паролей в ticket-ах 475 и 482 и в Code story.
- Длинные числа в поле инструмента теперь идут через detectors: 10 000 чисел в одном вызове — 47 ms, с 300 паролями в таблице 60 ms; 70 000 — 630 ms вместо 1 ms (замер review). Рост линейный.
- 300 000 придуманных текстов с другим seed: зелёный.
- 43 mutant-а новых правил (31 и 12 после review), все красные. Девять сначала были зелёными, для них дописаны test-ы. Условие про `**` в значении оказалось лишним и убрано.

### Цена

- В Markdown слово с цифрой, которого нет в коротком списке типов (`jwt2`), скрывается; пароль, равный имени из списка (`sha256`), виден. В блоке YAML такие имена скрыты, как на main после `password: `.
- Размер от 13 цифр, который случайно проходит проверку карты (начало и сумма Luhn), в поле инструмента будет скрыт: примерно один из десяти таких.
- Число больше 2^53 округляет уже `JSON.parse`, такая карта не узнаётся.
- `password: |` над словом с дефисом (`not-set`) скрывает его, как на main скрыт `password: not-set`.

### Что осталось открытым

- Дальнейшие строки блока YAML, значение после пустой строки и значение с пробелом. В Markdown — пароль без цифры, в своих кавычках или backticks, с текстом после него. В строке JSON — пароль из одних букв.

ADR менять не понадобилось.
