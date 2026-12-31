# 17: `home` — одно чтение на компьютер

Type: task
Status: done 2026-12-31T09:37Z
PR: #3721
Blocked by: 02, 16
Source: [spec.md](../spec.md); порядок — [tickets.md](../tickets.md)

Кто: агент. Глубина review — `high`. Размер — L. Номера строк — по commit-у `e7f48acec`, места искать по словам.

## Что получает человек

Ничего.

## Что строить

`src/shared/ipc/home.ts`, `src/shared/home/` (правило состояния, строка о Project-е, терпимое чтение), `src/main/home/`, `src/main/ipc/home.ts` на `src/main/push/`, `home.watch` в `PATCHED_PUSHES`.

## Готово, когда

- [ ] contract test по Link-у: полный ответ, потом patch с одним изменившимся Project-ом; `patched` даёт то же, что новый полный ответ;
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/link-home.test.ts --repeats 9` exit 0 · mac - · 953357b12529346a462171ed998f9c38ce75c79b
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/link-home.test.ts --repeats 9` exit 0 · mac - · 102e3b797f78693aa907be8a5b5cf1d9bbcef97f
  - evidence: review pass · PR #3712 · - - · 48b65e5d0eeb642c3a2636f09e6a4f61e47f4083
- [ ] 20 Project-ов из fixture-ов: размер полного ответа и patch-а записан; обычный набор не больше 100 KB, иначе поля урезаны;
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/home-read.test.ts --repeats 9` exit 0 · mac - · 953357b12529346a462171ed998f9c38ce75c79b
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/home-read.test.ts --repeats 9` exit 0 · mac - · 102e3b797f78693aa907be8a5b5cf1d9bbcef97f
  - evidence: review pass · PR #3712 · - - · 48b65e5d0eeb642c3a2636f09e6a4f61e47f4083
- [ ] смена только `now` шлёт Project не чаще раза в 5 секунд;
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/home-read.test.ts --repeats 9` exit 0 · mac - · 953357b12529346a462171ed998f9c38ce75c79b
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/home-read.test.ts --repeats 9` exit 0 · mac - · 102e3b797f78693aa907be8a5b5cf1d9bbcef97f
  - evidence: review pass · PR #3712 · - - · 48b65e5d0eeb642c3a2636f09e6a4f61e47f4083
