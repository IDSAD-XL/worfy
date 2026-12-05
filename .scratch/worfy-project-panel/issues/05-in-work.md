# 05: In work — строки по работе, детали, Subagent и Session, пустой раздел

Type: task
Status: done 2026-12-05T00:56Z
PR: #2631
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-panel-in-work.test.tsx` exit 0 · mac - · c004bb95732e936c5aeb08a3fae692d09442b2ad
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-panel-in-work.test.tsx` exit 0 · mac - · 8d4bca01dfced719dc7a918257468ffbdd96712f
  - evidence: review pass · PR #2631 · - - · 6c921f630d7df27fb7bd7525a727a21f1c82cfbb
- [ ] Component test: заголовок Epic-а «N of M done» и chip Autopilot у Epic-а, который ведёт Run; номера Wave нет.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-panel-in-work.test.tsx` exit 0 · mac - · c004bb95732e936c5aeb08a3fae692d09442b2ad
  - evidence: review pass · PR #2631 · - - · 6c921f630d7df27fb7bd7525a727a21f1c82cfbb
- [ ] Component test: шестая строка уходит в «N more in Pipeline»; Session без Ticket-а видна только во время хода.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-panel-in-work.test.tsx test/unit/project-panel-in-work-sources.test.tsx` exit 0 · mac - · c004bb95732e936c5aeb08a3fae692d09442b2ad
  - evidence: review pass · PR #2631 · - - · 6c921f630d7df27fb7bd7525a727a21f1c82cfbb
- [ ] Component test: «Open in the Orchestrator» открывает вкладку Session с отмеченной строкой Subagent-а; «Open Session»
      открывает Session; «← Work» возвращает.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-panel-in-work.test.tsx` exit 0 · mac - · c004bb95732e936c5aeb08a3fae692d09442b2ad
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-panel-in-work.test.tsx test/unit/project-panel-in-work-sources.test.tsx test/unit/project-panel.test.tsx` exit 0 · mac - · 8d4bca01dfced719dc7a918257468ffbdd96712f
  - evidence: review pass · PR #2631 · - - · 6c921f630d7df27fb7bd7525a727a21f1c82cfbb
- [ ] Component test: Project без Epic-ов — «Plan your first epic →».
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-panel-in-work.test.tsx` exit 0 · mac - · c004bb95732e936c5aeb08a3fae692d09442b2ad
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-panel-in-work.test.tsx` exit 0 · mac - · 8d4bca01dfced719dc7a918257468ffbdd96712f
  - evidence: review pass · PR #2631 · - - · 6c921f630d7df27fb7bd7525a727a21f1c82cfbb
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47436112444/job/145412614581 · ci - · 6c921f630d7df27fb7bd7525a727a21f1c82cfbb

## Итог

Test-ы написаны после кода, не до него: красными их видели только на mutant-ах ниже. Локально `pnpm lint` и
`pnpm typecheck` — exit 0; test-ы 14 файлов затронутых модулей — exit 0 (452 test-а). Весь `pnpm test` и gate fast не
запускались — по брифу их гоняет CI; пункт 6 ждёт `ci-ok` на head PR.

- **Что показывает** — `src/renderer/project-panel/in-work.ts`, чистые функции. Строка — Ticket на Stage с шагом
  (`stepOf` Ticket-а 02), не blocked и не ждущий владельца (`isInWork`, `in-work.ts:95`, правило `whoWaits`). Строки —
  новейшие первыми (`inWorkRows`, `in-work.ts:120`), первые пять (`IN_WORK_ROWS`) по Epic-ам с «N of M done» и Autopilot,
  остальные — «N more in Pipeline» (`inWorkOf`, `in-work.ts:150`). Session без Ticket-а — только `busy`. Project без
  Epic-ов — «Plan your first epic →».
- **Откуда факты** — `in-work-sources.ts`, `useInWorkInput` (`in-work-sources.ts:53`): workflow model, Pipeline, Epic,
  который ведёт Run (`autopilot.state` и `autopilot.changed`, `autopilotEpicAtWork`), Subagent-ы Session Orchestrator-а,
  привязанные к Ticket-у (`resolveAgentBindings` над сигналами транскриптов), живые Session-ы Project-а, кроме самого
  Orchestrator-а (по любому его id), с их Ticket-ом и тем, идёт ли ход (`busy` registry).
- **Раздел и детали** — `InWork.tsx`: `InWorkList` (`InWork.tsx:103`) и детали `InWorkDetail` (`InWork.tsx:58`) — шаг, PR,
  кто работает, Stage и сколько на ней, Open Ticket. Детали живые (`LiveDetail`): Ticket, ушедший из In work, говорит об
  этом. Куда ведут — `in-work-actions.ts`: Open Ticket — карточка на Canvas, как на доске Pipeline; «Open Session» —
  Session, как двойной щелчок по её Node; «Open in the Orchestrator» — вкладка Session и отметка строки Subagent-а.
- **Отметка Subagent-а** — `src/renderer/session/rail/marked-subagent.ts` (store) и `SubagentsRail.tsx`: строка с
  `data-marked`, `aria-current`, цветом выделения, прокручивается в вид; отметка в группе «Done (N)» открывает группу
  (`SubagentsRail.tsx:158-163`), закрыть её можно.
- **Панель** — `work-sections.ts`: In work — первый раздел вкладки Work; разделы получают Node и Session
  Orchestrator-а. `ProjectPanel.tsx` передаёт их.
