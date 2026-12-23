# 341 — Неактивный Accept у Schedule выглядит активным и молчит

Type: task
Status: done 2026-12-23T17:42Z
PR: #3334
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/schedule-editor.test.tsx test/unit/assistant-schedule-card.test.tsx test/unit/assistant-schedule-tools.test.ts --repeats 9` exit 0 · mac - · e179d051cff07029d5dfa553149e4acdc98c79d9
- [ ] Test: предложение для Project-а без git отклонено, Assistant получает причину.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/schedule-editor.test.tsx test/unit/assistant-schedule-card.test.tsx test/unit/assistant-schedule-tools.test.ts --repeats 9` exit 0 · mac - · e179d051cff07029d5dfa553149e4acdc98c79d9
- [ ] `docs/features/schedules.md` обновлена. Mutant-ы красные.
  - evidence: test-run pass · `python3 mutants.py` 17 mutants, each run of the tests exit 1 · mac - · e179d051cff07029d5dfa553149e4acdc98c79d9
  - evidence: commit pass · worfy-polish/341: an inactive Accept of a Schedule looks inactive and says why · - - · dcd9d95c2
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3329 · - - · 29732502514afa727cc7a442324ee8999b540c86

## Где в коде

- `src/renderer/assistant/ScheduleProposalCard.tsx`, `src/renderer/assistant/assistant.css`
- `src/renderer/schedules/ScheduleEditor.tsx`, `src/renderer/schedules/schedule-form.ts`
- `src/main/assistant/proposals/book.ts`, `src/main/mcp/app-server.ts`

## Итог

Неактивный Accept выглядит неактивным и говорит причину. Проверка одна: `scheduleRefusal` в `src/shared/schedules/acceptance.ts`. Её
зовут редактор, обе карточки Assistant-а и его tool-ы. Чего Schedule требует от Project-а, решает отдельная функция `projectRefusal`
там же: её меняет ticket 343.

- **Причина** стоит строкой прямо над кнопками, `aria-describedby` кнопки называет её. Причина одна за раз: нет git, Project-а нет в
  списке, пустые поля по именам («Fill in Name, Model and Prompt.»), отказ правила, порог не от 1 до 100 %, все даты в прошлом. Строки
  под полями остались.
- **Вид.** Неактивная `.w-asst-button` теряет заливку и hover, как кнопки действий F-SPEC.
- **Дата в прошлом теперь держит Accept.** Раньше такой Schedule принимался и сразу становился Finished. Save она держит только при новом
  правиле: переименовать Finished Schedule можно.
- **Карточка «before → after»** проверяется так же, если Accept даёт согласие или меняет правило; до ответа main о датах Accept ждёт.
- **Tool-ы** `schedule_propose` и `schedule_change_propose` отказывают той же причиной и просят сказать её человеку. Правка, которой новый
  Accept не нужен, отклоняется только за новое правило без дат.

`src/main/assistant/proposals/book.ts` не менялся: отказ приходит раньше, чем предложение попадает в него. Main на
`schedules.create` и `schedules.accept` git и прошедшие даты по-прежнему не проверяет, это не файлы этого ticket-а.

Gate fast не запускался: полный прогон делает CI.
