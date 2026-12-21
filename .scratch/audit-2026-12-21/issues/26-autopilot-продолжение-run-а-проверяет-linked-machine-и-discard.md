# 26 — Autopilot: продолжение оборванного Run-а проверяет Linked machine и не спорит с Discard

Type: task
Status: open
Blocked by: 09
Source: [spec.md](../spec.md), раздел «Autopilot», находки autopilot-2, autopilot-3

Кто: агент. Глубина review — `medium`. Важность: MED (autopilot-2), LOW (autopilot-3). Во второй Волне: тот же
`src/main/autopilot/run.ts` и тот же test-файл, что ticket 09.

## Что происходит

- `src/main/autopilot/run.ts:2281` — `continueRun` зовёт только `ownChecks`. `checkElsewhere` (тот же Epic того же
  репозитория уже идёт на Linked machine) зовут `start` (`:1371`), `startChecks` (`:1660`) и переход к следующему Epic-у
  (`:1821`). Когда Orchestrator свободен, `continueRun` идёт прямо в `takeOrWait` (`:2335`) без этой проверки.
- `:2273` — `starting.set(projectId, { epic, origin: null })`: пока Run продолжается, Linked machine его не видит.
- `docs/features/autopilot-faults.md:183` («The checks of a start come first») и `docs/features/autopilot.md:53`
  (тот же Epic на Linked machine — отказ) говорят обратное.
- `run.ts:2163-2180` — `discardCutOff` не смотрит на `this.starting`; `continueRun` после своих `await` не проверяет,
  что оборванный Run ещё в `cutOffs` (`:2330` удаляет его безусловно). Discard с Linked machine во время Resume пишет
  `run-stopped discarded`, следом идёт `run-continued`, и Wave-ы уходят. Renderer этого окна кнопки блокирует, так что
  гонку ловит только Discard с Linked machine.

## Что делаем

1. После `originOf` (`:2309`) — `checkElsewhere(projectId, queue.slice(index), run.origin)`; Run найден в другом месте —
   `leaveCutOff` с его сообщением. В `starting` сразу ставится origin.
2. `discardCutOff` отказывает, пока `this.starting.has(projectId)`; `continueRun` перед `reopen` проверяет
   `this.cutOffs.get(projectId) === cut`.

## Готово, когда

- [ ] Contract test: тот же Epic идёт на Linked machine — Resume оборванного Run-а отказывает с сообщением, Run остаётся
      оборванным. До исправления — идёт (записано в PR).
- [ ] Contract test: Discard во время Resume — либо отказ Discard, либо Run не продолжен; Journal не содержит
      `run-continued` после `run-stopped discarded`.
- [ ] gate fast зелёный.

## Тесты

- `test/contract/autopilot-faults-restart.test.ts` — пункты 1, 2 (extend).

## Где в коде

- `src/main/autopilot/run.ts` — `continueRun`, `checkElsewhere`, `starting`, `discardCutOff`
- `test/contract/autopilot-faults-restart.test.ts` — test-ы
