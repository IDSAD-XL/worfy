# 342 — Scheduled run в Project-е из нескольких репозиториев: worktree в каждом

Type: task
Status: open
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

- [ ] Contract test-ы на настоящем git, Project из двух репозиториев: worktree и ветка в каждом; занятое имя; один без сети; один без git — run-а нет, ничего не осталось.
- [ ] Contract test-ы после run-а: оба чистые; один с правкой; один с коммитом; Remove worktree.
- [ ] Test-ы политики: запись в любой worktree run-а разрешена; в папку run-а, в рабочую копию и в чужой worktree — нет; push из каждого доходит до владельца.
- [ ] Перезапуск посреди run-а продолжает его; без одного worktree — Interrupted.
- [ ] Старая запись run-а читается; test-ы Project-а с одним репозиторием не изменены.
- [ ] Amendment-ы написаны. Mutant-ы красные.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/schedules/run.ts`, `src/main/schedules/approval.ts`, `src/main/schedules/app.ts`
- `src/shared/schedules/schedule.ts`
- `src/main/vendors/claude/push-guard.ts`, `src/main/workflow/profile.ts` (чтение репозиториев)
- `docs/adr/0118-schedules.md`, `docs/adr/0005-worfy-own-state-inventory.md`, `docs/adr/0098-approval-policy.md`
