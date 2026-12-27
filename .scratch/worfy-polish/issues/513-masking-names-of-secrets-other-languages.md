# 513 — Masking: «Пароль: …», «API key: …» и «Passwort: …» считаются именем секрета

Type: task
Status: claimed 2026-12-27T20:12Z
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
- [ ] Unit test: предложения из пункта 2 и заголовки таблиц остаются как есть.
- [ ] Test на каждый пункт списка 4, красный без исправления; неподтверждённый — в «Итог» с причиной.
- [ ] `masking-frozen`, `masking-engine` и остальные test-ы Masking зелёные; числа замера в «Итоге».
- [ ] `docs/features/masking.md` называет языки; `node scripts/check-feature-docs.mjs` — exit 0.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/shared/masking/detectors.ts`, `src/shared/masking/words.ts`, `src/shared/masking/pairs.ts`, `src/main/jira/masking.ts`, `docs/features/masking.md`
