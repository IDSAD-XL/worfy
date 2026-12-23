# 342 — Scheduled run в Project-е из нескольких репозиториев: worktree в каждом

Type: task
Status: done 2026-12-23T18:05Z
PR: #3335
Branch: worfy-polish/342
Blocked by: —
Source: владелец, 2026-12-23: «нужно что бы была возможность добавлять schedules по проекту с несколькими репозиториями»

Кто: агент. Глубина review — `high`: unattended run, разрешения, удаление worktree-ов.

## Что происходит

Папка Project-а — общая папка нескольких репозиториев, сама она не git repository. Run делает один worktree в корне Project-а
(`gitWorktrees`, `src/main/schedules/run.ts`), поэтому Schedule такому Project-у недоступен (ADR-0118, пункт 7).

## Что делаем

Run работает над всем Project-ом, а не над одним выбранным репозиторием. Здесь main; принять такой Schedule позволит ticket 343.

- **Папка run-а** — `<Project>/.claude/worktrees/schedule-<slug>-<YYYYMMDD-HHmm>/`, обычная папка. В ней по worktree на каждый репозиторий
  под тем же относительным путём, что в Project-е. Session стартует в папке run-а, соседние репозитории лежат рядом, как у человека.
- **Репозитории** — `_resolved.repos` Profile-а в момент старта, тем же чтением, что уже есть в app. Список пуст или не прочитан — run-а
  нет, причина названа.
- **Ветка** — одно имя `schedule/<slug>/<YYYY-MM-DD-HHmm>` во всех. Суффикс `-2`, `-3` берётся, если имя занято хотя бы в одном. База,
  `git fetch` и `offline` — свои у каждого.
- **Всё или ничего.** Не удался worktree одного репозитория — run не стартует, уже сделанные убраны с ветками, строка истории — Error с
  именем репозитория.
- **Запись run-а** хранит список: репозиторий, worktree, ветка, база, offline, PR. Старые записи читаются как прежде.
- **Политика разрешений** — корни: все worktree-ы run-а, его временная папка и scratchpad. Каждый worktree проверен по списку git своего
  репозитория. Сама папка run-а, рабочие копии и остальные файлы Project-а корнями не становятся. Hook на push судит по репозиторию, из
  которого push идёт.
- **После run-а** чистые worktree-ы уходят с ветками, остальные остаются; папка run-а уходит, когда пуста. Ветка с коммитами не удаляется.
  Remove worktree убирает все оставшиеся; отказ по одному не прячет остальные.
- **Перезапуск worfy** продолжает run, только если на месте все его worktree-ы.
- Project с одним репозиторием работает как раньше.
- Amendment-ы: ADR-0118 (пункт 7), ADR-0005 (worktree-ы и ветки в нескольких репозиториях), ADR-0098 (несколько корней).

Проверить по документации и test-ом: в папке run-а нет `.git`, а Codex и Claude Code ищут по нему корень проекта. Инструкции Project-а
(`CLAUDE.md`, `AGENTS.md`) должны доходить до Session обоих Vendor-ов, и Codex не должен отказать в запуске вне репозитория.

## Готово, когда

