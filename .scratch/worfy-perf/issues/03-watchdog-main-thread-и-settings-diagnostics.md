# 03 — Watchdog main thread: блоки > 200 ms в локальный log, число по дням в Settings → Diagnostics

Type: task
Status: done 2026-12-01T19:23Z
PR: #2490
Branch: worfy-perf/03
Blocked by: —
Source: [spec.md](../spec.md), «Ticket-ы», строка 3; «Решения владельца», Q1 (часть 1) и Q4; «Решено Orchestrator-ом»
(«Метка задачи watchdog-а», «Порог watchdog-а»); «Решения по реализации» («Модули» → main и IPC); «Решения по
test-ам», Seam 3; «Как поймём, что работает»; истории 8, 9, 13; «Волны», Wave 1

Кто: агент.

Глубина ревью: high (main process: обёртка всех обработчиков IPC).

## Что происходит

- О паузе worfy никто не узнаёт, пока её не заметил владелец. Снимки `sample` пришлось снимать руками.
- `docs/features/storage-and-diagnostics.md` («Diagnostics»): общего log-а нет; память — число в popover chip-а
  версии; стеки зависшего приложения — script, который запускают руками.
- Раздела Settings → Diagnostics нет.

## Что строить

1. **Watchdog в main:** каждый блок main thread > 200 ms пишется строкой в локальный log диагностики — время, метка
   задачи и длина в ms (Q4). Ничего никуда не отправляется.
2. **Метка задачи** (spec, «Метка задачи watchdog-а»; возражение критика 3): таймеры, обработчики IPC и обработчики
   событий файлов (watcher callbacks) main получают имя через одну обёртку. Обработчики IPC обёрнуты уже в одном месте
   (`src/main/ipc/index.ts`), метка — имя канала.
   - **Механизм — `AsyncLocalStorage` Node** (или равный ему): обёртка запускает задачу в своём store, и метка идёт
     через `await` — в callback `fs.stat`, в продолжения promise-ов и в таймеры, которые задача ставит сама. Обёртка,
     которая ставит метку на входе и снимает на выходе, покрыла бы только синхронную часть: блок из «Проблемы» spec-а
     (начался в callback-е `fs.stat`) попал бы в `unknown`.
   - Какой callback держал main thread, watchdog узнаёт по началу и концу callback-а (например, `async_hooks`
     `before`/`after` или promise hooks) и берёт метку из store этого callback-а. Выбор и его причина — в «Итог».
   - Цена механизма меряется против предела 1 ms к p99 (пункт 4). Если он дороже, «Итог» говорит это прямо и даёт
     дешёвый вариант с ценой в точности меток; выбирает Orchestrator с владельцем.

   Блок вне помеченной задачи пишется как `unknown`. Ticket не обязан пометить все таймеры: он метит IPC и источники
   из spec («Проблема»), остальное — `unknown`.
3. **Log** лежит в папке данных worfy (ADR 0005), по строке на блок. Ротация на 1 MiB, не больше 4 MiB, как строки
   `[link]`.
4. **Сам watchdog дешёвый:** одна гистограмма и один таймер, без записи, пока блоков нет. Его собственный вклад в
   задержку event loop — не больше 1 ms к p99 на пустом цикле.
5. **Settings → Diagnostics** — новый раздел в группе App: число блоков > 200 ms по дням за последние 14 дней, у
   каждого дня — три самые частые метки. Кнопка открывает папку log-а в Finder. Названия в UI — по-английски.
6. **IPC** нового домена `diagnostics`. Домен `memory` уже занят: это RAM процессов worfy.

## Где в коде

