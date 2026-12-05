# 213 — Красный `main`: contract test настоящего watch индекса транскриптов ждёт любую метку, а не метку своего файла

Type: bug
Status: done 2026-12-05T10:53Z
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
2. Test по-прежнему проверяет именно watch (review раунд 1):
   - путь файла S1 есть среди путей, которые сообщил watch. Поздние события копии fixture тоже могут быть среди них,
     поэтому test не требует, чтобы путь S1 был единственным;
   - события transcript-а S5 обёртка до индекса не доводит, и строка, дописанная в S5, в ответе не появляется. Её мог бы
     прочесть только sweep, значит строку S1 принесла метка события;
   - watch стартовал один раз и ни разу не упал.
3. Код индекса не меняется: событие не теряется. Метка снимается до чтения
   (`src/main/usage/transcript-index/index.ts:218` в `list`, `:236` в `stat`), а событие во время чтения ставит её снова.

## Где в коде

- `test/contract/transcript-index.test.ts` — test «the watch of the file system tells of an appended line»

## Готово, когда

- [ ] Test ждёт ответ со строкой `msg_watched`, а не любую метку; при задержанном событии файла S1 прежнее ожидание
      красное с той же ошибкой, что в CI, новое — зелёное.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/transcript-index.test.ts -t "watch of the file system" --repeats 4 --retry 0` with the S1 event held back 300 ms: old wait exit 1 (to include msg_watched), new wait exit 0 · mac - · 1071e8f92
  - evidence: review pass · PR #2672 · - - · 2f5e3a5bef20f2901bf6d2aac412a050c9611f39
- [ ] Исправленный test зелёный 30 запусков подряд на Mac без повторов (`--repeats 29 --retry 0`); все unit и contract
      test-ы модуля `src/main/usage/transcript-index/` зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/transcript-index.test.ts -t "watch of the file system" --repeats 29 --retry 0` exit 0 (30 of 30); 13 contract files of the module exit 0 (217 passed) · mac - · 1071e8f92
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/transcript-index.test.ts -t "watch of the file system" --repeats 29 --retry 0` exit 0 (30 of 30); 13 contract files of the module exit 0 (217 passed) · mac - · 327408e62
  - evidence: review pass · PR #2672 · - - · 2f5e3a5bef20f2901bf6d2aac412a050c9611f39
- [ ] `pnpm typecheck` и `pnpm lint` с exit 0; `ci-ok` зелёный.
  - evidence: test-run pass · `pnpm typecheck` exit 0; `pnpm lint` exit 0 · mac - · 1071e8f92
  - evidence: test-run pass · `pnpm typecheck` exit 0; `pnpm lint` exit 0 · mac - · 327408e62
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47510334227/job/145647827122 · ci - · 2f5e3a5bef20f2901bf6d2aac412a050c9611f39
- [ ] Test красный, если watch не называет файл (`changed(null)` в `watch.ts:18`) и если индекс делает sweep на каждом
      вопросе (`index.ts:180`).
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/transcript-index.test.ts -t "watch of the file system" --retry 0` exit 1 with changed(null) in watch.ts:18 (S1 not among the paths) and exit 1 with a sweep on every begin() at index.ts:180 (msg_unmarked read; S1 path check red too) · mac - · 327408e62
  - evidence: review pass · PR #2672 · - - · 2f5e3a5bef20f2901bf6d2aac412a050c9611f39
