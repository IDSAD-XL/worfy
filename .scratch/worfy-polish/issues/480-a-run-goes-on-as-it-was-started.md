# 480 — Запуск Schedule после перезапуска идёт дальше таким, каким начался, и четыре мелкие неправды

Type: task
Status: claimed 2026-12-26T03:24Z
Branch: worfy-polish/480
Blocked by: None — can start immediately
Source: остатки review ticket-ов 465, 477 и 478, перечитаны в коде 2026-12-26 на `ddb310323`

Кто: агент. Глубина review — `medium`.

## Что происходит и что делаем

1. **Запуск после перезапуска берёт нынешние настройки Schedule, а не свои.** `restartRun` в `src/main/schedules/app.ts` спрашивает `schedule.projectId` и `schedule.vendor`. Schedule можно изменить, пока запуск идёт: сменить Vendor (Claude Code на Codex) или Project. После перезапуска worfy Session одного Vendor-а продолжают как Session другого, а папку, Node и паузу ищут в чужом Project. То же в `appWorktreeInUse`: оно решает, занят ли worktree. Сначала показать красным test-ом, что происходит; потом брать Project запуска (`projectOfRun`) и Vendor, с которым запуск начался. Если строка истории Vendor-а не хранит, добавить необязательное поле; без него, у старых записей, берётся Vendor Schedule, как сейчас. Проверить все места, где идущий или прерванный запуск читает `schedule.vendor` или `schedule.projectId`, и назвать их в «Итоге».
2. **Remove worktree не видит сообщение отданной Session.** Запуск кончился, Session отдана человеку, его сообщение осталось в очереди, worfy закрыли больше чем на час. Такая очередь лежит в `sessions` записи живых Session-ов, а `messageWaits` (`src/main/schedules/app.ts`) смотрит только в `runs`. Remove worktree в History проходит, и сообщение прочитать уже нечем. Отказ тот же, что из ticket-а 478.
3. **Вторая метка перезапуска ложится поверх первой.** `NodeSessions.interrupted` (`src/main/agent/node-sessions.ts`): у Node без живой Session вторая метка (`marks.set`) заменяет первую вместе с её очередью. Очереди складываются, первая раньше. Если двух меток на одном Node в приложении не бывает, доказать это в «Итоге» и ничего не менять.
4. **Строка Health советует не то.** `githubAccess` в `src/main/first-run/checks.ts`: Profile не прочитан, потому что нет node или скрипт не ответил вовремя, а строка советует починить Profile. Совет соответствует причине, как у соседних строк (`HARNESS_SCRIPT_HINTS`).
5. **Settings → Integrations показывает имена внутренних каналов.** `src/renderer/settings/IntegrationsSection.tsx`: пять отказов идут в окно как «integrations.remove failed: …». Пропускать через `integrationReason`, как `src/renderer/integrations/IntegrationsSection.tsx`.

## Готово, когда

- [ ] Test на каждый пункт, красный без исправления; пункт 1 на обоих Vendor-ах и для смены Project.
- [ ] Прежние test-ы Schedules, Node Sessions, Health и Integrations зелёные; `docs/features/schedules.md` говорит то же, что код.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/schedules/app.ts`, `src/main/schedules/run.ts`, `src/shared/schedules/schedule.ts` — запуск после перезапуска
- `src/main/agent/node-sessions.ts` — метки перезапуска
- `src/main/first-run/checks.ts` — строка Health
- `src/renderer/settings/IntegrationsSection.tsx` — отказы

## Чего не делаем

`continuity.ts`, `session.ts`, `app-orchestrators.ts` и Masking: их сейчас меняют 474 и 475. Русские страницы: их обновляет 479.
