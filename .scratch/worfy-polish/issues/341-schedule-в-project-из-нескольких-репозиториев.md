# 341 — Schedule в Project-е из нескольких репозиториев: Accept молчит, а запустить его нельзя

Type: task
Status: open
Blocked by: —
Source: владелец, 2026-12-23: «почему ничего не происходит на accept?»; причина найдена чтением кода на 5037a4f52

Кто: агент. Глубина review — `medium`.

## Что происходит

Папка Project-а — общая папка нескольких репозиториев, сама она не git repository. Assistant предложил Schedule для такого Project-а.
Человек жмёт Accept, и ничего не происходит:

1. Accept неактивен (`noGit`, `src/renderer/schedules/schedule-form.ts`), но выглядит как активный: у `.w-asst-button` нет вида для
   `aria-disabled` (`src/renderer/assistant/assistant.css`). Нажатие молчит (`accept` в `ScheduleProposalCard.tsx`).
2. Причина стоит под полем Project, далеко от кнопки, и кнопка на неё не указывает.
3. Assistant предлагает Schedule, который нельзя принять: перед предложением этого никто не проверяет.
4. Запустить Schedule в Project-е из нескольких репозиториев нельзя вовсе: каждый run идёт в worktree одного репозитория.

## Что делаем

- Неактивная кнопка карточек Assistant-а выглядит неактивной. Нажатие на неё говорит причину рядом с кнопкой: git, пустое поле, дата.
  То же в редакторе Schedule.
- В Project-е из нескольких репозиториев у Schedule есть поле **Repository**: worktree run-а создаётся в нём. Один репозиторий — поля
  нет, поведение прежнее. Смена репозитория требует нового Accept, как смена Project-а.
- Предложение Assistant-а для такого Project-а называет репозиторий; без него или без git tool отвечает отказом с причиной.
- Политика разрешений run-а (`src/main/schedules/approval.ts`) берёт корнем worktree выбранного репозитория, соседние репозитории в него
  не входят.

## Готово, когда

- [ ] Test-ы: вид и ответ неактивного Accept в карточке и в редакторе.
- [ ] Contract test-ы: Project из двух репозиториев, run в worktree выбранного; репозиторий удалён — run отказан с причиной; старая запись Schedule без поля читается как раньше.
- [ ] Предложение без репозитория отказано, Assistant получает причину.
- [ ] `docs/features/schedules.md` обновлена. Mutant-ы красные.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/renderer/assistant/ScheduleProposalCard.tsx`, `src/renderer/assistant/assistant.css`
- `src/renderer/schedules/ScheduleEditor.tsx`, `src/renderer/schedules/schedule-form.ts`
- `src/shared/schedules/schedule.ts`, `src/main/schedules/run.ts`, `src/main/schedules/approval.ts`
- `src/main/assistant/proposals/book.ts`, `src/main/mcp/app-server.ts`
