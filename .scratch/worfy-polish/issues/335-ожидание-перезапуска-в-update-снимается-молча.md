# 335 — «Restart when idle» снимается молча после одного сбоя сети, а «Restart now» не говорит об отказе

Type: task
Status: done 2026-12-23T18:05Z
PR: #3335
Branch: worfy-polish/335
Blocked by: —
Source: поиск дефектов 2026-12-23 на 68c2c060f; воспроизведено красными test-ами

Кто: агент. Глубина review — `medium`.

## Что происходит

1. Сборка готова, Session работает, человек жмёт «Restart when idle» и уходит. В момент тишины worfy сравнивает сборку с запущенной
   через GitHub. Один запрос не прошёл (сеть после сна, лимит запросов), и `src/main/update/restart.ts` снимает ожидание, как при
   любом отказе, кроме `busy`. Перезапуска нет ни сейчас, ни при следующей тишине, причина только в log. То же, если в этот момент
   «Update automatically» собирает следующий commit.
2. «Install updates at a Wave boundary» после такого сбоя через 3 часа говорит, что Wave не закончилась, хотя она закончилась.
3. «Restart now» в popover version chip и в «What's new» при отказе закрывает popover и молчит. Те же кнопки в toast и Settings
   причину показывают.
4. Найдено на review, есть и на main: Orchestrator-у сказано закончить Wave ради Update A, а до перезапуска готовой стала сборка B.
   Список Projects начинается заново, Project с законченной Wave в него не попадает, и его Orchestrator после перезапуска не получает
   «continue».

## Что делаем

- Отказы делим на временные (сравнение не удалось, идёт сборка) и окончательные. Временный оставляет ожидание; worfy пробует снова с
  паузой, а не на каждую тишину подряд. Собралась следующая сборка — ожидание относится к ней.
- Окончательный отказ снимает ожидание и показывает toast с причиной.
- Граница Wave: тот же повтор; toast о 3 часах — только когда Wave правда идёт.
- Chip и «What's new» показывают причину отказа тем же toast-ом, что остальные кнопки.
- Projects, которым сказано об Update A, остаются в списке, когда готовой становится B: «continue» они получают после перезапуска в B.
- worfy-update 04 и 06 («Решено без владельца») записали log вместо текста: сказать в «Итоге», что здесь это меняется.

## Готово, когда

- [ ] Test-ы: сбой сравнения, потом успех — один перезапуск; идёт сборка — перезапуск в неё; окончательный отказ — toast; ожидание отменено человеком — повторов нет.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/update-restart.test.ts test/unit/update-toasts.test.tsx --repeats 9` exit 0 · mac - · 0dae0164c2019bc5d4b3cebb819b191f7d14b3ec
  - evidence: test-run pass · node scripts/vitest-electron.mjs test/contract/update-restart.test.ts test/unit/update-toasts.test.tsx --repeats 9 exit 0 · mac - · f0b44731ef6f40316e11edf0e9ee96ca144201f8
- [ ] Test границы Wave: сбой сети не даёт ложных слов о Wave.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/update-wave-boundary.test.ts --repeats 9` exit 0 · mac - · 0dae0164c2019bc5d4b3cebb819b191f7d14b3ec
  - evidence: test-run pass · node scripts/vitest-electron.mjs test/contract/update-wave-boundary.test.ts --repeats 9 exit 0 · mac - · f0b44731ef6f40316e11edf0e9ee96ca144201f8
  - evidence: test-run pass · node scripts/vitest-electron.mjs test/contract/update-wave-boundary.test.ts --repeats 9 exit 0 · mac - · 9f8a71f93826c479ae32384cdbebf3cdbb46d7d3
  - evidence: test-run pass · node scripts/vitest-electron.mjs test/contract/update-wave-boundary.test.ts --repeats 9 exit 0 · mac - · f1f3b5d2bf393a0ba8ced6b56f9da1e8c34e948f
