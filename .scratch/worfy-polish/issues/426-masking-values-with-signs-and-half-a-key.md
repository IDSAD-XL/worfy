# 426 — Masking: пароль со знаком внутри скрыт целиком, а заголовок ключа не съедает остальной текст

Type: task
Status: done 2026-12-25T18:07Z
PR: #3469
Branch: worfy-polish/426
Blocked by: —
Source: scan masking, 2026-12-25; пункты 1 и 2 показаны красными test-ами на ee1f15a52

Кто: агент. Глубина review — `medium`.

## Что происходит и что делаем

1. Строка `DB_PASSWORD=Tr0u)…` из `.env`: значение без кавычек кончается на `)`, `&`, `,`, `;`, `|` и `}` (`src/shared/masking/detectors.ts:275`, `:278`), и хвост пароля уходит модели. Когда знак стоит среди первых четырёх, пароль уходит целиком (`:173`). `docs/features/masking.md` обещает другое. Если `NAME=` начинает строку (возможно, после `export`) и вокруг `=` нет пробелов, значение читается до пробела или конца строки. `A=1;B=2` скрывается с запасом.
2. `-----BEGIN … PRIVATE KEY-----` без `-----END` скрывает всё до конца текста (`detectors.ts:468`): модель не видит ни просьбы, ни остатка файла. Без конца блока скрываются только следующие строки, похожие на тело ключа (base64, заголовки PEM). Оборванный ключ по-прежнему скрыт, заголовок внутри кода или фразы ничего не съедает.
3. Обычные формы, которые сейчас не скрываются: `password := "…"` (Go), `const password: string = "…"`, `--client-secret …`, `define('DB_PASSWORD', '…')`. Добавить, если это не скрывает обычный код: для каждой формы нужен test на текст, который остаётся как есть. Форма, где это не выходит, — в «Итог» с причиной.

Не трогать: `secretName: …` и `PASSWORD_RESET_TIMEOUT=3600` скрываются с запасом, это известно.

Значения в test-ах придуманы и собраны при запуске: ни в одном файле нет строки в форме ключа. Время разбора: одна строка в 1 МБ не становится квадратичной.

## Готово, когда

