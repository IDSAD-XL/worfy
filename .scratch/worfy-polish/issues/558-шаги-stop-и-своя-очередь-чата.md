# 558: Чат Assistant-а показывает, что делает, останавливается и не держит остальное

Type: task
Status: done 2026-12-28T13:16Z
PR: #3610
Blocked by: 556, 559
Source: слова владельца 2026-12-28: «давай дадим конкретно чату ассистента полную свободу действий»; следствие Ticket-а 556

Кто: агент. Глубина review — `medium`. Снимки экрана смотрит Orchestrator.

## Что делаем

Пока чат только читал списки, ответ занимал минуту. С полной свободой он работает дольше, а человек видит лишь ожидание; через 15 минут Session закрывается, и всё это время пробуждения стоят за ней в одной очереди.

1. **Шаги видны той же полосой значков, что в Session** (Ticket 559; владелец, 2026-12-28, о шагах чата: «здесь тоже самое что я описал выше, та же система»). Один компонент на оба места, без второй копии: значки по порядку в одну строку, последний живой, рядом с ним словами то, что идёт сейчас («Reading the skill pr-review», «gh: team members»); наведение — tooltip, клик — этот шаг целиком, chevron — весь список; ошибка видна без клика. После ответа полоса остаётся над ним («14 steps · 1 min 20 s»). Своих видов строк у чата нет. Секреты скрыты, как в обычной Session.
2. **Stop** в поле ввода, пока он работает; беседа остаётся, сделанное названо. Сообщение, написанное во время работы, уходит после ответа и видно как ждущее, его можно убрать.
3. **Своя очередь.** Чат и пробуждения не ждут друг друга. Память и журнал пишут оба: запись одного не теряет запись другого; test.
4. **Время.** Предел в 15 минут у чата заменить пределом тишины: закрывать, когда 15 минут нет ни одного шага. Предел в 40 ходов у чата снять. У пробуждений оба прежние.
5. Расход чата виден там же, где сейчас; дневной лимит пробуждений он не трогает.
6. На экране второй Machine пары то же видно и то же останавливается.

## Готово, когда

- [ ] Шаги приходят по ходу работы и остаются после ответа и после перезапуска worfy; test.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/assistant-chat-steps.test.ts test/unit/assistant-chat-strip.test.tsx test/unit/assistant-window.test.ts test/contract/assistant-home-view.test.ts` exit 0 · mac - · 56e50ed592e94891d002773333a720166c95c6a4
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/assistant-chat-steps.test.ts test/unit/assistant-chat-strip.test.tsx test/contract/assistant-home-view.test.ts` exit 0 · mac - · 1ede12c45310eb2a70dc49a1ac2c302ad08c15b0
  - evidence: review pass · PR #3602 · - - · 214914e8c7fbfedc6a7900a5d38de938c2ffbf01
- [ ] Stop останавливает, беседа идёт дальше со следующим сообщением; test.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/assistant-chat.test.ts test/unit/assistant-window.test.ts test/unit/assistant-chat-strip.test.tsx` exit 0 · mac - · 56e50ed592e94891d002773333a720166c95c6a4
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/assistant-chat.test.ts test/unit/assistant-query.test.ts test/unit/session-process-exit.test.ts test/unit/assistant-chat-strip.test.tsx` exit 0 · mac - · 1ede12c45310eb2a70dc49a1ac2c302ad08c15b0
  - evidence: review pass · PR #3602 · - - · 214914e8c7fbfedc6a7900a5d38de938c2ffbf01
- [ ] Пробуждение во время длинного ответа чата проходит, память цела; test.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/assistant-chat.test.ts` exit 0 · mac - · 56e50ed592e94891d002773333a720166c95c6a4
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/assistant-chat.test.ts test/unit/assistant-wake-answer.test.ts test/unit/assistant-session.test.ts` exit 0 · mac - · 1ede12c45310eb2a70dc49a1ac2c302ad08c15b0
  - evidence: review pass · PR #3602 · - - · 214914e8c7fbfedc6a7900a5d38de938c2ffbf01
- [ ] Предел тишины; test.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/assistant-chat.test.ts test/unit/assistant-session-options.test.ts` exit 0 · mac - · 56e50ed592e94891d002773333a720166c95c6a4
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/assistant-chat.test.ts test/unit/assistant-chat-app.test.ts` exit 0 · mac - · 1ede12c45310eb2a70dc49a1ac2c302ad08c15b0
  - evidence: review pass · PR #3602 · - - · 214914e8c7fbfedc6a7900a5d38de938c2ffbf01
