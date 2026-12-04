# 05: In work — строки по работе, детали, Subagent и Session, пустой раздел

Type: task
Status: claimed 2026-12-04T21:35Z
Branch: worfy-project-panel/05
Blocked by: 02, 03
Source: [spec.md](../spec.md), «Ticket-ы», 05; «Решение», 3; «Решено советником» («In work», «Детали»); решения
владельца Q27, Q37, Q50; «Решения по test-ам», Seam 3; истории 8, 33, 34, 35, 36; «Волны», Wave 2

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Rail Session view и Canvas показывают исполнителей — Session-ы и Subagent-ы, а не работу: название Ticket-а и где он
  сейчас.
- Stage Ticket-а — Pipeline (`src/shared/workflow/pipeline.ts`, `src/renderer/pipeline/usePipeline.ts`). Номера Wave у
  взятых и сделанных Ticket-ов нет (`src/shared/workflow/waves.ts:244-265`), поэтому в строке Epic-а его нет (Q50).
- Подсказка «Plan your first epic» сейчас есть только на Canvas (`src/renderer/canvas/overlays/FirstEpic.tsx`).

## Что строить

1. Раздел In work вкладки Work. Строка Ticket-а: Stage не Queued и не Done, Ticket не blocked и не ждёт владельца;
   название Ticket-а и полоса шагов Working → PR → Landing (Stage → шаг — Ticket 02).
2. Строки сгруппированы по Epic-ам; над ними — «worfy-memory · 5 of 7 done» и chip Autopilot, если Epic ведёт Run.
3. Session без Ticket-а — только пока идёт её ход, под «Without a Ticket».
4. Не больше пяти строк, новейшие первыми, остальные — «N more in Pipeline» (ведёт в вид Pipeline).
5. Пустой раздел у Project-а без Epic-ов — «Plan your first epic →».
6. Детали строки на месте разделов, назад — «← Work»: шаг, PR, кто работает, состояние и время, Open Ticket. Ticket из
   Wave — «Open in the Orchestrator»: вкладка Session с отмеченной строкой его Subagent-а (Q37). Работа в своей Session —
   «Open Session».

## Где в коде

- `src/renderer/project-panel/` — раздел In work (новый файл; `InWork.tsx` — имя-предложение)
- `src/renderer/pipeline/usePipeline.ts`, `src/shared/workflow/pipeline.ts`, `src/shared/workflow/waves.ts`
- `src/renderer/session/rail/SubagentsRail.tsx` — отмеченная строка Subagent-а
- `src/renderer/canvas/overlays/FirstEpic.tsx` — подсказка первого Epic-а
- `test/unit/project-panel-in-work.test.tsx` (новый)

## Готово, когда

- [ ] Component test: строки по Ticket-ам с шагом Working, PR или Landing; Queued, Done, blocked и ждущие владельца
      строк не дают.
- [ ] Component test: заголовок Epic-а «N of M done» и chip Autopilot у Epic-а, который ведёт Run; номера Wave нет.
- [ ] Component test: шестая строка уходит в «N more in Pipeline»; Session без Ticket-а видна только во время хода.
- [ ] Component test: «Open in the Orchestrator» открывает вкладку Session с отмеченной строкой Subagent-а; «Open Session»
      открывает Session; «← Work» возвращает.
- [ ] Component test: Project без Epic-ов — «Plan your first epic →».
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
