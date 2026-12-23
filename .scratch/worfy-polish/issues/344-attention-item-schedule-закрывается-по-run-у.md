# 344 — Attention item Schedule-а закрывается по run-у, а не по всему Schedule-у

Type: task
Status: done 2026-12-23T20:49Z
PR: #3337
Branch: worfy-polish/343
Blocked by: 342
Source: review ticket-а 316 (PR #3303), 2026-12-23

Кто: агент. Глубина review — `low`.

## Что происходит

Ядро Attention закрывает items по Schedule-у целиком. Отсюда два случая:

1. Вчерашний run кончился Needs you и ждёт человека. Сегодняшний run поднял запрос, человек ответил — закрываются оба item-а
   (`follow`, `src/main/schedules/run.ts`, сигнал `answered`). Проверено на настоящем `AttentionCore`; на main до 316 было так же.
2. Чтобы не закрыть чужой item, `closeItem` ничего не закрывает, если за 14 дней был run с исходом Needs you. Тогда item запроса,
   которого уже никто не ждёт, остаётся открытым.

Третий случай найден чтением кода, test-ом не проверен: run оборвал перезапуск worfy, пока запрос ждал в park, и run не продолжен — его
item остаётся открытым (`interrupted`, там же).

## Что делаем

- Run закрывает только свой item: ответ на запрос, Error, Timed out, Interrupted.
- Условие про 14 дней в `closeItem` уходит.

## Готово, когда

- [x] Test-ы на настоящем `AttentionCore`: оба случая и третий, если он подтвердится; красные до правки.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/schedule-several-lines.test.ts test/unit/schedule-run-attention.test.ts --repeats 9` exit 0 · mac - · 230cc1ad76987da57c470139ee84e79906252862
- [x] `docs/features/schedules.md` обновлена. Mutant-ы красные.
  - evidence: commit pass · worfy-polish/344: a run of a Schedule closes only its own Attention item · - - · 266a0ca596001cba2dd510a964a1ff3ddce1e47f
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3336 · - - · 921bd5627a96de49e8b6a876e36921bb1da416da

## Где в коде

- `src/main/schedules/run.ts`, `src/main/schedules/app.ts`
- `src/main/assistant/core/attention-core.ts`, `src/main/assistant/core/sources.ts`

## Итог

Run закрывает только свой Attention item. Условие про 14 дней ушло.

**Все три случая подтвердились** на настоящих `AttentionCore` и `ScheduledRuns`, test-ы были красными до правки
(`test/unit/schedule-run-attention.test.ts`). Третий, найденный чтением, тоже верен: run оборван перезапуском на запросе в park и не
продолжен, а его item оставался открытым.

**Решения.**

- **Item помнит свой run**: у subject-а появилось необязательное поле `run` (`src/shared/assistant/attention.ts`), и ядро сравнивает его
  вместе с видом и id. Одного фильтра при закрытии не хватило бы: ядро склеивает события одного subject-а за день в один item, и
  item двух run-ов нельзя закрыть наполовину.
- **Следствие**: два run-а одного дня, которым нужен человек, дают два item-а, а не один.
- **Item о самом Schedule-е** (Missed, Needs Accept, модель недоступна, пауза) ни одному run-у не принадлежит, и run его не закрывает.
- **Продолженный run** закрывает item запроса, который пропал вместе с прежним процессом.

**Найдено и исправлено по дороге.** Revision item-а считалась с единицы и после перезапуска повторялась, поэтому первый запрос
продолженного run-а ядро отбрасывало как повтор и item не появлялся. Теперь в revision есть время. Правило Project-а, которое
следит за item-ами Schedule-а, тоже различает run-ы (`src/main/assistant/duties/rules.ts`).

**Остаётся.** Открытые item-ы прежней сборки run не называют, и новый run их не закроет: их закрывает человек, или они уходят через
14 дней. Если у одного run-а ждут два запроса и человек ответил на один, item закрывается, хотя второй ещё ждёт; так было и раньше.

Проверка: новые test-ы по 10 повторов, exit 0; 8 mutant-ов, все красные. gate fast не запускался: полный run делает CI. Windows здесь
не проверялась.
