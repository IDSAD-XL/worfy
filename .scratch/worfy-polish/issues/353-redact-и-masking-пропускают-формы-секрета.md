# 353 — Terminal AI и Masking: пропущенные формы секрета в командной строке

Type: task
Status: claimed 2026-12-23T22:42Z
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

- Обе стороны скрывают эти формы целиком. Правила, нужные обеим, стоят в одном месте, если это не меняет устройства Masking.
- Обычные команды не портятся: `docker run -u 1000:1000`, `sort -u a:b`, `mysql -port 3306`, `mysql -p mydb`, URL с портом и `@` в пути, текст
  «Authorization: see the docs» в предложении, `PATH=…`, строки `git`, `ssh`, `rsync`.
- Время на длинной строке (100 000 символов без совпадений и с повторами `-u`, `://`, `\"`) остаётся линейным.
- Значение, которое само не секрет (`--token $GH_TOKEN`, `PASSWORD=$(pass show db)`), скрывается с запасом, как сейчас.

## Готово, когда

- [x] Test: каждая форма выше скрыта в redact и в Masking; прежние случаи зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/terminal-ai-redact.test.ts test/unit/masking-engine.test.ts test/contract/masking-engine.test.ts --repeats 9` exit 0 · mac - · c624fd9053ac7601bd17e464032e43387bf0be15
- [x] Test: команды из списка обычных не меняются.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/terminal-ai-redact.test.ts test/unit/masking-engine.test.ts test/contract/masking-engine.test.ts --repeats 9` exit 0 · mac - · c624fd9053ac7601bd17e464032e43387bf0be15
- [x] Test: длинные строки обрабатываются за время, которое растёт линейно.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/terminal-ai-redact.test.ts test/unit/masking-engine.test.ts test/contract/masking-engine.test.ts --repeats 9` exit 0 · mac - · c624fd9053ac7601bd17e464032e43387bf0be15
- [x] Документы, где это описано (`docs/features/`), обновлены. Mutant-ы красные.
  - evidence: commit pass · Hide whole secrets in every form of a command line · - - · f687b8607fd57da0adc274ee965313a750673b31
- [ ] CI PR-а зелёный.

## Где в коде

- `src/shared/terminal-ai/redact.ts`, `src/shared/masking/detectors.ts`

## Итог

Redaction Terminal AI и Masking скрывают все перечисленные формы целиком.

**Решения.**

- **Общее чтение командной строки** — новый модуль `src/shared/masking/command-line.ts`: слово shell-а, пароль в URL, `curl -u`, `mysql -p`,
  заголовок `Authorization`. Он говорит, где стоит значение; что с ним делать, решает каждая сторона своим правилом.
- **`Authorization`**: в аргументе `-H` скрыто всё после схемы, какой бы она ни была. В остальном тексте — слово после известной схемы
  или первое слово, если оно одно, с цифрой или вплотную к двоеточию. Masking, как и раньше, требует цифру.
- **`mysql -port 3306`** больше не читается как пароль `ort`; `find . -name mysql -print` redaction тоже не трогает.
- **Время**: redaction на повторах `curl ` и на длинном слове росла квадратично ещё до этого ticket-а. Теперь линейна.
- **Правила redaction читают один текст**: раньше замена одного значения могла стереть имя следующей опции.

**Скрыто сверх списка**, потому что читается тем же кодом: `curl -u :ключ`, `http -aимя:пароль`, `-u` после переноса строки `\`,
значение недописанной строки с открытой кавычкой (только redaction), имя секрета внутри чужого значения (`JAVA_OPTS="-Dpassword=…"`,
только redaction).

**Остаётся.** Masking не скрывает значение переменной в незакрытой кавычке и хвост `ab"c d"`: рядом может стоять код. Пароль, который
начинается с пробела, в кавычках сразу после `-p` или `-u имя:` не найден. `curl -U` и `--proxy-user` не читаются, как и раньше.

Проверка: новые test-ы на прежнем коде красные, с правкой — `--repeats 9` exit 0; 14 mutant-ов, все красные. gate fast не
запускался: полный run делает CI. Windows здесь не проверялась.
