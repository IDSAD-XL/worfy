# 07: Needs you — Answer, Allow, Review, Accept; ответ на Ticket и «Sent»; toast

Type: task
Status: claimed 2026-12-05T09:49Z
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
- [ ] Component test: Answer на вопрос Session (вариант и «Other») и Allow / Deny уходят в эту Session, и просьба
      уходит.
- [ ] Component test: ответ на Ticket уходит сообщением Orchestrator-у — текст worfy с номером Ticket-а и `Blocked
      reason:` плюс слова владельца без изменений; во время Run-а видна строка «Autopilot runs: …»; потом «Sent», через
      24 часа без перемены — «Not recorded yet» и Send again.
- [ ] Component test: «N PRs need you» и «N checks are ready» ведут в свои виды.
- [ ] Component test: просьба Orchestrator-а — одна строка, щелчок прокручивает разговор к карточке; toast о вопросе не
      показан, пока панель открыта на Work.
- [ ] Component test: Read only на Linked machine — просьбы видны, ответ даёт отказ с причиной.
- [ ] Описание `human-input` в journal-е больше не называет ответ из панели defect-ом.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
