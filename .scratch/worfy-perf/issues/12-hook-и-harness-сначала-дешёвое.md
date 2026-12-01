# 12 — Hook-и Harness, сначала дешёвое: кэш profile и корня репозитория, matcher-ы, status-line bridge, редкая чистка, TTL отметки qmd-refresh

Type: task
Status: done 2026-12-01T22:49Z
PR: #2493
Branch: worfy-perf/12
Blocked by: —
Source: [spec.md](../spec.md), «Ticket-ы», строка 12; «Решения владельца», Q1 (часть 7) и Q5; «Решено Orchestrator-ом»
(«`stage-lines.mjs` входит в Ticket hook-ов»); «Не в этом Epic-е» (постоянный процесс hook-ов); «Риски» («Hook-и
Harness на Windows»); истории 14, 15, 16; «Волны», Wave 1

Кто: агент.

Глубина ревью: high (guard — проверка, которая разрешает или запрещает вызовы tool-ов). Платформенный: правит script-ы
Harness, PR ждёт проверки на Windows.

## Что происходит

- `harness/hooks/guard.mjs` (PreToolUse; matcher в `harness/hooks/hooks.json:187` — Bash, Edit, Write и другие tool-ы,
  которые пишут; Read, Grep и Glob он уже пропускает): новый node на вызов, `git rev-parse` (`guard.mjs:1861`),
  `node bin/profile --json` (`:1366`, `:1801`), `git config` и `git symbolic-ref`. ~100–250 ms CPU на вызов. С 5
  агентами ~100 вызовов в минуту — 10–25 s CPU и 200–500 запусков процессов в минуту.
- `harness/hooks/calls.mjs` стоит на PostToolUse и PostToolUseFailure без matcher-а (`hooks.json`, около строк 197–215):
  node на каждый вызов любого tool-а. Он читает и переписывает log вызовов агента и чистит папку state на каждый
  новый log — на каждую новую Session и каждого Subagent-а.
- `harness/hooks/stage-lines.mjs` (UserPromptSubmit): profile, 2 git и 3 `epic-status` на каждый prompt, 0,5–1,5 s
  до отправки prompt-а.
- Stop: `stop.mjs`, `bin/worktree-lock beat` и `bin/qmd-refresh --quiet` — 3 процесса node на конец каждого turn-а.
  `qmd-refresh` ходит в сеть не чаще раза в 300 s (`harness/bin/qmd-refresh`, `THROTTLE`), но процесс запускается
  каждый раз и сначала ищет заметки новее индекса.
- `scripts/statusline-bridge.mjs`: node на каждое обновление status line, до ~3 в секунду при стриминге; каждый раз
  пишет файл limits через tmp и rename (`:102`).

## Что строить

1. **Кэш profile и корня репозитория на cwd** для guard-а и `stage-lines.mjs`. Ключ включает то, от чего ответ
   зависит: mtime файла Profile-а и реестра, `.git/HEAD` (ветка) и путь cwd. Любая их смена — промах кэша. Кэш лежит в
   папке state gate, не в репозитории. Guard с кэшем решает так же, как без него: ни одного «разрешить» там, где без
   кэша был бы отказ.
2. **Matcher-ы, чтобы Read, Grep и Glob не запускали calls** (Q5; guard их уже пропускает). Цена, которую принял
   владелец: log вызовов (`worfy-stuck-agents` 07) перестаёт видеть повторы Read, Grep и Glob. Feature page это
   называет.
3. **Чистка папки state** — не чаще раза в час, по отметке времени, а не на каждый новый log.
4. **Status-line bridge** пишет файл limits только при изменении содержимого и не чаще раза в 5 s.
5. **TTL отметки `qmd-refresh`:** hook Stop не запускает процесс `qmd-refresh`, пока отметка последней проверки моложе
   300 s (то же число, что `THROTTLE`). Новые заметки при этом попадают в индекс не позже чем через 300 s.
