# 480 — Запуск Schedule после перезапуска идёт дальше таким, каким начался, и четыре мелкие неправды

Type: task
Status: done 2026-12-26T04:30Z
PR: #3493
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9` on the 6 changed test files exit 0; points 1 (Vendor), 2, 3 and 5 were red on the base (19 tests), point 4 by a mutant, the Project half of point 1 was green on the base; 6 mutants red · mac - · 88898b32fc3bd478845a48d0b006fa12745c1368
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9` on the 6 changed test files exit 0; the three findings of the review were red first (13 tests), 3 more mutants red · mac - · 2d4e23c728a2db2bb1abf94e90413313739922bc
  - evidence: review pass · PR #3492 · - - · 2f0dc6de9fdc9fb6a28c300aaa27fe718c245926
- [ ] Прежние test-ы Schedules, Node Sessions, Health и Integrations зелёные; `docs/features/schedules.md` говорит то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` on 77 test files of the touched modules exit 0, `node scripts/check-feature-docs.mjs` exit 0 · mac - · 88898b32fc3bd478845a48d0b006fa12745c1368
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` on 79 test files of the touched modules exit 0, `node scripts/check-feature-docs.mjs` exit 0 · mac - · 2d4e23c728a2db2bb1abf94e90413313739922bc
  - evidence: review pass · PR #3492 · - - · 2f0dc6de9fdc9fb6a28c300aaa27fe718c245926
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3492 · - - · 2f0dc6de9fdc9fb6a28c300aaa27fe718c245926

## Где в коде

- `src/main/schedules/app.ts`, `src/main/schedules/run.ts`, `src/shared/schedules/schedule.ts` — запуск после перезапуска
- `src/main/agent/node-sessions.ts` — метки перезапуска
- `src/main/first-run/checks.ts` — строка Health
- `src/renderer/settings/IntegrationsSection.tsx` — отказы

## Чего не делаем

`continuity.ts`, `session.ts`, `app-orchestrators.ts` и Masking: их сейчас меняют 474 и 475. Русские страницы: их обновляет 479.

## Итог

Подтвердились пункты 2, 3, 4, 5 и половина пункта 1 про Vendor. Половина про Project не подтвердилась: её исправил ticket 465.

1. **Запуск идёт дальше на своём Vendor-е.** Строка истории хранит необязательное поле `vendor`; у строки без него берётся Vendor Schedule, как раньше.
   `scheduleOfRun` (`src/shared/schedules/schedule.ts`) даёт Schedule с Project и Vendor-ом запуска. Без исправления test-ы красные на обоих Vendor-ах.
   Project: `restartRun` и `appWorktreeInUse` и раньше получали Schedule с Project запуска, его подставляли `carryOn` и `afterRestart`. Test-ы на смену Project есть, но на прежнем коде они зелёные.
2. **Remove worktree видит сообщение отданной Session.** `messageWaits` спрашивает новый `LiveSessions.messageWaits`: записи `sessions`, `runs` и те, что ждут снятия паузы Project. Отказ тот же, что в ticket-е 478.
3. **Очереди двух меток складываются, старшая раньше.** Две метки на одном Node в приложении бывают: перезапуск прервал запуск, тот ждёт своей очереди, человек сам открыл его Node и написал там,
   и worfy закрылась ещё раз. В файле у одного Node две записи, в `runs` и в `sessions`, и следующий старт делает метку из каждой. Это показано test-ом на настоящих `startSchedules` и `continueAfterRestart`.
   Node хранит не больше одной метки каждого рода; Session получает обе очереди сразу, удержанными; каждая запись файла закрывается отдельно.
4. **Совет строки Health идёт от причины**: нет node, скрипт не ответил вовремя, его завершила система, он не запустился, упал сам, нет папки Project, испорчен Profile.
   Значение `github.account`, которое не login, строка теперь так и называет: «github.account is not a GitHub login», а не «the Profile could not be read».
5. **Settings → Integrations** пропускает отказы через `integrationReason`. Мест не пять, а шесть: чтение списка, Sign out, Remove, Clean up и общее место для «On in» и «Accounts».

**Где идущий или прерванный запуск читает `schedule.vendor` и `schedule.projectId`:**

- `scheduler.ts`, `carryOn` → `resumeOf`: пауза Project и `deps.restart`. Теперь через `scheduleOfRun`.
- `run.ts`, `afterRestart`: Project, правила разрешений, `worktreeInUse`, `holdQueue`, черновики review и skills (только у Claude Code), подпись Vendor-а в `RunWatch`, уведомления, закрытие. Через `scheduleOfRun`.
- `app.ts`, `restartRun` (`runRecord`, `canvasRunResume`) и `appWorktreeInUse`: получают Schedule от этих двух.
- `removeKeptWorktree`, `runsIn`, `holdOverRuns`, `src/main/ipc/schedules.ts` и `ScheduleHistory.tsx` читают только Project и уже шли через `projectOfRun`.
- Запуск, который идёт без перезапуска, держит Schedule, взятый при старте. `limits.ts` и `vendorModel` читаются только до старта.

**После review** (каждый пункт сначала показан красным test-ом):

- **Порядок двух очередей** шёл по приходу меток, а он зависит только от того, до чьей записи worfy дошла раньше. Теперь впереди очередь той Session, что работала давнее (`lastEventAt` её записи).
  Правило «метка запуска всегда первая» верно не всегда: проверки запуска не смотрят, писал ли человек в эту Session, поэтому запуск может пойти дальше уже после неё, получить новое сообщение и прерваться снова.
  Тогда его сообщение младше. Когда возраст неизвестен, первой идёт очередь запуска.
- **Скрипт Profile, который упал сам** (SyntaxError, нет файла, упавший resolver), получает совет поставить plugin заново или сообщить, что говорит скрипт, как соседняя строка Harness scripts.
- **Метка, которая пришла после Continue**, больше не теряется. `settled` хранится отдельно для каждого рода метки, поэтому поздняя метка другого рода отдаёт свою очередь открытой Session: удержанной и без сообщения о перезапуске.
  Если Session уже закрыта, очередь ждёт следующего Continue. Вторая метка того же рода по-прежнему ничего не даёт. В открытой Session поздняя очередь встаёт впереди того, что там уже есть: так `adoptQueue` ставит любую возвращённую очередь.

Вне списка файлов ticket-а:

- `src/main/agent/live-sessions.ts` — записи, которые ждут снятия паузы, снаружи не видны, поэтому вопрос задаёт сам класс; он же говорит возраст записи (`leftAt`);
- `src/main/agent/app-node-sessions.ts` — связывает `leftAt` с Node Sessions: сама метка возраста не несёт, а её тип лежит в `continuity.ts`, которую меняет 474;
- `src/main/workflow/profile.ts` — причина разбирается рядом с текстами, которые её называют, как уже сделано в `accountUnset`;
- по просьбе orchestrator-а исправлены неточности в `docs/features/app-shell.md`, `assistant.md` и `product-session.md`. В `assistant.md` слово «Six» верно: в ADR-0114, пункт 5, границ шесть, а текст делил третью надвое.

Осталось:

- `src/main/vendors/codex/session.ts:1276` даёт тот же совет «Repair the Project's Profile» при любой причине. Держится он до следующей проверки строки Health. Файл вне ticket-а, не тронут.
- Session, прерванная посреди хода с пустой очередью, Remove worktree по-прежнему не останавливает: ticket говорит об очереди.

Не проверено: окно приложения, e2e, настоящие Claude Code и Codex, Windows и Linux (их проверит CI). Весь набор test-ов и gate fast по брифу не запускались.
