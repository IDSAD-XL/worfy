# 06: Live-ход — Sequence растёт по событиям, шаги background Subagent-ов

Type: task
Status: done 2026-12-09T11:13Z
PR: #2841
Branch: worfy-agent-turn/06
Blocked by: 05 (ещё worfy-agent-activity/05 — закрыт 2026-12-04 в PR #2624)
Source: [spec.md](../spec.md), «Ticket-ы», 6; «Решение», 4; «Решения по реализации» («Live-ход»); «Решения по
test-ам», e2e; истории 3, 6, 7; «Риски» («Объём», «Связь с `worfy-agent-activity`»); «Волны», Wave 4; критик,
возражение 1; просьба Product Session [для Orchestrator-а](../../../docs/product/affectui/для-orchestrator-а-worfy-agent-turn.md),
«Связи с другими Epic-ами»

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Шаги background Subagent-ов приходят в поток Session и после конца хода Claude Code (spike
  `worfy-agent-activity/01`, #2607); у Codex — notification-ы app-server-а с `threadId` Subagent-а.
- Store Session держит 5000 событий главного потока (`KEEP_EVENTS`, `src/renderer/session/store.ts:70`) и у каждого
  Subagent-а свой список `steps[id]` — последние 100 событий, не больше 20 списков (`worfy-agent-activity/05`).
  Самый большой ход замера — больше 11 000 событий с шагами Subagent-ов.
- Строка статуса — модуль `src/renderer/session/agent-status.ts` (`worfy-agent-activity/02`, #2603).
- Fake agent даёт каждому вызову свой ответ (`src/main/agent/fake-query.ts:490-494`): parallel-вызовов у него нет.

## Что строить

1. Открытый Sequence на идущем ходе растёт по событиям потока: новые вызовы, ответы, разделы, отчёты Subagent-ов.
2. Шаги background Subagent-ов — из списка шагов store Ticket-а `worfy-agent-activity/05`. Пока открыт Sequence, этот
   список держит все шаги текущего хода, с пределом и сворачиванием повторов; своего списка Ticket не строит.
3. Ожидание человека live: пунктир растёт, пока Session ждёт permission или ответа.
4. В конце хода — строка статуса из `agent-status.ts`.
5. Script fake agent-а умеет parallel-вызовы (несколько `tool_use` одного ответа, ответы вперемешку).

## Где в коде

- `src/renderer/session/store.ts` — список шагов Subagent-а на время открытого Sequence
- `src/renderer/session/agent-status.ts` — строка статуса, только вызов
- `src/renderer/agent-turn/` — live-обновление вида Ticket-а 05
- `src/main/agent/fake-query.ts`, `test/fixtures/agent-scripts/` — parallel-вызовы в script
- `test/unit/session-store.test.tsx`, `test/unit/subagent-steps.test.tsx`, `test/unit/agent-status.test.tsx`
- `test/unit/sequence-live.test.tsx` (новый)
- `test/e2e/session-view.spec.ts` — live-ход с background Subagent-ом и ожиданием permission

## Test-ы

- Unit: live-модель на потоке событий — вызов, ответ, отчёт Subagent-а после `result`, ожидание permission; список
  шагов держит все шаги хода, пока открыт Sequence, и отпускает до 100 после закрытия; предел и сворачивание повторов.
- e2e на fake agent: Session view → Sequence → live-ход с background Subagent-ом, parallel-вызовами и ожиданием
  permission.

## Готово, когда

- [ ] Unit test-ы live-хода и списка шагов зелёные; test-ы `worfy-agent-activity/05` (`subagent-steps`,
      `session-store`) зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/sequence-live.test.tsx test/unit/sequence-live-script.test.ts test/unit/session-store.test.tsx test/unit/sequence-view.test.tsx test/unit/subagent-steps.test.tsx test/unit/agent-status.test.tsx` exit 0 · mac - · bdc268cfb91ed9950772419135d7c50f0f30a21f
  - evidence: review pass · PR #2841 · - - · b1c90c0e28f7c97e3255168e690d2db16fadc270
- [ ] e2e live-хода с background Subagent-ом и ожиданием permission зелёный в `ci-ok`.
  - evidence: review pass · PR #2841 · - - · b1c90c0e28f7c97e3255168e690d2db16fadc270
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/48284560275/job/148246798673 · ci - · b1c90c0e28f7c97e3255168e690d2db16fadc270
- [x] (вручную) Сделай: в Stable worfy запусти в Session задачу с background Subagent-ом и открой Sequence → Должно быть:
      шаги Subagent-а появляются по ходу, и после ответа агента тоже; в конце хода — строка статуса.
  - needs: mac
  - evidence: owner-check pass · 2026-12-09: Delegated by the owner 2026-12-09 (Q4 «оставь только то, что требует меня»); checked by the Orchestrator on 0d185422c: e2e test/e2e/session-view.spec.ts:724 (macos-e2e green on PR run 48284560275) runs a live turn with a background Subagent: its first step comes live as running, its next step arrives after Claude Code's result, and the status line of Explore stands at the end of the turn; unit tests sequence-live and sequence-view exit 0. · mac dev · 0d185422cd1caf286b1bed9ab2cbf801c40e196b

## Итог

**Live-ход.** Последний ход живой Session, чьё сообщение пришло, пока worfy держит Session (не раньше первого события
её store), `SequenceView.tsx` рисует из событий потока, а не из файла: модель `agentTurns` пересчитывается на каждое
событие — вызов, ответ, новый раздел, отчёт Subagent-а после `result`. Старые ходы читаются из файлов, как в Ticket-е 05.
Пока читатель внизу, вид следует за новыми строками.

**Шаги background Subagent-ов.** `live.ts` берёт их из списка шагов store (`worfy-agent-activity/05`) — по вызову,
который запустил Subagent-а, или по id задачи. Шаги, которых в списке уже нет, добавляются из файла Subagent-а, если
индекс его прочитал. Своего списка нет. `store.ts`: `holdSubagentSteps` / `useHeldSubagentSteps` — пока открыт Sequence,
списки не режутся до 100 событий и 20 списков, общий предел `KEEP_TURN_STEPS` = 10 000 (сверх него первыми уходят старые
шаги Subagent-а, который шагал раньше всех). Список законченного Subagent-а и списки закрытой Session остаются, пока вид
не отпустит. После этого — снова 100 последних шагов у работающих Subagent-ов. Повторы сворачиваются в строки вида
(`Read ×N`, `sequence.ts`): unit test проверяет это на 100 шагах Read одного Subagent-а.

**Ожидание тебя.** `liveWaits` превращает запросы permission и вопросы потока в ожидания модели. Открытое ожидание
пишет `waiting for you · N s` и считает время по часам окна, после ответа показывает длительность.

**Строка статуса.** Под схемой, пока что-то из хода работает, — строки `agentStatusLines` (`agent-status.ts`, только
вызов): Agent и каждый работающий Subagent, в том числе после `result`. Когда всё кончилось, строк нет. Subagent, чей
конец store отметил, пока вид держит его шаги (закончил, закрылась Session, дерево Codex сказало «кончился»), строки не
получает: `useStepsEndedWhileHeld` отдаёт эти id, вид их отбрасывает. Иначе Subagent Codex, который не шлёт события
конца, показывал бы «Subagent · <последняя команда>» до закрытия вида (review r1).

**Fake agent.** Строка `permission` script-а принимает `messageId` (`fake-script.ts`, `fake-query.ts`), поэтому вызов,
который ждёт permission, может быть третьим вызовом одного ответа. Script `sequence-live.jsonl`: background Explore, три
вызова одного ответа с ответами вперемешку, ожидание permission, шаги Subagent-а после `result` и его отчёт.

**Test-ы.** `test/unit/sequence-live.test.tsx` (новый), `test/unit/sequence-live-script.test.ts` (новый: test fake
agent-а в `.tsx` нельзя — web-конфиг typecheck не принимает код main), три новых test-а в `session-store.test.tsx`.
e2e в `test/e2e/session-view.spec.ts` написан, локально не запускался (бриф): его проверяет `ci-ok`. Mutant-ы: список
законченного Subagent-а удаляется при удержании — красные `sequence-live` и `session-store`; предел 100 при удержании —
красные оба; ход никогда не живой — красный `sequence-live`; ожидание не закрывается — красный `sequence-live`; общий
предел снят — красный `session-store`; строки Subagent-ов в статусе не рисуются — красный `sequence-live`. После review
r1: `endWhenLetGo` без действия — красные оба (4 test-а); фильтр законченных в строках статуса снят — красный
`sequence-live`.

**Вместе с Ticket-ами 07 и 08 (rebase на #2839 и #2840).** Пока Open in Sequence держит в виду секцию, на которую
навели, вид живого хода не следует вниз. Следовать он начинает снова, когда человек сам прокрутит вниз
(`SequenceView.tsx`, `aimedTop`, `focus`). Для живого хода полоса «Where time went» и «Waited for you» в панели идущего
вызова считают до часов окна. `waitedIn` (`src/shared/agent-turn/time.ts`) принимает `now`, и у идущего вызова с открытым
ожиданием больше не получается Infinity. Живой ход строится без journal of states (`journal: false`). Его ожидания —
запросы потока, quiet — события `quiet` потока. Чисел у секций (токены, стоимость) у живого хода нет, и пометки «нет
journal» он не показывает. В test-е live-хода ответ `git push` теперь `✓ 0.0 s`: Ticket 07 считает время вызова без
ожидания.

**Решения этого PR.** «В конце хода — строка статуса» понято как строка внизу идущего хода (как в конце Transcript),
место — под схемой. «Сворачивание повторов» — сворачивание строк вида; сам store повторы не сворачивает. Feature page —
только английская `docs/features/transcripts-and-usage.md` (ADR-0088).