6. **`stage-lines.mjs`:** один `epic-status` на prompt вместо трёх, profile из кэша пункта 1.
7. **Замер.** Script в `harness/hooks/tests/` гоняет 100 вызовов смешанного набора (половина — Read, Grep, Glob) и
   меряет число процессов и CPU hook-ов до и после. Числа — в «Итог». Если CPU после правок больше 2 s на 100 вызовов,
   «Итог» говорит это прямо: тогда Orchestrator спрашивает владельца о постоянном процессе hook-ов (Q5).
8. Budget main thread worfy здесь не меряется: hook-и идут вне процесса worfy. Свои числа Ticket-а — в «Готово, когда».

## Где в коде

- `harness/hooks/guard.mjs` — кэш profile и корня репозитория.
- `harness/hooks/hooks.json` — matcher-ы calls.
- `harness/hooks/calls.mjs` — чистка папки state.
- `harness/hooks/stage-lines.mjs` — один `epic-status`, кэш profile.
- `harness/hooks/stop.mjs` — TTL отметки `qmd-refresh`, если проверка стоит в нём.
- `harness/bin/qmd-refresh` — отметка и её TTL.
- `scripts/statusline-bridge.mjs` — запись только при изменении и не чаще раза в 5 s.
- `harness/hooks/tests/calls.test.sh`, `harness/hooks/tests/session-hooks.test.sh` — test-ы hook-ов.
- `harness/hooks/tests/guard-cache.test.sh` — test кэша guard-а (новый).
- `harness/hooks/tests/hook-cost.test.sh` — замер процессов и CPU (новый).
- `test/contract/statusline-bridge.test.ts` — test bridge.
- `docs/features/skills-agents-and-hooks.md` — hook-и, matcher-ы и цена для log-а вызовов.
- `docs/features/transcripts-and-usage.md` — как часто bridge пишет файл limits.
- Read only: `harness/hooks/loop-patterns.mjs`, `harness/bin/profile`, `harness/hooks/gate-paths.mjs`.

## Test-ы

- Test guard-а: второй вызов в том же cwd не запускает `bin/profile` и `git rev-parse`; смена ветки, Profile-а или
  реестра — промах кэша; на наборе `harness/hooks/tests/guard-pipe-corpus.jsonl` решения с кэшем и без равны.
- Test calls: Read, Grep и Glob не запускают hook; чистка папки state — не чаще раза в час.
- Test bridge: одинаковое содержимое не пишется; 10 обновлений за 5 s — одна запись.
- Test Stop: при свежей отметке процесс `qmd-refresh` не запускается.
- Test `stage-lines.mjs`: один `epic-status` на prompt, тот же текст строк.
- Замер `hook-cost.test.sh`.

## Готово, когда

- [ ] Test: второй вызов guard-а в том же cwd не запускает `bin/profile` и `git rev-parse`; смена ветки, файла Profile-а
      или реестра даёт промах кэша.
  - evidence: test-run pass · `bash harness/hooks/tests/guard-cache.test.sh` exit 0 · mac - · 92117715683c168da4b66aa4280069d244c1ec0d
  - evidence: review pass · PR #2493 · - - · 7e7085ce6d7b0703eeb9f6d28380bd482f0d19ab
- [ ] Test: на `harness/hooks/tests/guard-pipe-corpus.jsonl` guard с кэшем и без даёт одинаковые решения.
  - evidence: test-run pass · `bash harness/hooks/tests/guard-cache.test.sh` exit 0 · mac - · 92117715683c168da4b66aa4280069d244c1ec0d
  - evidence: review pass · PR #2493 · - - · 7e7085ce6d7b0703eeb9f6d28380bd482f0d19ab
