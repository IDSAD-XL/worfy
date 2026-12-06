# 07: Needs you — Answer, Allow, Review, Accept; ответ на Ticket и «Sent»; toast

Type: task
Status: done 2026-12-05T14:45Z
PR: #2670
Branch: worfy-project-panel/07
Blocked by: 03, 04
Source: [spec.md](../spec.md), «Ticket-ы», 07; «Решение», 3; «Решено советником» («Просьбы» — строки Answer, Allow,
Review, Accept; «Ответ на Ticket»; «Просьба самого Orchestrator-а»; «Toast о вопросе»); «Решения по реализации»
(«Ответы», «Права»); «Решения по test-ам», Seam 3; решения владельца Q30, Q31, Q42, Q44, Q47; истории 12–18, 24, 28,
29, 31, 32, 40; «Риски» («Ответ на Ticket меняет Run», «Рядом идут `worfy-schedules`…»); «Волны», Wave 3

Кто: агент. Глубина ревью — `medium`.

До старта: Ticket брать, когда открытые PR, которые правят Session view (`worfy-schedules` 05, 06, 08, 09, 11, 12 и
правки Session view из `worfy-polish`), влиты — spec, «Риски».

## Что происходит

- Вопрос и запрос разрешения Session видны на её Node-е и в её Session view (`src/renderer/session/QuestionCard.tsx`,
  `src/renderer/session/PermissionCard.tsx`); toast о вопросе — `src/renderer/session/question-toast.ts`.
- Проверки ждут в виде Acceptance, PR — в виде Pull requests.
- Сообщение Orchestrator-у во время Run-а пишется в journal строкой `human-input` (`docs/features/autopilot.md:188-191`).
  Описание journal-а называет такую строку defect-ом (`src/shared/autopilot/journal.ts:321`): для ответа из панели это
  больше не так.
- «Sent» с повтором через 24 часа уже есть у Pass и Fail в Acceptance (`src/main/acceptance/sent-store.ts`).

## Что строить

1. Раздел Needs you вкладки Work — над In work; когда просьб нет, раздела нет. Число просьб — на вкладке Work и на
   полосе узкого окна.
2. Когда просьб больше одной, раскрыта одна, остальные — по строке (Q30).
3. **Answer на вопрос Session**: вопрос, варианты, «Other», по одному вопросу за раз; ответ уходит в эту Session
   существующим каналом ответа на вопрос.
4. **Allow**: команда или действие целиком, Allow, Deny и остальные варианты; ответ — существующим каналом разрешения.
5. **Answer на Ticket группы Waits for you**: `Blocked reason:`, поле ответа, Open Ticket. Ответ уходит обычным
   сообщением Orchestrator-у: первая часть — текст worfy (Ticket, его `Blocked reason:`, просьба записать ответ в Ticket и
   вернуть его в open, а во время Run-а ещё и не начинать его в этой Wave), вторая — слова владельца без изменений.
   Во время Run-а под полем строка «Autopilot runs: your answer waits in its queue and changes the run»; в journal идёт
   `human-input`. После отправки — «Sent» (запись hub-а, Ticket 04), через 24 часа без перемены — «Not recorded yet» с
   Send again.
6. **Review** — одна просьба «N PRs need you», ведёт в вид Pull requests. **Accept** — одна просьба «N checks are
   ready», ведёт в вид Acceptance. Pass и Fail во время Run-а остаются неактивными (решение Q6 Epic-а
   `worfy-acceptance`).
7. Просьба самого Orchestrator-а в панели — одной строкой; щелчок прокручивает разговор к её карточке.
8. Просьба уходит сама, когда на неё ответили в другом месте. Dismiss у Assistant-а её не прячет (Q42).
9. Toast о вопросе не показывается для Project-а, чья панель открыта на Work; уведомления macOS не меняются.
10. Read only на Linked machine: просьбы видны, ответ — отказ с причиной.
11. Описание `human-input` в `src/shared/autopilot/journal.ts` поправить: ответ владельца из панели — не defect.
12. Просьбы проходятся клавиатурой и читаются screen reader-ом.

## Где в коде

- `src/renderer/project-panel/` — раздел Needs you (новый файл; `NeedsYou.tsx` — имя-предложение)
- `src/renderer/session/QuestionCard.tsx`, `src/renderer/session/PermissionCard.tsx`, `src/renderer/session/question-toast.ts`
- `src/main/ipc/sessions.ts`, `src/main/ipc/orchestrator.ts` — существующие каналы ответа и сообщения
- `src/main/acceptance/sent-store.ts` — образец «Sent»
- `src/shared/autopilot/journal.ts` — описание `human-input`
- `docs/features/autopilot.md`
- `src/renderer/projects/read-only.ts` — причина Read only
- `test/unit/project-panel-needs-you.test.tsx` (новый)

## Готово, когда

