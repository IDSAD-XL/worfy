# 409 — После Take over с Agent review можно говорить, а review с фоновой проверкой не считается законченным

Type: task
Status: done 2026-12-24T23:29Z
PR: #3415
Branch: worfy-polish/409
Blocked by: None — can start immediately
Source: scan Agent review (2026-12-24), красные test-ы

Кто: агент. Глубина review — `medium`.

## Что происходит

1. **Session глохнет.** Человек нажал Stop или Take over в Agent review, открыл его Session и спросил «почему это баг?». Сообщение осталось в очереди, «Send queued» молчит, Restart отвечает «This Session was stopped». Причина: `src/main/github/pr-review-agent.ts`, около 196, зовёт `Session.halt()`, а флаг `halted` (`src/main/agent/session.ts`, около 691) нигде не снимается. `halt()` сделан для Autopilot, где процесс сразу закрывают.
2. **Review показан законченным рано.** Ход Session кончился, а её Subagent ещё проверяет в фоне. Панель говорит «Your review», новые комментарии в открытом окне не появляются, а после отправки review script их отвергает. Причина: `pr-review-agent.ts`, около 398, не смотрит на `backgroundTasks()`.

Красные test-ы: `zz-scan-approval.test.ts` вне репозитория (второй и третий дефекты).

## Что делаем

- **1.** После Stop и Take over идущая работа остановлена, и агент сам не продолжает, но следующее сообщение человека уходит агенту как обычно. Сообщения, которые стояли в очереди до Stop, ждут «Send queued». Черновик review агент после этого не меняет. Поведение `halt()` для Autopilot прежнее.
- **2.** Agent review `writing`, пока у Session есть живые фоновые задачи; потом кончается так же, как сейчас. Задача, которая не кончается, не должна держать его вечно: Stop и Take over работают, закрытая Session кончает review.

## Готово, когда

- [x] Test-ы на оба пункта, красные без исправления.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/pr-review-agent.test.ts test/contract/agent-controls.test.ts --repeats 9` exit 0; 12 of them red before the fix · mac - · 2166e7e3edd33f30ad5cbc30089eae80f1c9db8a
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/pr-review-agent.test.ts test/contract/agent-controls.test.ts --repeats 9` exit 0 after review round 1; its 3 defect tests red before the fix · mac - · a779031a9c74a93ab6a0594b29388c1a5812cb34
- [x] Прежние test-ы Agent review, Autopilot и Session зелёные, mutant-ы красные. Страница PR review говорит то же, что код.
  - evidence: gate pass · `gate fast` exit 0 · mac - · 2166e7e3edd33f30ad5cbc30089eae80f1c9db8a
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` on 165 files of Session, Autopilot, Schedules and PR review exit 0 · mac - · a779031a9c74a93ab6a0594b29388c1a5812cb34
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3411 · - - · a313efc1c7dc413e8049f4417165126ff1740670

## Где в коде

- `src/main/github/pr-review-agent.ts`
- `src/main/agent/session.ts`

## Итог

**1. Session после Stop и Take over — исправлено.** Agent review больше не зовёт `halt()`: у Session есть отдельный `stopWork()`. Он
прерывает ход, отказывает открытым запросам разрешения и держит очередь до «Send queued», но Session остаётся рабочей: следующее сообщение
человека уходит агенту, Restart работает. Если у этого процесса агента была хоть одна фоновая задача или ход не кончился за 15 секунд, агент
продолжил бы сам: тогда процесс закрывается и сразу стартует новый с тем же разговором. `halt()`, Autopilot и выход из worfy не изменены.

**2. Review с фоновой проверкой — исправлено.** Пока у Session есть живые фоновые задачи, review остаётся `writing`, и комментарии
Subagent-а появляются в открытом окне. Конец последней задачи запускает ещё один ход агента; его ждут до 2 минут (`TASKS_GRACE_MS`, как в
Autopilot и Schedules), иначе review кончился бы как раз перед ответом Subagent-а. Вечная задача не держит: Stop, Take over и закрытая
Session кончают review.

**Что заметит человек.** Если у Session были фоновые задачи, Stop перезапускает процесс агента и может занять несколько секунд. Если задача кончилась,
а хода после неё не было, Finish review станет активной через 2 минуты; Take over работает сразу.

**После review.** Процесс меняется и тогда, когда фоновая задача уже кончилась: её уведомление остаётся в очереди самого Claude Code,
переживает прерывание и начало бы новый ход после Stop. Два Stop подряд теперь одна остановка: раньше второй закрывал процесс, которому
только что ушло сообщение человека, и оно возвращалось в очередь.

**Осталось.** Настоящий Claude Code, Electron, e2e и Windows не запускались: поведение проверено на fake agent. Если агент сам сказал `done`,
пока его Subagent ещё работает, review кончается сразу, как и раньше.
