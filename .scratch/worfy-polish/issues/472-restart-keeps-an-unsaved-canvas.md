# 472 — Перезапуск ради Update не теряет Canvas, который не записался

Type: task
Status: done 2026-12-25T22:21Z
PR: #3482
Branch: worfy-polish/472
Blocked by: 464
Source: review ticket-а 464 (PR #3471), прочитано в коде 053d5a4f8; test-а ещё нет

Кто: агент. Глубина review — `medium`.

## Что происходит и что делаем

Сначала покажи пункт красным test-ом. Если он не подтвердился, исправления не делай и напиши почему.

После ticket-а 464 worfy знает, у каких Project-ов Canvas не записан на диск (`layoutStore().unsaved()`), и пробует снова. «Restart when idle» (`src/main/update/idle.ts`, `src/main/update/restart.ts`) этого не спрашивает: никто не работает, worfy перезапускается сам, и правки, о которых окно говорит «не сохранены», пропадают без человека.

1. Перезапуск, который ждёт покоя («Restart when idle», автоматический Update, roll back с ожиданием), ждёт и записи Canvas. Там, где окно показывает, чего он ждёт, названа и эта причина.
2. «Restart now», нажатый человеком, говорит до перезапуска, что Canvas такого-то Project-а не записан и правки пропадут, и спрашивает. Если окно с вопросом об этом уже есть у выхода из worfy, взять его, второго не делать.
3. Обычный выход человеком (`Quit`) — посмотреть, что с ним сейчас, и, если он тоже молчит, поступить так же, как в пункте 2.

Вечно Update это не держит: человек всегда может нажать «Restart now» и согласиться на потерю.

## Готово, когда

- [x] Test-ы на пункты 1–3, красные без исправления: запись отказывает — перезапуска нет; запись прошла — перезапуск идёт сам.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 -t <names of ci-scope.mjs>` over the 18 changed test files exit 0; with src of the base 25 of these tests are red · mac - · 9b6c07d54456e43af9d7333e9869eb6e4912c9b1
- [x] Прежние test-ы Update и выхода зелёные, mutant-ы красные. Страницы `docs/features` про Update и про хранение говорят то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` over 187 test files of the touched modules exit 0; 22 mutants red; `pnpm typecheck` exit 0; updates.md, canvas.md and storage-and-diagnostics.md read against the code · mac - · 9b6c07d54456e43af9d7333e9869eb6e4912c9b1
  - evidence: test-run pass · after review round 1: 187 test files of the touched modules, 6786 passed and 1 red under load (docs-folder-later.test.ts, a folder watcher outside this change; 6 of 6 green alone); the changed tests ten times exit 0; 23 more mutants red; typecheck and eslint exit 0 · mac - · bcf5e837629e4797a412f2c88a3c38995fcfb4b7
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3480 · - - · 107d5c6e28b7571157e68f3e491dc733311350c6

## Где в коде

- `src/main/update/idle.ts`, `src/main/update/restart.ts`, `src/main/quit-grace.ts`
- `src/main/layout/store.ts`

## Итог

- **Все три пункта подтверждены**: с `src` базы 25 test-ов красные. Обычный выход тоже молчал: `flushAll` на `will-quit` пробовал записать, а отказ уходил в log.
- **Перезапуск, который ждёт покоя** («Restart when idle», граница Wave), ждёт и Canvas. Незаписанный Canvas держит его, как работа (`idle` в `src/main/update/idle.ts`). Прямо перед запуском helper-а worfy ещё раз пишет все Canvas-ы: отказ, который до этого не был известен, тоже останавливает перезапуск. Записалось — перезапуск идёт сам, не позже чем через 2 секунды. Человека такой перезапуск не спрашивает.
- **Слова ожидания**: в toast-е и в Settings добавлено «every Canvas is saved». Если на границе Wave перезапуск три часа держал только Canvas, toast называет его, а не Wave.
- **«Restart now» и Quit спрашивают** в окне «Quitting worfy», которое у выхода уже было: «Restart / Quit without saving the Canvas?», Project-ы с причинами, Cancel в фокусе. Вопрос «Restart now» идёт до запуска helper-а, так что Cancel ничего не оставляет. Нет открытого окна — worfy его открывает; страница окна упала — загружает её снова. Выключение системы не спрашивает.

Что стоит знать:

- Roll back с ожиданием в коде нет: он отказывает, пока что-то работает. Если его держит только незаписанный Canvas, после своего диалога он спрашивает: «Roll back without saving the Canvas?». Сначала он отказывал и здесь, а Quit с согласием на потерю помогал не всегда: после старта автоматический архив снова меняет Canvas, запись снова отказывает, и версию, которая не может его записать, нельзя было покинуть.
- Пока стоит вопрос «Restart now» или roll back, нажатый Quit занимает его место и спрашивает о выходе, а перезапуска нет. Пока стоит любой вопрос, перезапуск сам не приходит.
- Согласие на «Restart now» действует и после конца трёх часов границы Wave. Если за это время готова другая сборка, нажатие отвечает отказом с причиной.
- Cancel вопроса «Restart now» не возвращает «Restart when idle», нажатый раньше: его снимает само нажатие «Restart now», как и до этого ticket-а. Ожидание на границе Wave продолжается.
- На диске, который не принимает ни одного файла worfy, перезапуск в Update и roll back невозможны и после согласия: не пишется `restart.json`. Так было и раньше. Quit работает.
- Состояние «ничего не работает» окно теперь берёт из памяти main: на полном диске `state.json` хранил старое, и окно не показывало «Restart when idle».

Проверено: 187 test-файлов затронутых модулей; изменённые test-ы по десять раз, как в CI; 22 mutant-а красные (один сначала выжил, test добавлен); `pnpm typecheck`; eslint изменённых файлов — всё exit 0.

Не проверено: окно приложения и вид вопроса на экране, e2e, настоящий полный диск, Windows (её проверит CI). Перезагрузку упавшей страницы держит только test, который читает `src/main/index.ts`. Весь набор и gate fast по брифу не запускались.

После review (раунд 1) закрыты семь замечаний: roll back спрашивает, согласие не пропадает молча, Quit не превращается в перезапуск, упавшая страница загружается снова, добавлены test-ы на `quitGrace.answer` и на Project, которого нет в списке, и поправка к ADR-0089 от 2026-12-25. Ещё 23 mutant-а красные (один сначала выжил, test добавлен). Те же 187 файлов: 6786 зелёных и один красный под нагрузкой, `test/contract/docs-folder-later.test.ts` (слежение за папкой, этот ticket его не трогает); отдельно он зелёный 6 раз из 6.
