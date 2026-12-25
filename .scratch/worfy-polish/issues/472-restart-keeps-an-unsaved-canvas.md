# 472 — Перезапуск ради Update не теряет Canvas, который не записался

Type: task
Status: claimed 2026-12-25T20:07Z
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
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/update/idle.ts`, `src/main/update/restart.ts`, `src/main/quit-grace.ts`
- `src/main/layout/store.ts`

## Итог

- **Все три пункта подтверждены**: с `src` базы 25 test-ов красные. Обычный выход тоже молчал: `flushAll` на `will-quit` пробовал записать, а отказ уходил в log.
- **Перезапуск, который ждёт покоя** («Restart when idle», граница Wave), ждёт и Canvas. Незаписанный Canvas держит его, как работа (`idle` в `src/main/update/idle.ts`). Прямо перед запуском helper-а worfy ещё раз пишет все Canvas-ы: отказ, который до этого не был известен, тоже останавливает перезапуск. Записалось — перезапуск идёт сам, не позже чем через 2 секунды. Человека такой перезапуск не спрашивает.
- **Слова ожидания**: в toast-е и в Settings добавлено «every Canvas is saved». Если на границе Wave перезапуск три часа держал только Canvas, toast называет его, а не Wave.
- **«Restart now» и Quit спрашивают** в окне «Quitting worfy», которое у выхода уже было: «Restart / Quit without saving the Canvas?», Project-ы с причинами, Cancel в фокусе. Вопрос «Restart now» идёт до запуска helper-а, так что Cancel ничего не оставляет. Нет открытого окна — worfy его открывает. Выключение системы не спрашивает.

Что стоит знать:

- Roll back с ожиданием в коде нет: он отказывает, пока что-то работает. Так же он отказывает при незаписанном Canvas, и причина это называет. Выход для человека — Quit с согласием на потерю и roll back после старта.
- Cancel вопроса «Restart now» не возвращает «Restart when idle», нажатый раньше: его снимает само нажатие «Restart now», как и до этого ticket-а. Ожидание на границе Wave продолжается.
- На диске, который не принимает ни одного файла worfy, перезапуск в Update невозможен и после согласия: не пишется `restart.json`. Так было и раньше. Quit работает.
- Состояние «ничего не работает» окно теперь берёт из памяти main: на полном диске `state.json` хранил старое, и окно не показывало «Restart when idle».

Проверено: 187 test-файлов затронутых модулей; изменённые test-ы по десять раз, как в CI; 22 mutant-а красные (один сначала выжил, test добавлен); `pnpm typecheck`; eslint изменённых файлов — всё exit 0.

Не проверено: окно приложения и вид вопроса на экране, e2e, настоящий полный диск, Windows (её проверит CI). Весь набор и gate fast по брифу не запускались. ADR-0089 (пункт 5, поправка от 2026-12-24) перечисляет, чего ждёт «Restart when idle»; Canvas там не назван, поправку бриф не заказывал.
