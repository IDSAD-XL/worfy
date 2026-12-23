# 308 — Черновик и очередь, попавшие в другую Session, не теряют значения Masking

Type: task
Status: done 2026-12-23T02:35Z
PR: #3309
Branch: worfy-polish/308
Blocked by: 306
Source: чтение Masking на main `8bd2248ac` агентом Orchestrator-а, 2026-12-23; test, который это показывает, красный

Кто: агент. Глубина review — `medium`.

## Что происходит

Черновик хранится по Node (`src/renderer/session/drafts.ts`), таблица Masking — по id Session. Когда на Node приходит
другая Session, placeholder из черновика ничего не значит, а новая Session выдаёт тот же номер другому значению.

1. Вставить в поле Orchestrator-а текст с `alice@example.com` (уровень с Contacts), не отправлять. Нажать «New Orchestrator
   Session» или дождаться новой Session под следующую Wave. Вставить `bob@example.com`: он тоже `‹EMAIL_1›`. С «Send as is»
   модель получает bob вместо alice.
2. То же у новой Session, где ещё не было хода, после перезапуска worfy: Node запоминает id только на `init`.
3. Очередь (`adoptQueue`): сообщение прежней Session с `‹EMAIL_1›` (alice) уходит в новую, и следующее сообщение с
   `‹EMAIL_1›` там значит bob. Модель считает их одним человеком.

Путь 3 и таблица показаны test-ом на уровне Session, путь через Node и поле прочитан по коду: начать с красных test-ов.

## Что делаем

Новая Session того же Node начинает с копии таблицы прежней, как fork в 304 (`copyTable`). Для Session без хода Node
должен найти её таблицу после перезапуска. Чистка таблиц (`pruneWithoutHistory`) не удаляет таблицу, пока на неё
ссылается черновик Node. Если выбран другой путь, причина — в «Итоге».

## Готово, когда

- [ ] Contract test-ы на пути 1, 2 и 3, на Claude Code и на Codex: значение черновика и очереди прежнее, у нового значения новый номер.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/masking-next-session.test.ts test/contract/masking-store.test.ts test/contract/app-registry-masking.test.ts test/contract/node-sessions.test.ts --repeats 9` exit 0 · mac - · 72672ac04ad756ee6213e79144712efd031834e6
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/masking-next-session.test.ts test/contract/masking-store.test.ts test/contract/app-registry-masking.test.ts test/contract/node-sessions.test.ts test/contract/masking-send.test.ts --repeats 9` exit 0 · mac - · d914726d4acacfa20fe53b117780d1f13979dc4f
- [ ] «Send as is» отдаёт модели то значение, которое человек видел в поле.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/masking-next-session.test.ts test/contract/masking-store.test.ts test/contract/app-registry-masking.test.ts test/contract/node-sessions.test.ts --repeats 9` exit 0 · mac - · 72672ac04ad756ee6213e79144712efd031834e6
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/masking-next-session.test.ts test/contract/masking-store.test.ts test/contract/app-registry-masking.test.ts test/contract/node-sessions.test.ts test/contract/masking-send.test.ts --repeats 9` exit 0 · mac - · d914726d4acacfa20fe53b117780d1f13979dc4f
- [ ] Новая Session, у которой не было ни черновика, ни очереди с placeholder-ами, начинает как сейчас, или в «Итоге» сказано, почему иначе.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/masking-next-session.test.ts test/contract/masking-store.test.ts test/contract/app-registry-masking.test.ts test/contract/node-sessions.test.ts --repeats 9` exit 0 · mac - · 72672ac04ad756ee6213e79144712efd031834e6
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/masking-next-session.test.ts test/contract/masking-store.test.ts test/contract/app-registry-masking.test.ts test/contract/node-sessions.test.ts test/contract/masking-send.test.ts --repeats 9` exit 0 · mac - · d914726d4acacfa20fe53b117780d1f13979dc4f
- [ ] Mutant-ы красные: таблица не копируется; чистка удаляет таблицу живого черновика.
  - evidence: test-run pass · `python3 mut.py` 23 mutants, each run of the tests exit 1 · mac - · 72672ac04ad756ee6213e79144712efd031834e6
  - evidence: test-run pass · `python3 mut.py R2` 4 more mutants after the review, each run of the tests exit 1 · mac - · d914726d4acacfa20fe53b117780d1f13979dc4f
- [ ] `docs/features/masking.md` говорит, что происходит с черновиком и очередью при смене Session.
  - evidence: commit pass · worfy-polish/308: the next Session of a Node takes over the Masking table of the last one · - - · 72672ac04ad756ee6213e79144712efd031834e6
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3302 · - - · 0d38a3bc8c7d061bb1c8b41159665a475eb8176b

