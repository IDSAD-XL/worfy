# Mutation testing 2026-12-13, второй прогон — test-ы, которые не замечают поломку кода

Status: ready-for-agent
Базовый коммит: `700e97173`
Источник: mutation testing Orchestrator-а 2026-12-13, 69 mutant-ов, 18 самых часто менявшихся файлов кода 2026-11-15 … 12-09; первый прогон — Epic mutation-2026-12-13.

Mutant — копия кода с одной намеренной поломкой (условие перевёрнуто, часть условия удалена, граница сдвинута).
Каждый mutant ставился отдельно, после него запускались test-ы того же файла (`node scripts/vitest-electron.mjs <tests>`),
потом изменение снималось через `git checkout`. Если test-ы остаются зелёными, mutant «выжил»: код можно сломать так,
и никакой test этого не заметит. Итог: 58 mutant-ов убито, 11 выжили, эквивалентных (код с ними ведёт себя так же, как
без них) нет.

Каждый Ticket этого Epic-а добавляет test, который убивает выживший mutant. Код меняется, только если новый test
покажет, что код и сейчас неверен. Находки HIGH и MED стали Ticket-ами. Находки LOW — только таблица: по правилу
владельца находки LOW Ticket-ами не становятся.

Все `файл:строка` ниже Orchestrator перечитал (`sed -n`) на `f93376e15` (origin/main на момент записи). Ни один из
цитируемых файлов между `700e97173`, `9bd6ece6f` и `f93376e15` не менялся (`git diff --stat` пуст), поэтому номера
строк одни и те же на всех трёх коммитах. Все находки по чтению подтвердились; отброшенных нет.

## Файлы

| Файл | создано / убито / выжило |
|---|---|
| `src/main/vendors/claude/options.ts` | 6 / 5 / 1 |
| `src/main/images/protocol.ts` | 6 / 6 / 0 |
| `src/main/settings/store.ts` | 4 / 4 / 0 |
| `src/shared/settings/app-settings.ts` | 4 / 3 / 1 |
| `src/shared/autopilot/cycle.ts` | 4 / 4 / 0 |
| `src/main/autopilot/run.ts` | 4 / 3 / 1 |
| `src/main/first-run/checks.ts` | 4 / 3 / 1 |
| `src/main/vendors/claude/query.ts` | 4 / 4 / 0 |
| `src/main/vendors/claude/session.ts` | 3 / 3 / 0 |
| `src/main/vendors/codex/session.ts` | 3 / 3 / 0 |
| `src/main/github/inbox.ts` | 4 / 1 / 3 |
| `src/main/agent/session/registry.ts` | 3 / 3 / 0 |
| `src/main/agent/app-registry.ts` | 3 / 2 / 1 |
| `src/main/workflow/reader.ts` | 3 / 2 / 1 |
| `src/shared/assistant/attention.ts` | 2 / 2 / 0 |
| `src/main/assistant/core/attention-core.ts` | 4 / 3 / 1 |
| `src/shared/flight-recorder/from-journal.ts` | 4 / 3 / 1 |
| `src/shared/images.ts` | 4 / 4 / 0 |

## Выжившие — HIGH

| № | Адрес | Mutant и что теряет человек | Test, который его убивает | Куда |
|---|---|---|---|---|
| H1 | `src/main/first-run/checks.ts:705` (`githubAccess`, с `:666`) | из `denied` убрано `access.kind === 'refused'`. Ответ 403 без признаков rate limit `repoAccess` читает как `refused` (`src/main/github/auth-diagnosis.ts:156`); с mutant-ом такой репозиторий проходит мимо `denied`, и строка GitHub access становится `ok` (`:716`) или `warn` (`:723`) вместо `fail`. Проверка первого запуска зелёная, хотя аккаунт не может читать репозиторий | `githubAccessRow` (`:732`), репозиторий отвечает 403: строка `fail`, detail «no access to … (HTTP 403) as …» | Ticket 01 |

## Выжившие — MED

