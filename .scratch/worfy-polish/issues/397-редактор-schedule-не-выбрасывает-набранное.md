# 397 — Редактор Schedule не выбрасывает набранный текст

Type: task
Status: done 2026-12-24T19:35Z
PR: #3405
Branch: worfy-polish/397
Blocked by: None — can start immediately
Source: чтение кода 2026-12-24, подтверждено красными test-ами (scan schedules, 2 и 3): worfy-orch/scans/sched/scan-sched-esc.test.tsx, scan-sched-card.test.tsx

Кто: агент. Глубина review — `medium`.

## Что происходит

1. Esc или Cancel в New schedule и Edit schedule закрывает окно без вопроса, Prompt (до 20 000 символов) пропадает (`ScheduleEditor.tsx`, `close`). Щелчок мимо окна уже закрыт Ticket-ом worfy-schedules/08.
2. На карточке нового Schedule от Assistant-а человек переписал Prompt, одно поле пока неверно, и нажал «Edit…»: редактор открывает исходный текст Assistant-а, и Accept там принимает
   его (`ScheduleProposalCard.tsx`: `state.fields ?? fields`, `state.fields` пуст при любом неверном поле).

## Что делаем

- **1.** С несохранёнными правками Esc и Cancel спрашивают так же, как Edit profile (worfy-polish/374: Keep editing / Discard edits). Один общий код, не вторая копия. Без правок окно закрывается сразу.
- **2.** Редактор получает форму карточки как есть, вместе с неверным полем и его ошибкой.

## Готово, когда

- [x] Test-ы на оба пункта, красные без исправления.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/schedule-editor.test.tsx test/unit/assistant-schedule-card.test.tsx test/unit/edit-profile.test.tsx --repeats 9` exit 0; без исправления 6 test-ов красные · mac - · c58ce0df2e1fa512a755376ef734d3189f8efcae
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/schedule-editor.test.tsx test/unit/assistant-schedule-card.test.tsx test/unit/edit-profile.test.tsx --repeats 9` exit 0 после review; без правок review 6 test-ов красные · mac - · ab8206e19c97fe6e7ccd94084fbc5576ad1ef1f5
- [x] Прежние test-ы Schedules, Assistant и Edit profile зелёные, mutant-ы красные. `docs/features/schedules.md` говорит то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/schedule test/unit/assistant- test/unit/edit-profile` и test-ы соседних окон, 88 файлов, exit 0; 21 mutant красный · mac - · c58ce0df2e1fa512a755376ef734d3189f8efcae
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/schedule test/unit/assistant- test/unit/edit-profile` и test-ы соседних окон exit 0 после review; 13 mutant-ов красные · mac - · ab8206e19c97fe6e7ccd94084fbc5576ad1ef1f5
- [x] Screenshot вопроса проверен Orchestrator-ом (свои компоненты, отступы).
  - evidence: screenshot pass · Schedule editor question, light and dark, looked at by the Orchestrator; owner accepted an agent check (owner decision 2026-11-11 Q3) · mac dev · 130f916e34b38d6a342a23f1d0ce2e84ae6df262
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3394 · - - · 01de3a0eb60025b3ba79f22d7fb5edf55415cd35

## Где в коде

- `src/renderer/schedules/ScheduleEditor.tsx`
- `src/renderer/assistant/ScheduleProposalCard.tsx`
- `docs/features/schedules.md`
- `src/renderer/schedules/schedule-form.ts`, `src/renderer/projects/EditProfile.tsx`, `src/renderer/projects/useDiscardQuestion.ts`, `src/renderer/projects/DiscardQuestion.tsx` — добавлено Implementer-ом: форма карточки и общий вопрос
- `test/unit/schedule-editor.test.tsx`, `test/unit/assistant-schedule-card.test.tsx`, `test/unit/edit-profile.test.tsx`

## Итог

- **Вопрос.** Esc и Cancel в New schedule и Edit schedule при несохранённых правках спрашивают на месте кнопок «Close without saving your edits?». Закрывает
  только «Discard edits». «Keep editing», Esc и новая правка возвращают к полям, focus — туда, откуда спросили. Без правок, и если правку вернули назад,
  окно закрывается сразу. Пока идёт Accept или Save, окно не закрывается и не спрашивает; после успеха оно закрывается само.
- **Один общий код.** `useDiscardQuestion.ts` (когда спрашивать, focus) и `DiscardQuestion.tsx` (сам вопрос) вынуты из Edit profile; теперь их берут оба окна.
  Вид Edit profile прежний: снимки его вопроса до и после совпали побайтно в обеих темах. В поведении одно отличие от прежнего: Esc на вопросе, см. «После review». В редакторе ответы — `Button`, как его остальные кнопки.
- **«Edit…» на карточке.** Редактор открывается с тем, что стоит на карточке, вместе с неверным полем и его ошибкой. Поля Assistant-а остаются основой
  только для alias-а модели и для нетронутого расписания.

Что стоит знать:

- Вопрос лежит в `src/renderer/projects/`, а не в `src/renderer/theme/kit/`: файлы theme сейчас у 365. Перенести можно после него.
- Строка «Fill in …» над кнопками остаётся и при вопросе: иначе окно меняло бы высоту.
- Test «the default servers cleared…» в `edit-profile.test.tsx` падал под нагрузкой и на базе: проверка из test-а про «Build» приходила через 350 мс в чужой
  test. Теперь она ждёт на поддельных часах.
- Так же без вопроса теряют текст (здесь не менялось): Prepare a Session (`PrepareDialog.tsx`: Esc, Cancel и щелчок мимо), Add project
  (`ConnectProject.tsx`: Esc и Cancel, вместе с правилами проекта и черновиком Profile), Project settings (`ProjectSettings.tsx`: свои слова Masking, шаблоны действий).

21 mutant первого раунда, все красные. Локальных e2e и gate fast не было: полный run делает CI.

**После review** (VERIFIED, четыре мелочи):

- «Keep editing» и Esc на вопросе только убирают вопрос. Раньше, если отказанный Save в Edit profile в это время перечитал Profile и правок не осталось,
  они закрывали форму, и человек не видел, что Profile изменился. Esc делал так и до этого Ticket-а, «Keep editing» — только в первой версии этого PR-а.
- После принятого Accept или Save редактор остаётся занятым, пока читается список: Esc не спрашивает о сохранённом, второе нажатие не отправляет Schedule ещё раз.
- Правкой не считаются Project, который вернули назад, когда список Projects пришёл поздно, и RRULE, оставшийся от Custom после возврата к другому варианту When.
- Test-ы: Project, When, RRULE и Limits по отдельности; «Edit…» не переписывает расписание, которого никто не трогал. 13 mutant-ов этого раунда красные.
