# 343 — Schedule для Project-а из нескольких репозиториев: Accept, карточка Assistant-а, история

Type: task
Status: claimed 2026-12-23T20:05Z
Branch: worfy-polish/343
Blocked by: 341, 342
Source: владелец, 2026-12-23: «нужно что бы была возможность добавлять schedules по проекту с несколькими репозиториями»

Кто: агент. Глубина review — `medium`.

## Что происходит

После ticket-а 342 run умеет работать в нескольких репозиториях, но принять такой Schedule нельзя: Accept требует git в папке Project-а
(`noGit`, `src/renderer/schedules/schedule-form.ts:163`).

## Что делаем

- Schedule принимается, если папка Project-а — git repository или его Profile называет репозитории и каждый из них — git repository. Иначе
  причина называет репозиторий, которого не хватает.
- Редактор и карточка Assistant-а показывают, где пойдёт run: `Runs in: <репозиторий>, <репозиторий>`. Выбора репозиториев нет: run
  получает все.
- Tool Assistant-а предлагает Schedule и для такого Project-а.
- История показывает worktree-ы и PR по репозиториям; Remove worktree перечисляет в диалоге всё, что уйдёт. PR каждой ветки находит PR
  inbox своего репозитория.
- Schedule с одним репозиторием выглядит как раньше.

## Готово, когда

- [ ] Test-ы: Project из двух репозиториев принимается в редакторе и в карточке; без git в одном из них — нет, причина называет его.
- [ ] Test: предложение Assistant-а для такого Project-а доходит до карточки.
- [ ] Test-ы истории: два оставшихся worktree-а, два PR, диалог Remove worktree.
- [ ] `docs/features/schedules.md`, `docs/features/projects.md` и Guide обновлены. Mutant-ы красные.
- [ ] CI PR-а зелёный.
- [ ] (вручную) Владелец принимает Schedule для Project-а из нескольких репозиториев, Run now проходит до конца.

## Где в коде

- `src/renderer/schedules/schedule-form.ts`, `src/renderer/schedules/ScheduleEditor.tsx`, `src/renderer/schedules/ScheduleHistory.tsx`
- `src/renderer/assistant/ScheduleProposalCard.tsx`
- `src/main/assistant/proposals/book.ts`, `src/main/mcp/app-server.ts`
- `src/main/schedules/run.ts` (`notePullRequests`)