- [x] Contract test-ы на настоящем git, Project из двух репозиториев: worktree и ветка в каждом; занятое имя; один без сети; один без git — run-а нет, ничего не осталось.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/schedule-several-repositories.test.ts --repeats 9` exit 0 · mac - · d810e4a4bdc3276a07343dbe9f78450d511847b7
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/schedule-several-repositories.test.ts --repeats 9` exit 0 · mac - · 5a0b05f52477544c4a02b036eb72cd37d0a22ab5
- [x] Contract test-ы после run-а: оба чистые; один с правкой; один с коммитом; Remove worktree.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/schedule-several-repositories.test.ts --repeats 9` exit 0 · mac - · d810e4a4bdc3276a07343dbe9f78450d511847b7
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/schedule-several-repositories.test.ts --repeats 9` exit 0 · mac - · 5a0b05f52477544c4a02b036eb72cd37d0a22ab5
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/schedule-worktree.test.ts --repeats 9` exit 0 · mac - · 8b650df5821e99d871ef806ff6f136e57f47dacf
- [x] Test-ы политики: запись в любой worktree run-а разрешена; в папку run-а, в рабочую копию и в чужой worktree — нет; push из каждого доходит до владельца.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/schedule-several-approval.test.ts --repeats 9` exit 0 · mac - · d810e4a4bdc3276a07343dbe9f78450d511847b7
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/schedule-several-approval.test.ts --repeats 9` exit 0 · mac - · 5a0b05f52477544c4a02b036eb72cd37d0a22ab5
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/schedule-several-approval.test.ts --repeats 9` exit 0 · mac - · 8b650df5821e99d871ef806ff6f136e57f47dacf
- [x] Перезапуск посреди run-а продолжает его; без одного worktree — Interrupted.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/schedule-several-repositories.test.ts --repeats 9` exit 0 · mac - · d810e4a4bdc3276a07343dbe9f78450d511847b7
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/schedule-several-repositories.test.ts --repeats 9` exit 0 · mac - · 5a0b05f52477544c4a02b036eb72cd37d0a22ab5
- [x] Старая запись run-а читается; test-ы Project-а с одним репозиторием не изменены.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/schedule-several-repositories.test.ts --repeats 9` exit 0 · mac - · d810e4a4bdc3276a07343dbe9f78450d511847b7
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/schedule-several-lines.test.ts --repeats 9` exit 0 · mac - · d810e4a4bdc3276a07343dbe9f78450d511847b7
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/schedule-several-repositories.test.ts --repeats 9` exit 0 · mac - · 5a0b05f52477544c4a02b036eb72cd37d0a22ab5
- [x] Amendment-ы написаны. Mutant-ы красные.
  - evidence: commit pass · worfy-polish/342: a scheduled run works over every repository of its Project · - - · d810e4a4bdc3276a07343dbe9f78450d511847b7
  - evidence: commit pass · worfy-polish/342: review round 1 - paths by where they lead, a push after a failed cd, the lows · - - · 5a0b05f52477544c4a02b036eb72cd37d0a22ab5
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3333 · - - · 478805a19cfd0e580fc8523c4e0890a8a60c94ba

## Где в коде

- `src/main/schedules/run.ts`, `src/main/schedules/approval.ts`, `src/main/schedules/app.ts`
- `src/shared/schedules/schedule.ts`
- `src/main/vendors/claude/push-guard.ts`, `src/main/workflow/profile.ts` (чтение репозиториев)
- `docs/adr/0118-schedules.md`, `docs/adr/0005-worfy-own-state-inventory.md`, `docs/adr/0098-approval-policy.md`

## Итог

Scheduled run в Project-е из нескольких репозиториев получает папку run-а и в ней по worktree на каждый репозиторий. Имя ветки
одно, база, `git fetch` и offline — свои у каждого. Код — новый `src/main/schedules/repositories.ts`; `run.ts` выбирает путь: папка
Project-а — git repository, значит всё как раньше, иначе репозитории из Profile-а.

**Решения.**

- **Ветку run занимает атомарно**: `git update-ref` с пустым старым значением не проходит, если ветка уже есть. Поэтому откат
  удаляет только то, что сделал этот run, а если ветку кто-то создал в тот же миг, run берёт следующее имя.
- **Репозиторий записан местом в Project-е** (`apps/web`), а не полным путём. Место проверяется заново при старте, при открытии
  политики и при уборке: без ссылок по дороге, со своим `.git`. Вложенные и названные дважды репозитории — отказ до первой правки.
- **`base` самой строки пуст.** Прежняя сборка worfy читает папку и ветку, но такой run не продолжит, а её Remove worktree отклонит
  git: папка Project-а не репозиторий. Если прежняя сборка перепишет строку, список репозиториев в ней пропадёт, и оставшиеся
  worktree-ы придётся убрать руками.
- **Profile не называет репозиториев** — «Project not found» и пауза, как у папки без git. Profile не прочитался (в том числе
  нет скрипта `profile`) или репозиторий отклонён — Error с причиной; паузу даёт только третья неудача подряд.
- **Пути сравниваются по тому, куда они ведут** (`src/main/schedules/same-folder.ts`): `.claude` может быть ссылкой, а имя папки —
  записано двумя видами Unicode. Ветка не удаляется, пока на месте папка её worktree.
- **`git push` после `cd api` отдельной строкой** доходит до владельца: политика судит его и из папки run-а,
  где репозитория нет. Из другой папки без `.git` push без имени ветки отклоняется: там может быть bare-репозиторий или clone.
- **Файлы рядом с worktree-ами** держат папку run-а. Remove worktree убирает и их, но не git repository, который появился в папке.
- **PR** ставится на репозиторий, в котором открыт: по ветке и `origin`, потому что имя ветки у всех общее. Строка показывает первый.

**Инструкции Project-а.** По документации Claude Code читает `CLAUDE.md` всех папок выше своей, git ему не нужен. Codex ищет
корень проекта по `.git` и без него читает только свою папку. Поэтому run на Codex получает копию `AGENTS.override.md` и `AGENTS.md`
Project-а, а без `AGENTS.md` — копию `CLAUDE.md` под этим именем. Проверка git repository у Codex — флаг команды `codex exec`; worfy
запускает `codex app-server`, а в `thread/start` протокола 0.166.0 такого поля нет.

Проверено Orchestrator-ом 2026-12-23 на настоящих программах: `codex app-server` принимает папку без git, называет её `AGENTS.md`
в `instructionSources` и не пишет в `config.toml` запись о доверии; Claude Code, запущенный в папке run-а, читает `CLAUDE.md` папки
Project-а над ней.

Кроме файлов из «Где в коде» изменены `src/main/agent/auto-approve/run-approval.ts` и `policy.ts`: чтение git и правила о ветках были
рассчитаны на один репозиторий, и push из `apps/web` судился бы по основной ветке другого. В `store.ts` PR каждого репозитория
не теряется, когда run переписывает строку. В `src/main/agent/session/quiet-signs.ts` gate в любом worktree run-а — признак жизни. `src/main/workflow/profile.ts` менять не пришлось: берётся `readResolvedProfile`.

Accept для такого Project-а по-прежнему закрыт, это ticket 343.

**После review (раунд 1).** Закрыты все 15 замечаний, 4 med и 11 low. Правка 15 касается и Project-а с одним репозиторием:
worktree, в reflog которого есть commit вне веток и tag-ов, больше не считается чистым. Раунд 2 закрыл ещё пять мелких: reflog читается командой, на
которую не влияют настройки git; ветка, на которой git называет worktree в другом месте, не удаляется. Остаётся как есть:

- Remove worktree такого worktree спрашивает как обычно и commit из reflog не защищает; отказ даёт только HEAD вне веток.
- С `.claude` в виде ссылки run стартует и убирается, но запись по пути через ссылку политика отклоняет, как и раньше.
- Папка Project-а внутри чужого репозитория: `git push` после `cd api` отдельной строкой там отклоняется, через `&&` — доходит.
- То же с двумя `cd` подряд: `cd api; git push; cd ../apps/web; git push` отклоняется, по одной команде — доходит.
- Удаление, которое сорвалось на середине (папка только для чтения): git забыл worktree, папка и ветка остались. Повторный
  Remove worktree ветку тоже не тронет, пока папка на месте: папку и ветку убирают руками.

Test-ы: `test/contract/schedule-several-repositories.test.ts`, `test/unit/schedule-several-approval.test.ts`,
`test/unit/schedule-several-lines.test.ts`; по 10 повторов, exit 0. 103 mutant-а за три раунда, все красные. Прежние test-ы Project-а с
одним репозиторием не менялись, новые добавлены в `test/contract/schedule-worktree.test.ts`. gate fast не запускался: полный run
делает CI. Windows здесь не проверялась.
