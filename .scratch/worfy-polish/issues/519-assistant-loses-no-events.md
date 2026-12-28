# 519: Assistant не теряет события: пробуждение без ответа, отказ Limits, один нечитаемый файл

Type: task
Status: done 2026-12-28T07:15Z
PR: #3589
Blocked by: None — can start immediately
Source: поиск ошибок 2026-12-28, область «assist», head `17d054100`

Кто: агент. Глубина review — `high`: пункты, которые Assistant должен рассказать человеку. Номера строк — по этому head, пути от `src/main/assistant/`.

## Что получает человек

Mac открыли утром без сети: когда сеть вернулась, Assistant рассказывает о ночных событиях, а не молчит о них. Один испорченный файл Project-а не усыпляет его для
остальных, а неудачное сообщение не оставляет в Chat вечные три точки.

## Что делаем

1. **[med] Пробуждение без ответа теряет свои пункты.** `wake/planner.ts:240-257` пишет `delivered` и `morningDay` до старта Session, а исход из `session/runner.ts:166-179`
   (`no-answer`, `failed`, `stopped`) назад не приходит. То же при выходе из worfy посреди пробуждения и при сообщении человека, которому отказали Limits.
   При любом исходе, кроме `answered`, вернуть пункты в ждущие; повторить не раньше сброса Limits, иначе через `BATCH_SPACING_MS`; дать предел повторов, чтобы пункт, на котором
   Session падает всегда, не тратил дневной предел; строка в log. Перезапуск посреди пробуждения — тот же случай: метка «в пути» пишется на диск.
   Ticket worfy-assistant/06 (решение 11) оставлял пробуждение переданным, только если Session не стартовала. Здесь Orchestrator решил 2026-12-28: переданным оно
   считается, когда на него ответили.
2. **[med] Отказ Limits, который получил сам Assistant, worfy не запоминает** (`../vendors/claude/assistant-session.ts:153`, `session/lane.ts:121-126`). Передавать сообщения этого запроса в
   `appLimits().recordSdkMessage`, как `terminal-ai/assist.ts:539`.
3. **[med] Один нечитаемый `assistant-items.json` останавливает пробуждения по всем Project-ам** (`home/joined-app.ts:65`; по коду так же `window/view.ts:346`). Ловить ошибку по каждому
   Project-у, строка в log один раз; его отметки в `wake.json` не стирать.
4. **[med] Сбой записи `wake.json` оставляет «пишет…» навсегда** (`window/view.ts:998`, `wake/planner.ts:235-238`, `wake/loop.ts:136`). В `userMessage` planner-а сбой записи — строка в log, а сообщение
   уходит, как сделано для `noteWake`.
5. **Подозрения, проверить:** `session/lane.ts:90` — `await start()` вне предела 15 минут; `session/chat.ts:255` — записи памяти, не вошедшие в 32 000 знаков, помечены рассказанными;
   `summary/digest.ts` — имя Project-а не входит в `mark`. Неподтверждённое — в «Итог» с причиной.

## Готово, когда

- [ ] Test на каждый пункт 1–4, красный без исправления; для пункта 1 — каждый исход, выход посреди пробуждения, предел повторов и то, что рассказанное не рассказывается дважды.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs <82 test files of the touched modules>` exit 0 · mac - · f5aee5e9a540eef204314aef68ec5ab7058f7872
  - evidence: test-run pass · `node scripts/vitest-electron.mjs <87 test files of the touched modules and the guards>` exit 0 · mac - · a5361b5e6ab8031f2d19ca63a47cd62d7e33472f
  - evidence: test-run pass · `node scripts/vitest-electron.mjs <87 test files of the touched modules and the guards>` exit 0 · mac - · b9b5d06876cf360fde316aecac576e906d8fbc36
  - evidence: review pass · PR #3558 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] Каждое подозрение подтверждено test-ом и исправлено или записано в «Итог».
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/assistant-session.test.ts test/unit/assistant-chat.test.ts` exit 0 · mac - · f5aee5e9a540eef204314aef68ec5ab7058f7872
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/assistant-session.test.ts test/unit/assistant-chat.test.ts --repeats 9` exit 0 · mac - · a5361b5e6ab8031f2d19ca63a47cd62d7e33472f
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/assistant-session.test.ts test/unit/assistant-chat.test.ts` exit 0 · mac - · b9b5d06876cf360fde316aecac576e906d8fbc36
  - evidence: review pass · PR #3558 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] `docs/features/assistant.md` говорит то же, что код; `node scripts/check-feature-docs.mjs` — exit 0.
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0 · mac - · b43328d7c4e64aba58fb847bd71fc56f08bf3b23
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0 · mac - · a5361b5e6ab8031f2d19ca63a47cd62d7e33472f
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0 · mac - · b9b5d06876cf360fde316aecac576e906d8fbc36
  - evidence: review pass · PR #3558 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/assistant/wake/`, `src/main/assistant/session/`, `src/main/vendors/claude/assistant-session.ts`; по одному месту в `home/joined-app.ts` и `window/view.ts`

