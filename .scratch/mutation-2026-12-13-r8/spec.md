# Mutation testing 2026-12-13, восьмой Epic — test-ы скриптов Harness, которые не замечают поломку кода

Status: ready-for-agent
Базовый коммит: `a0102fac3`
Источник: mutation testing Orchestrator-а 2026-12-13, прогон 10 (12 скриптов Harness: gate, land, wave-gate, guards; 58 mutant-ов); прошлые — Epic-и mutation-2026-12-13 … -r7.

Mutant — копия кода с одной намеренной поломкой (условие перевёрнуто, часть условия удалена, граница сдвинута).
Каждый mutant ставился отдельно, после него запускались test-ы того же скрипта, потом изменение снималось. Если
test-ы остаются зелёными, mutant «выжил»: код можно сломать так, и никакой test этого не заметит. Эквивалентный
mutant — тот, с которым код ведёт себя так же, как без него.

Итог прогона по его отчёту: 58 mutant-ов, 44 убиты, 14 выжили, эквивалентных нет. Находки выживших названы H1–H6
(HIGH), M1–M7 (MED) и одна строка LOW.

Каждый Ticket этого Epic-а добавляет test, который убивает выживший mutant. Код меняется, только если новый test
покажет, что код и сейчас неверен. Все находки HIGH и MED стали Ticket-ами. Находка LOW — только таблица: по правилу
владельца находки LOW Ticket-ами не становятся.

Все Ticket-ы — изменения Harness (скрипты в `harness/` и их test-ы). Кроме `ci-ok`, на head PR должен быть зелёным
CI job Windows harness-scripts. Test с веткой по платформе (darwin, win32) подставляет платформу сам (аргумент
`platform` модуля, переменная окружения), а не зависит от runner-а, на котором идёт.

Прогон шёл на origin/main около 06:30 UTC 2026-12-13. Все `файл:строка` ниже Orchestrator перечитал (`sed -n`) на
`a0102fac3` (origin/main на момент записи; от `3c2448403` он отличается только документами, `harness/` и `test/` не
менялись). Номера строк из отчёта прогона совпали с текущими, расхождений нет. Все 13 находок по чтению
подтвердились, отброшенных нет. Неверным оказался только пример убивающего test-а для M3 (см. под таблицей MED).

## Файлы

### Скрипты Harness (прогон 10): 58 создано, 44 убито, 14 выжили, 0 эквивалентных

| Файл | создано / убито / выжило |
|---|---|
| `harness/bin/land` | 6 / 6 / 0 |
| `harness/hooks/stop.mjs` | 5 / 5 / 0 |
| `harness/bin/profile-set` | 5 / 5 / 0 |
| `harness/hooks/inject-rules` | 5 / 5 / 0 |
| `harness/hooks/gate-paths.mjs` | 4 / 4 / 0 |
| `harness/bin/wave-gate` | 5 / 4 / 1 |
| `harness/hooks/gate.mjs` | 5 / 4 / 1 |
| `harness/lib/protected-areas.cjs` | 5 / 4 / 1 |
| `harness/hooks/gate-resolve.mjs` | 5 / 2 / 3 |
| `harness/hooks/gate-failures.mjs` | 4 / 1 / 3 |
| `harness/bin/silent-check` | 5 / 3 / 2 |
| `harness/bin/worktree-lock` | 4 / 1 / 3 |

## Выжившие — HIGH

| № | Адрес | Mutant и что теряет человек | Test, который его убивает | Куда |
|---|---|---|---|---|
| H1 | `harness/bin/wave-gate:518`–`:519` (`check`, `:473`) | две проверки повтора («unverified» → unverified, «green» → green) заменены одной `again.outcome !== "red"`. Первый `gate full` набора PR красный, повтор «not verified» (exit 3): набор помечен green с flaky-тестами и сливается, хотя его никто не проверил | stub gate: первый run exit 2, повтор exit 3 → `status` `unverified`, exit 3, `merge` не вызывает `gh` | Ticket 01 |
| H2 | `harness/hooks/gate.mjs:1133` | убрано `fp &&`. В репозитории без commit-ов `fingerprint` (`:545`) пустой, файла cache нет, и пустая строка равна пустой: «[gate] green … (cache)» без единого запущенного скрипта | репозиторий без commit-ов, `GATE_SCOPE=all`, скрипт с exit 1 → exit 2, `[gate] red` | Ticket 02 |
| H3 | `harness/hooks/gate-resolve.mjs:211` | `from.length` → `from.length > 1`. Пакет, который зависит ровно от одного изменённого пакета, в scope не попадает: gate зелёный, а зависимый пакет сломан | workspace `api` зависит от `shared`, меняется только `shared` → `api` в scope | Ticket 03 |
| H4 | `harness/hooks/gate-resolve.mjs:235` | fingerprint пакета = `[dir]`, без его зависимостей. Незакоммиченная правка в `shared` оставляет старый green cache пакета `api` | green run, потом правка в `shared` → скрипт `api` запускается снова, не из cache | Ticket 03 |
| H5 | `harness/lib/protected-areas.cjs:78` | из `foldsCase` убран `darwin`. На macOS путь `~/.SSH/…` или `~/.Claude/…` проходит мимо guard-а: агент пишет туда, куда писать нельзя | `platform: "darwin"`, `areaOf("<home>/.SSH/id")` → `ssh` | Ticket 04 |
| H6 | `harness/bin/worktree-lock:341` | `!others.length` → `others.length < 2`. Вторая Session в том же дереве не получает предупреждения о первой. Текст предупреждения `claim` ни один test не проверяет | claim A, потом claim B → stdout B содержит «held by session» | Ticket 05 |

