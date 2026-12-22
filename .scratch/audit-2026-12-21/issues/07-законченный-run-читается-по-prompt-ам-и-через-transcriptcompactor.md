# 07 — Законченный Run читается по prompt-ам Wave-ов и через `TranscriptCompactor`

Type: task
Status: done 2026-12-22T03:05Z
PR: #3235
Branch: audit-2026-12-21-07
Blocked by: —
Source: [spec.md](../spec.md), раздел «Transcript-ы и usage», находки transcript-2, transcript-3, transcript-6

Кто: агент. Глубина review — `medium`. Важность: MED (transcript-2, transcript-3), LOW (transcript-6).

## Что происходит

- `src/main/usage/run-reads.ts:234` (`compute`, ветка `!live`) зовёт `readRunTranscripts(run, { env, homes, platform })`
  без `prompts`. Тогда для каждой Wave без Session `src/main/flight-recorder/transcripts.ts:478-505` читает целиком
  каждый `*.jsonl` папки проекта. Ветка `whole()` (`run-reads.ts:207`) передаёт `prompts`; законченный Run — нет.
  Старые Journal-ы (журналы Autopilot) так заставляют читать все transcript-ы проекта.
- `transcripts.ts:300` (`streamLines`) копит сырые строки файла без `TranscriptCompactor` (`:173`; сейчас он работает
  только в `tail-lines.ts` для живого Run-а). `subagentFiles` (`:355`) читает по 16 файлов, но массив `read`
  (`:366-370`) держит строки всех agent-файлов до конца цикла.
- `run-reads.ts:180` — cache ответов `answers`; `over()` (`:219-224`) удаляет из него только живые Run-ы (`:222`); ответы законченных живут всё время worker-а.

## Что делаем

1. Ветка `!live` передаёт `prompts` (из `WavePrompts`, как в `whole()`), или просто зовёт `this.whole(run, platform)`.
2. Чтение целиком прогоняет каждую строку через `new TranscriptCompactor()` на файл; agent-файл разбирается сразу внутри
   `inParallel`, сырые строки не копятся.
3. Cache ответов держит не больше N законченных Run-ов (LRU), N в константе с причиной.

## Готово, когда

- [ ] Contract test: законченный Run с Wave без Session читает только transcript-ы с prompt-ом этой Wave (считаются
      прочитанные файлы); до исправления — все файлы папки.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/ledger-live-run.test.ts test/contract/flight-recorder-transcripts.test.ts test/contract/flight-recorder-live-steps.test.ts test/contract/usage-service.test.ts` exit 0 · mac - · 0a2258d5d9fb19d35296d93297ab2272e6bf6e7c
  - evidence: review pass · PR #3224 · - - · 0ad8459fca5dee88d49b5618ac905ae427d260f5
- [ ] Contract test: ответ по законченному Run-у тот же, что до исправления, на fixture с Subagent-ами.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/ledger-live-run.test.ts test/contract/flight-recorder-transcripts.test.ts test/contract/flight-recorder-live-steps.test.ts test/contract/usage-service.test.ts` exit 0 · mac - · 0a2258d5d9fb19d35296d93297ab2272e6bf6e7c
  - evidence: review pass · PR #3224 · - - · 0ad8459fca5dee88d49b5618ac905ae427d260f5
- [ ] Contract test: после N+1 законченных Run-ов первый вытеснен из cache.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/ledger-live-run.test.ts test/contract/flight-recorder-transcripts.test.ts test/contract/flight-recorder-live-steps.test.ts test/contract/usage-service.test.ts` exit 0 · mac - · 0a2258d5d9fb19d35296d93297ab2272e6bf6e7c
  - evidence: review pass · PR #3224 · - - · 0ad8459fca5dee88d49b5618ac905ae427d260f5
- [ ] gate fast зелёный.

## Тесты

- `test/contract/ledger-live-run.test.ts` — пункты 1, 3 (extend).
- `test/contract/flight-recorder-transcripts.test.ts` — пункт 2 (extend; рядом с describe на `:330`).

## Где в коде

- `src/main/usage/run-reads.ts` — `compute`, `whole`, `over`, cache ответов
- `src/main/flight-recorder/transcripts.ts` — `streamLines`, `subagentFiles`, `TranscriptCompactor`
- `test/contract/ledger-live-run.test.ts`, `test/contract/flight-recorder-transcripts.test.ts` — test-ы

## Итог

PR #3224. Законченный Run ищет prompt Wave без Session рядом с её стартом, transcript сжимается по мере чтения потока,
файл Subagent-а разбирается сразу после чтения.

- Ответы хранятся для последних 64 законченных Run-ов (`ENDED_RUNS_KEPT`). Run-ы вопроса, на который ledger ещё отвечает,
  не вытесняются, сколько бы их ни было: период с большим числом Run-ов читает каждый один раз. Вытеснение идёт после
  ответа, поэтому правка задела ещё `src/main/usage/transcript-index/protocol.ts` и `src/main/usage/service.ts` (по строке).
- Имена файлов папки для такого Run-а берутся заново: transcript, событие о котором потерялось, находится.
- **Что изменилось в поведении.** Prompt, который стоит в transcript-е после записей на два часа позже него, у законченного
  Run-а больше не находится, и Wave получает `transcript deleted`. Это известное ограничение поиска
  (`DISORDER_MS` в `src/main/flight-recorder/wave-prompts.ts`), у живого Run-а оно было и раньше.
