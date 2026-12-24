# 409 — После Take over с Agent review можно говорить, а review с фоновой проверкой не считается законченным

Type: task
Status: claimed 2026-12-24T21:56Z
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

- [ ] Test-ы на оба пункта, красные без исправления.
- [ ] Прежние test-ы Agent review, Autopilot и Session зелёные, mutant-ы красные. Страница PR review говорит то же, что код.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/github/pr-review-agent.ts`
- `src/main/agent/session.ts`
