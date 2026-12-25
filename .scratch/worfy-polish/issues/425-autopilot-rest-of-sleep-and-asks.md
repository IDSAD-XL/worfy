# 425 — Autopilot: остаток про сон, время файла и вопрос о запуске

Type: task
Status: done 2026-12-25T06:19Z
PR: #3458
Branch: worfy-polish/425
Blocked by: 419, 420, 421
Source: review тикетов 419, 420 и 421, scan chatstart, 2026-12-25; прочитано в коде, пункты 2 и 3 показаны probe-ами

Кто: агент. Глубина review — `medium`.

## Что происходит и что делаем

1. `tasksTimer` в `src/main/autopilot/run.ts` (`background-stalled`, час без событий фоновых задач) считает час по часам. Проверь test-ом: сон входит в этот час? Да — вычесть его тем же способом, что 420, без второго правила.
2. `src/shared/agent-turn/model.ts:359`: событие `quiet` в уже открытом промежутке пропускается, и после сна диаграмма хода показывает `quiet 505 min` вместо 25. Начало открытого промежутка сдвигается вместе с `quietSince`.
3. `src/main/autopilot/run.ts`, `startedAt` для `heldTickets`: время, которое не читается (`NaN`), сейчас отбрасывает всех Subagent-ов. Оно должно значить «неизвестно», и тогда считаются все. Добавь test: файл Subagent-а дописан между `run-started` и `wave-started` — не считается.
4. `src/main/autopilot/held-tickets.ts:11-13`: комментарий назовёт исключение: Ticket, который человек запустил снова в той же session после Force stop, прежний вызов не держит.
5. `src/main/autopilot/chat-confirm.ts`: просьба к странице, чей renderer упал или ещё не загрузился, до неё не доходит, и агент ждёт 10 минут. Упавшая страница — ответ сразу (`isCrashed()`). Загружающаяся — подождать загрузки в пределах срока или ответить сразу; выбери простое. Текст `NO_WINDOW_MESSAGE` назовёт и crash.
6. Окно Start Autopilot показывает Project Linked machine, а просит агент этой Machine: Modes в окне читаются не с той Machine (Eco остаётся «…», Auto-approval «—»). Проверь test-ом и читай их с Machine того Project-а, который назван в просьбе.
7. После сна окно Start Autopilot может написать «time is up», пока main ещё ждёт, или наоборот. Проверь: оба должны считать срок одинаково, решает main.
8. `modifiedAtOf` повторён в `held-tickets.ts` и `src/main/quit-grace.ts`: оставь одну.

9. После 419: ожидание, где сначала отказали Limits, а потом шёл 429, останавливается словами «The API has limited requests since …» со временем отказа Limits (`src/shared/autopilot/resume-at.ts:135`). Причина остановки называет то, что было.
10. Остановка после 24 часов одних 429: Needs you говорит «The Limits did not reset in time» (`src/shared/asks/asks.ts:266`), Assistant — «the wait for the Limits ended» (`src/main/assistant/core/sources.ts`). Слова должны быть верны и для 429.
11. `src/shared/flight-recorder/journal-walk.mjs:153`: `scripts/critical-path.mjs` относит паузу 429 к «Limits wait», а Flight Recorder зовёт её `api-retry`. Учесть `cause`.
12. `src/shared/assistant/actions.ts:36`: Session на Canvas после 429 получает «the Limits refused your previous turn, and they have reset». Нужен свой текст, как `CONTINUE_RATE_LIMITED_TEXT` у Autopilot.

Пункт, который при проверке окажется неправдой, запиши в «Итог» и пропусти.

## Готово, когда

- [x] Test-ы на пункты 1, 2, 3, 5, 6, 7, 9–12, красные без исправления.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs <12 changed test files> --repeats 9` exit 0 · mac - · 5667e0dcb9e388796dd19ae9f853e499fa97c40c
- [x] Прежние test-ы Autopilot, диаграммы хода и окна Start Autopilot зелёные, mutant-ы красные. `docs/features` говорят то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs <203 test files of the touched modules>` exit 0; 21 mutants red · mac - · 5667e0dcb9e388796dd19ae9f853e499fa97c40c
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3432 · - - · 186ab59eb4d59faee39fc112d55330658c4d4e1f

## Где в коде

