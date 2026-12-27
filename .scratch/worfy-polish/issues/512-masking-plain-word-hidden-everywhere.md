# 512 — Masking: обычное слово, принятое за секрет, прячется во всей беседе

Type: task
Status: open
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
- [ ] Contract test обоих Vendor-ов: агент прочитал строку с `'access'`, следующий ответ и сообщение человека с «Full access» приходят без placeholder-а.
- [ ] Test: слово, скрытое рукой, ищется дальше, в том числе после перезапуска.
- [ ] Test: прежняя таблица с `access` и с `sunshine`: первое не ищется, второе ищется, оба placeholder-а возвращаются в значение.
- [ ] `test/unit/masking-frozen.test.ts` зелёный или изменён только в том, что меняет этот Ticket; скорость на 1 MB не хуже больше чем на 20 %.
- [ ] `docs/features/masking.md` говорит то же, что код.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/shared/masking/detectors.ts`, `src/shared/masking/pairs.ts`, `src/shared/masking/placeholders.ts`, `src/shared/masking/engine.ts`
- `src/main/agent/session/masking.ts` — где известные значения ищутся в новом тексте; `src/main/masking/store.ts` — таблица на диске
- `src/shared/terminal-ai/redact.ts` — свои правила Terminal AI; здесь менять только то, без чего пример из замера не проходит в нём
- `docs/features/masking.md`
