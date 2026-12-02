# 11 — registry.sessions без git и ps на каждую запись; auto-archive проходит только изменившееся

Type: task
Status: done 2026-12-02T09:05Z
PR: #2509
Branch: worfy-perf/11
Blocked by: 04
Source: [spec.md](../spec.md), «Ticket-ы», строка 11; «Решения владельца», Q1 («сюда же»: `registry.sessions` без
`git` и `ps` на каждую запись, auto-archive по изменившемуся); «Решения по реализации» («Модули» → main); «Решения по
test-ам», «Данные не меняются»; истории 1, 2, 17; «Волны», Wave 3

Кто: агент.

Глубина ревью: high (main process; auto-archive снимает Node-ы с Canvas).

## Что происходит

- На каждое изменение `~/.claude` renderer зовёт `registry.sessions` (`src/main/claude-home/registry.ts:841`). Тот
  запускает `git worktree list` (`:132`), делает stat всех transcript-ов Project-а и `ps -p` на каждую живую Session
  (`:299`).
- Папка registry опрашивается каждые 250 ms на каждую подписку (`registry.ts:915`, `:1073`).
- Auto-archive каждые 10 минут проходит все Project-ы (`src/main/layout/archive.ts:58`, `:315`): `registry.sessions`,
  `workflowHub.open` каждого Project-а и `BindingSignalReader` по всем transcript-ам.
- После Ticket-а 04 сигналы Binding-ов считает worker индекса transcript-ов.

## Что строить

1. **`git worktree list` — один раз на Project**, пока не изменилась папка `.git/worktrees` (или не прошло 30 s), а не
   на каждый вызов.
2. **`ps` — один раз на процесс.** Время старта процесса с данным номером не меняется: ответ кэшируется по номеру и
   времени старта; процесс, который умер, уходит из кэша по событию папки живых Session.
3. **Stat transcript-ов** — только тех, чей файл изменился с прошлого вызова (по событию файла).
4. **Опрос папки registry** — один на папку, а не на каждую подписку; не чаще, чем сейчас.
5. **Auto-archive по изменившемуся.** Тик проходит только Project-ы, где с прошлого тика изменились Session-ы, Layout
   или Binding-и. Сигналы Binding-ов он берёт из worker-а (Ticket 04). Первое чтение Layout-а Project-а проходит его
   целиком, как сейчас.
6. **Те же решения.** Auto-archive снимает с Canvas те же Node-ы и в то же время, что раньше
   (`docs/features/canvas.md`, «Archive»); `registry.sessions` отдаёт тот же список Session.
7. **Budget на heavy-user fixture** (Q2): сценарии «`registry.sessions`» и «auto-archive» budget test-а Ticket-а 01
   (~30 Project-ов) — p99 блока main thread ≤ 50 ms и ни одного блока дольше 200 ms (в CI — порог из «Итог»
   Ticket-а 01). Их файлы в `test/perf/known/` удалены.

## Где в коде

- `src/main/claude-home/registry.ts` — `sessions`, `git worktree list`, `ps`, опрос папки registry.
- `src/main/claude-home/worktree-lists.ts` — список worktree-ов Project-а, который держится до изменения (добавлен этим PR).
- `src/main/claude-home/registry-poll.ts` — один опрос папки registry на все подписки (добавлен этим PR).
- `src/main/layout/archive.ts` — auto-archive.
- `src/main/index.ts` — `installAutoArchive`: stamps тика (добавлен этим PR).
- `test/contract/claude-home-registry.test.ts`, `test/contract/claude-home-registry-missed-event.test.ts` — test-ы
  registry.
- `test/contract/claude-home-registry-processes.test.ts`, `test/contract/claude-home-registry-watch-cost.test.ts` — git, `ps`,
  опрос и stat registry (добавлены этим PR).
