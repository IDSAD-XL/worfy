# 499 — Остатки Agent review, Stop при красном main и режима All

Type: task
Status: done 2026-12-26T20:38Z
PR: #3519
Branch: worfy-polish/499
Blocked by: None — can start immediately
Source: review PR-ов 3510, 3511, 3512 и 3513 (ticket-ы 493, 496, 497 и 494), 2026-12-26

Кто: агент. Глубина review — `medium`.

## Что происходит и что делаем

1. **Чужое наблюдение снимается.** `writeOn` в `src/main/github/pr-review-agent.ts:597` кончает `end(key)` без проверки, что наблюдение ещё его: ход старого Session-а в первые миллисекунды нового review снимает наблюдение нового. `end` — только при `this.watches.get(key) === entry`. Нужен test и на `entry.ending = true` в `writeOn`.
2. **Комментарий в неподтверждённый черновик.** `refuse()` в `harness/bin/pr-review-draft:212` пропускает запись в черновик, чей Submit GitHub не подтвердил. Следующий Submit может не узнать review, который на GitHub уже есть, и отправить его второй раз. Такая запись отвергается с причиной, понятной агенту. Правило «Submit не подтверждён» одно с `submitPending` в приложении.
3. **Session закрыт и открыт снова.** Для него запись тоже отвергается, пока Review mode не прочитает черновик, а `docs/features/pr-inbox.md:346` этого не говорит. Комментарий у `followLate` (`pr-review-agent.ts:436`) умалчивает о run-е, отданном человеку. Поправить оба текста.
4. **Падение между Stop и концом Run.** Run остановлен, пока main красный; worfy падает между `run-stopping` и `run-stopped` (`src/main/autopilot/run.ts`, `endStopped`, `noteStopping`). Ticket, ждавший продолжения, остаётся claimed, и следующий Run его не берёт. Такие Ticket-ы пишутся уже в `run-stopping`. Прежние журналы без этого поля читаются.
5. **Режим All, недостающий test.** `src/renderer/session/modes/auto-approval.ts:92`: другая ошибка записи на Linked machine не читается как «does not know this mode yet».
6. **Режим All и Codex.** MCP-вызов Codex без `toolUseId` одобряется, но не получает пометку `auto-approved`. Если запрос несёт другой устойчивый id вызова, пометка идёт по нему; если нет, записать это в «Итог» и в страницу об Auto-approval.
7. **Неясные фразы** в `docs/features/sessions.md`: у вопроса пометка меняется и при смене шага (`answerSent`, `src/shared/asks/asks.ts`), а не только текста вопроса; «once a minute at the most» значит, что пауза между повторами растёт до минуты.

## Готово, когда

- [x] Test на каждый подтверждённый пункт, красный без исправления или без сторожимой строки.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs <6 changed test files> --repeats 9 -t "worfy-polish 499|…"` exit 0; 11 mutants red · mac - · b60bd2bd6bf1055bf7c6c906b31c213a239f0612
  - evidence: review pass · PR #3516 · - - · e55c00630a4127561ef50f76d2be5bc77abfdf69
- [x] Прежние test-ы тронутых модулей зелёные; страницы `docs/features/` говорят то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs <105 test files of the touched modules and their callers>` exit 0; `node scripts/check-feature-docs.mjs` exit 0 · mac - · b60bd2bd6bf1055bf7c6c906b31c213a239f0612
  - evidence: review pass · PR #3516 · - - · e55c00630a4127561ef50f76d2be5bc77abfdf69
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3516 · - - · e55c00630a4127561ef50f76d2be5bc77abfdf69

## Где в коде

- `src/main/github/pr-review-agent.ts`, `harness/bin/pr-review-draft`, `src/main/autopilot/run.ts`, `src/renderer/session/modes/auto-approval.ts`, `docs/features/pr-inbox.md`, `docs/features/sessions.md`

## Итог

Пункты 1, 2 и 4 подтвердились: новые test-ы красные на `0a2353772`. В пункте 5 и во второй половине пункта 1 код верный, не
было test-ов: каждый новый красный без своей строки. Пункты 3 и 7 — тексты. Пункт 6 — устойчивого id нет, записано.

1. **Чужое наблюдение.** `writeOn` снимает наблюдение, только если оно ещё его. Test: старый Session продолжен, его запись в
   черновик ещё идёт, в это время начат новый Agent review — его наблюдение остаётся, комментарии приходят в окно. Второй
   test держит `entry.ending = true`: пока запись идёт, взгляды по таймеру не начинают вторую.
2. **Неподтверждённый Submit.** `pr-review-draft` отвергает все четыре команды с кодом 1 и словами «GitHub did not confirm the
   review yet, so it may be there already…». Скрипт узнаёт такой черновик по тем же словам в `error`, что `submitPending`; одно
   правило держит test: он берёт слова из приложения (`UNCONFIRMED`) и красный, если поменять их только там. Черновик, который
   GitHub отверг (422), пишется, как раньше. Если review ещё и остановлен, причиной остаётся Stop.
3. **Тексты.** `pr-inbox.md` говорит и о Session-е, который закрыли и открыли снова. Комментарий у `followLate` говорит о run-е,
   отданном человеку: скрипт ему в готовый черновик пишет, а окна об этом не узнают до следующего чтения черновика.
4. **Падение между Stop и концом Run.** `run-stopping` получил необязательное поле `left`: Ticket-ы, над которыми никто не
   работает и которые назовёт будущий `run-stopped` (то же правило, `cutOffWave`). Следующий старт worfy пишет их в
   `run-stopped`, и следующий Run их берёт. Журнал без `left` читается, как раньше. Stop посреди Wave, в том числе посреди Wave
   с продолжением, `left` не пишет: следующий Run эти Ticket-ы не берёт.
5. **Режим All.** Test: другая ошибка записи на Linked machine показывается своими словами.
6. **Режим All и Codex.** Другого устойчивого id в запросе нет: `mcpServer/elicitation/request` несёт thread, turn, имя
   сервера, вопрос и аргументы, но не id вызова (протокол и снятые сообщения Codex 0.166.0). worfy находит вызов сам, среди
   идущих, по серверу, tool-у и аргументам, и пометка у него есть. Без пометки остаются два одинаковых вызова, идущих
   сразу (какой из них спросил, узнать нельзя), вызов, начала которого worfy не видел, и запрос сети, который Codex шлёт без
   команды. Записано в `auto-approval.md`.
7. **Фразы** в `sessions.md` уточнены: у вопроса пометка меняется и от другого шага; пауза между повторами удваивается до минуты.

Что стоит знать:

- Найдено рядом, не менялось: комментарий, который человек попросил у Session-а бывшего run-а, окно само не показывает (пункт 3).
  Submit такой комментарий без показа не отправит (ticket 496).
- 11 mutant-ов, все красные. Один сначала выжил (прежний журнал, Stop во время ожидания продолжения): на него добавлен test.
- gate fast, e2e и окно Electron не запускались.
