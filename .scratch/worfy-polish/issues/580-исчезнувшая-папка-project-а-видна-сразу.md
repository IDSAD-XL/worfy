# 580: Перенесённая папка Project-а или вынутый диск видны сразу

Type: task
Status: done 2026-12-29T20:04Z
PR: #3648
Blocked by: None — can start immediately
Source: остатки review batch-ей 62 и 63, 2026-12-28 (номера строк — по голове batch-а 63, перечитать перед правкой)

Кто: агент. Глубина review — `medium`.

## Что случилось

Ticket 572 научил Acceptance замечать, что папки Project-а больше нет. Canvas и Needs you узнают об этом только при следующем чтении: `src/main/workflow/watch.ts` ждёт событий внутри папки, а когда папку перенесли целиком или вынули диск, событий нет. После возврата диска слежение может не возобновиться.

Рядом такой же случай: `items()` в `src/main/ipc/assistant-home-acts.ts` читает пункты всех Project-ов подряд. Один нечитаемый Project ломает `assistantHome.act` и `assistantHome.serve` для остальных.

## Что получает человек

Project без папки назван сразу, а после возврата диска работает без перезапуска worfy. Один сломанный Project не мешает Assistant-у на двух машинах.

## Что делаем

1. `watch.ts` раз в минуту смотрит, на месте ли сама папка Project-а, и сообщает об исчезновении и возврате тем же путём, что и о Workflow folder. После возврата слежение ставится заново.
2. `items()` пропускает Project, пункты которого не читаются, и отвечает по остальным; пропущенный назван в `notRead`, как в `assistant-home.ts`.

## Готово, когда

- [ ] Папку перенесли, папку вернули, диска нет при старте: test на каждый случай, красный без исправления.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 -t "ticket 572|no event tells" test/contract/project-folder-later.test.ts test/contract/acceptance-service.test.ts` exit 0 · mac - · 0ff81aefc0276cb6d4423fa3543a947079c8aeaf
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 -t "ticket 572|no event tells" test/contract/project-folder-later.test.ts test/contract/acceptance-service.test.ts` exit 0 · mac - · e6df90b47309945cf11e4e895335eae55ff4cd1b
  - evidence: review pass · PR #3638 · - - · b4dfae37d23a0e1a7c17c5aee98f7b2ea128473f
- [ ] Один нечитаемый Project: `act` и `serve` остальных работают; test.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 -t "ticket 580" test/contract/assistant-home-acts.test.ts` exit 0 · mac - · 0ff81aefc0276cb6d4423fa3543a947079c8aeaf
  - evidence: review pass · PR #3638 · - - · b4dfae37d23a0e1a7c17c5aee98f7b2ea128473f
- [ ] `docs/features/workflow.md` и русская страница верны. CI PR-а зелёный.
  - evidence: review pass · PR #3638 · - - · b4dfae37d23a0e1a7c17c5aee98f7b2ea128473f

## Итог

Перенесённая папка Project-а названа в пределах минуты: раздел Epics и Acceptance говорят «Project folder not found: <путь>».
Папка вернулась — Project читается и слежение ставится заново, без перезапуска worfy.

**Вынутый диск сюда не вошёл.** Review проверило его на образе диска: на Mac весь процесс worfy падает с SIGABRT. Причина в libuv
(`uv__fs_event`), в слежении за одиночным файлом, которое держит chokidar; она старше этой правки. Её чинит worfy-polish 590, а
обещание о вынутом диске убрано со страниц `workflow.md`, `projects.md` и `acceptance.md`.

1. **Взгляд на папку.** Hub раз в минуту делает один `stat` на открытый Project. Папка пропала, вернулась или стала другой — Project
   читается, а дальше работает прежний путь: поиск каждые 2 с и новое слежение. Диск, которого не было при старте, подхватывается
   за минуту, а не за 5 минут, как бывало раньше.
2. **Acceptance** своего взгляда (572) больше не имеет: причину он получает из hub-а, строка та же.
3. **Нечитаемый Project на второй машине** не мешает `act` и `serve` остальных. Пункт, который не нашёлся, пока такой Project есть,
   получает отказ «сейчас не читается, попробуйте через минуту», а не «уже нет», как в `assistant-home.ts`.

В qmd нашлись worfy-polish 312 и 322 (поиск пропавшей папки и тот, кому о ней сообщают) и worfy-windows 27; правка идёт их путём.

### Не так, как в ticket-е

- Поле `notRead` в ответы `act` и `serve` не добавлено. Пропущенный Project home узнаёт из `assistantHome.items`, где поле уже есть;
  второе такое же никто бы не читал. Test проверяет, что home его видит.
- Needs you о папке не говорит: по решению worfy-polish 428 он держит вопросы последнего удачного чтения.

### Не проверено

- Test-ы переносят папку, а слежение в них молчит. Windows, e2e, сетевой диск и окно приложения не запускались.
- Пока Project не читается, `serve` не переносит отметки счётчиков о его пунктах; они приходят со следующим `serve`, а не с
  возвратом Project-а. У home они есть всё время.