- `test/contract/layout-archive.test.ts`, `test/contract/main-archive-wiring.test.ts` — test-ы auto-archive.
- `test/contract/archive-ticks.test.ts` — какие Project-ы проходит тик (добавлен этим PR).
- `test/perf/known/` — удалить файлы сценариев registry и auto-archive.
- `docs/features/canvas.md` — раздел «Archive», если меняется описание тика.
- `docs/features/app-shell.md` — описание чтения живых Session, если оно меняется.
- `docs/features/transcripts-and-usage.md` — «Claude home», «How it works» (добавлен этим PR).
- Read only: `src/main/claude-home/binding-signals.ts`, `src/main/usage/transcript-index/client.ts`,
  `test/contract/perf/heavy-user.ts`.

## Test-ы

- Contract test: 10 вызовов `registry.sessions` без изменений — один `git worktree list` и ни одного `ps` после
  первого.
- Contract test: новый worktree и умерший процесс видны в следующем ответе.
- Contract test: тик auto-archive без изменений не читает Project-ы; Project с изменённой Session проходится.
- Contract test «те же решения»: на одной fixture новый и старый auto-archive снимают те же Node-ы.
- Budget test Ticket-а 01: сценарии «`registry.sessions`» и «auto-archive».

## Готово, когда

- [ ] Contract test: повторные `registry.sessions` без изменений не запускают `git worktree list` и `ps` снова; новый
      worktree и умерший процесс видны в следующем ответе.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/claude-home-registry-processes.test.ts` exit 0 · mac - · 5350025bf
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/claude-home-registry-processes.test.ts` exit 0 · mac - · 7a7c47580
  - evidence: review pass · PR #2509 · - - · 189db155cb45b1f23cff7982fd61e9ca8db4dd81
- [ ] Contract test: папка registry опрашивается одним таймером на папку при нескольких подписках.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/claude-home-registry-watch-cost.test.ts` exit 0 · mac - · 5350025bf
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/claude-home-registry-watch-cost.test.ts` exit 0 · mac - · 7a7c47580
  - evidence: review pass · PR #2509 · - - · 189db155cb45b1f23cff7982fd61e9ca8db4dd81
- [ ] Contract test: тик auto-archive без изменений не открывает ни одного Project-а; Project с изменённой Session
      проходится.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/archive-ticks.test.ts` exit 0 · mac - · 5350025bf
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/archive-ticks.test.ts` exit 0 · mac - · 7a7c47580
  - evidence: review pass · PR #2509 · - - · 189db155cb45b1f23cff7982fd61e9ca8db4dd81
- [ ] Contract test: на одной fixture auto-archive снимает с Canvas те же Node-ы, что раньше, а `registry.sessions`
      отдаёт тот же список.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/archive-ticks.test.ts test/contract/claude-home-registry-processes.test.ts` exit 0 · mac - · 5350025bf
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/archive-ticks.test.ts test/contract/claude-home-registry-processes.test.ts` exit 0 · mac - · 7a7c47580
  - evidence: review pass · PR #2509 · - - · 189db155cb45b1f23cff7982fd61e9ca8db4dd81
- [ ] Сценарии «`registry.sessions`» и «auto-archive» budget test-а на heavy-user fixture: p99 ≤ 50 ms и ни одного
      блока дольше 200 ms; их файлы в `test/perf/known/` удалены; числа до и после — в «Итог».
  - evidence: test-run pass · `pnpm test:perf -t "registry-sessions|auto-archive"` exit 0 · mac - · 5350025bf
  - evidence: test-run pass · `pnpm test:perf -t "registry-sessions|auto-archive"` exit 0 · mac - · 7a7c47580
  - evidence: review pass · PR #2509 · - - · 189db155cb45b1f23cff7982fd61e9ca8db4dd81
- [ ] (вручную) Сделай: в Stable worfy переключай Project-ы по кругу, пока в двух из них идут Session-ы → Должно быть:
      Project открывается без паузы, живые Session-ы видны, законченные Session Node-ы уходят в Archive, как раньше.
  - needs: mac stable
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/46841162255/job/143342274151 · ci - · 189db155cb45b1f23cff7982fd61e9ca8db4dd81

