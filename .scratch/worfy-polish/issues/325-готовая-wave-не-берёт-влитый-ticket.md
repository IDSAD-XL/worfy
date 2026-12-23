# 325 — Готовая Wave не берёт влитый Ticket, чья отметка `done` ещё в пути

Type: task
Status: done 2026-12-23T12:52Z
PR: #3325
Branch: worfy-polish/325
Blocked by: 317
Source: замечание implementer-а тикета 317, 2026-12-23; найдено чтением кода, не воспроизведено

Кто: агент. Глубина review — `low`.

## Что происходит

`land` вливает PR и кладёт `ticket done` в docs queue. До её flush Ticket в checkout-е прежний, а модель несёт `donePending`. Если
claim не попал в main, статус там — `open`. `readyWave` (`src/shared/workflow/waves.ts`) пропускает Ticket-ы в работе, но не этот:
он снова готов, и Autopilot может отдать влитую работу второму агенту. Для блокеров, для названных Ticket-ов и для очереди тот же
Ticket уже считается сделанным (`isDone`, тикет 317).

## Что делаем

- Сначала test: `open` и `blocked` с `donePending` не бывают ни в `ready`, ни в `waiting`, ни в `skipped`.
- Правило — `isDone`, второго не пишем. Файлы такого Ticket-а никого не держат.
- Проверить остальных, кто решает «Ticket свободен» по `state === 'open'`: `src/shared/workflow/epic-overview.ts`, `resumedTickets` в
  `src/shared/actions/render-template.ts`, готовая Wave на рамке Epic-а. Где правило другое — поправить или сказать в «Итоге», почему нет.

## Готово, когда

- [ ] Test-ы на `open`, `blocked` и `none` с `donePending`; Wave из одного такого Ticket-а пуста, и очередь идёт дальше.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/waves.test.ts test/contract/autopilot-queue.test.ts --repeats 9` exit 0 · mac - · ef2187a02eac061c75d699ce8198e0ba5a198fd5
- [ ] Остальные места проверены, ответ по каждому — в «Итоге».
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/launch.test.ts test/unit/autopilot-forecast.test.ts test/unit/elk-client.test.tsx test/unit/epic-overview-model.test.ts --repeats 9` exit 0 · mac - · ef2187a02eac061c75d699ce8198e0ba5a198fd5
- [ ] Страницы в `docs/features/` обновлены. Mutant-ы красные.
  - evidence: test-run pass · 8 mutants, each: `node scripts/vitest-electron.mjs` over the tests of the ready Wave, Ship ticket, the forecast and the layout exit 1; `pnpm lint` exit 0 · mac - · ef2187a02eac061c75d699ce8198e0ba5a198fd5
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3324 · - - · 77b31097676f45155e7b1579a6c2e445718a1cf5

## Где в коде

- `src/shared/workflow/waves.ts` — `readyWave`, `isDone`
- `src/shared/workflow/epic-overview.ts`

## Итог

- Дефект повторён до правки: влитый Ticket, который в checkout-е ещё `open`, был в `ready`, `blocked` и без статуса — в `skipped`.
- **Правило одно, `isDone`.** `readyWave` не кладёт такой Ticket ни в один список, и файлов он не держит. `inWork` теперь отвечает
  «не в работе» и тогда, когда ветку такого Ticket-а не удалось прочитать.
- Остальные места, где решается «Ticket свободен»:
  - `epic-overview.ts`, «следующий Ticket» — берёт из `readyWave`, исправилось само, есть test. Счёт «N of M» и Stage Epic-а идут по
    статусу в файле, как у `epic-status`: не менял.
  - `resumedTickets` — берёт из `inWork`; был неверен только для непрочитанной ветки, исправлено.
  - Рамка Epic-а — chip `Ready` и `Ready wave · N` берут из `readyWave`. Ключ раскладки ELK отложенной отметки не видел, и готовность
    зависимого Ticket-а могла остаться старой: исправлено в `elk/client.ts`. Колонка Ticket-а по-прежнему по статусу в файле.
  - Номер Wave для «Run wave» (`{wave}`) — влитый Ticket закрывал зависимых раньше, и номер расходился с таблицей spec-а: исправлено.
  - «Ship ticket» — предлагал отдать влитый Ticket второму агенту и считал его незакрытым блокером: исправлено, причина на кнопке
    `Ticket is merged (done pending #N)`.
  - Прогноз (`forecast.ts`) — влитый Ticket числился среди неучтённых: исправлено.
  - «Run all accepted», snapshot Card-ов и статус Orchestrator-а берут из `readyWave` и `waveNumbers`: правки не нужны.
  - `epic-queue.ts` (`behindOwnerOnly`) — решает, кто ждёт владельца, среди несделанных Ticket-ов: `isDone` там уже стоит.
- Страницы — английские: `workflow.md`, `autopilot.md`, `run-planning.md`; их перевод отстаёт, как решено в ADR-0088.
- Проверка: 8 mutant-ов красные.
