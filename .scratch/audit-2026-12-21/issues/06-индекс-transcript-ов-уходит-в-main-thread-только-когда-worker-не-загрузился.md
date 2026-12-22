# 06 — Индекс transcript-ов уходит в main thread, только когда worker не загрузился

Type: task
Status: done 2026-12-22T03:05Z
PR: #3235
Branch: audit-2026-12-21-06
Blocked by: —
Source: [spec.md](../spec.md), раздел «Transcript-ы и usage», находка transcript-1; [ADR-0116](../../../docs/adr/0116-main-thread-budget.md)

Кто: агент. Глубина review — `medium`. Важность: MED (линза дала HIGH; перекрёстная проверка снизила: test закрепляет
поведение, документация обещает другое).

## Что происходит

- `src/main/usage/transcript-index/client.ts:175` (`withFallback`): `if (answered || !workerStopped(error)) throw error`,
  дальше `fallback ??= local()`. Ошибка deadline первого вопроса (`:104`) помечена `STOPPED`, ошибка worker-а по
  памяти приходит через `worker.on('error', stopped)` (`:145`).
- Итог: если worker ни разу не ответил — например, первый холодный `projectTranscripts` дольше 30 s
  (`QUESTION_DEADLINE_MS`) — индекс до restart-а работает в main thread и тормозит окно.
- `docs/features/flight-recorder.md:380` обещает main process только «when the worker cannot start at all». ADR-0116
  требует разбор transcript-ов вне main thread.
- Test `test/contract/transcript-index-worker.test.ts:294` («that never answered and hangs leaves the index to this
  thread…») закрепляет текущее поведение.

## Что делаем

1. Fallback в main thread — только если worker не загрузился: ошибка из `start()`/`running()` или выход до первого
   сообщения.
2. Deadline и падение worker-а после загрузки — ошибка этого вопроса; следующий вопрос запускает новый worker.
3. Test на `:294` меняет ожидание (изменение названо в PR); test на `:139` («cannot start…») — без изменений.

## Готово, когда

- [ ] Contract test: worker, который загрузился и молчит дольше deadline, — вопрос получает ошибку, следующий вопрос
      идёт в новый worker, `local()` не вызывается.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/transcript-index-worker.test.ts` exit 0 · mac - · a4b410540
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/transcript-index-worker.test.ts --repeats 9` exit 0 · mac - · cfb5edfc6dae60edb1edb33469e793cefc3e53b8
  - evidence: review pass · PR #3220 · - - · 0ad8459fca5dee88d49b5618ac905ae427d260f5
- [ ] Contract test: worker, который не может загрузиться, — индекс в main thread, сказано один раз (как сейчас).
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/transcript-index-worker.test.ts` exit 0 · mac - · a4b410540
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/transcript-index-worker.test.ts --repeats 9` exit 0 · mac - · cfb5edfc6dae60edb1edb33469e793cefc3e53b8
  - evidence: review pass · PR #3220 · - - · 0ad8459fca5dee88d49b5618ac905ae427d260f5
- [ ] `docs/features/flight-recorder.md:380` верна без правки; gate fast зелёный.

## Тесты

- `test/contract/transcript-index-worker.test.ts` — пункты 1, 2 (extend; ожидание на `:294` меняется).

## Где в коде

- `src/main/usage/transcript-index/client.ts` — `withFallback`, `workerStopped`, deadline
- `test/contract/transcript-index-worker.test.ts` — test-ы worker-а

## Итог

- Индекс уходит в main thread, только если worker не создан или вышел до первого сообщения. `worker.ts` теперь сразу
  говорит, что загрузился. Deadline и любое падение после загрузки — ошибка вопроса; следующий вопрос запускает новый worker.
- Долгая первая сборка кончается: `store.ts` пишет индекс не реже раза в 10 s (было 2 минуты), и новый worker
  продолжает с сохранённого. Без этого каждый worker начинал бы с нуля (review PR #3220, раунд 1).
- Сохранённый файл, на загрузке которого worker умер, следующий worker откладывает в `set-aside/`. Имя загружаемого
  файла лежит в `usage-index/loading`.
- Test «never answered and hangs…» изменил ожидание, как велит п. 3; test «cannot start…» прежний.
- Правлены файлы вне «Где в коде»: `worker.ts`, `store.ts`, `docs/features/limits-ledger.md` и
  `docs/features/storage-and-diagnostics.md` — по review.
- Ветка — `audit-2026-12-21-06`: имя `audit-2026-12-21/06` git не создаёт, пока есть ветка `audit-2026-12-21`.