## Итог

- **`git worktree list`** (`src/main/claude-home/worktree-lists.ts`). Список держится, пока равен stamp и не прошло 30 s.
  Stamp — общая папка git, имена в `worktrees/` и содержимое файла `gitdir` каждого: `git worktree move` меняет только
  `gitdir`, а не папку `.git/worktrees`, названную в тикете. Project, который сам worktree (`.git` — файл), submodule,
  bare repository и Project без git разбираются. Список с ошибкой, нечитаемый stamp и пустой список repository, у которого
  есть связанные worktree-ы (git не найден на мгновение), не держатся. Один список на все
  registry, включая registry auto-archive и `registry.worktrees()`.
- **`ps`** (`keptProcessState`). Ответ держится по pid и времени старта 30 s (`PROCESS_START_CACHE_MS`), signal 0
  посылается на каждый вызов, умерший pid забывается сразу, `unknown` не держится. «Один раз навсегда» из тикета не
  сделано: процесс, упавший без удаления своего файла, не даёт события папки, и его pid может достаться другому
  процессу; без границы 30 s Session осталась бы живой навсегда. Вытеснение по событию папки не нужно: запись,
  которой нет, больше не спрашивают. На Windows кэш не добавлен: `batchedProcessStarts` уже держит 30 s. Решение
  auto-archive о снятии Node-а по-прежнему спрашивает `ps` без кэша.
- **Stat transcript-ов.** Пропускается только у файла, чья папка покрыта готовым watch-ем без ошибок с момента прошлого
  stat, о котором нет события, который к прошлому stat не менялся 2 s, и не дольше 30 s.
  **Пропущенное событие:** новый и удалённый transcript видны в следующем же списке (имена читаются всегда);
  изменённый текст тихого transcript-а под watch-ем виден в первом списке не позже чем через 30 s (раньше — в
  следующем же). Без watch-а и под watch-ем, который начался до появления Claude home, всё как раньше; опрос папки registry и перечитывание новой папки
  (`claude-home-registry-missed-event.test.ts`) не изменены.
- **Опрос папки registry** (`src/main/claude-home/registry-poll.ts`). Один таймер на папку с самым коротким периодом из
  подписок; последняя отписка его останавливает; ошибка одного подписчика не мешает остальным. Исключение из
  `onChange` в watch теперь пишется в лог, раньше было необработанным. Отдельный опрос `pulse.ts` (1 s) не тронут: вне
  трейла.
- **Тик auto-archive.** Project пропускается, если равны: revision Layout-а, Settings, путь, запущенные Session, stamp
  Session (stamp worktree-ов, живые Session его Node-ов, имена и mtime файлов его папок transcript-ов) и, когда прошлый проход читал Binding-и, stamp Binding-ов
  (хранимые Binding-и и workflow, который main уже держит). Кроме того: часы не назад, с прошлого прохода
  меньше часа (`ARCHIVE_FULL_MS`) и не наступил срок (`nextDue`) — время, когда Node подойдёт под правило по одному
  возрасту. Ошибка git, неизвестный stamp или живая Session, которой stamp не знает, — Project проходится снова.
  Workflow в тикете не назван, но «Ticket done» снимает Node, поэтому без него решения были бы другими.
  Project-ы, чей Layout main ещё не читал, тик не трогает; первое чтение проходит Project целиком, как раньше. При «Never» и
  без открытых Project-ов stamps не берутся: ни процессов, ни чтения файлов (ADR-0076, пункт 7).
