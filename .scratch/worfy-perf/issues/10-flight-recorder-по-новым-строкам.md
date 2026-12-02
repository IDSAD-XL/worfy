# 10 — Flight Recorder живого Run-а пересчитывает по новым строкам, а не всё заново

Type: task
Status: done 2026-12-02T11:17Z
PR: #2516
Branch: worfy-perf/10
Blocked by: 09
Source: [spec.md](../spec.md), «Ticket-ы», строка 10; «Решения владельца», Q1 («сюда же»: пересчёт Flight Recorder по
новым строкам); «Решения по реализации» («Модули» → main); «Решения по test-ам», «Данные не меняются»; истории 7, 17;
«Волны», Wave 4

Кто: агент.

Глубина ревью: high (main process).

## Что происходит

- Пока открыт живой Run, Flight Recorder каждые 5 s считает timeline заново (`src/main/flight-recorder/service.ts:58`):
  stat всех хвостов в `TailLines.changed()`, `readRunTranscripts` (`src/main/flight-recorder/transcripts.ts:429`) и
  весь `RunView` в renderer.
- Если Wave не называет Session, время prompt-ов ищется по всем transcript-ам целиком (`transcripts.ts:459`).
- После Ticket-а 09 хвосты transcript-ов живого Run-а держит worker индекса transcript-ов.

## Что строить

1. **Пересчёт по новым строкам.** Timeline живого Run-а обновляется только по строкам, дописанным с прошлого
   пересчёта: journal Run-а, его transcript-ы (хвосты из worker-а Ticket-а 09) и log-и gate.
2. **Время prompt-ов** без полного чтения всех transcript-ов: из индекса worker-а или по хвостам.
3. **Renderer получает изменившееся**, а не весь `RunView` каждые 5 s; без изменений — ничего.
4. **Интервал остаётся:** timeline меняется не чаще раза в 5 s, как описывает `docs/features/flight-recorder.md`.
5. **Тот же timeline.** На одной fixture пошаговый пересчёт даёт тот же `RunView`, что полный.
6. **Budget на heavy-user fixture** (Q2): сценарий «Flight Recorder» budget test-а Ticket-а 01, с открытым живым Run-ом
   — p99 блока main thread ≤ 50 ms и ни одного блока дольше 200 ms (в CI — порог из «Итог» Ticket-а 01). Его файл в
   `test/perf/known/` удалён.

## Где в коде

- `src/main/flight-recorder/service.ts` — пересчёт живого Run-а.
- `src/main/flight-recorder/transcripts.ts` — `readRunTranscripts`, время prompt-ов.
- `src/main/ipc/runs.ts` — канал timeline, если он отдаёт изменения.
- `src/renderer/flight-recorder/store.ts` — приём изменений timeline.
- `test/contract/flight-recorder-service.test.ts`, `test/contract/flight-recorder-transcripts.test.ts` — test-ы.
- `test/perf/known/` — удалить файл сценария Flight Recorder.
- `docs/features/flight-recorder.md` — раздел «The live timeline».
- Read only: `test/contract/perf/heavy-user.ts`.
- Вне первоначального списка, добавлено этим же PR (почему — в «Итог»):
  - новые: `src/main/flight-recorder/journal-tail.ts`, `src/main/flight-recorder/run-timelines.ts`,
    `src/main/flight-recorder/wave-prompts.ts`, `src/shared/flight-recorder/patch.ts`;
  - `src/main/flight-recorder/tail-lines.ts`, `src/main/flight-recorder/gate-logs.ts`, `src/main/usage/run-reads.ts` — один хвост на Flight Recorder и учёт;
  - `src/main/usage/transcript-index/protocol.ts` и `src/main/usage/transcript-index/client.ts` (три имени вопросов в `METHODS` и слово в комментарии);
  - `src/shared/ipc/runs.ts`, `src/shared/flight-recorder/from-journal.ts`;
  - test-ы: `test/contract/flight-recorder-live-steps.test.ts` и `test/unit/flight-recorder-patch.test.ts` (новые),
    `test/contract/flight-recorder-gate-logs.test.ts`, `test/contract/runs-ipc.test.ts`,
    `test/contract/ledger-live-run.test.ts`, `test/contract/usage-service.test.ts`, `test/contract/main-thread-budget.test.ts`,
    `test/unit/flight-recorder-view.test.tsx`;
  - `docs/features/limits-ledger.md` — абзац о хвостах живого Run-а;
  - `src/renderer/flight-recorder/RunHistoryView.tsx` — слово в комментарии; `docs/adr/0116-main-thread-budget.md` — одна
    датированная запись в `## Amendments` (названа в brief-е раунда 1).

## Test-ы