- [ ] Test: вызовы Read, Grep и Glob не запускают ни одного процесса hook-а Harness.
  - evidence: test-run pass · `bash harness/hooks/tests/calls.test.sh` exit 0; `bash harness/hooks/tests/hook-cost.test.sh` exit 0 · mac - · 92117715683c168da4b66aa4280069d244c1ec0d
  - evidence: review pass · PR #2493 · - - · 7e7085ce6d7b0703eeb9f6d28380bd482f0d19ab
- [ ] Test: чистка папки state идёт не чаще раза в час.
  - evidence: test-run pass · `bash harness/hooks/tests/calls.test.sh` exit 0 · mac - · 92117715683c168da4b66aa4280069d244c1ec0d
  - evidence: review pass · PR #2493 · - - · 7e7085ce6d7b0703eeb9f6d28380bd482f0d19ab
- [ ] Test: status-line bridge не пишет файл limits без изменения содержимого и пишет не чаще раза в 5 s.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/statusline-bridge.test.ts` exit 0 · mac - · 92117715683c168da4b66aa4280069d244c1ec0d
  - evidence: review pass · PR #2493 · - - · 7e7085ce6d7b0703eeb9f6d28380bd482f0d19ab
- [ ] Test: при отметке `qmd-refresh` моложе 300 s hook Stop не запускает процесс `qmd-refresh`.
  - evidence: test-run pass · `bash harness/hooks/tests/session-hooks.test.sh` exit 0 · mac - · 92117715683c168da4b66aa4280069d244c1ec0d
  - evidence: review pass · PR #2493 · - - · 7e7085ce6d7b0703eeb9f6d28380bd482f0d19ab
- [ ] Test: `stage-lines.mjs` запускает один `epic-status` на prompt и печатает те же строки.
  - evidence: test-run pass · `bash harness/hooks/tests/session-hooks.test.sh` exit 0 · mac - · 92117715683c168da4b66aa4280069d244c1ec0d
  - evidence: review pass · PR #2493 · - - · 7e7085ce6d7b0703eeb9f6d28380bd482f0d19ab
- [ ] Замер 100 вызовов смешанного набора: процессы и CPU hook-ов до и после — в «Итог»; вывод о постоянном процессе
      hook-ов (нужен или нет, по порогу 2 s CPU на 100 вызовов) — там же.
  - evidence: test-run pass · `bash harness/hooks/tests/hook-cost.test.sh` exit 0 · mac - · 92117715683c168da4b66aa4280069d244c1ec0d
  - evidence: review pass · PR #2493 · - - · 7e7085ce6d7b0703eeb9f6d28380bd482f0d19ab
- [ ] Feature page `docs/features/skills-agents-and-hooks.md` называет matcher-ы и то, что log вызовов не видит
      повторов Read, Grep и Glob.
  - evidence: commit pass · worfy-perf/12: cheaper Harness hooks: a cache of profile and work tree, matchers, rarer writes · - - · 92117715683c168da4b66aa4280069d244c1ec0d
  - evidence: review pass · PR #2493 · - - · 7e7085ce6d7b0703eeb9f6d28380bd482f0d19ab
- [ ] (вручную) Сделай: в Stable worfy запусти Wave из 5 Ticket-ов и смотри, как уходит prompt в Session Orchestrator-а
      → Должно быть: prompt уходит без заметной паузы; Activity Monitor не показывает десятков процессов node в
      секунду.
  - needs: mac stable
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/46748743125/job/143019827470 · ci - · 7e7085ce6d7b0703eeb9f6d28380bd482f0d19ab

## Итог

**Замер** (`bash harness/hooks/tests/hook-cost.test.sh`, Mac, машина делится с другими агентами): 100 вызовов tool-ов
Subagent-а в worktree зарегистрированного Project-а, половина — Read, Grep и Glob, каждый через PreToolUse и
PostToolUse hook-и `hooks.json`. «До» — тот же script на копии Harness с `origin/main` (`HOOK_COST_HARNESS`).

| | Процессы | Из них node | git | CPU | Время |
|---|---|---|---|---|---|
| До | 301 | 211: `calls.mjs` 100, `guard.mjs` 50, `profile` 30, `gate-resolve.mjs` 30 | 90 | 8,11 s | 8,7 s |
| После | 107 | 103: `guard.mjs` 50, `calls.mjs` 50, `profile` 1, `gate-resolve.mjs` 1 | 4 | 3,1–4,7 s | 3,5–6,0 s |

(В обеих строках ещё один node — сам driver замера.)

**Вывод о постоянном процессе hook-ов: порог превышен.** После правок CPU — 3,1–4,7 s на 100 вызовов (разброс — нагрузка других агентов), больше порога
2 s. Остаток — почти целиком запуск node: 50 процессов guard-а и 50 процессов `calls.mjs`, по одному на вызов, который
пишет. Кэш больше ничего не снимет: `bin/profile` и `git rev-parse` уже идут один раз на папку. Orchestrator
спрашивает владельца о постоянном процессе hook-ов (Q5). На Windows замер не сделан: там script не считает git и CPU.

**Что сделано:**

- Кэш ответов `bin/profile` и `git rev-parse` — `harness/hooks/hook-cache.mjs`, в `<gate state>/hook-cache/`. Вместо
  mtime ответ держится на хэше содержимого: `.git` каждой папки вверх до репозитория, `HEAD`, config, `commondir`,
  файлы реестра, `user.json` и файлы Profile-ей всех имён реестра. Упавший или медленный запуск не сохраняется, любой ответ, данный, пока git не отвечал в папке с `.git` (review раундов 1 и 2: `bin/profile` тогда отвечает по пути самой папки и пишет об этом строку в stderr), тоже; папка берётся с раскрытыми symlink-ами;
  переменные `GIT_CONFIG*` входят в ключ, а при `GIT_DIR`, `GIT_WORK_TREE` и других переменных, которые меняют поиск репозитория, кэш выключен; `CLAUDE_HOOK_CACHE=off` выключает его тоже; записи старше суток удаляются не чаще раза в час. Пользуются guard и
  `stage-lines.mjs`.
- Matcher `calls.mjs` на PostToolUse и PostToolUseFailure — всё, кроме Read, Grep и Glob, регулярным выражением без
  lookahead (Codex читает matcher crate-ом regex Rust, там lookahead нет).
- Чистка `calls/` — не чаще раза в час, по файлу `.swept`.
- Status-line bridge не пишет тот же текст и пишет не чаще раза в 5 s; `--worfy-limits-only` при пропуске всё равно
  печатает `written`, чтобы `.sh` не уходил в jq.
- `qmd-refresh` больше не отдельный Stop hook: его запускает `stop.mjs`, только на Stop и только когда отметка
  `qmd-refresh-started` старше 300 s (`QMD_REFRESH_TTL_MS` = `THROTTLE`, test держит их равными).
- `stage-lines.mjs` — один `epic-status --json --with-lines [<epic>]` (новый флаг) вместо трёх.

**Test-ы, красные на базе** (те же файлы против копии `origin/main`): `guard-cache.test.sh` (5 провалов; теперь 34 проверки, в том числе «упавший `bin/profile`, отказ git и Profile, изменённый во время запуска, не сохраняются»),
`calls.test.sh` (4), `session-hooks.test.sh` (8), `hook-cost.test.sh` (2). Решения guard-а на
`guard-pipe-corpus.jsonl` и правках файлов (198 вызовов, 135 отказов) одинаковы без кэша, с холодным и с тёплым кэшем.

**Что ушло из поведения:** log вызовов не видит повторов Read, Grep и Glob (цена Q5); если `epic-status` падает,
`stage-lines.mjs` не печатает ни одной строки (раньше голый запуск мог пройти один); `qmd-refresh` не запускается в
test-ах, где задан `CLAUDE_GATE_STATE` без `CLAUDE_QMD_REFRESH_BIN`; новая заметка попадает в индекс до 300 s позже
первого Stop после неё.