- Feature page `docs/features/sessions.md` (английская): абзац «Project panel» о разделе In work и строка таблицы файлов.
  Перевод в `docs/features/ru/` не правился (ADR-0088).

Mutant-ы, все красные, потом возвращены: ждущий владельца Ticket даёт строку (`in-work.ts`, 2 test-а); старые первыми
(`in-work.ts`, 4); Session без Ticket-а и без хода видна (`in-work.ts`, 2); «Open in the Orchestrator» ничего не отмечает
(`in-work-actions.ts`, 1); Autopilot у каждого Epic-а, пока идёт Run (`in-work.ts`, 2); строка Subagent-а без отметки
(`SubagentsRail.tsx`, 1); отметка не открывает «Done (N)» (`SubagentsRail.tsx`, 1); сохранённый id Orchestrator-а
считается чужой Session (`in-work-sources.ts`, 1); Subagent без привязки попадает в работники (`in-work-sources.ts`, 1).

Решено по ходу, где Ticket и spec молчат:

- «Новейшие первыми» — по времени строки `Status:` (когда Ticket взят), без него — по входу на Stage; без времени —
  последними, в порядке Pipeline.
- Предел в пять строк — только для строк Ticket-ов: Session-ов «Without a Ticket» нет в Pipeline, и «N more in Pipeline»
  считает только Ticket-ы.
- «Ждёт владельца» — только `owner` по `whoWaits`; Ticket, который ждёт team или Machine, остаётся в In work (Needs you
  берёт только owner).
- Кто работает: живая Session, привязанная к Ticket-у, — это работа в своей Session («Open Session»); иначе — Subagent
  Session Orchestrator-а, привязанный к Ticket-у, работающий первым («Open in the Orchestrator»). Без такого Subagent-а
  «Open in the Orchestrator» открывает вкладку Session без отметки, в деталях — «No agent seen on it».
- Строка Session без Ticket-а открывает саму Session, без деталей.
- «Plan your first epic →» в панели открывает Orchestrator (`openOrchestrator`: запускает его, если он остановлен) и ничего
  ему не шлёт, как надпись на Canvas. Сам `FirstEpic.tsx` не правился: слова — константа `FIRST_EPIC_LABEL` в `in-work.ts`
  (из `.tsx` с компонентом константу экспортировать нельзя — правило lint fast refresh).
- У Project-а с Epic-ами, где ничего не идёт, раздел не рисуется (`work-sections.ts`: раздел без содержимого не рисует
  ничего).
- Шаги строки — `span` с ролями list и listitem, не `ol`: внутри кнопки строки допустимо только phrasing content. Имя
  кнопки для screen reader-а — «<название>, step <шаг>».
- Вне `## Где в коде`: новые файлы `in-work.ts`, `in-work-sources.ts`, `in-work-actions.ts` в `project-panel/` (папка
  названа), `src/renderer/session/rail/marked-subagent.ts` (store отметки; в `.tsx` rail-а его держать нельзя — то же
  правило lint), `ProjectPanel.tsx` и `project-panel.css`, test `test/unit/project-panel-in-work-sources.test.tsx`
  (факты раздела) и `docs/features/sessions.md`. `usePipeline.ts`, `pipeline.ts` и `waves.ts` не правились: их данных
  хватило.

Ревью r1 (REJECTED) исправлено. Test-ы теперь: `project-panel-in-work.test.tsx` — 34, `project-panel-in-work-sources.test.tsx`
— 4, `project-panel.test.tsx` — 37. Test-ы 17 файлов затронутых модулей — exit 0 (542 test-а), `pnpm typecheck` и
`pnpm lint` — exit 0.

- **Чьих Subagent-ов читает In work.** У живого Orchestrator-а два id: для каналов `agent.*` и тот, которым Claude Code
  назвал его файлы (`rail/index.ts`). Session view отдавал панели только первый. Теперь он отдаёт и
  `claudeSessionId` (`SessionView.tsx`, вне `## Где в коде`; без этого раздел и вкладка Session читают дерево
  Subagent-ов не той Session). Test-ы: в `project-panel-in-work-sources.test.tsx` у Orchestrator-а разные id, дерево
  спрашивается по id Claude Code. Component test над настоящим `useInWorkInput` ставит панель с обоими id: строка Ticket-а
  Wave находит своего Subagent-а, и «Open in the Orchestrator» отмечает его строку. В `project-panel.test.tsx` раздел Work
  получает оба id от Session view. Mutant-ы красные: `sessionId={null} claudeSessionId={null}` в `ProjectPanel.tsx`
  (1 test), `sessionId ?? claudeSessionId` в `in-work-sources.ts` (2), Session view без `claudeSessionId` (1).
- **Своя Session важнее Subagent-а.** Test-ы: у Ticket-а и своя Session, и Subagent Wave, рядом посторонний
  Subagent. Работник — `session`, в деталях — «Open Session». Mutant `session !== undefined && input.subagents.length
  === 0` (`in-work.ts:113`) красный (2 test-а).
- Низкие: Ticket без Subagent-а снимает старую отметку (test, mutant «отметку не трогать» красный). Workflow, прочитанный
  с ошибкой, не даёт «Plan your first epic →» (test, mutant без `model.error === null` красный). Отметка открывает
  «Done (N)» один раз на эту отметку: повторный показ вкладки Session не открывает группу, которую закрыли
  (`openedForMark`, `SubagentsRail.tsx:160`; test, mutant без проверки красный). Что строки «Without a Ticket» не
  входят в предел пяти строк — по-прежнему выбор, он назван выше. Что детали живые — без test-а.
