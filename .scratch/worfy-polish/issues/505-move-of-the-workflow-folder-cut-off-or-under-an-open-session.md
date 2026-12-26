# 505 — Перенос Workflow folder: выход из worfy посреди git, открытая Product Session, Session в чужом worktree

Type: task
Status: claimed 2026-12-26T21:26Z
Branch: worfy-polish/505
Blocked by: None — can start immediately
Source: чтение кода на `92edfe298`, 2026-12-26; test-ы `scans/accounts5/move-quit.test.ts`, `move-product.test.ts`, `move-sessions.test.ts` (красные)

Кто: агент. Глубина review — `high`: перенос удаляет файлы человека.

## Что происходит и что делаем

1. **Файлы удалены наполовину, а сказано «the move was rolled back».** Edit Profile → Move to Full mode, worfy закрывается, пока идёт `git rm` или `git commit`. worfy шлёт SIGTERM всей группе процессов (`src/main/workflow/profile.ts:390`), git умирает, `profile-set` сигнал пропускает и откатывает. Флаги `removed`, `toCommitted`, `fromCommitted` в `harness/lib/workflow-move.cjs` ставятся только после удачного git, поэтому `undoMove` считает, что откатывать нечего, стирает marker и говорит «rolled back». Показано: из 7500 файлов на диске осталось 3749; при обрыве commit-а на принимающей стороне он остался, а `git status` показывает 7500 записей. `recoverMove` на такие следы рассчитан, но без marker-а не запускается.
   - Команда git, оборванная сигналом или кончившаяся неизвестно чем, не откатывается в этом процессе по флагам: marker остаётся, ответ говорит, что перенос прерван, следующий перенос (и форма) начинает с `recoverMove`. То же правило для любой неудачи git, после которой состояние не известно: `git rm` может удалить часть файлов и с обычным exit code 1. Решать по самому git и диску, а не по флагам.
   - `removed = true` до `git rm` ставить нельзя: откат через `git checkout` затрёт правку человека. Ни один путь не стирает и не перезаписывает файл, который изменил или добавил кто-то другой.
   - Слова «rolled back» — только когда обе стороны проверены и целы.
2. **Restart посреди переноса.** `idle()` (`src/main/update/idle.ts:71`) не считает идущий перенос работой: «Restart when idle» может закрыть worfy посреди него. Идущий перенос держит restart. Обычный Quit во время переноса: посмотреть, что делает `src/main/quit-grace.ts`, и ждать конца переноса, если это небольшое изменение; иначе хватит пункта 1, записать в «Итог». (`quit-grace.ts` меняет ticket 504: здесь только читать.)
3. **Открытая Product Session пишет в старую папку.** Её папка определяется при старте. После Move to Silent mode idle Product Session продолжает писать в `docs/product/` репозитория, который должен оставаться чистым, а worfy читает уже новую папку. Перенос отказывает, пока у Project-а открыта Product Session любой Vendor-ы и в любом состоянии, и просит закрыть её. Причина на английском, в духе соседних (`src/main/ipc/profile-edit.ts:457`).
4. **Session в git worktree вне корня Project-а** не останавливает перенос: `profile-edit.ts:455` сравнивает только пути. Взять Sessions, для которых `projectOfFolder` (`src/main/projects/project-of-folder.ts`) даёт этот Project, вместе с прежними.

## Готово, когда

- [x] Test-ы, красные без исправления: SIGTERM группе во время `git rm`, во время commit-а каждой стороны и во время `git add`; `git rm`, который удалил часть и вернул ошибку; после следующего `--move` обе стороны целы и все файлы на месте; правка человека, сделанная между обрывом и следующим переносом, не затёрта.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/profile-move-cut.test.ts` exit 0 · mac - · 689b7d908e6f5204c788369b19ca94ebbe37c396
- [x] Test-ы на пункты 2, 3 и 4, красные без исправления.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/profile-move.test.ts test/unit/update-idle.test.ts test/unit/edit-profile.test.tsx` exit 0 · mac - · 689b7d908e6f5204c788369b19ca94ebbe37c396
- [x] Прежние test-ы тронутых модулей и shell test-ы `profile-set*` зелёные; `docs/features/projects.md` говорит то же, что код.
  - evidence: test-run pass · `profile-set.test.sh`, `profile-set-move.test.sh`, `profile-set-move-recover.test.sh` exit 0 · mac - · 689b7d908e6f5204c788369b19ca94ebbe37c396
- [ ] CI PR-а зелёный.

## Где в коде

- `harness/lib/workflow-move.cjs`, `harness/bin/profile-set`, `src/main/ipc/profile-edit.ts`, `src/main/update/idle.ts`, `docs/features/projects.md`

## Итог

Подтвердились все четыре пункта.

1. **Файлы удалены наполовину, а сказано «rolled back».** Откат по флагам убран. Git, оборванный сигналом или не ответивший, ничего не откатывает: marker остаётся,
   ответ говорит «the move was interrupted», следующий перенос сначала чинит обе стороны. Git, который отказал сам, откатывается сразу, но решают index, commit и
   диск. Порядок один и тот же: сначала целиком восстановлена и проверена сторона, откуда файлы уходили, и только потом по одной удаляются копии, каждая после
   сравнения с оригиналом. Файл возвращается только на пустое место. Не вышло что-то одно — marker остаётся, ответ называет, что мешает, слов «rolled back» нет.
   Оборванный откат продолжает следующий перенос. Попутно нашлись и закрыты ещё четыре потери:
   - Ticket, изменённый и закоммиченный за время копирования, удалялся, а на новом месте лежала старая версия;
   - файл, появившийся на новом месте после проверки, перезаписывался копией;
   - `git rev-parse`, который не ответил, читался как «в ветке нет commit-ов»;
   - процесс, который держит lock переноса, умирал от того же SIGTERM, и рядом мог начаться второй перенос.
2. **Restart посреди переноса.** Идущий перенос держит «Restart when idle». Обычный Quit его не ждёт, это не маленькое изменение: `quit-grace.ts` ждёт вызовы Sessions не дольше
   60 секунд и со своим окном, а перенос может идти до 30 минут. Обрыв закрывает пункт 1. «Restart now» — то же, что Quit.
3. **Product Session.** Открытая Product Session любой Vendor-ы, idle тоже, останавливает перенос: «a Product Session of the Project is open, and it writes only to the folder it was
   started with: close it, then move the files».
4. **Session в git worktree вне корня** считается через `projectOfFolder`, вместе с прежними.

Форма после прерванного переноса перечитывает Profile и сразу показывает подсказку о нём.

Что стоит знать:

- Файл, недописанный из-за SIGKILL или отключения питания, следующий перенос примет за правку человека: откажет и назовёт его. Ничего не пропадёт, но убирать его надо руками.
- `index.lock`, оставленный git после SIGKILL, worfy не удаляет: он может быть чужим. Ответ называет файл.
- Commit человека на стороне, куда файлы приходят, во время неудачного переноса тоже оставляет marker до ручной правки.
- Session, запущенная уже во время переноса, не останавливается.
- Между последним сравнением и удалением или между проверкой ветки и `git rm` остаётся доля секунды, которую закрыть нечем.
- Test-ы обрыва на Windows пропускаются: там нет групп процессов. Shell test отката идёт и там.

На прежнем коде из первых 26 test-ов обрыва 24 красные. 35 mutant-ов нового кода красные: 25 в Harness-е, 10 в приложении; два сначала выжили, test-ы на них добавлены. gate fast и e2e не запускались.
