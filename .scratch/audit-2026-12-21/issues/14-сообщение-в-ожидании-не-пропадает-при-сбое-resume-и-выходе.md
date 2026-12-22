# 14 — Сообщение, ждущее старта процесса, не пропадает при сбое resume и при выходе из worfy

Type: task
Status: done 2026-12-22T04:39Z
PR: #3248
Branch: audit-2026-12-21-14
Blocked by: —
Source: [spec.md](../spec.md), раздел «Session-ы и restart», находки session-2, session-1; masking-2 (не подтверждена, остался устаревший комментарий)

Кто: агент. Глубина review — `low`. Важность: LOW (обе понижены перекрёстной проверкой).

## Что происходит

- `src/main/agent/session.ts:1317` — `fail()` делает `run.waiting.length = 0`. До этого `deliver()` (`:1094-1098`)
  уже показал строку сообщения и положил его в `run.waiting`. Если resume не удался, сообщение видно в Session view,
  но агенту не ушло и в очередь не вернулось. `docs/features/sessions.md:194`: сбой держит очередь, ничего не уходит до
  «Send queued».
- `src/main/quit-grace.ts:412-414` — `live.stop(); await live.settled()` идёт до `registry?.haltAll(…)`.
  `src/main/agent/live-sessions.ts:300` пишет очередь только из событий `queue`, `run.waiting` туда не попадает: при
  выходе во время старта процесса сообщение теряется (`sessions.md:39`: «The queue comes back as it was»).
- `session.ts:565` — комментарий `maskingId` «null while a resumed one waits for `init`» устарел: у продолженной
  Session `sdkSessionId = resume` (`:362`), `maskingId()` не бывает null (находка masking-2 из-за него и возникла).

## Что делаем

1. `fail()` возвращает `run.waiting` в начало очереди, которая и так ставится на hold, вместо обнуления.
2. Снимок очереди Session включает `run.waiting` (в событии `queue` или отдельным полем), и `live-sessions.ts` пишет его
   в `queue.items`.
3. Комментарий у `maskingId` говорит, когда id на деле null (никогда для продолженной Session).

## Готово, когда

- [ ] Contract test: сообщение отправлено во время resume, resume падает — сообщение первым в очереди на hold.
      До исправления — пропадает (записано в PR).
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/agent-session.test.ts` exit 0 · mac - · 1132a76d3592cc0e03f66e448e2a9d085d3ee9d4
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/agent-session.test.ts` exit 0 · mac - · dede4b43ddf5bbda4960ae9a421e829372830fa0
  - evidence: review pass · PR #3241 · - - · fa1c0f942c29b69dd6bd1955cfc3b05ecf07b5f3
- [ ] Unit test: выход из worfy, пока сообщение в `run.waiting`, — запись живых Session содержит его в `queue.items`.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/quit-grace.test.ts` exit 0 · mac - · 1132a76d3592cc0e03f66e448e2a9d085d3ee9d4
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/quit-grace.test.ts` exit 0 · mac - · dede4b43ddf5bbda4960ae9a421e829372830fa0
  - evidence: review pass · PR #3241 · - - · fa1c0f942c29b69dd6bd1955cfc3b05ecf07b5f3
- [ ] gate fast зелёный.

## Тесты

- `test/contract/agent-session.test.ts` — пункт 1 (extend).
- `test/unit/quit-grace.test.ts` — пункт 2 (extend).

## Где в коде

- `src/main/agent/session.ts` — `fail`, `deliver`, `run.waiting`, комментарий `maskingId`
- `src/main/quit-grace.ts` — порядок остановки при выходе
- `src/main/agent/live-sessions.ts` — запись очереди
- `test/contract/agent-session.test.ts`, `test/unit/quit-grace.test.ts` — test-ы

## Итог

- Сообщение, показанное отправленным, но turn которого агент не начал, теперь считается неподтверждённым: оно либо ждёт
  процесса (`Run.waiting`), либо отдано процессу и ещё без `init` (`Run.given`). Подтверждает его `init` или `result`.
- Пункт 1: `fail()` возвращает такие сообщения в начало очереди на hold. Это касается и отданных процессу: настоящий
  Claude Code при неудачном resume умирает уже с сообщением на входе, и взял ли он его, узнать нельзя. То же делает
  Restart с сообщением, turn которого не начался.
