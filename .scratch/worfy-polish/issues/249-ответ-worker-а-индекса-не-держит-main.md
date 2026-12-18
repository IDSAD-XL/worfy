# 249 — Ответ worker-а индекса транскриптов не держит main и виден watchdog-у

Type: task
Status: done 2026-12-18T02:00Z
PR: #3140
Branch: worfy-polish/249
Blocked by: —
Source: worfy-polish 247 (#3136), «Итог», пункт 5; `diagnostics/main-thread.log` владельца 2026-12-16–17.

Кто: агент. Глубина review — `medium`.

## Что происходит

- `main-thread.log` владельца: блоки main с меткой `unknown` по 230–440 ms, примерно 6–11 раз в час весь день
  2026-12-16, и реже 2026-12-17; отдельные до 2–5 s.
- Разбор 247: вероятная причина — приём большого ответа worker-а индекса транскриптов
  (`src/main/usage/transcript-index/client.ts`, около `:119`). Десериализация сообщения worker-а идёт на main вне
  любого callback-а async_hooks, поэтому watchdog (`src/main/perf/watchdog.ts`) пишет её как `unknown`, и по логу
  нельзя понять, какой вопрос к индексу её вызвал. Опыт 247 показал 300 ms на большом ответе.

## Что делаем

1. Метка: блок, который даёт ответ worker-а, пишется в лог с меткой вопроса (`transcriptIndex.<method>` или метка
   задачи, которая спросила), а не `unknown`.
2. Замер на синтетическом индексе (нейтральные транскрипты): какие методы индекса возвращают ответы больше ~1 MB и
   сколько main тратит на их приём. Цифры — в «Итог».
3. Ответы, которые main принимает дольше 50 ms на fixture размером с долгую Session, сделать меньше (отдавать только
   то, что читает вызывающий: срез, счётчики, страницу) или передавать так, чтобы приём не держал main (например,
   transferable `ArrayBuffer` с разбором по частям). Что выбрано и почему — в «Итог». Ответ вызывающему по содержанию
   не меняется.

## Готово, когда

- [ ] Test: блок main во время приёма ответа worker-а помечен меткой вопроса, не `unknown` (красный до правки).
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/transcript-index-answer-label.test.ts test/unit/transcript-index-pack.test.ts` exit 0; red before the change (no block under transcriptIndex.otherProjects) · mac - · eea17a27426ff70866897c112ae240a7c3e684b0
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/transcript-index-answer-label.test.ts test/unit/transcript-index-pack.test.ts` exit 0 after review round 1: routing, packing error, worker exit and deadline cases, each red on its mutant · mac - · 8d8beb910b408bd14eb2558a2eea11bdf4bd5287
- [ ] Замер: самый долгий блок main на приём ответа каждого метода индекса на fixture — меньше 50 ms; до и после — в
  «Итог»; команда замера в репозитории (по образцу `test/contract/subagents-update-cost.test.ts`, по запросу через
  переменную окружения).
  - evidence: test-run pass · `WORFY_MEASURE_INDEX_ANSWERS=1 node scripts/vitest-electron.mjs test/contract/transcript-index-answer-cost.test.ts` exit 0 at WORFY_PERF_SCALE 1 and 3 (exit 1 before the change: whole Subagent tree 55-67 ms); agentTurn by `WORFY_PERF_BUDGET=full node scripts/vitest-electron.mjs test/contract/main-thread-budget.test.ts` exit 0 · mac - · eea17a27426ff70866897c112ae240a7c3e684b0
- [ ] Все существующие test-ы `src/main/usage/transcript-index/*`, Limits ledger и Work track, которые читают индекс,
  зелёные; ни один не ослаблен.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` on the 22 test files that import src/main/usage/transcript-index/client, protocol, worker, app-index or src/main/perf/watchdog, and main-thread-budget.test.ts, exit 0 · mac - · eea17a27426ff70866897c112ae240a7c3e684b0
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` on the 23 test files that import the index client, protocol, pack or worker, or src/main/perf/watchdog, and test-timeout-scale.test.ts, exit 0 after the rebase on main · mac - · 8d8beb910b408bd14eb2558a2eea11bdf4bd5287
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0.
  - evidence: test-run pass · `pnpm lint` exit 0, `pnpm typecheck` exit 0 · mac - · eea17a27426ff70866897c112ae240a7c3e684b0
  - evidence: test-run pass · `pnpm lint` exit 0, `pnpm typecheck` exit 0 after review round 1 · mac - · 8d8beb910b408bd14eb2558a2eea11bdf4bd5287
- [ ] `ci-ok` зелёный на head PR.
- [ ] вручную: на Mac владельца за сутки в `main-thread.log` нет блоков `unknown` от 200 ms с прежней частотой; те,
  что остались, несут метку.

## Тесты

- Новый contract test приёма ответа worker-а с меткой watchdog-а.
- Замер по запросу — новый файл в `test/contract/`.
- Существующие test-ы, которые импортируют `src/main/usage/transcript-index/client.ts` и `src/main/perf/watchdog.ts`.

## Где в коде

- `src/main/usage/transcript-index/client.ts` — приём ответа worker-а
- `src/main/usage/transcript-index/` — worker и методы индекса
- `src/main/perf/watchdog.ts` — метки
- `docs/features/storage-and-diagnostics.md` — если меняется то, что страница говорит о метках

## Итог

**Причина подтверждена.** Опыт под Node из Electron (скрипт вне репозитория): worker отдаёт массив из 400 000 мелких
объектов обычным `postMessage` — гистограмма задержки event loop видит блок main 95–103 ms, а самый долгий callback
`async_hooks` за то же время — 0,1 ms. Клон десериализуется в native-коде Node до любого callback-а, поэтому watchdog
не может дать ему метку: он пишет такой блок как `unknown` (если видит его только гистограмма).

**Замер.** `test/contract/transcript-index-answer-cost.test.ts`, по запросу:
`WORFY_MEASURE_INDEX_ANSWERS=1 node scripts/vitest-electron.mjs test/contract/transcript-index-answer-cost.test.ts`
(масштаб fixture — `WORFY_PERF_SCALE`, цифры — в `test-results/transcript-index-answer-cost.txt`; красный, если самый
долгий блок какого-либо метода 50 ms и больше). Fixture heavy user (`test/contract/perf/heavy-user.ts`): сервисы
приложения — Limits ledger (неделя, Run, потеря cache) с Binding-ами, Flight Recorder живого Run-а, Subagents Session-а,
Work track — спрашивают индекс один раз, как в приложении, и каждый их вопрос задаётся ещё 3 раза отдельно; плюс
долгая Session из 2400 Subagent-ов (`test/contract/perf/long-session.ts`): всё дерево Subagent-ов и Binding signals, как
при первой подписке окна. Индекс — настоящий worker, собранный как в приложении. Блок — опоздание таймера 1 ms
(`monitorEventLoopDelay`), он видит и блок вне callback-ов. Mac разработчика. «До» — тот же замер на коде до правки.

Ответы больше 1 MB: `projectTranscripts` (8,9 MB при масштабе 1, 18,4 MB при 3), `subagents` (2,2 / 6,6 MB, у долгой
Session — 196,6 MB), `runTimeline` (1,6 / 4,9 MB), `workTrackTranscripts` (0,9 / 1,8 MB). Остальные — до 0,5 MB.

Самый долгий блок main на вопрос, ms, три повтора:

| вопрос (fixture) | ответ | до | после |
| --- | --- | --- | --- |
| `subagents`, всё дерево (долгая Session, 2400 Subagent-ов) | 196,6 MB, 16 799 объектов | 65,0 / 55,5 / 67,0 | 4,7 / 4,4 / 9,0 |
| `projectTranscripts` (heavy user ×3) | 18,4 MB, 78 579 объектов | 34,2 / 28,4 / 31,0 | 3,1 / 2,9 / 3,3 |
| `subagents` (heavy user ×3) | 6,6 MB, 35 699 объектов | 9,4 / 13,1 / 8,7 | 6,8 / 6,5 / 3,0 |
| `runTimeline` (heavy user ×3) | 4,9 MB, 56 126 объектов | 11,5 / 8,0 / 10,6 | 2,6 / 2,5 / 4,2 |
| `workTrackTranscripts` (heavy user ×3) | 1,8 MB, 6 968 объектов | 5,7 / 5,4 / 5,8 | 1,1 / 3,7 / 2,0 |
| `bindingSignals` (heavy user ×3) | 0,4 MB | 2,5 / 1,6 / 2,0 | 1,0 / 0,7 / 1,3 |
| `ledgerSessions`, `ledgerView`, `ledgerCache`, `readRun`, `runGrew`, `bindingFile`, `otherProjects` | до 3 KB | 0,3–11,3 | 0,3–2,5 |

При масштабе 1 после правки самый долгий блок любого метода — 9,7 ms (всё дерево долгой Session). Больше 50 ms до правки
давал один вопрос — всё дерево Subagent-ов долгой Session. Общее время main на приём почти не меняется: оно делится на
куски. `agentTurn` в этом замере нет: его держит в 50 ms свой сценарий `test/contract/main-thread-budget.test.ts`
(«the ask of a big turn»), он зелёный под `WORFY_PERF_BUDGET=full` и после правки. `projectTranscripts` и `otherProjects`
main приложения сам не спрашивает (их читает ledger внутри worker-а) — они замерены как самые большие ответы индекса.

Какой вопрос даёт у владельца 230–440 ms примерно 8 раз в час, на fixture не воспроизвелось: самый большой блок —
67 ms. Реальные данные владельца в test-ах не читаются. После правки такой блок в `main-thread.log` будет с меткой
`transcriptIndex.<method>`, и ручной пункт это покажет.

**Решение: приём по кускам с меткой, а не урезание ответов.** Какой метод даёт блоки у владельца — неизвестно, а урезать
ответы — значит менять протокол каждого метода и то, что получает вызывающий. Поэтому изменён общий путь всех ответов:
- `src/main/usage/transcript-index/pack.ts`: worker сам сериализует ответ (`v8.serialize`, формат клона) и отправляет
  байты, передавая их `ArrayBuffer` (transferable) — сообщение main почти ничего не стоит. Ответ больше `PIECE_BYTES`
  (1 MiB, `pack.ts:25`) режется по массивам и обычным объектам на куски не больше 1 MiB: подряд идущие элементы или поля —
  один кусок, элемент больше лимита режется так же; строку, `Map`, `Date` резать нельзя — они идут целиком. `unpacking`
  (`pack.ts:112`) разбирает по одному куску за шаг.
- `src/main/usage/transcript-index/protocol.ts:190`: `serve` отправляет каждый ответ упакованным; ошибка упаковки
  становится ошибкой вопроса, а не повисшим вопросом.
- `src/main/usage/transcript-index/client.ts:33–48` (`take`): main берёт куски по одному, каждый под меткой
  `transcriptIndex.<method>` (`answerLabel`, `client.ts:27`) и `setImmediate` между ними. Ответ из одного куска отдаётся
  сразу, в том же callback-е. Ответ в старой форме (`answer`, как у stand-in-ов worker-а в test-ах) принимается как раньше.
- Срок вопроса (`QUESTION_DEADLINE_MS`) теперь кончается в момент прихода ответа (`client.ts:131`), а не после разбора:
  иначе срок, истёкший посреди разбора большого ответа, остановил бы worker, который уже ответил.

Цена: worker сериализует большой ответ несколько раз (целиком, по элементам, по кускам; на каждом разрезаемом уровне
заново) — это время worker-а, не main.
Чем ответ отличается от клона (комментарий в начале `pack.ts`): значение, на которое разрезанный ответ ссылается из двух
мест, — две равные копии (клон сохранял одну); дырка разрезанного массива становится `undefined`, а свойство массива, не
являющееся индексом, теряется (кусок — срез массива); `Buffer` в любом ответе приходит как `Buffer` (клон давал
`Uint8Array`). Ответы индекса сегодня — простые объекты и плотные массивы простых данных, без `Buffer`, так что ни одно
из этих отличий их не задевает. Ответ из многих кусков может прийти к вызывающему позже маленького ответа, заданного после него; readers
Subagent-ов и Binding-ов сверяют версии (`KnownTrees`, `KnownAnswers` в `agents.ts`), так что порядок им не важен.

`docs/features/storage-and-diagnostics.md`: метка `transcriptIndex.<method>` и приём по кускам. Метки в
`src/main/perf/watchdog.ts` не менялись.

**Test-ы.** `test/contract/transcript-index-answer-label.test.ts` — worker (собран как в приложении, `serve` настоящий)
отдаёт ответ из 100 000 записей; watchdog с порогом 0 записывает блоки с меткой `transcriptIndex.otherProjects`, ответ равен
отданному; до правки красный («blocks under the label of the question: expected 0»). `test/unit/transcript-index-pack.test.ts`
— куски не больше лимита, у каждого свой переданный буфер, шаг на кусок, значение и порядок ключей как у клона, поле
`__proto__` остаётся полем, цикл не зацикливает. Мутанты: без `runLabelled` в `take` — красный contract test; без
разрезания (`limit` → `Infinity`) — красные два unit test-а; присваивание вместо `defineProperty` — красный test
`__proto__`.

Review, раунд 1 (тот же contract test-файл, новые случаи):
- два вопроса сразу: большой ответ (100 000 записей, кусками) и маленький, заданный после и пришедший раньше, —
  каждый вызывающий получает своё, маленький первым. Мутант «ответ — первому ждущему вопросу» (`client.ts:128`) — красный;
- ответ, который нельзя сериализовать (в нём функция), — ошибка этого вопроса («could not be cloned»), не остановка
  worker-а: тот же worker отвечает дальше. Мутант `then(ок, ошибка)` вместо `.catch` (`protocol.ts:188-193`) — красный:
  ошибка упаковки роняла worker;
- worker, который вышел сразу после большого ответа, не роняет вопрос, пока ответ разбирается. Мутант без
  `this.waiting.delete` при приходе ответа (`client.ts:130`) — красный;
- срок вопроса кончается при приходе ответа: после ответа и тройного срока worker не остановлен. Мутант без
  `clearTimeout` (`client.ts:131`) — красный.

Токены на ticket не подсчитаны.
