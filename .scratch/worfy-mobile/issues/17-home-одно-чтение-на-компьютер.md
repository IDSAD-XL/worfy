# 17: `home` — одно чтение на компьютер

Type: task
Status: open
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
- [ ] 20 Project-ов из fixture-ов: размер полного ответа и patch-а записан; обычный набор не больше 100 KB, иначе поля урезаны;
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/home-read.test.ts --repeats 9` exit 0 · mac - · 953357b12529346a462171ed998f9c38ce75c79b
- [ ] смена только `now` шлёт Project не чаще раза в 5 секунд;
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/home-read.test.ts --repeats 9` exit 0 · mac - · 953357b12529346a462171ed998f9c38ce75c79b
- [ ] тексты после Masking; Project-а «только на этом компьютере» нет; доступ забрали — подписка кончилась;
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/link-home.test.ts --repeats 9` exit 0 · mac - · 953357b12529346a462171ed998f9c38ce75c79b
- [ ] никто не подписан — ни одного чтения; test главного потока зелёный с 20 Project-ами;
  - evidence: test-run pass · `WORFY_PERF_BUDGET=full CI=true node scripts/vitest-electron.mjs test/contract/main-thread-budget.test.ts -t home` exit 0 · mac - · 953357b12529346a462171ed998f9c38ce75c79b
- [ ] цена источников Results измерена отдельно: сегодня их держит только открытое окно (`src/main/results/hub.ts`), а `home` держал бы для всех Project-ов. Дорого — `results` читается без слежения, при подписке и по таймеру;
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/home-read.test.ts --repeats 9` exit 0 · mac - · 953357b12529346a462171ed998f9c38ce75c79b
- [ ] незнакомый вид Ask-а и лишние поля не роняют чтение на телефоне.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/home-shared.test.ts --repeats 9` exit 0 · mac - · 953357b12529346a462171ed998f9c38ce75c79b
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

**Главный поток.** Сценарий `home` в `test/contract/main-thread-budget.test.ts` (20 Project-ов, `WORFY_PERF_BUDGET=full CI=true`): p99 2,4 ms, самая долгая остановка 49,8 ms. Ещё раз на перегруженном Mac, вдвое медленнее: p99 30,3 ms, 132 ms, тоже зелёный.

**Masking.** Тексты проходят `linkedAnswer`: чат — по таблице своего Session-а, Ticket и Result — по детекторам Project-а; Ask-и приходят из hub-а уже скрытыми. Сначала Masking, потом обрезка. Имена Project-а, Epic-а и Schedule-а идут как есть, как в нынешних ответах.

**ADR-0066:** Amendment 2026-12-31, нового права каналы не дают.

**Поиск в qmd:** решений против нет; нашлись worfy-polish 248 (`patches` в `hello`) и страница Link.

**Известные пределы.**

- Источник, который отвечает дольше 2 секунд, приходит следующим изменением; до того его поля пустые.
- О чате Codex известно только то, что он сделал при подписанном телефоне: чтение его истории запускает процесс.
- `endsBy` Wave, которая идёт дольше обычного, сдвигается вместе с часами.
- Разница времени компьютера и телефона не учтена: времена — по часам компьютера.

**Вне списка файлов Ticket-а:** `src/shared/asks/asks.ts` (`askSize`), `src/main/ipc/epic.ts` (`epicSpec`), `src/main/ipc/results.ts` (`appResultsNow`: чтение без слежения; список для окна собран из тех же частей), `src/main/assistant/calls/closed.ts`.

**Test-ы.** Каждый изменённый файл test-ов отдельно с `--repeats 9` — exit 0; `main-thread-budget.test.ts` — только сценарий `home`, без повторов. 257 файлов, которые называют изменённое или читают репозиторий, четырьмя частями с `WORFY_TEST_TIMEOUT_SCALE=6`: красный один, `test/unit/insights-start.test.ts:102`. Он красный и отдельно, и на базе этой ветки без её изменений; с Ticket-ом не связан. Test-ы приложения в `mobile/`, типы и eslint — exit 0.

**Mutant-ы:** 14, все красные. Двое сначала выжили (таймер Results не кончается; неизменившийся Project — новый объект), для них добавлены test-ы.

**Не проверено:** настоящий телефон и настоящая сеть (в test-е две стороны Link-а без сети), Windows, e2e, полный `pnpm test`, gate fast.