- Contract test: на одной fixture пошаговый пересчёт после 100 дописанных строк даёт тот же `RunView`, что полный
  пересчёт.
- Contract test: пересчёт без новых строк не читает файлов и ничего не шлёт в renderer.
- Contract test: время prompt-ов при Wave без Session не читает transcript-ы целиком.
- Budget test Ticket-а 01: сценарий «Flight Recorder».

## Готово, когда

- [ ] Contract test: пошаговый пересчёт по новым строкам даёт тот же `RunView`, что полный пересчёт, на одной fixture.
  - evidence: test-run pass · `pnpm test test/contract/flight-recorder-live-steps.test.ts test/contract/flight-recorder-service.test.ts test/unit/flight-recorder-patch.test.ts` exit 0 · mac - · 9a320f167
  - evidence: test-run pass · `pnpm test test/contract/flight-recorder-live-steps.test.ts test/contract/flight-recorder-service.test.ts test/unit/flight-recorder-patch.test.ts` exit 0 · mac - · 24440f48a
  - evidence: review pass · PR #2516 · - - · 18597a4825f152fa7e4d56d49e1acdd1d82e20c1
- [ ] Contract test: пересчёт без новых строк не читает файлов и ничего не отправляет в renderer.
  - evidence: test-run pass · `pnpm test test/contract/flight-recorder-live-steps.test.ts test/contract/flight-recorder-service.test.ts test/unit/flight-recorder-patch.test.ts` exit 0 · mac - · 9a320f167
  - evidence: test-run pass · `pnpm test test/contract/flight-recorder-live-steps.test.ts test/contract/flight-recorder-service.test.ts test/unit/flight-recorder-patch.test.ts` exit 0 · mac - · 24440f48a
  - evidence: review pass · PR #2516 · - - · 18597a4825f152fa7e4d56d49e1acdd1d82e20c1
- [ ] Contract test: время prompt-ов для Wave без Session находится без чтения transcript-ов целиком.
  - evidence: test-run pass · `pnpm test test/contract/flight-recorder-live-steps.test.ts test/contract/flight-recorder-service.test.ts test/unit/flight-recorder-patch.test.ts` exit 0 · mac - · 9a320f167
  - evidence: test-run pass · `pnpm test test/contract/flight-recorder-live-steps.test.ts test/contract/flight-recorder-service.test.ts test/unit/flight-recorder-patch.test.ts` exit 0 · mac - · 24440f48a
  - evidence: review pass · PR #2516 · - - · 18597a4825f152fa7e4d56d49e1acdd1d82e20c1
- [ ] Timeline живого Run-а меняется не чаще раза в 5 s, как раньше.
  - evidence: test-run pass · `pnpm test test/contract/flight-recorder-live-steps.test.ts test/contract/flight-recorder-service.test.ts test/unit/flight-recorder-patch.test.ts` exit 0 · mac - · 9a320f167
  - evidence: test-run pass · `pnpm test test/contract/flight-recorder-live-steps.test.ts test/contract/flight-recorder-service.test.ts test/unit/flight-recorder-patch.test.ts` exit 0 · mac - · 24440f48a
  - evidence: review pass · PR #2516 · - - · 18597a4825f152fa7e4d56d49e1acdd1d82e20c1
- [ ] Сценарий «Flight Recorder» budget test-а на heavy-user fixture с открытым живым Run-ом: p99 ≤ 50 ms и ни одного
      блока дольше 200 ms; его файл в `test/perf/known/` удалён; числа до и после — в «Итог».
  - evidence: test-run pass · `pnpm test:perf` exit 0 · mac - · 9a320f167
  - evidence: test-run pass · `pnpm test:perf` exit 0 · mac - · 24440f48a
  - evidence: review pass · PR #2516 · - - · 18597a4825f152fa7e4d56d49e1acdd1d82e20c1
- [ ] (вручную) Сделай: в Stable worfy запусти Autopilot на Wave большого Project-а и держи Flight Recorder этого Run-а
      открытым → Должно быть: timeline растёт по ходу Run-а, worfy не замирает, Canvas двигается без рывков.
  - needs: mac stable
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: gate pass · `gate fast` exit 0 · mac - · 9a320f167
  - evidence: gate pass · `gate fast` exit 0 · mac - · 24440f48a
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/46866508179/job/143419585069 · ci - · 18597a4825f152fa7e4d56d49e1acdd1d82e20c1

## Итог

- **Где считается.** Transcript-ы, timeline и summary живого Run-а считает worker индекса transcript-ов
  (`src/main/flight-recorder/run-timelines.ts`, вопросы `runGrew`, `runTimeline`, `runClose` в `protocol.ts`). Main читает
  journal, gate, git и GitHub, шлёт их факты и получает назад только изменившееся (`TimelinePatch`). Без индекса (test-ы)
  и когда worker не запустился ни разу (`withFallback`), то же считается в main thread.
