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

- [ ] Test: каждая форма выше скрыта в redact и в Masking; прежние случаи зелёные.
- [ ] Test: команды из списка обычных не меняются.
- [ ] Test: длинные строки обрабатываются за время, которое растёт линейно.
- [ ] Документы, где это описано (`docs/features/`), обновлены. Mutant-ы красные.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/shared/terminal-ai/redact.ts`, `src/shared/masking/detectors.ts`