- `src/main/perf/watchdog.ts` — watchdog, метки и log (новый).
- `src/main/index.ts` — запуск watchdog-а.
- `src/main/ipc/index.ts` — метка обработчика IPC в общей обёртке.
- `src/main/ipc/diagnostics.ts` — обработчик числа блоков по дням (новый).
- `src/shared/ipc/diagnostics.ts` — контракт канала (новый).
- `src/main/storage/paths.ts` — путь log-а в папке данных.
- `src/renderer/settings/DiagnosticsSection.tsx` — раздел Settings → Diagnostics (новый).
- `src/renderer/settings/sections.ts` и `src/renderer/settings/icons.tsx` — значок раздела, если нужен новый.
- `test/unit/main-watchdog.test.ts` — test watchdog-а (новый).
- `test/unit/diagnostics-section.test.tsx` — component test раздела (новый).
- `docs/features/storage-and-diagnostics.md` — раздел Diagnostics: строка таблицы и подраздел о блоках main thread.
- `docs/features/ru/storage-and-diagnostics.md` — перевод тех же правок.
- `src/main/flight-recorder/service.ts` — label only: таймер пересчёта живого Run-а (`timer:flightRecorder.recompute`).
- `src/main/workflow/stages.ts` — label only: таймер Stages (`timer:stages.refresh`).
- `src/main/layout/archive.ts` — label only: таймер auto-archive (`timer:archive.tick`).
- `src/main/claude-home/registry.ts` — label only: опрос папки Session-ов (`timer:registry.poll`).
- `src/main/docs/watch.ts` — label only: callback `fs.watch` docs watch (`watch:docs`).
- `test/unit/settings-dialog.test.tsx` — в списке разделов группы App появляется Diagnostics.

## Test-ы

- Unit test watchdog-а на test-часах: блок 250 ms с меткой пишет одну строку с меткой и ms; блок 150 ms не пишет
  ничего; блок вне метки — `unknown`; ротация на 1 MiB и предел 4 MiB.
- Unit test: обёртка IPC метит блок именем канала.
- Unit test: помеченная задача делает `await` файловой операции, и блок начинается в callback-е `fs.stat` после
  `await` — log пишет метку задачи, а не `unknown`.
- Component test раздела: число по дням и частые метки из ответа IPC; пустой log — «No blocks over 200 ms».
- Test, что watchdog не пишет вне папки данных worfy.

## Готово, когда

- [ ] Unit test: блок main thread 250 ms пишет в log строку с временем, меткой задачи и ms; блок 150 ms не пишет
      ничего.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/main-watchdog.test.ts` exit 0 · mac - · 936aed44e0fd49cf614fcf3af735f61797855de8
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/main-watchdog.test.ts` exit 0 · mac - · e8e789615
  - evidence: review pass · PR #2490 · - - · 4957c76171d900c46db239368baeed22ed8a45e6
- [ ] Unit test: блок внутри обработчика IPC получает имя канала; блок вне помеченной задачи — `unknown`.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/main-watchdog.test.ts` exit 0 · mac - · 936aed44e0fd49cf614fcf3af735f61797855de8
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/main-watchdog.test.ts` exit 0 · mac - · e8e789615
  - evidence: review pass · PR #2490 · - - · 4957c76171d900c46db239368baeed22ed8a45e6
- [ ] Unit test: блок, который начинается в callback-е `fs.stat` после `await` внутри помеченной задачи, пишется с
      меткой этой задачи, а не `unknown`; механизм переноса метки через `await` (`AsyncLocalStorage` или равный) и его
      цена к p99 — в «Итог».
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/main-watchdog.test.ts` exit 0 · mac - · 936aed44e0fd49cf614fcf3af735f61797855de8
  - evidence: review pass · PR #2490 · - - · 4957c76171d900c46db239368baeed22ed8a45e6
- [ ] Log лежит в папке данных worfy, ротируется на 1 MiB и занимает не больше 4 MiB; test на ротацию.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/main-watchdog.test.ts` exit 0 · mac - · 936aed44e0fd49cf614fcf3af735f61797855de8
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/main-watchdog.test.ts` exit 0 · mac - · e8e789615
  - evidence: review pass · PR #2490 · - - · 4957c76171d900c46db239368baeed22ed8a45e6
- [ ] Watchdog ничего не отправляет по сети и не пишет вне папки данных worfy; test на это.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/main-watchdog.test.ts` exit 0 · mac - · 936aed44e0fd49cf614fcf3af735f61797855de8
  - evidence: review pass · PR #2490 · - - · 4957c76171d900c46db239368baeed22ed8a45e6