- [ ] тексты после Masking; Project-а «только на этом компьютере» нет; доступ забрали — подписка кончилась;
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/link-home.test.ts --repeats 9` exit 0 · mac - · 953357b12529346a462171ed998f9c38ce75c79b
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/link-home.test.ts --repeats 9` exit 0 · mac - · 102e3b797f78693aa907be8a5b5cf1d9bbcef97f
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/home-limits.test.ts --repeats 9` exit 0 · mac - · 102e3b797f78693aa907be8a5b5cf1d9bbcef97f
  - evidence: review pass · PR #3712 · - - · 48b65e5d0eeb642c3a2636f09e6a4f61e47f4083
- [ ] никто не подписан — ни одного чтения; test главного потока зелёный с 20 Project-ами;
  - evidence: test-run pass · `WORFY_PERF_BUDGET=full CI=true node scripts/vitest-electron.mjs test/contract/main-thread-budget.test.ts -t home` exit 0 · mac - · 953357b12529346a462171ed998f9c38ce75c79b
  - evidence: test-run pass · `WORFY_PERF_BUDGET=full CI=true node scripts/vitest-electron.mjs test/contract/main-thread-budget.test.ts -t home` exit 0 · mac - · 102e3b797f78693aa907be8a5b5cf1d9bbcef97f
  - evidence: review pass · PR #3712 · - - · 48b65e5d0eeb642c3a2636f09e6a4f61e47f4083
- [ ] цена источников Results измерена отдельно: сегодня их держит только открытое окно (`src/main/results/hub.ts`), а `home` держал бы для всех Project-ов. Дорого — `results` читается без слежения, при подписке и по таймеру;
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/home-read.test.ts --repeats 9` exit 0 · mac - · 953357b12529346a462171ed998f9c38ce75c79b
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/home-read.test.ts --repeats 9` exit 0 · mac - · 102e3b797f78693aa907be8a5b5cf1d9bbcef97f
  - evidence: review pass · PR #3712 · - - · 48b65e5d0eeb642c3a2636f09e6a4f61e47f4083
- [ ] незнакомый вид Ask-а и лишние поля не роняют чтение на телефоне.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/home-shared.test.ts --repeats 9` exit 0 · mac - · 953357b12529346a462171ed998f9c38ce75c79b
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/home-shared.test.ts --repeats 9` exit 0 · mac - · 102e3b797f78693aa907be8a5b5cf1d9bbcef97f
  - evidence: review pass · PR #3712 · - - · 48b65e5d0eeb642c3a2636f09e6a4f61e47f4083
- [ ] Верно всё из раздела «Для каждого Ticket-а» в [tickets.md](../tickets.md).

## Итог

Телефон зовёт `home.watch` и получает все Project-ы компьютера одним ответом, дальше `home.pushed` — только изменившиеся. Приложение этого пока не зовёт: берут Ticket-ы 04 и 12.

**Каналы.** `home.watch`, `home.unwatch`, `home.pushed`: `project`, `read`, Read only достаточно. Отвечают только телефону; окну и второму компьютеру — «Only a phone linked to this computer reads all its Projects at once». Телефон узнаётся одной функцией из Ticket-а 02 (`LinkSender.isPhone`). Для Assistant-а каналы закрыты (`src/main/assistant/calls/closed.ts`).

**Что в ответе.** Поля таблицы из spec, названы в `src/shared/ipc/home.ts` по одному. Сверх неё:

- `counts.waits` — то же число, что «N need you» на компьютере: без него телефон не отличит Waits от Quiet, когда ждёт Ask, на который ответить можно только там;
- `run.done` и `run.total` — для «3 of 8 ready», когда в spec Epic-а нет таблицы Wave-ов;
- `kind` чата `orchestrator`; `at` чата и Project-а бывает null: пока о них ничего не известно.

**Состояние и строка** (`src/shared/home/state.ts`): первое верное из Waits, Stopped, Works, Quiet. Run, который остановил человек, виден 24 часа; упавший — пока стоит его Ask; оборванный рестартом, который продолжится сам, не показан.

**Терпимое чтение** (`src/shared/home/read.ts`): телефон зовёт `homeWatchShown` и `homePushedShown`. Незнакомый Ask остаётся с заголовком и текстом (`known: false`), другой непрочитанный элемент списка выпадает, испорченное поле — как пустое. Project без id, имени или папки — отказ всего ответа: patch называет Project-ы по месту, молча выбросить один нельзя. Изменение к ответу приложит `patchedHome`; null — просить ответ целиком.

**Кто платит.** Источники заводит первая подписка, кончает последняя: ни чтения, ни таймера, ни слежения без телефона нет. Все телефоны делят одно чтение.

**Размер** (20 Project-ов из `test/home-parts.ts`: 13 тихих, 5 обычных, 2 занятых, JSON):

| Что | Байт |
|---|---|
| полный ответ | 54 519 |
| тихий, обычный, занятый Project | 1 341, 3 392, 10 051 |
| patch: один обычный Project | 3 423 |
| patch: обычный и занятый | 13 441 |

Меньше 100 KB, поля не урезаны. Предел стоит у каждого списка, остаток Ask-ов посчитан в `asksMore`.

**Цена Results** (временный test: 20 Project-ов над этим репозиторием, 40 Card-ов; в репозитории его нет):

| Что | Всего | Главный поток | Прочее |
|---|---|---|---|
| прочитать все 20 по очереди, первый раз | 4 694 ms | 806 ms | 81 запуск git |
| ещё раз, main не изменился | 1 114 ms | 268 ms | 40 запусков git |
| следить за 20 и прочитать | 5 201 ms | 1 648 ms | 242 handle-а остаются |
| 20 под слежением, 10 секунд ничего не меняется | 10 с | 35 ms | 130 ms CPU |

Слежение вдвое дороже главному потоку и держит 242 handle-а. Поэтому Results читаются без слежения: при подписке и через 5 минут после конца прошлого круга, Project за Project-ом. Новый Result приходит с опозданием до 5 минут; первые — следующим изменением после полного ответа.

**Главный поток.** Сценарий `home` в `test/contract/main-thread-budget.test.ts` (20 Project-ов, `WORFY_PERF_BUDGET=full CI=true`): часы scheduler-а и keeper-а в 10 раз быстрее, часть чатов отвечает по 100 000 знаков. На свободном Mac p99 2,6–5,8 ms, самая долгая остановка 25–33 ms; на перегруженном, втрое медленнее, 96,6 и 164,6 ms, тоже зелёный: предел растёт со скоростью машины.

Остановки не видят цену: Project строится за 1 ms. Поэтому сценарий ещё считает: после изменения одного Project-а строится ровно он, и стоит он не больше 25 проходов полного ответа через JSON (намерено 8–12). Вдесятеро дороже — 48–53, красный; все 20 при каждом чтении — красный.

Один Project на худших данных (14 чатов по 100 000 знаков, все заголовки по 22 000): самый долгий кусок от 15,5 ms, под нагрузкой Mac до 84 ms. Project-ы делаются по одному, и между кусками окна получают ход.

**Masking.** Тексты проходят `linkedAnswer`: чат — по таблице своего Session-а, Ticket и Result — по детекторам Project-а; Ask-и приходят из hub-а уже скрытыми. Сначала Masking, потом обрезка. Вход вызова скрывается как данные, вместе с ключами, имя tool-а тоже: те же слова, что в чате Linked machine. Ответ целиком до 100 000 знаков; о более длинном видно только, что он был. От заголовка читаются первые 10 000 знаков, и конец прочитанного не показывается. Имена Project-а, Epic-а и Schedule-а идут как есть, как в нынешних ответах.

**ADR-0066:** Amendment 2026-12-31, нового права каналы не дают.

**Поиск в qmd:** решений против нет; нашлись worfy-polish 248 (`patches` в `hello`) и страница Link.

**Известные пределы.**

- Ответ ждёт все источники вместе 2 секунды. Кто не успел или упал, показан тем, что было известно последним, и пуст, только если не ответил ни разу; телефон не знает, что это прошлое. Источник, который не ответит никогда, до конца подписки больше не читается.
- Project, который не подходит под схему, идёт с одним именем; в log-е одна строка без содержания. Время до 1970 года считается неизвестным.
- О чате Codex известно только то, что он сделал при подписанном телефоне: чтение его истории запускает процесс.
- `endsBy` Wave, которая идёт дольше обычного, сдвигается вместе с часами.
- Разница времени компьютера и телефона не учтена: времена — по часам компьютера.

**Вне списка файлов Ticket-а:** `src/shared/asks/asks.ts` (`askSize`), `src/main/ipc/epic.ts` (`epicSpec`), `src/main/ipc/results.ts` (`appResultsNow`: чтение без слежения; список для окна собран из тех же частей), `src/main/assistant/calls/closed.ts`.

**Test-ы.** Каждый изменённый файл test-ов отдельно с `--repeats 9` — exit 0; `main-thread-budget.test.ts` — только сценарий `home`, без повторов. 257 файлов, которые называют изменённое или читают репозиторий, четырьмя частями с `WORFY_TEST_TIMEOUT_SCALE=6`: красный один, `test/unit/insights-start.test.ts:102`. Он красный и отдельно, и на базе этой ветки без её изменений; с Ticket-ом не связан. Test-ы приложения в `mobile/`, типы и eslint — exit 0.

После review (раунд 1): `home-limits`, `home-read`, `home-shared`, `link-home`, `home-app` отдельно с `--repeats 9`, 17 файлов рядом, сценарий `home`, типы и eslint — exit 0. Новые test-ы сначала красные на прежнем коде: 27 из 36. 257 файлов заново не прогонялись.

**Mutant-ы:** 14 до review и 25 после, все красные. Сначала выжили пятеро: таймер Results не кончается; неизменившийся Project — новый объект; заголовок обрезан до Masking; показан конец прочитанного заголовка; упавший журнал не читается снова. Для них добавлены test-ы.

**Не проверено:** настоящий телефон и настоящая сеть (в test-е две стороны Link-а без сети), Windows, e2e, полный `pnpm test`, gate fast.