- `src/main/autopilot/run.ts`, `held-tickets.ts`, `chat-confirm.ts`, `src/main/quit-grace.ts`
- `src/shared/agent-turn/model.ts`
- окно Start Autopilot в `src/renderer/`

## Итог

1. **Подтверждено.** Час фоновых задач теперь без сна. Правило одно с тихим ходом: `sleptBetween` в `quiet-signs.ts`, им считают и Session, и run. Когда срок вышел, run вычитает сон и ждёт остаток. То же с коротким ожиданием после последней задачи.
2. **Подтверждено.** Повторное событие `quiet` сдвигает начало открытого промежутка.
3. **Подтверждено на уровне функции.** Из настоящего журнала такое время не придёт: разбор журнала отбрасывает строку с нечитаемым `at`. `heldTickets` теперь считает `NaN` неизвестным временем. Test на файл, дописанный между `run-started` и `wave-started`, был зелёным сразу: код уже вёл себя верно.
4. Комментарий называет исключение.
5. **Подтверждено.** Упавшей или загружающейся странице вопрос не посылается, агент сразу получает отказ и может спросить снова. Для загружающейся выбран ответ сразу: ждать загрузки сложнее, а повтор ничего не стоит. Текст отказа называет и загрузку, и crash.
6. **Подтверждено.** Окно по просьбе агента читает Modes с этой Machine, даже если показывает Linked machine. Новый channel не понадобился: просьба всегда о Project-е этой Machine. Старые сборки Linked machine не затронуты.
7. **Подтверждено.** Main считал срок обычным таймером, окно — по часам. Теперь оба идут по часам, и сон входит в 10 минут у обоих. «time is up» окно пишет только по слову main. На 0:00 кнопки ещё работают. После сна main замечает срок в пределах минуты.
8. Осталась одна `modifiedAtOf`, в `held-tickets.ts`.
9. **Подтверждено.** Если за одно ожидание отказали и Limits, и API, причина называет обоих, в любом порядке. Чистые случаи говорят прежними словами.
10. **Подтверждено.** Needs you: «The wait for the Limits or the API ended». Assistant: «the wait for the Limits or the API ended». Слова нейтральные, потому что `limits-timeout` приходит ещё после Cancel и после выключенного Auto-continue.
11. **Подтверждено.** Пауза с `cause: "rate-limited"` больше не Limits wait и заканчивает то ожидание, которое сменяет, как во Flight Recorder.
12. **Подтверждено.** У Session на Canvas свой текст после 429, и предложение Assistant-а показывает его же.

После review, три малых замечания:

- К пункту 5: вопрос уходит в окно, чья страница загружена и не упала; окно в фокусе идёт первым. Отказ приходит, только когда таких окон нет.
- К пункту 12: предложение Assistant-а выбирает текст по ожиданию Session, как и отправка, а не по словам ошибки.
- К пункту 1: добавлен test на задачу, чей файл вывода изменился до сна. Run с ней идёт дальше.
- Проверено: пять изменённых test-файлов, `pnpm typecheck`, `eslint` изменённых файлов — exit 0; 10 mutant-ов новых строк красные.

Не исправлено, вне ticket-а:

- `wait.grace` и `settleTimer` run-а — обычные таймеры, сон может войти и в них.
- Третья такая же `modifiedAtOf` есть в `src/main/agent/app-orchestrators.ts`.
- «change in Modes» в окне с Linked machine отменяет просьбу агента, но меню не открывает.
- Session на Canvas после 24 часов одних 429 пишет в чат «not waiting for the Limits: …».
- Если после сна признак жизни придёт раньше проверки Session, тишина закончится без сдвига начала, и диаграмма может показать её вместе со сном.

Не проверено: настоящий сон Mac и Windows, упавшая страница в настоящем Electron, e2e, окно приложения.

Проверено на итоговом коде: 203 test-файла затронутых модулей, изменённые test-файлы с `--repeats 9`, `pnpm typecheck` — exit 0. `pnpm lint` — exit 0 до последней правки двух строк в `run.ts`, после неё `eslint` этого файла — exit 0. 21 mutant, все красные; один сначала выжил, для него добавлен test. gate fast вердикта не дал: его остановил orchestrator, потому что он запустил весь suite на загруженной машине. Полный run делает CI.