## Где в коде

- `src/main/agent/orchestrator.ts`, `src/main/agent/session.ts` — `adoptQueue`
- `src/main/agent/node-sessions.ts` — id Session на Node
- `src/main/masking/store.ts` — `copyTable`, `pruneWithoutHistory`
- `src/renderer/session/drafts.ts`

## Итог

Все три пути воспроизведены на Claude Code и на Codex через настоящие Orchestrators, NodeSessions, Layout store и registry:
на прежнем коде 15 из 19 test-ов `test/contract/masking-next-session.test.ts` красные.

Теперь новая Session Node начинает с полной таблицы последней Session этого Node. Прежний placeholder значит то же, новое
значение получает свободный номер, «Send as is» отдаёт то, что человек видел в поле, и в сообщении из переданной очереди тоже.

- **Как main находит таблицу.** В store появилась запись `node:<Project>/<Node>`: id последней Session с таблицей. Она
  нужна Session без хода, id которой Node не хранит. Запись пишет `SessionMasker`; на Codex она переходит на id thread-а.
  У Node, где ничего не маскировали, в store не пишется ничего.
- **Почему копия всем, а не только при черновике.** Черновик знает только renderer, и чтобы main узнал о нём, нужен новый
  канал и порядок «черновик сообщён раньше, чем Session сменилась», в том числе при выходе из worfy. Копия этого не требует.
- **Session, которую продолжают после другой.** Autopilot взял новую Session на Wave, хода в ней не было, и Orchestrator
  вернулся к прежнему разговору: тот забирает и замаскированное за это время. Свои номера он сохраняет, их видела модель.
- **Другой Vendor или account** у Orchestrator-а — тот же Node, таблица переходит.
- **Чистка** не трогает таблицу последней Session Node, пока Node на Canvas. Node удалён или в архиве — его черновиков нет,
  и таблица живёт по transcript-у, как раньше. Project вне списка: таблица остаётся, черновики вернутся вместе с ним.
- **Диск не принял запись.** Session работает, значения верны из памяти, копия пишется при следующем обращении, а Node до
  этого называет прежнюю Session.
- **Свежий Node, run расписания, другой Project, Session без Node** начинают с пустой таблицы.

Цена:

- **Session без черновика тоже начинает иначе**: номера идут дальше, первый email после `‹EMAIL_1›` будет `‹EMAIL_2›`.
- **Значения живут дольше.** На Node Orchestrator-а, который не удаляют, — пока живёт Project, а не пока живёт transcript.
  Раньше таблица уходила вместе с ним. Файл тот же, 0600, к модели и на Linked machine значения не идут.
- **Файл растёт.** Копия есть у каждой Session, пока жив её transcript. Замер: 2000 значений и 100 Session — 9 MB, старт
  Session 80 ms, вставка 26 ms; по 5 новых значений в 300 Session подряд — 10 MB и 70 ms, по 20 — 42 MB и 280 ms (замер
  review). С 20 MB нужна одна таблица на Node: `shortcut:` стоит у `MaskingStore`.

Осталось: разговор, к которому вернулись, мог получить номер, пока шла Session после него, — только если Linked machine
в это время прочла его историю и нашла новое значение. Тогда placeholder черновика с тем же номером покажет значение этого
разговора. Черновик в поле человек видит до отправки. Сообщение очереди уходит в этот разговор без показа (`relaunch`), и
модель примет placeholder за другое значение; «Send as is» чужое значение не откроет, уйдёт placeholder (`sameValue`).

После review: сообщение очереди, в котором замаскирован только вложенный файл, уходило в следующую Session (и после
перезапуска worfy) без строки для модели: новый masker не знал копий прежнего. Так было и на main. Теперь копия
узнаётся по папке, нового поля в store нет. Добавлен и test на строку для модели после взятой таблицы, хода без
placeholder-а и перезапуска.

Вне «Где в коде»: `src/main/agent/session/masking.ts`, `session/registry.ts`, `session-settings.ts` (Node в `SessionLaunch`),
`app-registry.ts`, `src/shared/masking/placeholders.ts`, фраза в `docs/features/sessions.md`. `session.ts` и `drafts.ts` не
изменены. В `test/contract/node-sessions.test.ts` три ожидания launch-а называют Node.

gate fast не запускался: полный run делает CI. Настоящие Claude Code и Codex, собранное приложение и Windows локально не
проверялись; поле ввода с новой Session — по коду (`agent.maskingInput` спрашивается заново на каждый id Session).