- **По новым строкам.** Transcript-ы: один хвост Run-а на Flight Recorder и учёт лимитов (`RunReads` в `run-reads.ts`);
  файл открывается, только когда изменился его stamp. Journal: `JournalTail` разбирает только новые строки. Gate:
  `timings.json`, прочитанный один раз, не читается снова. Journal-ы других Run-ов не перечитываются (`projectOf`): раньше
  `listRuns` читал все на каждом шаге. **Что осталось полным:** факты из разобранных строк (`TranscriptParse.facts`),
  `buildTimeline` и `summarize` считаются по всем сохранённым фактам, в worker-е. Инкрементальной span-модели нет:
  `spans.ts` и `from-transcript.ts` не менялись.
- **Без нового — ничего.** Шаг сверяет размер journal-а и `gen` фактов transcript-ов. Если ничего не изменилось, ни один файл не
  открывается, а под индексом не делается ни list, ни stat; в renderer не идёт ничего. Полстроки открывает файл один раз и
  тоже ничего не шлёт. Потерянное событие файла ловится за `LOOK_AGAIN_MS` (60 s).
- **Wave без Session** теперь тоже с хвостом (раньше каждый шаг читал все transcript-ы папки целиком). Время prompt-а ищет
  `WavePrompts`: делением файла пополам по времени записей, от часа до начала Wave до часа после. Отступление: запись,
  которая лежит вне порядка времени больше чем на час (`DISORDER_MS`), может быть пропущена — `shortcut:` в файле.
  Законченный Run в Flight Recorder ищет так же; законченный Run в учёте лимитов читает, как раньше, целиком.
- **Renderer** получает `runs.patched`: новые и изменившиеся span-ы (открытый span тянется до now, поэтому он в нём есть) и
  изменившиеся поля view. Патч называет номер view (`rev`), который меняет; у окна другой view — оно один раз открывает
  Run заново. Renderer старого worfy патчей не просит и получает `runs.changed` целиком; main старого worfy шлёт его же.
- **Интервал** 5 s не менялся (`RECOMPUTE_INTERVAL_MS`); gate log и раньше не был поводом для пересчёта, и сейчас нет.
- **Тот же timeline.** `test/contract/flight-recorder-live-steps.test.ts`: 100 строк; 19 seed-ов по 30 случайных изменений (14 в
  main thread, 5 через настоящий worker) — после каждого view окна с патчами и окна с целым view равен `view()` сервиса,
  созданного заново. В изменениях: дописанные строки, полстроки, файл обрезан, пересоздан, transcript и Subagent приходят
  поздно, meta, Wave с Session и без, второе окно, Run закрыт и открыт снова, Run кончился. Отдельно: Codex, пустой файл,
  worker умер между шагами и посреди шага, worker не запускается. Поиск prompt-а сверен с полным чтением на 20 случайных
  transcript-ах. На старом коде (копия `origin/main`) красные 31 из 36 test-ов этого файла, какими они были тогда.
- **Граница, которая была и раньше:** последняя целая JSON-строка transcript-а без `\n` для полного чтения есть, для хвоста —
  только с её `\n` (`tail.ts` берёт законченные строки). Property test таких строк не пишет.
- **Budget, сценарий `flight-recorder`** (`pnpm test:perf`, heavy-user fixture scale 1, Mac, machine speed 11 ms, p99 / max).
  Прежний сценарий (без индекса, без других Run-ов) на старом коде: 34,6 / 187,4 ms при load 11 — в budget-е; в CI на Linux
  было 47,3 / 223,8. По решению координатора сценарий теперь даёт сервису `index: new WorkerIndex(...)`, как `limits` и как
  приложение; чтобы это не спрятало нарушение, он пишет 400 journal-ов законченных Run-ов того же Project-а по 400 строк
  (в all-at-once — 0). Открытый Run остаётся живым до конца замера (`expect(tick).not.toBeNull()`).
  - старый сервис, тот же сценарий: 58 / 147,4 ms (лучшее из трёх; 70,2 / 158,8; 68,4 / 155; load 13) — **красный**.
    Как собран: файлы `src/main/flight-recorder/` из `origin/main` скопированы на время замера в `src/main/fr-old/`, import
    `FlightRecorder` в budget test-е направлен туда, сценарий тот же, `index` передан (старый сервис его не знает и считает
    в main thread). Повтор в раунде 1 из `6f693a9a1`: 65,5 / 140,5 ms (65,5 / 149,6; 66,5 / 140,5; 70,6 / 143,9; load 4),
    exit 1, «p99 65.5 ms, over the budget of 50 ms»; новый сервис сразу после — 2,1 / 2,8 ms, exit 0;
  - новый с индексом: 2,7 / 2,9 ms (load 14) — зелёный;
  - новый в main thread, без индекса (запасной путь): 52,1 / 185,7 ms (лучшее из трёх, load 12) — в budget не входит.
    Приложение идёт этим путём, только если worker упал, ни разу не ответив.
  `test/perf/known/10-flight-recorder.ts` удалён. Числа, пределы, поля, повторы и утверждения других сценариев не менялись.
  Числа Linux — от CI этого PR.