- [ ] Component test: одна раскрытая просьба, остальные по строке; раздела нет без просьб.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-panel-needs-you.test.tsx` exit 0 · mac - · ba79fe0f1ca836ff268cdc7f48f30ec169d84bd8
  - evidence: review pass · PR #2670 · - - · 69b61a3a7c1e7f3dd20be53711562bdee6407567
- [ ] Component test: Answer на вопрос Session (вариант и «Other») и Allow / Deny уходят в эту Session, и просьба
      уходит.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-panel-needs-you.test.tsx` exit 0 · mac - · ba79fe0f1ca836ff268cdc7f48f30ec169d84bd8
  - evidence: review pass · PR #2670 · - - · 69b61a3a7c1e7f3dd20be53711562bdee6407567
- [ ] Component test: ответ на Ticket уходит сообщением Orchestrator-у — текст worfy с номером Ticket-а и `Blocked
      reason:` плюс слова владельца без изменений; во время Run-а видна строка «Autopilot runs: …»; потом «Sent», через
      24 часа без перемены — «Not recorded yet» и Send again.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-panel-needs-you.test.tsx test/contract/asks-hub.test.ts` exit 0 · mac - · ba79fe0f1ca836ff268cdc7f48f30ec169d84bd8
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-panel-needs-you.test.tsx` exit 0 (review round 1) · mac - · 86426c2b51073a381b31dcfd78310bf705294c45
  - evidence: review pass · PR #2670 · - - · 69b61a3a7c1e7f3dd20be53711562bdee6407567
- [ ] Component test: «N PRs need you» и «N checks are ready» ведут в свои виды.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-panel-needs-you.test.tsx` exit 0 · mac - · ba79fe0f1ca836ff268cdc7f48f30ec169d84bd8
  - evidence: review pass · PR #2670 · - - · 69b61a3a7c1e7f3dd20be53711562bdee6407567
- [ ] Component test: просьба Orchestrator-а — одна строка, щелчок прокручивает разговор к карточке; toast о вопросе не
      показан, пока панель открыта на Work.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-panel-needs-you.test.tsx` exit 0 · mac - · ba79fe0f1ca836ff268cdc7f48f30ec169d84bd8
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-panel-needs-you.test.tsx` exit 0 (review round 1) · mac - · 86426c2b51073a381b31dcfd78310bf705294c45
  - evidence: review pass · PR #2670 · - - · 69b61a3a7c1e7f3dd20be53711562bdee6407567
- [ ] Component test: Read only на Linked machine — просьбы видны, ответ даёт отказ с причиной.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-panel-needs-you.test.tsx` exit 0 · mac - · ba79fe0f1ca836ff268cdc7f48f30ec169d84bd8
  - evidence: review pass · PR #2670 · - - · 69b61a3a7c1e7f3dd20be53711562bdee6407567
- [ ] Описание `human-input` в journal-е больше не называет ответ из панели defect-ом.
  - evidence: commit pass · worfy-project-panel/07: Needs you in the Project panel — Answer, Allow, Review, Accept · - - · ba79fe0f1ca836ff268cdc7f48f30ec169d84bd8
  - evidence: review pass · PR #2670 · - - · 69b61a3a7c1e7f3dd20be53711562bdee6407567
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47508644847/job/145643239092 · ci - · 69b61a3a7c1e7f3dd20be53711562bdee6407567

## Итог

Красные test-ы первыми: новый `test/unit/project-panel-needs-you.test.tsx` и новый case в
`test/contract/asks-hub.test.ts` прогнаны против прежней проводки (`work-sections.ts`, `ProjectPanel.tsx`,
`question-toast.ts`, оба `asks.ts` из origin/main): 6 test-ов красные — раздела нет на вкладке Work, нет числа на вкладке
и полосе, нет канала «Sent», toast о вопросе показан; потом 37 из 37 зелёные. Локально `pnpm lint` и `pnpm typecheck` —
exit 0, test-ы 20 файлов затронутых модулей (панель, Session view, question card, permission card, asks, journal,
`link-access`, Linked machine read only) — exit 0 (655 test-ов); весь `pnpm test` и gate fast не запускались — по брифу
их гоняет CI.

- **Раздел** — `src/renderer/project-panel/NeedsYou.tsx`, первым в `WORK_SECTIONS` (над In work). Список берётся из hub-а
  просьб Ticket-а 04 через `asks.get` и `asks.changed` (`asks-store.ts`, из двух списков — с большим revision). Какая
  просьба раскрыта и текст ответа на Ticket — чистые функции `needs-you.ts`; куда ведут строки — `needs-you-actions.ts`.
  Число просьб (`needYouCount`, без «Sent») — на вкладке Work и на полосе (`ProjectPanel.tsx`).
- **Answer и Allow** — в раскрытой просьбе стоит та же карточка, что в разговоре Session (`QuestionCard`,
  `PermissionCard`): варианты, «Other», по одному вопросу, команда целиком, Allow, Deny и остальные; ответ идёт их же
  каналами `agent.answerQuestion` и `agent.permission`. Окно, не видевшее запрос, спрашивает его у main
  (`loadOpenRequests`).