- Пункт 2: запись живых Session держит неподтверждённые сообщения первыми в `queue.items`. Формат `live-sessions.json` и
  событие `queue` не изменились: watcher спрашивает `Session.unconfirmed()`, файл прежней версии читается как раньше.
  Состояние такой записи — `starting`: turn-а, который можно продолжить, нет.
- При выходе порядок шагов прежний, но `hold()` на первом шаге возвращает ждущее процесса сообщение в очередь (не на
  hold). Иначе процесс, поднявшийся между записью файла и остановкой, получил бы его, а следующий старт отправил бы
  второй раз. Если worfy упал или процесс сообщение уже получил, очередь записи стоит на hold и сама не уходит.
- Пункт 3: комментарий у `maskingId` исправлен, код прежний.
- Из заметок Ticket-а 10 (`continuity.ts`, `node-sessions.ts`): Session стартовала, но отказалась от сообщения или
  очереди — очередь остаётся в отметке (у Orchestrator-а ждёт следующего случая) на hold, сообщение restart-а второй раз
  не посылается. Node, запущенная руками до решения по её записи, получает очередь на hold. Отметка, отданная один раз,
  второй раз не отдаётся.
- Очередь Orchestrator-а, который не продолжен при старте (больше часа, предел, call без результата), раньше пропадала;
  теперь возвращается на hold. Пока он не открылся, его session ведёт другая программа или им владеет Run, очередь ждёт
  снятия паузы, конца Run-а или следующего старта. Рядом с прежним процессом Orchestrator ради очереди не открывается.
  Два test-а `continuity.test.ts` ждали прежней потери (сообщение `mine`); теперь они требуют его в очереди.
- После review (rework, round 1): на hold уходят только сообщения человека. Собственные сообщения worfy отправитель
  помечает в `Session.send` (`own: true`): «worfy restarted…», «continue» на границе Wave, Auto-continue, просьба
  закончить Wave перед Update, действия закрытого списка Assistant-а. Если turn такого сообщения не начался, запись
  остаётся `busy` без его текста, и следующий старт решает по правилу часа и пределу двух продолжений (ADR-0108, пп. 4–5).
  Если умер только процесс, текст в очередь не идёт, виден notice.
- Orchestrator, session которого агент не нашёл («No conversation found», у Codex «no rollout found»), начинает новую.
  `startOver` берёт очередь у прежней Session до её закрытия, новая получает её в том же порядке на hold.
- Run Autopilot-а, который ждёт занятого Orchestrator-а, ждёт и очередь на hold: `busy` считает её сообщения, это
  проверено test-ом. Сама она не опустеет: нужны «Send queued», × у сообщения или Start now. Поведение прежнее, оно
  описано в `docs/features/autopilot.md`.
- Вне списка файлов: `src/main/agent/session/run.ts` (поле `given`, `SendOptions`), `docs/features/sessions.md`,
  `continuity.ts` и `node-sessions.ts` (разрешены brief-ом); в rework по заданию review — `orchestrator.ts`, `queue.ts`,
  `orchestrator-continue.ts`, `src/main/ipc/update.ts`, `src/main/assistant/actions/closed-list.ts`,
  `docs/features/autopilot.md`.

Известные ограничения:

- В unattended Session (Run Autopilot-а, scheduled run) неподтверждённое сообщение в очередь не возвращается: виден
  только notice. Prompt Wave-а на hold не дал бы запустить следующий Run, а убирает его из очереди `run.ts`, файл других
  Ticket-ов. Свои prompt-ы `run.ts` не помечает, поэтому сообщение человека в такой Session неотличимо от них.
- Без пометки остались сообщения, которые worfy отправляет по просьбе человека или с содержанием, которого не заменит
  «continue»: кнопки действий, Cards, review Pull request-а, сохранение `docs/product`. Они ждут на hold, как сообщения
  человека.
- Пометка не пишется в `live-sessions.json`: сообщение worfy, ждавшее в очереди за turn-ом, после restart-а возвращается
  как обычное сообщение очереди, как и раньше.
- Очередь Orchestrator-а, который не открылся, до следующего случая видна только в log-е и `live-sessions.json`.
- Отметка Session Node живёт в памяти: второй restart до Continue теряет её, если другая Session того же Project-а
  записала файл (`shortcut:` в `continuity.ts`). Resume из History отбрасывает очередь отметки, как описано в
  `docs/features/sessions.md`.
- `gate fast` не запускался (правило Wave от 2026-12-22): полный прогон делает CI.
- Байты картинок очереди restart не переживают, как и раньше.
