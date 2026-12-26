# 503 — Остатки review batch-а 50: Stop при ждущем продолжении, имена серверов, упавшая страница с prototype

Type: task
Status: done 2026-12-26T23:41Z
PR: #3523
Branch: worfy-polish/503
Blocked by: None — can start immediately
Source: review PR-ов 3515, 3516, 3517 и 3518 (ticket-ы 500, 499, 501 и 498), 2026-12-26

Кто: агент. Глубина review — `medium`.

## Что происходит и что делаем

1. **Stop, пока Wave-продолжение ждёт в очереди Session-а** (`src/main/autopilot/run.ts`, `beginStopping`; прочитано в коде, test-ом не показано). `run-stopped` не называет Ticket-ы этой Wave, они остаются claimed, и следующий Run их не берёт. Сначала красный test. Следующий Run не берёт Ticket, над которым кто-то работает (ticket 493, «Итог»).
2. **Имена серверов в ссылках.** `SERVER_NAME` в `src/main/github/ssh-host.ts` не признаёт `git.dc1` (буквы с цифрой в последней части) и имя с точкой на конце: ссылка, которая была, пропадает. Нужен и test на `xn--`.
3. **Упавшая страница окна** не снимает prototype viewer-ы до следующей загрузки (`src/main/results/prototype-viewer.ts`, `watch`). `onPageGone` из `src/main/clients.ts`, как в `src/main/cards/ask.ts`. Комментарии в начале `prototype-viewer.ts` и `linked-prototypes.ts` назовут и перезагрузку.
4. **Главная ветка с другим remote.** `mainBranchName` (`src/main/workflow/main-ref.ts`) снимает только `origin/`: при `worktree.base: upstream/main` локальный merge ищется в ветке `upstream/main`. Без `worktree.base` в репозитории с `master` ищется `main`; `preflight` Harness-а смотрит ещё `default_branch`, `main` и `master`. Привести к одному правилу, если это не меняет других вызовов; иначе записать в «Итог».
5. **Страница Auto-approval.** `docs/features/auto-approval.md` в перечне запросов Codex без пометки `auto-approved` не называет запрос на расширение прав sandbox (`src/main/vendors/codex/approvals.ts`). Проверить по типам и дописать.

## Готово, когда

- [x] Test на каждый подтверждённый пункт кода, красный без исправления или без сторожимой строки.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs <4 changed test files> --repeats 9` exit 0; 16 mutants red · mac - · 466a7b8aa51478cd7c593723a7987099aefb2c98
  - evidence: review pass · PR #3520 · - - · eed33450220e42ee2178fee37349457a04c1bedb
- [x] Прежние test-ы тронутых модулей зелёные; страницы `docs/features/` говорят то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs <103 test files of the touched modules and their neighbours>` exit 0; `node scripts/check-feature-docs.mjs` exit 0 · mac - · 466a7b8aa51478cd7c593723a7987099aefb2c98
  - evidence: review pass · PR #3520 · - - · eed33450220e42ee2178fee37349457a04c1bedb
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3520 · - - · eed33450220e42ee2178fee37349457a04c1bedb

## Где в коде

- `src/main/autopilot/run.ts`, `src/main/github/ssh-host.ts`, `src/main/results/prototype-viewer.ts`, `src/main/workflow/main-ref.ts`, `docs/features/auto-approval.md`

## Итог

Все пять пунктов подтвердились. Новые test-ы пунктов 1–4 красные на `92edfe298`, пункт 5 проверен по типам.

1. **Stop, пока Wave ждёт в очереди.** Run помнит `claimed` Ticket-ы, которые Wave берёт с собой, и статус каждого при отправке,
   пока её ход не начался. Stop называет их в `left` у `run-stopping` и в `run-stopped` по одному правилу (`cutOffWave`), и следующий
   Run их берёт: сразу, после перезапуска и после падения worfy между двумя строками. Это верно и для первой Wave Run-а,
   которая везёт Ticket-ы прошлого. Не называются: Ticket, чей статус за это время изменился (новый claim); открытый
   Ticket; Ticket-ы Wave, чей ход уже начался. Добавлен guard: Run, который принимает Session с живой фоновой задачей, удерживает
   оставленные Ticket-ы, потому что задача может над ними работать (в том числе `land` в фоновом shell). Удержанный Ticket не
   теряется: как только живых задач нет, его берёт следующая Wave того же Run-а, а если такой не будет — следующий Run.
   До этого его называет новое необязательное поле `held` строки `wave-started`, поэтому он переживает и перезапуск worfy.
   Изменился статус — Ticket чей-то и больше не удержан. Если слать больше нечего, Run кончается, и `message` называет
   удержанный Ticket и задачу.
2. **Имена серверов.** `git.dc1` признаётся, точка на конце отбрасывается, `github.com.` считается `github.com`. `xn--` работал
   и раньше, добавлен test. Следствие: alias вида `gitlab.com2` тоже считается именем сервера и остаётся в ссылке, даже если ssh
   ведёт его на другой хост (то же правило, что в ticket 498).
3. **Упавшая страница.** `watch` слушает и `onPageGone`; комментарии обоих файлов называют перезагрузку и падение.
4. **Главная ветка.** Исправлено там, где ищут локальный merge (`localMain` в `src/main/flight-recorder/local-verdicts.ts`): локальная
   ветка с полным именем, затем имя без remote. `master` вместо `main` ищется, только если Profile ветку не называет, как в
   `preflight`; для этого `appProfile` (`runs.ts`) больше не подставляет `main` сам. Сам `mainBranchName` не менялся: по нему
   работают ещё источник Ticket-ов (`resolveSource`, ADR-0107, с копией правила в `harness/lib/workflow-move.cjs`), `epic-edit.ts`,
   `save-signal.ts` и сам `runs.ts`, а отличить remote от части имени ветки он без списка remote-ов не может. `default_branch` из
   Profile сюда не доходит и не смотрится. Test ticket-а 500 про Profile без главной ветки изменил ожидание: merge в `master` теперь
   находится; отрицательный случай — `trunk`.
5. **Страница Auto-approval.** В запросе Codex на права sandbox есть `itemId`, но вызова с ним в transcript-е нет, поэтому пометку
   поставить не на что. Дописано.

Что стоит знать:

- Другие концы Run-а, пока Wave ждёт в очереди (Interrupt чужого хода, закрытый или зависший Session), Ticket-ов по-прежнему не
  называют, и они остаются человеку. Закрытый Session закреплён test-ом.
- Посторонняя фоновая задача (dev server) в принятом Session-е тоже удержит Ticket, пока жива: чья она, worfy не знает.
- 28 mutant-ов, все красные. Сначала выжили два: на условие `user-stop` добавлен test, лишний фильтр отправленных Ticket-ов убран.
- gate fast, e2e и окно Electron не запускались.
