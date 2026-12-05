# 213 — Красный `main`: contract test настоящего watch индекса транскриптов ждёт любую метку, а не метку своего файла

Type: bug
Status: claimed 2026-12-05T10:21Z
PR: #2672
Blocked by: —
Source: Orchestrator 2026-12-05, fix-forward красного `main`. Push run 47490441049 на 126f48e58, job
`macos-tests (1/3)`: test упал дважды (повтор vitest ×1). Commit run-а не трогал ни
`src/main/usage/transcript-index/`, ни этот test.

Кто: агент. Глубина review — `low`.

## Что происходит

`test/contract/transcript-index.test.ts:338` — «the watch of the file system tells of an appended line (recursive
fs.watch: FSEvents, ReadDirectoryChangesW, inotify)» — упал с
`AssertionError: expected [ 'msg_01', 'msg_u1', 'msg_02', …(4) ] to include 'msg_watched'`.

Test копирует fixture в новую папку (`datedHome`: `cp` и `utimes` каждого файла), задаёт индексу первый вопрос (на нём
стартует настоящий recursive `fs.watch`), дописывает строку в transcript S1, ждёт `index.pending > 0` и читает снова.
FSEvents на macOS приносит события копии fixture с задержкой, уже после старта watch: они метят другие файлы
(`bbbb0002…jsonl`, `cccc0003…jsonl`, `agent-o9.jsonl` и т. д.), а событие файла S1 бывает в следующей пачке. Тогда
`pending > 0` выполняется по чужим меткам, второе чтение не перечитывает S1 — строки `msg_watched` в ответе нет.
Индекс при этом событие не теряет: метка S1 приходит позже и читается следующим вопросом.

## Что строить

1. Test ждёт ответ, в котором есть дописанная строка: чтение повторяется в `vi.waitFor`, пока ответ не содержит
   `msg_watched`. Без timeout-ов длиннее прежних и без пауз.
2. Test по-прежнему проверяет именно watch: watch стартовал один раз и ни разу не упал — значит, после первого вопроса
   индекс не делал sweep (SWEEP_MS — 15 минут), и строку прочёл только по метке события.
3. Код индекса не меняется: событие не теряется (метка снимается до чтения, событие во время чтения ставит её снова —
   `list`/`stat` в `src/main/usage/transcript-index/index.ts`).

## Где в коде

- `test/contract/transcript-index.test.ts` — test «the watch of the file system tells of an appended line»

## Готово, когда

- [ ] Test ждёт ответ со строкой `msg_watched`, а не любую метку; при задержанном событии файла S1 прежнее ожидание
      красное с той же ошибкой, что в CI, новое — зелёное.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/transcript-index.test.ts -t "watch of the file system" --repeats 4 --retry 0` with the S1 event held back 300 ms: old wait exit 1 (to include msg_watched), new wait exit 0 · mac - · 1071e8f92
- [ ] Исправленный test зелёный 30 запусков подряд на Mac без повторов (`--repeats 29 --retry 0`); все unit и contract
      test-ы модуля `src/main/usage/transcript-index/` зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/transcript-index.test.ts -t "watch of the file system" --repeats 29 --retry 0` exit 0 (30 of 30); 13 contract files of the module exit 0 (217 passed) · mac - · 1071e8f92
- [ ] `pnpm typecheck` и `pnpm lint` с exit 0; `ci-ok` зелёный.
  - evidence: test-run pass · `pnpm typecheck` exit 0; `pnpm lint` exit 0 · mac - · 1071e8f92
