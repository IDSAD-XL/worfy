# 449 — Work track: очередь Epic-ов, первый ход Wave и Codex, который один раз не ответил

Type: task
Status: claimed 2026-12-25T05:05Z
Branch: worfy-polish/449
Blocked by: —
Source: глубокий review Codex и истории работы (Opus, Fable), 2026-12-25; показано чтением кода на ee1f15a52, test-ов ещё нет

Кто: агент. Глубина review — `medium`.

## Что происходит и что делаем

Сначала покажи каждый пункт красным test-ом. Если пункт не подтвердился, исправления не делай и напиши почему.

1. Run идёт по очереди Epic-ов A, B и работает над B. Work track рисует его `stopped`, Wave и Ticket-ы B подписаны Epic-ом A, часы B идут в A, Wave с marker-ом нарисована дважды. `src/main/work-track/service.ts:515-517`, `:701-733`, `src/main/ipc/work-track.ts:167-170`. В `src/main/flight-recorder/service.ts:388-390` и `src/main/usage/service.ts:414` это уже исправлено (`epics.some`): одно правило, не третья копия. Epic Wave берётся из её ключей (`src/shared/flight-recorder/from-journal.ts:325`).
2. Первый ход Wave остаётся без Epic-а, если prompt записан на несколько миллисекунд раньше `wave-started` (так в `test/fixtures/flight-recorder/night-run`, Wave 2). `src/main/work-track/wave-parents.ts:25` запаса не берёт, а Run history берёт `PROMPT_LEAD_MS` (`src/main/flight-recorder/transcripts.ts:72-76`). Тот же запас, общая константа без Electron; из двух подходящих Wave — более поздняя.
3. Чтение Codex thread один раз не удалось, и «Codex did not give this thread» остаётся до перезапуска worfy: `TranscriptCache` хранит `null` (`src/main/work-track/transcripts.ts:366-372`, `:845-865`). То же с Run на Codex в Limits ledger (`src/main/usage/service.ts:441-478`). Неудачное чтение не хранится; повтор не чаще, чем спрашивает экран, и не запускает по `codex app-server` на каждый thread сразу.
4. «N busy» у Project-а и badge на кнопке Sessions не считают Codex Session самого worfy (`src/main/ipc/project-pulse.ts:79`). Считать; одна Session не считается дважды.

## Готово, когда

- [ ] Test-ы на каждый пункт, красные без исправления. Frame budget и скорость Work track не хуже прежней.
- [ ] Прежние test-ы Work track, Run history, ledger и pulse зелёные, mutant-ы красные. `docs/features/work-track.md` и `app-shell.md` говорят то же, что код.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/work-track/`, `src/main/usage/service.ts`, `src/main/ipc/project-pulse.ts`, `src/main/claude-home/pulse.ts`