## Итог

Пункты 1–4 подтвердились и исправлены. Из трёх подозрений подтвердились два, одно нет.

1. **Пробуждение без ответа.** Пункт считается рассказанным (`delivered`), только когда Session ответила. До ответа пробуждение лежит в `wake.json` в поле
   `underWay`: его пункты не уходят с другим пробуждением, второе утреннее не идёт. При любом другом исходе пункты снова ждут, утреннее пробуждение повторяется
   утренним.
   - Попытку считает то, чем кончилась её Session. Мимо дневного предела идёт только попытка после внешней причины (Limits, сеть, сервис, вход, Claude Code не
     стартовал): после сброса Limits или раз в час, всё, что ждёт, вместе. Не считается она, только если её кончила снова внешняя причина. Старт, который не
     вышел, отнесён к внешним: Session не было, и токены не потрачены. Новый срочный пункт не ждёт: он уходит сразу и считается как обычное пробуждение.
   - Session упала или вышла за время: через час её пункты идут половинами, по одной Session за раз, пока виновный не останется один. 20 пунктов с одним плохим — не
     больше 13 Session-ов, со случайным сбоем — 3 вместо 21. Порядок и размер половин выбраны без владельца.
   - Пункт, сломавший в одиночку три Session (`WAKE_TRIES_MAX`), не брошен: он идёт не чаще раза в сутки (`TRY_AGAIN_MS`) и только пока истрачено меньше половины
     дневного предела. Остальные его не ждут. Цена: при пределе 1 сам он больше не пробуется, и новое событие в нём его не торопит.
   - Больше трёх сломанных подряд без ответа — пауза удваивается, до суток: 20 пунктов, которые ломают всё, стоят до 8 Session-ов в первый день и не больше 2 с третьего.
   - Об этом Chat говорит один раз, пока Session не ответит: какой пункт сломал три Session или что ломаются все подряд.
   - Выход из worfy — не неудача: следующий запуск берёт пункты сразу. Попытка мимо предела тогда считается: её Session могла поработать.
   - Сообщение человека берёт сразу то, что задержала внешняя причина, и не берёт пункт, на котором Session ломалась. Его ответ снимает и отметку `escalated`.
   - Время, записанное часами, которые спешили (`lastWakeAt`, пауза, ожидание пункта), приводится к текущему и записывается: прежде batch не уходил никогда.
2. **Отказ Limits.** Запрос Assistant-а передаёт сообщения SDK в `appLimits()` через `observedByLimits` (`src/main/agent/limits.ts`). Так же
   исправлены проверка Slack и Jira и запросы Summary и narrator-а.
3. **Нечитаемый файл Project-а.** `ScopeReads` (`src/main/assistant/core/scope-reads.ts`) читает каждый Project отдельно: ошибка стоит только его пунктов, в log одна
   строка, отметки остаются. Им пользуются решение о пробуждении, раздел Assistant-а, закрытый список и `items_list`; последний называет пропущенный Project в `notRead`.
   Пока Project не читается, следующий look через минуту: события о нём не придёт.
4. **Сбой записи.** Сообщение человека уходит и без `wake.json`; файл пишет следующий look. То же с ответом: если `window.json` не пишется, ожидание в Chat кончается в памяти, и текст пробуждения виден.
5. **Подозрения.**
   - `session/lane.ts`, подтверждено: старт Claude Code теперь входит в 15 минут, а поднявшийся позже закрывается.
   - `session/chat.ts`, подтверждено: записи памяти, не вошедшие в сообщение, идут со следующим.
   - `summary/digest.ts`, не подтвердилось: имя Project-а — последняя часть его пути, а id — это имя и hash пути (`src/main/projects/store.ts`). Переименования нет, другое имя
     значит другой id, и id записей меняются вместе с ним.

Форма `wake.json`: три новых необязательных поля, прежний файл читается; поправка в ADR-0005.

Тот же недочёт осталось исправить в файлах вне этого Ticket-а:

- `src/main/vendors/claude/one-shot.ts` (черновик ответа, Code stories, запросы Jira) не передаёт отказ Limits в worfy.
- `src/main/ipc/assistant-home.ts:178,207`: один нечитаемый Project срывает весь ответ для Linked machine.

Два прежних test-а в `test/unit/assistant-window-app.test.ts` падали с `--repeats 9` и до этого Ticket-а; исправлены.

Проверка: 13 mutant-ов первого круга, 19 второго и 16 третьего, test-ы красные на каждом. С настоящим Claude Code и в окне worfy не проверялось.