| № | Адрес | Mutant и что теряет человек | Test, который его убивает | Куда |
|---|---|---|---|---|
| M1 | `src/main/autopilot/run.ts:3578` (`limitsHit`, с `:3553`) | `(run.cycle.stopping \|\| run.stopRequested)` → `run.cycle.stopping`. Stop отмечается на run сразу (`requestStop`, `:1183`, из `stop`, `:1961`), а `cycle.stopping` ставит только шаг Stop в очереди run-а. Если отказ Limits со сбросом дальше 24 h обработан раньше этого шага, run уходит в ожидание (`waitForLimits`, `:3586`): пишет `waiting-until` и берёт keep-awake. По чтению вред уже, чем в отчёте прогона: следующий шаг Stop (`:1977`) завершает дальнее ожидание без turn-а с `user-stop`; ожидание на дни остаётся, только если в этот момент идёт turn (тогда Stop становится graceful) | отказ Limits со сбросом через 48 h, Auto-continue включён, Stop нажат так, что его шаг стоит в очереди позади обработки отказа: `run-stopped` с `user-stop`, строки `waiting-until` нет | Ticket 02 |
| M2 | `src/main/github/inbox.ts:606` (`refresh`, с `:583`) | убрано `pull.state !== 'OPEN'`: влитый или закрытый PR после `refresh()` остаётся в PR inbox до следующего поиска | `refresh(API, n)` для PR с `state: 'MERGED'`: его нет среди строк inbox | Ticket 03 |
| M3 | `src/main/github/inbox.ts:607` | `reviewRequested` ставится по любому запросу review, а не только к текущему пользователю (`cache.viewer`): после `refresh()` ложное «Review requested» | `refresh()` нового PR, review запрошен у другого login-а: `reviewRequested: false`, PR не в группе `needs-review` | Ticket 03 |
| M4 | `src/main/github/inbox.ts:590` | сравнение репозитория стало чувствительным к регистру: `refresh('Owner/Repo', n)` при `owner/repo` в Profile ничего не делает | `refresh` с другим регистром имени репозитория: PR прочитан и обновлён | Ticket 03 |
| M5 | `src/main/assistant/core/attention-core.ts:362` (`settle`, с `:354`) | убрано `(state === 'stale' && item.condition === undefined)`: `ingest` (`:185`, вызов `settle` на `:193`) делает `stale` и обычные открытые item-ы (`OPEN_STATES` — `new`, `seen`, `snoozed`, `src/shared/assistant/attention.ts:42`). Snoozed item при новом событии того же subject становится `stale`, а склейка (`:214`) делает его `new`: snooze потерян. Открытый item прошлого дня от нового события становится `stale` | snooze item-а, `ingest` нового события того же subject: state остаётся `snoozed` | Ticket 04 |
| M6 | `src/main/workflow/reader.ts:216` (`refAnswersOf`, с `:208`) | убрано `list.length !== refs.length`: пакетный ответ `epic-status` с меньшим числом записей, чем спрошено веток worktree-ов, принимается; `readBranches` (`:861`) не уходит в чтение по одной ветке, `together[n]` для недостающей ветки — `undefined`, и по чтению `settle` (`:846`) бросает `TypeError` на `answer.ok`: падает всё чтение веток, а не одна | stub `epic-status` печатает `{"refs":[одна]}` на две ветки: обе ветки прочитаны (запуск с двумя ref-ами, потом по одному на ветку) | Ticket 05 |

Отчёт прогона говорит «epic» про M6; по коду ref-ы здесь — ветки worktree-ов Ticket-ов
(`stale.map((worktree) => worktree.branch)`, `src/main/workflow/reader.ts:861`). Ticket 05 пишет «ветки».

## Выжившие — LOW (только таблица)

Правило владельца: находки LOW Ticket-ами не становятся.

| Адрес | Что выживший mutant меняет (по отчёту прогона) |
|---|---|
| `src/main/vendors/claude/options.ts:808` | убрано `\|\| !envOk`: server из `.mcp.json` с не-строкой в `env` стартует со значением `[object Object]`, а не пропускается с предупреждением; у `pluginMcpServers` нет прямых test-ов |
| `src/shared/settings/app-settings.ts:311` | `>` → `>=`: принимается id Project-а `-abcd1234` с пустым именем папки |
| `src/main/agent/app-registry.ts:66` | убрано `packaged \|\|`: переменная только для test-ов `WORFY_QUIET_MARK_MS` действует и в собранном приложении |
| `src/shared/flight-recorder/from-journal.ts:327` | `>=` → `>`: перезапуск сразу после `wave-started` не обрезает «last seen» этой Волны |