- [ ] Снимки в обеих темах: работа идёт, список шагов открыт, ответ с полосой над ним, сообщение ждёт.
  - evidence: review pass · PR #3602 · - - · 214914e8c7fbfedc6a7900a5d38de938c2ffbf01
- [ ] `docs/features/assistant.md` и русская страница.
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0 · mac - · 56e50ed592e94891d002773333a720166c95c6a4
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0 · mac - · 1ede12c45310eb2a70dc49a1ac2c302ad08c15b0
  - evidence: review pass · PR #3602 · - - · 214914e8c7fbfedc6a7900a5d38de938c2ffbf01
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/assistant/session/lane.ts`, `chat.ts`, `runner.ts`
- `src/main/assistant/window/view.ts`, `src/renderer/assistant/AssistantPanel.tsx`
- `src/shared/vendors/claude/events.ts` — события Session

## Итог

Чат Assistant-а показывает свои шаги полосой значков, как Session, останавливается кнопкой Stop и не держит пробуждения.

1. **Шаги.** Полоса та же (`src/renderer/work-strip/`), слова «сейчас» и строки открытого шага — те же функции, что у Session; у чата своя только обвязка (`ChatSteps.tsx`). Шаги лежат в `<data>/assistant/chat-steps/`, файл на ответ, секреты вырезаны, длинный текст обрезан на 20 000 знаков. Файл уходит вместе с ответом. Вызов Subagent-а — один значок.
2. **Окно** получает короткий вид шагов, не больше 600 последних событий; шаг целиком читается, когда его открыли. Поэтому каждое новое событие не пересылает весь вывод команд.
3. **Stop** обрывает один ответ. Беседа остаётся, в ответе сказано, что его остановили, над ним его шаги. Следующее сообщение один раз говорит модели, что прошлый ответ оборвали и вызов в середине мог выполниться. Перед закрытием Claude Code прерывают (`interrupt()`), поэтому команда, которая шла, завершается. Следующий Claude Code ждёт настоящего выхода прежнего процесса: 5 с на то, чтобы он кончился сам, 7,5 с после закрытия, затем SIGKILL и ещё 2 с. Если процесс пережил и это, в log-е остаётся строка, а беседа идёт дальше. Stop во время запуска ждёт так же.
4. **Сообщение, написанное во время ответа**, ждёт под ним с пометкой «queued, goes after this answer» и ×. Stop ждущие не трогает: уходит следующее. После перезапуска worfy ждавшее само не уходит, на месте ответа об этом сказано. Ждущие пункты сообщение берёт, когда подошла его очередь: до тех пор о них расскажет пробуждение. После × и Stop фокус переходит в поле сообщения.
5. **Две очереди**: пробуждения и чат (со сжатием). Память и Journal каждая запись читает и пишет целиком за один раз.
6. **Время.** У чата 15 минут тишины, считанных пятнадцатью проверками, поэтому сон Mac в них не входит; `tool_progress` шагом не считается, открытый вопрос Claude Code тишиной не считается. Карточка с Accept счёт не останавливает: её вызов уже ответил, и ответ идёт дальше без неё. Предела ходов у чата нет ни при «Everything», ни при «Only worfy’s own data». У пробуждений 40 ходов и 15 минут, как было.
7. **Вторая Machine пары.** Она получает имя, состояние и время шага, без команды и вывода (ADR-0129, пункт 8): открытый шаг говорит, что они видны на той Machine, где работает Assistant. Шаги видны и при Read only (новый канал `assistantHome.steps`), Stop и × требуют Full access. При более старом worfy на той стороне сказано, что его надо обновить.
8. **Чат сам свои кнопки не нажимает**: `assistant.stop`, `assistant.unsend` и `assistant.steps` закрыты для `worfy_call`.

Остатки Ticket-ов 556 (полная свобода чата) и 557 (карточки с Accept): `over()` вызывается и после того, как ушёл процесс прошлого ответа; `gh auth status` с `--show-token` и `-t` запрещён в любом месте команды; «What should be different?» стоит внутри карточки Schedule. В `docs/features/assistant.md` добавлено, какие команды `gh` запрещены, и исправлены строки об одной очереди, 200 ходах и 15 минутах.

Проверено: test-ы Assistant-а, transcript-а и таблиц стилей, повтор изменённых файлов по десять раз, types, eslint, 27 mutant-ов, снимки семи состояний в обеих темах при 320, 440 и 900 px. Не запускались e2e, окно приложения, gate fast, Windows и `test/contract/assistant-session-claude.test.ts` (он поднимает настоящий Claude Code; изменён чтением).
