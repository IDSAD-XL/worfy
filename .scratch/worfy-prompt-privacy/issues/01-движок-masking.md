# 01 — Движок Masking: категории, уровни, детекторы, placeholder-ы и планка Q4

Type: task
Status: claimed 2026-12-04T19:47Z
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
- [ ] Contract test: одно значение в одной Session получает один placeholder; значение-placeholder второй раз не
      маскируется; номер растёт в пределах Session.
- [ ] Unit test-ы: карта с неверной суммой Luhn и IBAN с неверной контрольной суммой не маскируются; Identifiers
      выключены на каждом уровне; категория, включённая поверх уровня, работает; Detect only текст не меняет; слово
      своего списка маскируется, имя вне списка — нет.
- [ ] В tracked-файлах нет собранного ключа: `node scripts/check-personal.mjs` — exit 0.
- [ ] Записи Masking и masked value — в `CONTEXT.md`.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