- [x] Test-ы на пункты 1–3, красные без исправления; для 1 все шесть знаков в начале, середине и конце значения; для 2 целый ключ, оборванный ключ, заголовок во фразе и в коде.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/masking-engine.test.ts test/contract/masking-engine.test.ts --repeats 9` exit 0; 71 tests red on the detectors before the fix · mac - · 4b8dd5a093dd8c8e7a8b5a002ea85f0368b3b126
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/masking-engine.test.ts test/contract/masking-engine.test.ts --repeats 9` exit 0 after review round 1; 33 tests red on the first version · mac - · 53a3371e03439884ccf7fc54a5b381c362d30763
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/masking-engine.test.ts test/contract/masking-engine.test.ts test/unit/masking-history-env.test.ts --repeats 9` exit 0 after review round 2; 23 tests red on the version before it · mac - · fbb0bc21ee520dc5a7245562a783fff05b3d64f2
- [x] Прежние test-ы Masking зелёные, mutant-ы красные. `docs/features/masking.md` говорит то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` on the 86 test files that name Masking or redaction exit 0; 38 mutants red; pnpm typecheck and pnpm lint exit 0 · mac - · 4b8dd5a093dd8c8e7a8b5a002ea85f0368b3b126
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/secret-command-forms.test.ts` exit 0 after review round 1; 27 more mutants red; pnpm typecheck and pnpm lint exit 0 · mac - · 53a3371e03439884ccf7fc54a5b381c362d30763
  - evidence: test-run pass · `node scripts/vitest-electron.mjs masking masked secret-command privacy redact` exit 0 (25 files) after review round 2; 21 more mutants red; pnpm typecheck and pnpm lint exit 0 · mac - · fbb0bc21ee520dc5a7245562a783fff05b3d64f2
  - evidence: test-run pass · with worfy-polish/437 merged: node scripts/vitest-electron.mjs on the 23 changed test files of both tickets with --repeats 9 exit 0 (1535 tests), on 12 more Masking files exit 0 (421 tests); pnpm typecheck exit 0; the new history test is red without either pass of HistoryMasker · mac - · 619123a36a06371216b42abbfabfaaccdbd65b46
  - evidence: test-run pass · after the review of the seam with 437: node scripts/vitest-electron.mjs on 30 Masking test files exit 0 (1722 tests), the 4 test files of the detectors and the history with --repeats 9 exit 0; 3 tests red without the fix; pnpm typecheck and pnpm lint exit 0 · mac - · 54c4f81b232a2ea0db3690ea18866f913623bb7d
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3439 · - - · 9fb7b4fb095373007656e2fa89b794cbc9759a66

## Где в коде

- `src/shared/masking/detectors.ts`
- test-ы scan-а: `scans/masking/scan-masking.test.ts`

## Итог

**1. Строка `.env` — исправлено.** Если имя секрета начинает строку и вокруг `=` нет пробелов, значение читается до пробела или конца
строки. Все шесть знаков скрыты в начале и в середине значения. В конце значения знак остаётся в тексте, как и раньше: `X;` и `X` получают
один placeholder. Цена: у пароля, который сам кончается на такой знак, этот знак виден. Перед именем могут стоять `export`, отступ, знак
diff-а, списка, комментария или цитаты. `A=1;B=2` скрывается целиком. Имя с точкой (`spring.datasource.password=…`) читается так же. Для
имени строчными буквами без точки код (`password=pw,`) и тело формы (`password=…&user=bob`) читаются как раньше.

**2. Приватный ключ без конца — исправлено.** Скрываются заголовок и ключ после него. Перед строкой ключа может стоять что угодно (`2-` от
`grep -n`, имя контейнера, время, `[...]`): ключ продолжается до следующего куска base64 от 40 знаков, если до него не больше 500 знаков и
нет нового `-----BEGIN`. Цена: текст между заголовком и таким куском тоже скрыт. Заголовок, после которого ключа нет, остаётся в тексте:
раньше скрывался и он. Ключ с `-----END` скрыт целиком, как раньше.

**3. Остальные формы — добавлены все четыре.** Значение в кавычках после `:=` и после типа, `define('NAME', '…')`, `--client-secret`. Рядом с
последней добавлены `--db-password`, `--access-token`, `--api-token`, `--auth-token`. Одно слово из букв после такой опции и пробела остаётся
текстом (`the --client-secret option`), поэтому пароль из одних букв там не скрыт; после `=` и в кавычках скрыт.

**После review, round 1.** Прежние правила для значений читаются в прежнем виде, а новые только расширяют их находки или добавляют к ним.
Первая версия скрывала меньше прежней у ключей с неизвестным началом строки, у `:=` и там, где находки пересекались. Значение, которое
начинается внутри скрытой строки и продолжается после пробела (`A_TOKEN=…;CARD=4111 1111 …`), скрывается целиком. Разбор printf-подстановки
больше не квадратичный: 40 000 нулей занимали 1,6 с, теперь 10 мс.

**После review, round 2.** Значение со знаком в середине — это две находки: часть, которую находил прежний код, и остаток от знака. Поэтому в
таблице Session есть и пароль без соседа, и история Linked machine скрывает его в более позднем тексте (`login with … was refused`). У такого
пароля два placeholder-а вместо одного. Последняя короткая строка ключа без конца скрыта и тогда, когда в начале строк меняется слово с цифрой
(`git blame`, `[req 3fa9c1]`). `this.token=parse(x1).token;`, `self.token=…` и `state.token={id:1}` читаются как код.

**Вместе с ticket-ом 437.** В ветку влит `worfy-polish/437` (PR #3459): история Linked machine читает текст с известным значением дважды, как
есть и с placeholder-ами. Конфликтов в коде не было. Новый пароль рядом с известным скрыт (`x;DB_PASSWORD=…` после `API_TOKEN=…;DB_PASSWORD=…`,
`curl … -u bob:…` после пароля с `&`); test на это красный без любого из двух чтений. Остаток пароля вокруг placeholder-а, который написал сам
агент, в строке `NAME=value` теперь тоже скрыт.

**После review на стыке с 437.** Если два чтения находят новый пароль в разных границах, в таблицу попадает и общий кусок, и сам пароль.
Раньше попадал только общий, и третий текст (`login with … was refused`) показывал пароль. Остаток значения рядом с известным словом отдельно не
записывается. На 150 000 составленных наборах из четырёх текстов против main и против 437 открытых паролей нет; без исправления их 547.

**Сравнение с прежним кодом.** На 747 текстах из review head не открывает ни одного секрета, который base скрывал. На 200 000 составленных
текстах каждая находка base скрыта и на head, каждое значение таблицы base есть в таблице head, текст восстанавливается точно. На 26 689 файлах
репозитория и `node_modules`, не считая test-ов этого ticket-а, разница одна: README пакета selfsigned, где раньше заголовок съедал 6 300 и
3 100 знаков текста.

**Осталось как было.** Не скрываются: значение вида `слово.слово` (`DB_PASSWORD=Tr0u.Kq9` читается как код), вызов целиком
(`DB_PASSWORD=ab(c1)`), значение `--password` со скобкой без кавычек. Значение не в начале строки кончается на знаке. Код, где стоят и
`-----BEGIN … PRIVATE KEY-----`, и `-----END …`, скрыт между ними. У ключа без конца открыты строки короче 40 знаков с чужим текстом перед
каждой (их не отличить от обычного вывода) и то, что стоит дальше 500 знаков от прошлого куска (предел поставлен по review, round 1).
