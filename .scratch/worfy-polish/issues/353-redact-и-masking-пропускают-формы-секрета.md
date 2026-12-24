# 353 — Terminal AI и Masking: пропущенные формы секрета в командной строке

Type: task
Status: done 2026-12-24T01:06Z
PR: #3356
Branch: worfy-polish/353
Blocked by: None — can start immediately
Source: чтение `src/shared/terminal-ai/redact.ts` на main `2fa900806`, 2026-12-24; 12 красных случаев в redact, 4 в Masking

Кто: агент. Глубина review — `medium`.

## Что происходит

`redactSecrets` обещает скрыть эти формы, но пропускает:

- URL с паролем без имени: `redis://:пароль@host`;
- `Authorization: ApiKey <ключ>`, `Authorization: Bot <ключ>`: скрыто слово схемы, ключ остаётся;
- `curl -uadmin:пароль`, `curl -su admin:пароль`, `curl -u admin:"пароль"`;
- `mysql -p'пароль'`, `mysql -p"пароль"`;
- `DB_PASSWORD=$'…'`, `DB_PASSWORD="a\"b"`, `DB_PASSWORD=ab\&c`: виден хвост значения.

Masking (`src/shared/masking/detectors.ts`) пропускает redis без имени, `ApiKey`, `mysql -p'…'` и `curl -uadmin:…`.

## Что делаем

Решение Orchestrator-а после round 1 (REJECTED): читателя слов shell-а нет. Всё, что скрыто на main, должно остаться скрытым.

- Правила main в `redact.ts` и `detectors.ts` остаются без изменений. Рядом с ними — узкие pattern-ы только для форм выше, общие для
  обеих сторон. В redact они работают после правил main, в Masking их находки объединяются с пересекающимися.
- Masking сохраняет свои признаки секрета: ссылки (`$TOKEN`) и ключ без цифры после `Authorization` не скрыты.
- «Обычные команды не портятся» значит «не хуже, чем на main»: `docker run -u 1000:1000`, `sort -u a:b`, `mysql -p mydb`, URL с портом и `@`
  в пути, `PATH=…`, строки `git`, `ssh`, `rsync`. `mysql -port 3306` и «Authorization: see the docs» могут остаться такими, как на main.
- «Линейно» относится к новым pattern-ам: у каждого повтора есть граница. Прежние квадратичные правила redact этот ticket не трогает.
- Значение, которое само не секрет (`--token $GH_TOKEN`, `PASSWORD=$(pass show db)`), скрывается с запасом, как сейчас.

## Готово, когда

- [x] Test: каждая форма выше скрыта в redact и в Masking; всё, что скрывал main, скрыто и теперь (таблица с выводом main).
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/secret-command-forms.test.ts test/unit/terminal-ai-redact.test.ts test/unit/masking-engine.test.ts test/contract/masking-engine.test.ts --repeats 9` exit 0 · mac - · 3850a287a4be7f5d48ef20e48d3185efda881659
- [x] Test: обычные команды выглядят не хуже, чем на main.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/secret-command-forms.test.ts test/unit/terminal-ai-redact.test.ts test/unit/masking-engine.test.ts test/contract/masking-engine.test.ts --repeats 9` exit 0 · mac - · 3850a287a4be7f5d48ef20e48d3185efda881659
- [x] Test: время новых pattern-ов на длинных строках растёт линейно.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/secret-command-forms.test.ts test/unit/terminal-ai-redact.test.ts test/unit/masking-engine.test.ts test/contract/masking-engine.test.ts --repeats 9` exit 0 · mac - · 3850a287a4be7f5d48ef20e48d3185efda881659
- [x] Документы, где это описано (`docs/features/`), обновлены. Mutant-ы красные.
  - evidence: commit pass · Keep main's patterns of a secret and add narrow ones beside them · - - · 3850a287a4be7f5d48ef20e48d3185efda881659
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3347 · - - · d9960f25aaf19c349e4cd7a2e54e63dd65c1eb1f

## Где в коде

- `src/shared/terminal-ai/redact.ts`, `src/shared/masking/detectors.ts`, `src/shared/masking/command-forms.ts`

## Итог

Redaction Terminal AI и Masking скрывают все перечисленные формы, а скрытое на main осталось скрытым.

**Решения.**

- **Правила main не тронуты.** Новые pattern-ы лежат в `src/shared/masking/command-forms.ts`, общие для обеих сторон.
- **Redact** применяет их к своему прежнему результату и поэтому может только скрыть больше. Правила main режут `NAME=ab\&c` до
  `NAME=[redacted]&c`; остаток скрывается, только если в исходном тексте он стоит после экранирования.
- **Masking** раньше отбрасывал находку, которая пересекалась с более ранней. Находки новых pattern-ов теперь объединяются с ней.
- **Схема `Authorization`**: `ApiKey`, `Key`, `Bot`, `OAuth` в любом случае, другая схема — если в ней есть заглавная буква, а в ключе цифра.

**Остаётся как на main.** `mysql -port 3306` и «Authorization: see the docs» теряют слово в redact. Схема со строчной буквы не из списка,
`curl -u :ключ`, `curl -U`, недописанная строка с открытой кавычкой не читаются. Квадратичное время прежних правил redact осталось.

**Где границы pattern-ов**: пароль до 512 символов, до шести аргументов в кавычках перед опцией, каждый до 500 символов.

Проверка: таблица текстов с выводом main как литералами, `--repeats 9` exit 0; на 400 000 случайных строк, треть из них в JSON, ни одной
потери против main. 22 mutant-а, все красные. gate fast не запускался: полный run делает CI. Windows здесь не проверялась.