- **Те же решения.** В repo — 3 случайные timeline по 130 тиков на одной fixture и одна на 60 тиков с настоящим git
  (`keptGitWorktrees`, `worktreesStamp`); старый путь — архиватор без stamps: после каждого тика Layout-ы равны; проходов
  181, 116, 116 из 390 и 40 из 120. Там же: смена cwd Session, переиспользованный pid, сигналы Binding-ов из transcript-ов,
  workflow под watch-ем и без. Ещё 50 случайных timeline и 10 с git запускались отдельно, exit 0. Отдельно (раунд 1), без коммита, — сравнение с настоящими
  старыми `archive.ts` и `registry.ts` из main: 40 timeline по 400 тиков, Layout-ы равны после каждого, exit 0.
- **Сначала красные:** с `registry.ts` из main — 10 `git worktree list` на 10 вызовов, 4 таймера по 250 ms на 4 подписки
  и stat под watch-ем; с `archive.ts` из main — 18 test-ов `archive-ticks.test.ts`. 33 mutant-а новых правил — все красные
  (два сначала были зелёными; для них добавлены test-ы).
- **Budget** (`pnpm test:perf`, Mac, p99 / max, ms). До (main): registry-sessions 1,3 / 1,6; auto-archive 1,4 / 1,5; exit 0,
  скорость машины 10,9 ms. После, только эти два сценария (`-t "registry-sessions|auto-archive"`): registry-sessions
  2,4 / 2,4 (скорость машины 10,8); auto-archive 2,2 / 3,3 (11,5); exit 0 на 5350025bf. После, весь файл: exit 1 — машина была занята
  другими сессиями (load около 33, скорость 88,9 ms); эти два сценария в бюджете (11,8 / 13,6 и 6,5 / 11,9), красные —
  `all-at-once` (126,8 / 757,6) и другие; причина, вероятно, нагрузка, повторно не запускалось. Архиватор budget test-а
  stamps не получает, поэтому сценарий «auto-archive» по-прежнему меряет полные проходы.
- **`test/perf/known/`:** файлов этих двух сценариев там нет (только 05, 09, 10), удалять нечего; новые не созданы.
- **Проверки:** unit и contract test-ы затронутых модулей — exit 0; `pnpm typecheck` — exit 0; `pnpm lint` — exit 0; gate
  fast — сначала exit 2 (`no-rmsync.test.ts`: новый test удалял папку не через `removeTestTree`), после правки exit 0
  (`[gate] green (fast)`). Полный набор test-ов и `ci-ok` проверит CI. Ручной пункт не проверен.
- `docs/features/app-shell.md` не менялся: там описан отдельный опрос `pulse.ts`, он прежний. Чтение registry описано в
  `docs/features/transcripts-and-usage.md`.
- **Раунд 2 ревью.** Исправлено: stamps при «Never» и без открытых Project-ов; пустой список worktree-ов после прощённой
  ошибки git (в том числе в stamp-е тика: следующий тик проходит Project снова и Node возвращается); событие о файле,
  которого кэш ещё не знает; Claude home, появившийся после начала watch-а; записи удалённых Project-ов. Найдено самим:
  сигналы Session другого Vendor-а (Codex) не видит ни один stamp, поэтому Project, чей прошлый проход спрашивал их, проходится
  каждый тик. Дозаписанный transcript может назвать другой Ticket; час `ARCHIVE_FULL_MS` не больше часа льготного
  срока «Ticket done», поэтому решение приходит тем же тиком (test). Новые test-ы красные на коде раунда 1. 27 mutant-ов раунда 2: 26 красных; один
  («при «Never» не смотреть архивные Node-ы») был зелёным — условие оказалось лишним и убрано. Два других были зелёными до
  новых test-ов. Чего нет в timeline: настоящие `ps` и события watch-а (тик их не использует) и сигналы Codex (их
  проверяет `main-archive-wiring.test.ts`).
  На 7a7c47580: gate fast — exit 0 (`[gate] green (fast)`), `pnpm typecheck` — exit 0, `pnpm test:perf -t
  "registry-sessions|auto-archive"` — exit 0: registry-sessions 1,3 / 1,8, auto-archive 1,2 / 1,9 (скорость машины 11).
