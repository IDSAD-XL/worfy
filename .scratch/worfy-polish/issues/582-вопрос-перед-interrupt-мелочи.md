# 582: Вопрос перед Interrupt: везде, быстро и верными словами

Type: task
Status: done 2026-12-29T20:04Z
PR: #3648
Blocked by: None — can start immediately
Source: остатки review batch-ей 62 и 63, 2026-12-28 (номера строк — по голове batch-а 63, перечитать перед правкой)

Кто: агент. Глубина review — `medium`.

## Что случилось

Ticket 561: Interrupt спрашивает, если работают фоновые агенты. Остались места, где это не так:

- Interrupt из чата Assistant-а идёт карточкой, которая не называет число фоновых агентов.
- `src/renderer/session/useInterruptQuestion.tsx` перед вопросом ждёт ответ машины. Если Linked machine висит, до 30 с ничего не видно.
- Строка «ход давно молчит» предлагает Restart и для Session без человека, и на другой машине со старым worfy, который его отклонит.
- Работают только фоновые задачи, а заголовок вопроса — «Interrupt the turn?».
- Предупреждение о памяти (ticket 550): человек нажал Interrupt и сразу написал «go on», память ещё занята, а toast больше не вернётся, пока то же предупреждение держится.

## Что получает человек

Перед Interrupt всегда ясно, что остановится; кнопка отвечает сразу.

## Что делаем

1. Карточка чата называет число фоновых агентов, как `agent.close`.
2. Ответа нет 2 с — вопрос открывается с тем, что окно уже знает, и говорит, что машина не отвечает.
3. Restart не предлагается там, где его отклонят.
4. Заголовок по делу: ход, задачи или то и другое.
5. Сделанный Interrupt снимает предупреждение; снова занятая память через пять минут даёт новое.

## Готово, когда

- [ ] Test на каждый пункт, красный без исправления.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/interrupt-question.test.tsx test/unit/quiet-turn.test.tsx test/unit/memory-pressure-toast.test.tsx test/unit/session-store.test.tsx` exit 0 · mac - · 88aaca42a51cd6839a41678bd823fccb40f27297
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/memory-watch.test.ts test/unit/assistant-calls-outcomes.test.ts test/unit/assistant-calls-catalog.test.ts test/contract/assistant-calls.test.ts test/contract/agent-controls.test.ts test/contract/agent-session.test.ts` exit 0 · mac - · 88aaca42a51cd6839a41678bd823fccb40f27297
  - evidence: screenshot pass · `../evidence/582-question-light.png` · mac dev · 88aaca42a51cd6839a41678bd823fccb40f27297 · scrub: 2026-12-29
  - evidence: screenshot pass · `../evidence/582-question-dark.png` · mac dev · 88aaca42a51cd6839a41678bd823fccb40f27297 · scrub: 2026-12-29
  - evidence: review pass · PR #3635 · - - · b4dfae37d23a0e1a7c17c5aee98f7b2ea128473f
- [ ] `docs/features/sessions.md` и русская страница верны. CI PR-а зелёный.
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0 · mac - · 88aaca42a51cd6839a41678bd823fccb40f27297
  - evidence: review pass · PR #3635 · - - · b4dfae37d23a0e1a7c17c5aee98f7b2ea128473f

## Итог

- **Чат Assistant-а.** Карточка с Interrupt теперь переспрашивает: «3 background tasks of this Session are still running, and this
  Interrupt would end them. Accept once more to end them.» Число берётся там же, где у `agent.close`: `Session.backgroundTasks()`
  и слова `tasksWouldEnd`. У `agent.interrupt` появилось необязательное `endTasks`; main отказывает, только когда оно есть: окно уже
  спросило само. Старый worfy на Linked machine поля не знает, и Interrupt из чата проходит там без вопроса. Чат всегда шлёт `endTasks: 0` (`src/main/assistant/calls/yes.ts`), сама модель число
  задать не может.
- **Нет ответа 2 с.** Окно открывается с тем, что известно по событиям: «The Linked machine does not answer. As far as this window knows, …»;
  не известно ничего — так и сказано. Предел только у окна, вызов идёт дальше. Поздний ответ меняет числа в открытом окне и сам
  ничего не останавливает, даже если в фоне никого нет. Старый worfy отвечает без списка задач: тогда окно так и пишет «is not known».
- **Restart тихого turn-а.** `agent.controls` отдаёт `restarts`; у Session без человека и у остановленной кнопки нет. Строка спрашивает
  main при появлении и раз в минуту, поэтому после «забрать Session себе» кнопка возвращается. Старый worfy поля не шлёт: до ticket-а 561 он
  отклонял Restart при любой живой фоновой задаче, поэтому кнопки нет, только пока такая задача есть.
- **Заголовок.** «Interrupt the turn and the background tasks?», «Interrupt the background tasks?» или «Interrupt the turn?». Идёт ли turn,
  говорят событие `state` и новое поле `turn` в `agent.controls`. У Codex, где «may stop», заголовок обещает только turn.
- **Память.** Сделанный Interrupt убирает предупреждение во всех окнах. Если Session сразу продолжила и память занята, новое придёт через пять
  минут. Прежнее исключение осталось: доступно меньше 7,5 % — раньше.
- Из прежних решений (qmd): ADR-0050 (Interrupt во время turn-а завершает фоновые задачи), ticket-ы 539, 561, 550. Они в силе.
- Снимки: [светлая тема](../evidence/582-question-light.png), [тёмная](../evidence/582-question-dark.png). Это разметка компонента из test-а
  с настоящими стилями в headless Chrome, не окно приложения.
- Не проверено: настоящее приложение и e2e, зависшая настоящая Linked machine, настоящий старый worfy (в test-ах — ответ без новых полей).
  Session без человека на Linked machine со старым worfy всё ещё показывает Restart, если фоновых задач нет: старая сторона об этом не говорит.