- [ ] Test chip-а и «What's new» с отказом.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/update-chip.test.tsx test/unit/whats-new-view.test.tsx --repeats 9` exit 0 · mac - · 0dae0164c2019bc5d4b3cebb819b191f7d14b3ec
- [ ] `docs/features/updates.md` обновлена. Mutant-ы красные.
  - evidence: test-run pass · `python3 mutants.py` 17 mutants of restart.ts, wave-boundary.ts, store.ts and toasts.ts, all red · mac - · 0dae0164c2019bc5d4b3cebb819b191f7d14b3ec
  - evidence: test-run pass · python3 mutants2.py 36 mutants of review round 1, all red · mac - · f0b44731ef6f40316e11edf0e9ee96ca144201f8
  - evidence: test-run pass · python3 mutants3.py 19 mutants of review round 2, all red · mac - · 9f8a71f93826c479ae32384cdbebf3cdbb46d7d3
  - evidence: test-run pass · python3 mutants4.py 7 mutants of begin() in wave-boundary.ts, all red · mac - · f1f3b5d2bf393a0ba8ced6b56f9da1e8c34e948f
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3332 · - - · 478805a19cfd0e580fc8523c4e0890a8a60c94ba

## Где в коде

- `src/main/update/restart.ts`, `src/main/update/wave-boundary.ts`
- `src/renderer/update/toasts.ts`, `src/renderer/update/update-signal.ts`

## Итог

- **Временные отказы**: GitHub не сравнил сборки, собирается следующая, готовой стала другая, открыт диалог отката. Ожидание остаётся, worfy
  пробует снова через 1, 2, 4, 8 и дальше каждые 15 минут, когда ничего не работает. Каждая попытка — один запрос, без входа GitHub даёт 60
  в час. Перезапуск идёт в ту сборку, которая готова в этот момент.
- **Остальные отказы** снимают ожидание и показывают toast «worfy did not restart: <причина>». Если на ответ ждёт нажатие, причину
  показывает его окно, второго toast-а нет.
- **Граница Wave** повторяет так же. Отказ «Restart now» ожидание границы не отменяет: worfy ставит его снова. Отмена человеком окончательна
  для этого Update. Предел в 3 часа остался: согласие владельца дано на него.
- **Конец 3 часов** всегда назван. Мешала работа — toast о Wave. Тишина была, а перезапуск не удался, — toast с этой причиной.
  Ожидание отменил человек — toast говорит об отмене. Молчит он, только если причина уже показана или ждёт «Restart when idle» самого человека.
- **Projects прежнего Update** остаются в списке, если следующая сборка стала готовой, пока шло ожидание прежней. Их Orchestrator-ы
  получают «continue» после перезапуска в неё. У каждой сборки свои полные 3 часа, и цепочка сборок Project из списка не убирает: его
  Orchestrator всё ещё ждёт. Запись, чьи 3 часа вышли, списка не передаёт. После установки Update и при выключенной настройке он стирается.
- **Chip и «What's new»** показывают причину тем же toast-ом, что остальные кнопки (`restartTelling` в `store.ts`).
- **Попутно**: отменённое и сразу поставленное снова ожидание больше не снимается ответом на прежний запрос. Так граница Wave могла потерять
  перезапуск, когда сборку сменила следующая.

**Что это меняет в решённом раньше.** worfy-update 04 («любой другой отказ снимает его со строкой в log main») и 06 («отказ `update.restart`
пишется в console») записали log вместо текста. Теперь временный отказ ожидание не снимает, а об остальных говорит toast. Строка в log
main осталась, в console окна больше нет.

**Пределы.** Работу Wave от работы человека worfy не отличает. Если после отказа сети прошла пауза (от 1 до 15 минут) и что-то снова
работает, конец 3 часов говорит о Wave. Settings не показывает, что GitHub уже отказал: текст ожидания заранее называет и ответ GitHub. После
отказа «Restart now» в полной тишине по причине, которая сама не пройдёт, worfy не пробует снова: причину показал ответ на нажатие, и её же
назовёт конец 3 часов.

Кроме файлов из «Где в коде» изменены `src/shared/ipc/update.ts` и `src/main/ipc/update.ts` (причина доходит до окон в снимке) и
`src/renderer/update/store.ts`. gate fast не запускался: полный run делает CI. Окно Electron не открывалось.