## Эквивалентные

Нет: прогон не нашёл mutant-ов, с которыми код ведёт себя так же, как без них.

## Заметки прогона

- Mutant-ы `src/main/vendors/claude/options.ts:665` и `src/main/assistant/core/attention-core.ts:211` пережили test-ы
  своего файла, но их убили test-ы соседних модулей: `test/unit/agent-query-factory.test.ts:196` и
  `test/unit/assistant-attention-sources.test.ts:467`. Они посчитаны убитыми.
- Для `src/main/first-run/checks.ts` не запускались `test/contract/getting-started-state.test.ts` и
  `test/contract/harness-script-wiring.test.ts`: они подменяют модуль (mock), а первый прогон с ними висел больше 10 минут.
  Для `src/main/agent/session/registry.ts` запущено 29 из примерно 70 файлов, где упоминается `SessionRegistry`.
- Первый прогон показал слепую зону: test-ы выбирались grep-ом по имени модуля. Здесь Orchestrator дополнительно искал
  test-ы по данным каждого выжившего mutant-а (`HTTP 403`, `kind: 'refused'`, `stopRequested`, `.refresh(` с `MERGED`
  или `requested`, `snoozed` с `ingest(`, пакетный ответ `refs`). Убивающих test-ов не нашлось. Ближайшие существующие:
  `test/contract/health-github-access.test.ts:173` (404, а не 403); `test/contract/autopilot-limits-switch.test.ts:526`
  (Stop до отказа, но шаг Stop там идёт раньше отказа и ставит `cycle.stopping`);
  `test/unit/assistant-attention-core.test.ts:88` (`seen` и `dismissed`: `seen` и так становится `new`, `dismissed` не
  открыт); `test/contract/workflow-reader.test.ts:2857` (старый `epic-status` печатает объект одной ветки, без `refs`).

## Дубликаты

Открытые Ticket-ы (`Status: open`, `claimed`, `blocked` в `.scratch/*/issues/`) на main искали по путям выживших
mutant-ов и их test-файлов.

| Находка | Вердикт | Где |
|---|---|---|
| H1 | new; рядом открыт `worfy-auth-check/06` | Ticket 06 Epic-а worfy-auth-check (разбор ответа GitHub SSO) меняет строку GitHub access для 403 с заголовком `X-GitHub-SSO` и пишет test в тот же `test/contract/health-github-access.test.ts`. Ticket 01 здесь — test для 403 без этого заголовка; строки кода у них общие (`:705-711`), поэтому тот из двух, кто вливается вторым, сверяет test другого |
| M1 … M6 | new | открытых Ticket-ов по `src/main/autopilot/run.ts` (`limitsHit`), `refresh` в `src/main/github/inbox.ts`, `settle` в `src/main/assistant/core/attention-core.ts`, `refAnswersOf` в `src/main/workflow/reader.ts` нет |

## Волны

| Ticket | Файлы (Где в коде) | Migration | Волна |
|---|---|---|---|
| 01 | `src/main/first-run/checks.ts`, `src/main/github/auth-diagnosis.ts`, `test/contract/health-github-access.test.ts`, `test/contract/gh-world.ts` | no | 1 |
| 02 | `src/main/autopilot/run.ts`, `src/main/autopilot/limits-wait.ts`, `test/contract/autopilot-limits-switch.test.ts` | no | 1 |
| 03 | `src/main/github/inbox.ts`, `test/contract/pr-inbox.test.ts` | no | 1 |
| 04 | `src/main/assistant/core/attention-core.ts`, `src/shared/assistant/attention.ts`, `test/unit/assistant-attention-core.test.ts` | no | 1 |
| 05 | `src/main/workflow/reader.ts`, `test/contract/workflow-reader.test.ts`, `test/fixtures/workflow-stub/epic-status.mjs` | no | 1 |

Общих путей у Ticket-ов нет, `Blocked by` нет ни у одного, миграций в проекте нет: все пять идут в одной Волне.
