# 517: Остатки 511: старое сообщение после «Checked, include», полное имя ветки, Profile без перезапуска

Type: task
Status: done 2026-12-28T07:15Z
PR: #3589
Blocked by: 511
Source: review Ticket-а 511, раунд 2, 2026-12-28 (PR #3548, head `2fc3cf0f6`); пункт 5 — находка автора 511

Кто: агент. Глубина review — `medium`. Номера строк — по этому head.

## Что получает человек

После удачного «Checked, include» прежнее «Could not include Ticket 02» исчезает, а изменённый Profile действует сразу, без перезапуска worfy.

## Что делаем

1. **Старое сообщение** (`src/main/autopilot/run.ts:3085`, `:3113`). Первый щелчок не удался, второй удался, а причина первого остаётся в статусе и закрывает текст
   ожидания. Снимать её при успехе.
2. **Инвариант I3** (`test/autopilot-invariants.ts:176`) пропускает любое число одинаковых строк `claimed` после `run-continued` или с `unread`. Разрешить один повтор
   на Ticket.
3. **Полное имя ветки** (`harness/bin/preflight:474`). `worktree.base: refs/heads/develop` worfy читает как `develop`, а preflight отвечает BLOCKED. Понимать одинаково.
4. **Комментарий** `src/main/changes/base.ts:7` говорит «The order is the Harness preflight's»: это уже не так.
5. **Profile без перезапуска.** Изменённые `worktree.base`, `workflow.finish` и `tickets.root` действуют только после нового запуска наблюдения за Project-ом. Проверить и
   перечитывать их при изменении Profile-а.

## Готово, когда

- [ ] Test на пункты 1, 3 и 5, красный без исправления; test, который показывает, что I3 ловит второй повтор.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 <new and changed tests of 517>` exit 0 · mac - · 84737855c1a43fa6ddcfe806ddc4bf5a470353e2
  - evidence: test-run pass · `bash harness/bin/tests/preflight.test.sh` exit 0 · mac - · 84737855c1a43fa6ddcfe806ddc4bf5a470353e2
  - evidence: review pass · PR #3564 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] `docs/features/` и `harness/profiles/README.md` говорят то же, что код; `node scripts/check-feature-docs.mjs` — exit 0.
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0 · mac - · 84737855c1a43fa6ddcfe806ddc4bf5a470353e2
  - evidence: review pass · PR #3564 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/autopilot/run.ts`, `test/autopilot-invariants.ts`, `harness/bin/preflight`, `src/main/changes/base.ts`, `src/main/workflow/watch.ts`

## Итог

Все пять пунктов подтвердились, пункт 5 — красным test-ом до исправления.

1. **Старое сообщение.** Причина неудачного «Checked, include» теперь хранится отдельно и стоит поверх сообщения Run-а. Когда Ticket включён, она исчезает, и снова видно
   то, что было под ней, например текст ожидания. Успех с другим Ticket-ом её не трогает. То же верно для Run-а, который уже остановлен.
2. **I3.** Строка `claimed` может повториться один раз на Ticket после `run-started` или `run-continued` либо с `unread`; счёт начинается заново с `run-continued` и с
   каждой `wave-started`, потому что непрочитанную ветку Run отмечает в конце каждой Wave. Повтор прямо перед `side-effects-checked` считается отдельно: его пишет каждое нажатие.
3. **Полное имя ветки.** Preflight читает `refs/heads/develop`, `refs/remotes/origin/develop` и `refs/remotes/upstream/dev` так же, как worfy: с `origin` и без него.
4. **Комментарий** в `src/main/changes/base.ts` и страница `changes.md` говорят, чем порядок отличается от preflight-а.
5. **Profile без перезапуска.** worfy раз в 2 с смотрит на `profile.json` Project-а. Если Profile говорит другое, watch Project-а создаётся заново для тех же
   подписчиков, и окна получают разницу. Документы, Epic overview и Results узнают об этом тем же путём, что и о движении main. Пока изменённый Profile сломан, удалён
   или не отвечает, действует прежний.

Найдено по дороге и исправлено: фоновая задача остановленного Run-а заканчивалась после «Checked, include», и пометка Unknown side effects возвращалась, а Ticket
пропадал из тех, что возьмёт следующий Run. Test был красным без исправления.

Почему проверка по времени файла, а не chokidar: на Windows папку, в которой watch держит handle, нельзя переименовать, а Harness переименовывает папку Profile-а.

Что стоит знать:

- Удалённый или отключённый от Project-а Profile подхватывается по-прежнему только после перезапуска: действует прежний.
- Изменение реестра Harness-а (`gate/config.json`) без изменения `profile.json` не замечается.
- `land` и guard полного имени ветки в `worktree.base` не понимают. Это вне списка файлов Ticket-а.
- Короткое имя без `origin/` (`develop`) в репозитории с `origin` preflight по-прежнему блокирует, а worfy читает как `origin/develop`.

Mutant-ы: 26, красные 24. Один показал лишнее условие в preflight, оно удалено. Второй — `clearTimeout` при закрытии watch-а: без него последний взгляд сам
видит, что watch закрыт, и ничего не делает. gate fast, e2e, окно приложения и Windows не запускались.
