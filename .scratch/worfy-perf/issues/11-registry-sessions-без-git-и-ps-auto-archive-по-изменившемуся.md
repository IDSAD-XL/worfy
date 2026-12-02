# 11 — registry.sessions без git и ps на каждую запись; auto-archive проходит только изменившееся

Type: task
Status: claimed 2026-12-02T06:45Z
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
- [ ] Contract test: папка registry опрашивается одним таймером на папку при нескольких подписках.
- [ ] Contract test: тик auto-archive без изменений не открывает ни одного Project-а; Project с изменённой Session
      проходится.
- [ ] Contract test: на одной fixture auto-archive снимает с Canvas те же Node-ы, что раньше, а `registry.sessions`
      отдаёт тот же список.
- [ ] Сценарии «`registry.sessions`» и «auto-archive» budget test-а на heavy-user fixture: p99 ≤ 50 ms и ни одного
      блока дольше 200 ms; их файлы в `test/perf/known/` удалены; числа до и после — в «Итог».
- [ ] (вручную) Сделай: в Stable worfy переключай Project-ы по кругу, пока в двух из них идут Session-ы → Должно быть:
      Project открывается без паузы, живые Session-ы видны, законченные Session Node-ы уходят в Archive, как раньше.
  - needs: mac stable
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
