# 341 — Неактивный Accept у Schedule выглядит активным и молчит

Type: task
Status: claimed 2026-12-23T16:20Z
Branch: worfy-polish/341
Blocked by: —
Source: владелец, 2026-12-23: «почему ничего не происходит на accept?»; причина найдена чтением кода на 5037a4f52

Кто: агент. Глубина review — `low`.

## Что происходит

Assistant предложил Schedule, который нельзя принять. Человек жмёт Accept, и ничего не происходит:

1. Accept неактивен (`complete`, `src/renderer/schedules/schedule-form.ts:183`), но выглядит как активный: у `.w-asst-button` нет вида
   для `aria-disabled` (`src/renderer/assistant/assistant.css`). Нажатие молчит (`accept` в `ScheduleProposalCard.tsx`).
2. Причина стоит под полем Project, далеко от кнопки, и кнопка на неё не указывает.
3. Assistant может предложить Schedule для Project-а, где его нельзя принять: перед предложением этого никто не проверяет.

## Что делаем

- Неактивная кнопка карточек Assistant-а выглядит неактивной.
- Причина стоит рядом с Accept и связана с ним через `aria-describedby`: нет git, пустое поле, дата в прошлом. То же в редакторе Schedule.
- Предложение для Project-а, где Schedule принять нельзя, tool отклоняет и называет причину, чтобы Assistant сказал её человеку. Проверка
  одна на карточку, редактор и tool: ticket 343 меняет её в одном месте.

## Готово, когда

- [ ] Test-ы: неактивный Accept в карточке и в редакторе называет причину рядом с кнопкой, по каждой причине.
- [ ] Test: предложение для Project-а без git отклонено, Assistant получает причину.
- [ ] `docs/features/schedules.md` обновлена. Mutant-ы красные.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/renderer/assistant/ScheduleProposalCard.tsx`, `src/renderer/assistant/assistant.css`
- `src/renderer/schedules/ScheduleEditor.tsx`, `src/renderer/schedules/schedule-form.ts`
- `src/main/assistant/proposals/book.ts`, `src/main/mcp/app-server.ts`