- [ ] Settings → Diagnostics показывает число блоков > 200 ms по дням за 14 дней и три частые метки дня; component
      test.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/diagnostics-section.test.tsx` exit 0 · mac - · 936aed44e0fd49cf614fcf3af735f61797855de8
  - evidence: review pass · PR #2490 · - - · 4957c76171d900c46db239368baeed22ed8a45e6
- [ ] Свой вклад watchdog-а измерен: p99 задержки event loop на пустом цикле с watchdog-ом и без него отличается не
      больше чем на 1 ms; числа — в «Итог». (Budget test Ticket-а 01 идёт в той же Wave и здесь не нужен.)
  - evidence: commit pass · worfy-perf/03: ticket result with the measured cost; import check reads CRLF checkouts · - - · 936aed44e0fd49cf614fcf3af735f61797855de8
  - evidence: review pass · PR #2490 · - - · 4957c76171d900c46db239368baeed22ed8a45e6
- [ ] (вручную) Сделай: в Stable worfy открой большой Project и поработай с Session-ами час, потом открой Settings →
      Diagnostics → Должно быть: виден сегодняшний день с числом блоков > 200 ms и метками задач; кнопка открывает
      папку log-а в Finder.
  - needs: mac stable
- [ ] Feature page `docs/features/storage-and-diagnostics.md` описывает блоки main thread, log и раздел.
  - evidence: commit pass · worfy-perf/03: main-thread watchdog, block log and Settings -> Diagnostics · - - · 59ab5c1df
  - evidence: review pass · PR #2490 · - - · 4957c76171d900c46db239368baeed22ed8a45e6
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: gate pass · `gate fast` exit 0 · mac - · 59ab5c1df
  - evidence: gate pass · `gate fast` exit 0 · mac - · e8e789615
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/46699720478/job/142858792723 · ci - · 4957c76171d900c46db239368baeed22ed8a45e6

## Итог

- **Механизм метки.** `AsyncLocalStorage` Node (`runLabelled`, `labelled` в `src/main/perf/watchdog.ts`) плюс hook
  `async_hooks` только с `before`/`after`. `before` берёт время и `getStore()` callback-а, который сейчас начнётся;
  `after` меряет его. Под Node Electron 44 (v24.22.2, `AsyncLocalStorage` на AsyncContextFrame) проверено до кода:
  `getStore()` в `before` отдаёт store callback-а — для продолжения promise-а после `await fs.promises.stat`, для
  callback-а `fs.stat`, для таймера, поставленного задачей, и для таймера внутри `setImmediate`. Синхронная часть
  помеченной задачи — своя рамка: callback, в котором она идёт (таймер с `labelled(...)`, вызов IPC из native-кода
  Electron), начался без метки. Вложенный callback считает только своё время, блок не пишется дважды. Почему не
  обёртка «метка на входе, снятие на выходе»: она покрыла бы только синхронную часть, а блок из «Проблемы» spec-а
  начинался в callback-е `fs.stat`.
- **Tick.** Один таймер 1 s (`unref`) и одна гистограмма `monitorEventLoopDelay` (resolution 20 ms). Задержка > 200 ms,
  которой hook не видел, пишется одним блоком `unknown`; если в ту же секунду hook сохранил блок, задержка считается им
  (`shortcut:` в коде). Внутри hook-а файлы не трогаются, без блоков ничего не пишется.
- **Остановленный процесс — не блок (ревью, раунд 1).** Задержка, которую видела только гистограмма, пишется, только если
  процесс за этот tick потратил не меньше половины её длины в CPU-времени (`process.cpuUsage()`) и она не длиннее
  10 s. Проверено на дочернем процессе под Node Electron 44: SIGSTOP на 700 ms дал задержку гистограммы 709 ms при 1,2 ms
  CPU, поэтому блок не пишется. Так же без CPU идут сон Mac, пробуждение Windows, App Nap скрытого worfy и пауза
  отладчика. Цена (`shortcut:` в коде): блок вне любого callback-а, который ждал синхронного вызова и потратил меньше
  половины своей длины в CPU, тоже не пишется. CPU-время — всего процесса: worker-ы, которые работают, пока App Nap
  держит таймер main, могут дать ложный блок; это не измерено. `powerMonitor` не используется: `watchdog.ts` не
  импортирует Electron.
- **Метки.** IPC — имя канала (обёртка в `src/main/ipc/index.ts`). Источники «Проблемы» spec-а, одна строка на место
  (след дополнен по решению Orchestrator-а 2026-12-01): `timer:flightRecorder.recompute`, `timer:stages.refresh`,
  `timer:archive.tick`, `timer:registry.poll`, `watch:docs`. Остальное — `unknown`.
- **Цена (замер под Node Electron 44 на Mac, разовый vitest-файл, не в репозитории).** Пустой цикл, p99
  `monitorEventLoopDelay` (resolution 1 ms), окна по 1,2 s, три раунда: без watchdog-а 1,211 / 1,182 / 1,247 ms, с ним
  1,208 / 1,180 / 1,225 ms — разница ≤ 0,03 ms при пределе 1 ms. Под нагрузкой promise-ами (2000 `await` каждые
  20 ms): p99 1,25–1,37 ms → 1,74–2,16 ms (+0,4…0,9 ms).
- **Цена одного `await`, перемерено в раунде 1.** В первом раунде 0,110 µs было замером копии hook-а в `electron -e`, а
  не самого модуля. Теперь замер на самом модуле: разовый vitest-файл, 10⁶ `await` внутри `runLabelled`, три раунда, Mac
  с load average 15 (свободной машины не было). Без watchdog-а 0,015 / 0,016 / 0,014 µs, с ним 0,247 / 0,216 / 0,239 µs.
  Ревьюер на той же общей машине намерил 0,42–0,75 µs. Цена растёт с нагрузкой машины.
- **Дешёвый вариант, если цена `await` окажется дорогой** (выбор Orchestrator-а с владельцем; по критерию тикета —
  пустой цикл — полный вариант укладывается): `createHook({ before, after, trackPromises: false })` — опция есть в
  Node Electron 44. Замер на копии hook-а при той же нагрузке: 0,013–0,014 µs на `await`, как без hook-а. Цена в точности: блок в продолжении promise-а после
  `await` пишется `unknown` (его ловит только гистограмма); блок в callback-е `fs.stat` или таймера сохраняет метку —
  `AsyncLocalStorage` переносит её и без promise hook-ов.
- **Log.** `<папка данных>/diagnostics/main-thread.log` (`diagnosticsDir()` в `src/main/storage/paths.ts`), строка
  `<ISO-время> <ms> <метка>`; ротация на 1 MiB в `.1`…`.3`, не больше 4 MiB.
- **Settings → Diagnostics** — группа App, после Machines; дни с блоками за 14 дней, три частые метки дня, «Open log
  folder» (`shell.openPath` папки, которую main знает сам). IPC-домен `diagnostics`, каналы `local`.
- **Test-ы.** Красными сначала были test метки IPC (писал `unknown` вместо `diagnostics.openFolder`) и test таймера с
  `labelled(...)` (писал `unknown`) — до обёртки в `src/main/ipc/index.ts` и рамки синхронной части. Остальные test-ы
  `test/unit/main-watchdog.test.ts` и `test/unit/diagnostics-section.test.tsx` написаны после первой версии модуля.
  Раунд 1: в первом раунде «Итог» писал, что все восемь mutant-ов красные. Это было неверно для границ: mutant-ы порога
  (`BLOCK_THRESHOLD_MS = 180`, `<=` → `<`, `>` → `>=`) и размера ротации (`maxBytes ?? 1024`) оставались зелёными. Ни
  один test не проверял 200 и 201 ms и ровно 1 MiB. Mutant-ы того раунда меняли условие целиком (проверка порога
  убрана, ротация выключена). Новые test-ы раунда 1 — 200 против 201 ms на обоих путях, задержка без CPU и длиннее 10 s,
  ровно 1 MiB, новый log с нуля байт, чтение `.1`–`.3`, верхняя граница окна 14 дней. Test-ы на CPU, 10 s и счёт
  размера с нуля были красными до правки. Десять mutant-ов раунда 1 — все красные: порог 180, `<=` → `<` в hook-е,
  `>` → `>=` у гистограммы, `maxBytes ?? 1024`, размер без `Math.max(0, …)`, без правила CPU, без предела 10 s, чтение
  только `main-thread.log`, без верхней и со сдвинутой нижней границей окна.
- **Не проверено.** Ручной пункт — владельцу на Stable. Пробуждение на Windows и App Nap на настоящей машине не
  воспроизведены. Правило CPU проверено только test-ом и SIGSTOP.