- **CPU** (разовый замер, в PR не входит; та же fixture, один живой Run, `worker.cpuUsage()`, load 8–12). Открытие: было
  981 ms в main process, стало 986 ms worker + 585 ms остальной процесс (старт потока, передача view). Шаг после 1 s
  стриминга: было 521 ms в main process, стало 112 ms worker + 42 ms остальной процесс. Шаг без нового: было 17 ms, стало 8 ms worker
  + 2 ms. 3 s без шагов: worker 0,0 ms. То есть живой Run в Flight Recorder не держит worker занятым. Почему worker был
  занят до Ticket-а 09, здесь не измерено; вероятная причина — чтение учёта, которое начиналось сразу за прошлым, и
  перечитывание всех transcript-ов папки для живого Run-а с Wave без Session при каждом чтении учёта (второе снято здесь).
- **Изменённые test-ы других Ticket-ов.** `usage-service.test.ts`: учёт без изменившихся файлов больше не перечитывает
  transcript-ы живого Run-а, поэтому test дописывает строку перед чтением, которое должно упасть, и перед чтением с тем же
  хвостом. `flight-recorder-service.test.ts`: «Retry» читает transcript-ы после ветвей Ticket-ов, поэтому строка, которую он не
  видел, — строка journal-а; Wave без Session теперь с хвостом. `ledger-live-run.test.ts`: только название.
- **Проверки** (коды выхода): `pnpm lint` exit 0, `pnpm typecheck` exit 0, unit и contract test-ы модулей (50 файлов,
  913 passed, 14 skipped) exit 0. Самопроверка: 20 мутантов; 16 красные сразу, четыре выжили: на три написаны test-ы
  (теперь красные), строка четвёртого убрана как лишняя. Первый gate fast — exit 2: `test/unit/no-rmsync.test.ts` (в новом
  test-е был `rmSync` с `recursive`), исправлено. Второй — exit 2: `test/unit/heavy-user-fixture.test.ts` не уложился в
  15 s при load 34 (файл и fixture здесь не менялись, в первом запуске он прошёл; вероятная причина — нагрузка). После
  rebase на `6f693a9a1` (#2513) третий запуск, на `9a320f167`, — exit 0, `[gate] green (fast)`, полный `pnpm test` внутри.
  Там же `pnpm test:perf` exit 0 (30 passed, load 10–12): flight-recorder 2,3 / 2,5 ms, all-at-once 2,6 / 9,3 ms. Файл
  `test/perf/known/05-all-at-once.ts` можно удалить, это дело Ticket-а 05.
- **Не сделано здесь:** ручной пункт (needs: mac stable); `ci-ok` не ждали.
- **Ревью PR #2516, раунд 1.**
  - Размер journal-а запоминался до пересчёта: после двух остановок worker-а в одном шаге Run на Codex терял последнюю
    строку journal-а навсегда. Теперь он запоминается с view, который из него сделан. Тот же дефект был у неудачного
    открытия вторым окном (тот же код). Другие ранние выходы шага смотрены: `live = false` кончает timeline намеренно, а
    возраст ответа GitHub и раньше запоминался после пересчёта.
  - Удалённый transcript Wave без Session не менял версию поиска, и шаг отдавал старые факты. Теперь исчезнувшее имя с
    найденным prompt-ом — изменение. Числовой `timestamp` временем записи больше не считается.
  - Хвост в worker-е отпускается и после неудачного пересчёта, и когда timeline кончился ошибкой.
  - Test-ы: 8 красных до правки кода; в property test добавлены удаление файлов, запуск agent-а без имени и типа,
    `stoppedByUser`. Мутанты раунда 1 (21): 20 красные сразу; «папка не смотрится заново» выжил, для него добавлен test с
    первым transcript-ом папки.
  - Проверки раунда 1 на `24440f48a`: `pnpm lint`, `pnpm typecheck` exit 0; 52 файла test-ов модулей (960 passed, 14
    skipped) exit 0; gate fast exit 0 (`[gate] green (fast)`); `pnpm test:perf` exit 0; story-check exit 0.