## Выжившие — MED

| № | Адрес | Mutant и что теряет человек | Test, который его убивает | Куда |
|---|---|---|---|---|
| M1 | `harness/hooks/gate-resolve.mjs:112` | убрано `ALL \|\|`. С `GATE_SCOPE=all` корневые скрипты пропускаются, если `root_if` записи registry не совпал ни с одним изменённым путём (запись проекта worfy в registry задаёт `root_if`) | `root_if` на `.ts`, меняется только `.md`, `GATE_SCOPE=all` → корневой скрипт в плане | Ticket 03 |
| M2 | `harness/bin/worktree-lock:431` | убрано `\|\| prev !== ids`. Новая Session не объявляется на Stop той Session, что уже записана | beat A, claim B, beat A → A сообщает о B | Ticket 05 |
| M3 | `harness/bin/silent-check:215` | `--diff-filter=ACR` → `A`. Переименование файла в имя с именем Epic-а проходит Silent check | `git mv notes.md HANDOFF.md` (и в `<epic>/03.md`), `--cached` → exit 1 | Ticket 06 |
| M4 | `harness/bin/silent-check:195` | порог `1 << 20` → `1 << 8`. Ни один test не держит untracked-файл больше нескольких сотен байт | untracked-файл 2 KB со следом workflow внутри → exit 1 | Ticket 06 |
| M5 | `harness/hooks/gate-failures.mjs:391` | убрано `same(user)`. Имя компьютера, равное login-у, проходит и попадает в записи, которые могут стать публичными | `checkComputerName("jdoe", { user: "jdoe" })` не `null` | Ticket 07 |
| M6 | `harness/hooks/gate-failures.mjs:261` | `>= 3` → `> 3`. Login из трёх букв («bob») остаётся в тексте ошибки | `scrub("x bob y", { user: "bob" })` → `x <user> y` | Ticket 07 |
| M7 | `harness/bin/worktree-lock:245` | убрано условие TTL `now - e.seen <= TTL_MS`. Упавшая Session «держит» дерево всегда | запись с `seen` 2 h назад → claim другой Session молчит | Ticket 05 |

H2: по чтению достижима на практике. `gate.mjs` не отказывает репозиторию без HEAD: `settle` (`:274`) пишет `head`
`null`, без origin scope становится «все пакеты» (`:1025`), план запускается, и `fingerprint` отвечает `""` на `:547`.
Так выглядит новый проект сразу после `git init`, до первого commit-а: Stop hook запускает gate fast после хода
агента. Прогоном это не проверено, поэтому Ticket 02 сначала проверяет, что без mutant-а gate на таком
репозитории отвечает red.

M3: отчёт прогона предлагал убивающий test с именем `<epic>-03.md`. По чтению такое имя в diff-е следом не
считается: голое имя Epic-а в diff-е не ищется (`harness/lib/workflow-traces.cjs:88`, `diff: false`), а `<epic>/<NN>`
(`:87`) требует `/`. Test с этим именем остался бы зелёным и с mutant-ом. Сама находка верна: Ticket 06 берёт имена,
которые в diff-е — след (`HANDOFF.md`, `<epic>/03.md`).

M1: wave-gate запускает каждый run как `GATE_SCOPE=all gate full`. С mutant-ом набор PR, который меняет только
документы, получает «nothing ran» вместо прогона корневых скриптов.

## Выжившие — LOW (только таблица)

Правило владельца: находки LOW Ticket-ами не становятся.

