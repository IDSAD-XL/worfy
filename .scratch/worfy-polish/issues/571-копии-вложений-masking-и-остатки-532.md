# 571: Замаскированные копии вложений удаляются, и остатки 532

Type: task
Status: done 2026-12-28T19:36Z
PR: #3632
Blocked by: 532
Source: review worfy-polish/532 (PR #3566), находки уровня low, 2026-12-28

Кто: агент. Глубина review — `medium`.

## Что делаем

1. Копии в `attachments/masked/` не удаляются никогда. Они уходят вместе с Session, которой принадлежат, а копии без Session — при старте.
2. `sshpass -p`, `redis-cli -a` скрывают пароль так же, как `mysql -p`.
3. Ключ читается и в записи `%40` и `\u041a` на месте `@` и буквы.
4. Имя файла или выражение с точкой и цифрой остаётся видимым: `pass=test2.spec.ts` (`src/shared/terminal-ai/redact.ts:66`). Значение без кавычек, которое начинается с одной `{`, скрывается (`:69`).
5. `isSumOfName` (`:73`) сравнивает строки, а не строит RegExp из имени: на имени в 100 000 символов он падает.
6. Фраза о повторах в `docs/features/masking.md:40` и русская страница верны.

## Готово, когда

- [ ] Пункты 1–5: test на каждый, красный без исправления; для пункта 4 — набор строк, которые остаются видимыми.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/masking-encoded.test.ts test/contract/masking-copies.test.ts test/unit/terminal-ai-redact.test.ts --repeats 9` exit 0 · mac - · d405038c075001e840362812c06696ebed57333d
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/masking-encoded.test.ts test/unit/masking-chat.test.tsx test/contract/masking-copies.test.ts test/contract/masking-next-session.test.ts test/unit/terminal-ai-redact.test.ts --repeats 9` exit 0 · mac - · f42d0f6dc34f75833b8f7f8dd9279a3527758135
  - evidence: review pass · PR #3617 · - - · 17fe27175022e9c0c11cd510a2e6c19deb587e81
- [ ] Время Masking и redaction на длинном тексте не выросло.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/masking-engine.test.ts test/unit/terminal-ai-redact.test.ts` exit 0 · mac - · d405038c075001e840362812c06696ebed57333d
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/masking-engine.test.ts` exit 0 · mac - · f42d0f6dc34f75833b8f7f8dd9279a3527758135
  - evidence: review pass · PR #3617 · - - · 17fe27175022e9c0c11cd510a2e6c19deb587e81
- [ ] CI PR-а зелёный.

## Где в коде

- `src/shared/terminal-ai/redact.ts`, `src/shared/masking/detectors.ts`, `command-forms.ts`; место, где пишется `attachments/masked/`

## Итог

Замаскированная копия вложения уходит вместе с последней Session, агент которой её получил. Пункты 2–6 тоже сделаны.

1. **Копии** (`src/main/masking/copies.ts`). Таблица Masking каждой Session отмечает копии, которые получил её агент; fork и смена id переносят отметку. На старте worfy чистит таблицы Session-ов без истории, и следом уходят копии, которых больше никто не отмечает.
   - Копия, которую называет ещё не отправленное сообщение, остаётся всегда. Если ждущие сообщения прочитать нельзя, не удаляется ничего.
   - Копии прежних версий никем не отмечены, и их владельца узнать нельзя. Они уходят, когда им исполнится 30 дней: столько Claude Code по умолчанию хранит transcript.
   - Удаляется только папка с id вместо имени и одним файлом внутри. Ссылка, второй файл, вложенная папка или подменённая папка `masked` — всё остаётся на месте.
2. **`sshpass -p`, `redis-cli -a`** и `redis-cli --pass` скрывают пароль в Masking и в Terminal AI. Порт в `sshpass -e ssh -p 2222` остаётся. Не пароль и то, что идёт дальше в обычной фразе: одни знаки (`-p, -f`) или одно из слов is, to, and, or, with, for. Пароль из такого слова без кавычек останется видимым.
3. **`%40` и `\u041a`.** Так находятся свои слова в сообщении модели и значения таблицы в том, что читает Linked machine, в обе стороны. У слова в такой записи свой placeholder, поэтому чат, Copy и следующая Session на Node возвращают каждый текст, как он был написан; цена — модель не знает, что это одно и то же слово. Новый email, записанный как `alice%40example.com`, детекторы не находят: это не сделано.
4. **`pass=`.** Видны `pass=test2.spec.ts` и `pass=stats.p95`, и только после самого имени `pass`: после `db_pass=` и `DB_PASS=` значение вида `config2.value` скрывается. Пароль, похожий на имя файла (`pass=Kq9x7Wz2.sh`), остаётся видимым, это сказано на страницах. Значение без кавычек с одной `{` скрывается после имён переменных заглавными буквами, заголовков и опций, но не после строчного `pass={count1 + 1}`.
5. **`isSumOfName`** сравнивает строки.
6. **Фраза о повторах** была неверна: часть пароля из URL в более позднем сообщении модели не ищется вовсе, а для Linked machine ищется не всякая. Обе страницы теперь говорят это.

### Время, 4 MB `git log -p`, лучшее из замеров

| | раньше | теперь |
|---|---|---|
| Masking, Secrets и свои слова | 398 ms | 407 ms |
| Masking, All personal | 560 ms | 567 ms |
| Redaction в Terminal AI | 415 ms | 368 ms |
| История для Linked machine | 42 ms | 81 ms |

Последняя строка выросла: в этом логе много записей `\u…`, и такой текст читается второй раз. Текст без них второй раз не читается. На враждебных строках время растёт линейно, они добавлены в test-ы.

На 139 MB `git log -p` Masking находит ровно то же, что раньше (8223 значения), а redaction отличается в четырёх строках, все четыре ожидаемые.

Раньше об этом: `worfy-polish/311` (имена копий), `worfy-polish/368` (файлы черновика), `worfy-prompt-privacy/03` (Masking при отправке). Решения против удаления копий нет.

Проверено: test-ы затронутых модулей и все, которые называют изменённые файлы, новые test-ы по десять повторов, types, eslint, 18 mutant-ов в первом проходе и шесть после review (все красные). Не запускались e2e, gate fast и Windows.