- **Ответ на Ticket** — `agent.send` в Session Orchestrator-а: текст worfy (Ticket, `Blocked reason:`, просьба записать
  ответ и вернуть Ticket в open, во время Run-а — не начинать его в этой Wave), затем слова владельца без изменений. Run
  пишет его в journal как `human-input` тем же путём, что сообщение из поля разговора. Затем новый канал записи
  `asks.answerSent` (`src/shared/ipc/asks.ts`, `src/main/ipc/asks.ts`) зовёт `markSent` hub-а; «Sent» и «Not recorded yet»
  приходят в списке hub-а. Окно показывает «Sent» сразу, но только пока список hub-а тот же, в котором его отметили
  (ревью, раунд 1): следующий список сам говорит, держится ли отметка, — Ticket, который снова ждёт владельца, с тем же
  id просьбы опять даёт поле ответа.
- **Review и Accept** — строки «N PRs need you» и «N checks are ready» открывают Pull requests и Acceptance
  (`openPrInboxOf`, `openAcceptance`).
- **Просьба Orchestrator-а** — одна строка; щелчок ищет её карточку в разговоре по `data-request-id` (вне панели),
  прокручивает к ней и ставит фокус на первую кнопку. Её просьба без карточки (Session Orchestrator-а в `error`)
  открывает Orchestrator через `openOrchestrator`: main запускает его снова, если он упал (ревью, раунд 1).
- **Toast** — `work-shown.ts` держит Project, чья панель открыта на Work; `question-toast.ts` не показывает toast о вопросе
  Session этого Project-а. Уведомления macOS не тронуты.
- **Read only** — карточки и кнопка Send неактивны с причиной во tooltip-е (`writeAction`, `useReadOnly`).
- Описание `human-input` в `src/shared/autopilot/journal.ts` и `docs/features/autopilot.md`: ответ владельца из панели —
  не defect. Feature page `docs/features/sessions.md` — абзац о Needs you и строка таблицы файлов; перевод в
  `docs/features/ru/` не правился (ADR-0088).
- Вне следа: `src/shared/ipc/asks.ts`, `src/main/ipc/asks.ts` (канал «Sent» — hub-у нужен вызов из окна),
  `src/renderer/project-panel/in-work-sources.ts` (экспорт `useAutopilotEpic`), `test/contract/asks-hub.test.ts`,
  `test/unit/link-access.test.ts` (новый канал записи в списке), `docs/features/sessions.md`.

Mutant-ы, все красные: выбор раскрытой просьбы не учитывается (`needs-you.ts`, 3 test-а), строка Run-а не попадает в
сообщение (`needs-you.ts`, 2), toast показан при панели на Work (`question-toast.ts`, 1), «Sent» не записан
(`NeedsYou.tsx`, 1), `asks.answerSent` без проверки local-only (`src/main/ipc/asks.ts`, contract, 1), число считает
«Sent» (`ProjectPanel.tsx`, 1). Раунд 1 ревью: «Sent» окна не сбрасывается (`NeedsYou.tsx`, 2), «Sent» держится при
отказе `asks.answerSent` (1), просьба Orchestrator-а в `error` никуда не ведёт (1), toast прячется для любого Project-а
(`question-toast.ts`, 1), сложенная полоса прячет toast (`ProjectPanel.tsx`, 1). Красные первыми в раунде 1: четыре новых test-а до
правки (два о «Sent» окна, отказ записи «Sent», просьба Orchestrator-а в `error`); test-ы о toast другого Project-а и о
сложенной полосе на коде зелёные, красные — на этих двух mutant-ах ревью.

Решено по ходу, где Ticket и spec молчат:

- «Sent» пишется отдельным каналом `asks.answerSent` после `agent.send`, а не новым каналом «ответить на Ticket»: само
  сообщение идёт тем же `agent.send`, что поле разговора, и Run пишет ту же строку `human-input`. Если
  `agent.send` отказал, «Sent» не пишется и под полем видна причина; если отказал только `asks.answerSent`, сообщение уже
  ушло, под полем видна причина, и просьба остаётся без «Sent».
- Раскрыта первая просьба, которая отвечается в панели и не «Sent»; строки, ведущие в вид (Review, Accept), и просьба
  самого Orchestrator-а не раскрываются, щелчок по ним сразу ведёт.
- Session в строке называется по Node-у (`data.name`), иначе `Session <первые 8 знаков id>`; Orchestrator —
  «Orchestrator».
- `Blocked reason:` в тексте берётся из модели workflow, не из текста просьбы (тот обрезан до 300 знаков); без модели —
  текст просьбы.
- Toast не показывается, пока панель стоит на Work — целиком или открытая поверх разговора; панель, сложенная в полосу,
  toast не прячет: просьба в ней не видна.
- Просьбы Resume и Answer от Product Session (Ticket 08) пока показывают слова и Open, ведущий к Session, Ticket-у или
  виду; свои действия даст Ticket 08.