| Адрес | Что выживший mutant меняет (по отчёту прогона) |
|---|---|
| `harness/hooks/gate-failures.mjs:251` | флаг `gi` → `g`: путь `c:\users\…` в нижнем регистре всё равно маскирует `harness/lib/privacy.cjs`, только короче, не как `<user>` |

## Эквивалентные

Эквивалентных mutant-ов прогон не нашёл.

## Отброшенные

Нет: все 13 находок HIGH и MED по чтению на `a0102fac3` подтвердились. Исправлен только пример убивающего test-а
для M3 (см. выше, под таблицей MED).

## Дубликаты

Открытые Ticket-ы (`Status: open`, `claimed`, `blocked`, `in-progress` в `.scratch/*/issues/`) на `a0102fac3` искали по
путям выживших mutant-ов и их test-файлов. Включены все Ticket-ы Epic-ов mutation-2026-12-13 … -r7.

| Находка | Вердикт | Где |
|---|---|---|
| H1 … H6, M1 … M7 | new | открытых Ticket-ов, которые меняют эти строки или дописывают эти test-ы, нет. Те же файлы называют: `worfy-neutral/08` (blocked; убирает разбор старых русских слов из `harness/bin/wave-gate` и их test-ы из `harness/bin/tests/wave-gate.test.sh`, `:134`–`:148`, а Ticket 01 дописывает другой раздел, `:119`), `worfy-dev-speed/09` (blocked; quarantine flaky-файлов, называет `harness/bin/wave-gate` и `guard-areas.test.sh`), `mutation-2026-12-13-r4/17` (берёт `harness/bin/tests/silent-mode.test.sh` образцом окружения и его не меняет), приёмки `worfy-harness-guarantees/13` и `worfy-code-stories/17` (ссылаются на эти test-ы как на evidence) |

## Волны

| Ticket | Файлы (Где в коде) | Migration | Волна |
|---|---|---|---|
| 01 | `harness/bin/wave-gate`, `harness/bin/tests/wave-gate.test.sh`, `harness/bin/tests/wave-gate-world.sh` | no | 1 |
| 02 | `harness/hooks/gate.mjs`, `harness/hooks/tests/gate-verdict.test.sh`, `harness/hooks/tests/gate-verdict-world.sh` | no | 1 |
| 03 | `harness/hooks/gate-resolve.mjs`, `harness/hooks/gate.mjs`, `harness/hooks/tests/gate-scope.test.sh` | no | 2 |
| 04 | `harness/lib/protected-areas.cjs`, `harness/hooks/tests/guard-areas.test.sh` | no | 1 |
| 05 | `harness/bin/worktree-lock`, `harness/bin/tests/worktree-lock-prune.test.sh` | no | 1 |
| 06 | `harness/bin/silent-check`, `harness/lib/workflow-traces.cjs`, `harness/bin/tests/silent-mode.test.sh` | no | 1 |
| 07 | `harness/hooks/gate-failures.mjs`, `test/unit/gate-failures-format.test.ts` | no | 1 |

Ticket 03 называет `harness/hooks/gate.mjs` (там cache читает fingerprint из плана, `:1125`), как и Ticket 02, поэтому
идёт во второй Волне. Ticket 03 этот файл только читает, Ticket 06 так же только читает
`harness/lib/workflow-traces.cjs`. Других общих файлов (ни кода, ни test-ов) у Ticket-ов нет.
`harness/bin/tests/wave-gate-world.sh` и `harness/hooks/tests/gate-verdict-world.sh` — общие файлы окружения
test-ов своего скрипта: Ticket 01 дописывает в первый новый режим stub gate, Ticket 02 во второй — новый репозиторий
без commit-ов. Существующие режимы и репозитории не меняются. `Blocked by` нет ни у одного Ticket-а, миграций в
проекте нет.

## Заметки прогона

- Красная база: только `harness/bin/tests/profile.test.sh`, две строки блока живого registry (они читают настоящий
  registry машины; Ticket `mutation-2026-12-13-r4/14` переносит этот блок на registry-fixture). Mutant-ы на этом
  файле судились только по новым FAIL. Остальные наборы test-ов и 11 файлов vitest (277 test-ов) на базе зелёные; ни
  один набор не шёл дольше 5 минут.
- Один mutant `harness/hooks/stop.mjs` (S5) по ошибке оставался поставленным во время прогонов `profile-set` и
  `silent-check`. Результаты «убит» от него не зависят. Выжившие `silent-check` перепроверены на чистом
  `stop.mjs`: по-прежнему выжили.
- Прогон занял 82 минуты.
